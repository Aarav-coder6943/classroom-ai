"""Examination API: paper uploads, sessions, timers, events, answers, marking.

When a Supabase database is configured, every session transition, invigilation
event, answer, mark scheme and report is written through to Postgres, and a
session that is not in memory (backend restarted) is hydrated back — including
re-anchoring the server-authoritative timer from the persisted wall clock.
Without a database the engine behaves exactly as before, in memory only.
"""

from __future__ import annotations

import logging
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from ..academic_repo import AcademicRepository
from ..auth import Identity
from ..db import SupabaseDB, is_uuid
from ..deps import require_identity
from academic_engine.models import Mistake
from academic_engine.subjects import KNOWN_SUBJECTS
from exam_engine import (
    ExamConfig,
    ExamEvent,
    ExamEventType,
    ExamRestrictions,
    ExamSession,
    ExamState,
    ExamTimer,
    MarkScheme,
    Submission,
    TimerExpired,
    extract_paper,
    mark_submission,
)
from exam_engine.models import ExamReport, Question

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/exam", tags=["examination"])

MAX_PAPER_BYTES = 25 * 1024 * 1024  # 25 MB


def _sessions(request: Request) -> dict[str, ExamSession]:
    return request.app.state.exam_sessions


def _timers(request: Request) -> dict[str, ExamTimer]:
    return request.app.state.exam_timers


def _schemes(request: Request) -> dict[str, list[MarkScheme]]:
    return request.app.state.exam_schemes


def _papers(request: Request) -> dict[str, dict]:
    return request.app.state.exam_papers


def _db(request: Request) -> SupabaseDB | None:
    return getattr(request.app.state, "db", None)


def _event_counts(request: Request) -> dict[str, int]:
    return request.app.state.exam_event_counts


def _reports(request: Request) -> dict[str, ExamReport]:
    return request.app.state.exam_reports


def _persistable(student_id: str) -> bool:
    """Real Supabase users own database rows; the keyless dev identity does not."""
    return is_uuid(student_id)


def _parse_dt(value: object) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None


# --------------------------------------------------------------------------
# Persistence: hydrate / write-through
# --------------------------------------------------------------------------


def _session_for(request: Request, session_id: str, identity: Identity) -> ExamSession:
    """Find an exam session in memory, hydrating it from the database when
    the backend restarted since it was created. Mirrors `owned_or_404`."""
    session = _sessions(request).get(session_id)
    if session is None:
        session = _hydrate_session(request, session_id, identity)
    owner = session.student_id
    if owner != identity.sub and identity.role not in ("service_role", "dev"):
        raise HTTPException(status_code=403, detail={"code": "forbidden", "message": "not your session"})
    return session


def _hydrate_session(request: Request, session_id: str, identity: Identity) -> ExamSession:
    db = _db(request)
    if db is None or not is_uuid(session_id):
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "exam session not found"})
    rows = db.select("exam_sessions", {"id": f"eq.{session_id}", "select": "*"})
    if not rows:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "exam session not found"})
    row = rows[0]
    if row.get("student_id") != identity.sub and identity.role not in ("service_role", "dev"):
        raise HTTPException(status_code=403, detail={"code": "forbidden", "message": "not your session"})

    session = ExamSession(
        id=row["id"],
        student_id=row["student_id"],
        config=ExamConfig(
            title=row.get("title") or "Examination",
            subject_code=row.get("subject_code") or "0620",
            duration_seconds=int(row.get("duration_seconds") or 3600),
            restrictions=ExamRestrictions(**(row.get("restrictions") or {})),
            paper_document_id=row.get("paper_id"),
        ),
        state=ExamState(row.get("state") or "draft"),
        started_at=_parse_dt(row.get("started_at")),
        ends_at=_parse_dt(row.get("ends_at")),
        submitted_at=_parse_dt(row.get("submitted_at")),
        break_seconds_used=int(row.get("break_seconds_used") or 0),
        questions=[Question(**q) for q in (row.get("questions") or [])],
    )

    for a in db.select("exam_answers", {"session_id": f"eq.{session_id}", "select": "question_ref,answer"}) or []:
        if a.get("question_ref"):
            session.answers[a["question_ref"]] = a.get("answer") or ""

    for e in db.select(
        "exam_events",
        {"session_id": f"eq.{session_id}", "select": "type,detail,question_ref,at", "order": "at.asc"},
    ) or []:
        try:
            etype = ExamEventType(e["type"])
        except (ValueError, KeyError):
            continue
        session.events.append(
            ExamEvent(
                type=etype,
                at=_parse_dt(e.get("at")) or datetime.now(timezone.utc),
                detail=e.get("detail") or "",
                question_ref=e.get("question_ref"),
            )
        )

    timer = ExamTimer(session)
    timer.restore(_restorable_remaining(session, row))
    _sessions(request)[session.id] = session
    _timers(request)[session.id] = timer
    _event_counts(request)[session.id] = len(session.events)
    _schemes(request).setdefault(session.id, [])

    for s in db.select("exam_mark_schemes", {"session_id": f"eq.{session_id}", "select": "data"}) or []:
        try:
            _schemes(request)[session.id] = [MarkScheme(**m) for m in (s.get("data") or [])]
        except (TypeError, ValueError):
            logger.warning("exam %s: stored mark scheme is malformed; ignoring", session_id)

    for r in db.select("exam_reports", {"session_id": f"eq.{session_id}", "select": "*"}) or []:
        try:
            _reports(request)[session.id] = ExamReport(
                session_id=session.id,
                total_awarded=float(r.get("total_awarded") or 0),
                total_available=float(r.get("total_available") or 0),
                results=r.get("results") or [],
                mistake_summaries=r.get("mistake_summaries") or [],
            )
        except (TypeError, ValueError):
            logger.warning("exam %s: stored report is malformed; ignoring", session_id)

    logger.info("hydrated exam session %s from database (state=%s)", session_id, session.state.value)
    return session


def _restorable_remaining(session: ExamSession, row: dict) -> float | None:
    """Remaining time to hand to `ExamTimer.restore`.

    An in-progress session's wall clock (`ends_at`, extended by credited
    break time) is authoritative; a session on break was frozen at the last
    write, so the persisted snapshot wins there.
    """
    if session.state is ExamState.ON_BREAK:
        value = row.get("remaining_seconds")
        return float(value) if value is not None else None
    if session.state is ExamState.IN_PROGRESS and session.ends_at is not None:
        return max(
            0.0,
            (session.ends_at - datetime.now(timezone.utc)).total_seconds()
            + session.break_seconds_used,
        )
    value = row.get("remaining_seconds")
    return float(value) if value is not None else None


def _persist_session(request: Request, session: ExamSession) -> None:
    """Write the current session row (state, clocks, questions, remaining)."""
    db = _db(request)
    if db is None or not _persistable(session.student_id):
        return
    payload = session.model_dump(mode="json")
    cfg = payload["config"]
    timer = _timers(request).get(session.id)
    row = {
        "id": payload["id"],
        "student_id": payload["student_id"],
        "title": cfg["title"],
        "subject_code": cfg["subject_code"],
        "duration_seconds": cfg["duration_seconds"],
        "restrictions": cfg["restrictions"],
        "paper_id": cfg.get("paper_document_id"),
        "state": payload["state"],
        "started_at": payload["started_at"],
        "ends_at": payload["ends_at"],
        "submitted_at": payload["submitted_at"],
        "break_seconds_used": payload["break_seconds_used"],
        "questions": payload["questions"],
        "remaining_seconds": round(timer.remaining(), 1) if timer else None,
    }
    if not db.upsert("exam_sessions", row, on_conflict="id"):
        # most likely cause: the paper row is gone (FK) — keep the session
        row.pop("paper_id", None)
        db.upsert("exam_sessions", row, on_conflict="id")


def _sync_events(request: Request, session: ExamSession) -> None:
    """Append any not-yet-persisted events to `exam_events` (audit trail)."""
    db = _db(request)
    if db is None or not _persistable(session.student_id):
        return
    counts = _event_counts(request)
    done = counts.get(session.id, 0)
    new_events = session.events[done:]
    if not new_events:
        return
    rows = [
        {
            "session_id": session.id,
            "type": e.type.value,
            "detail": e.detail,
            "question_ref": e.question_ref,
            "at": e.at.isoformat(),
        }
        for e in new_events
    ]
    if db.insert_many("exam_events", rows):
        counts[session.id] = done + len(new_events)


def _sync(request: Request, session: ExamSession) -> None:
    """Persist one full state transition: session row + new events."""
    _persist_session(request, session)
    _sync_events(request, session)


def _persist_answers(request: Request, session: ExamSession) -> None:
    db = _db(request)
    if db is None or not _persistable(session.student_id):
        return
    for ref, answer in session.answers.items():
        db.upsert(
            "exam_answers",
            {"session_id": session.id, "question_ref": ref, "answer": answer},
            on_conflict="session_id,question_ref",
        )


def _record_exam_mistakes(request: Request, session: ExamSession, report: ExamReport) -> None:
    """Feed marked mistakes into the student's academic record (Milestone 5).

    Each summary becomes a `mistakes` row with source 'exam', so the progress
    page and revision recommendations reflect examination performance too.
    Only called once per session (guarded by the caller), so a re-submit of
    an expired paper cannot duplicate rows.
    """
    repo: AcademicRepository | None = getattr(request.app.state, "academic", None)
    if repo is None or not report.mistake_summaries:
        return
    for summary in report.mistake_summaries:
        text = str(summary).strip()
        if not text:
            continue
        repo.add_mistake(
            Mistake(
                id=str(uuid.uuid4()),
                student_id=session.student_id,
                subject_code=session.config.subject_code,
                topic_id=None,  # exam summaries carry no syllabus topic id
                source="exam",
                source_id=session.id,
                summary=text[:500],
            )
        )


# --------------------------------------------------------------------------
# Request models
# --------------------------------------------------------------------------


class RestrictionsIn(BaseModel):
    require_fullscreen: bool = True
    webcam_monitoring: bool = False
    allow_copy_paste: bool = False
    allow_breaks: bool = False
    break_limit_seconds: int = 300
    warn_before_end_seconds: int = 300


class CreateSessionIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    subject_code: str
    duration_seconds: int = Field(ge=60, le=8 * 3600)
    restrictions: RestrictionsIn = Field(default_factory=RestrictionsIn)
    paper_document_id: Optional[str] = None
    questions: list[Question] = Field(default_factory=list)


class EventIn(BaseModel):
    type: ExamEventType
    detail: str = ""
    question_ref: Optional[str] = None


class AnswerIn(BaseModel):
    question_ref: str = Field(min_length=1, max_length=40)
    text: str = Field(max_length=20000)


class MarkSchemeIn(BaseModel):
    schemes: list[MarkScheme] = Field(max_length=200)


class SubmitIn(BaseModel):
    answers: dict[str, str] = Field(default_factory=dict)


# --------------------------------------------------------------------------
# Papers
# --------------------------------------------------------------------------


@router.post("/papers")
async def upload_paper(
    file: UploadFile,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    data = await file.read()
    if len(data) > MAX_PAPER_BYTES:
        raise HTTPException(status_code=413, detail={"code": "too_large", "message": "paper exceeds 25 MB"})
    try:
        paper = extract_paper(data, file.filename or "paper.pdf")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"code": "invalid_pdf", "message": str(exc)})

    document_id = str(uuid.uuid4())  # uuid: papers rows live in Postgres too
    upload_dir = Path(request.app.state.settings.upload_dir)
    upload_dir.mkdir(parents=True, exist_ok=True)
    stored_path = upload_dir / f"{document_id}.pdf"
    stored_path.write_bytes(data)

    _papers(request)[document_id] = {
        "document_id": document_id,
        "owner": identity.sub,
        "path": str(stored_path),
        "paper": paper,
    }
    logger.info("stored paper %s (%s, %d pages) for %s",
                document_id, paper.filename, paper.page_count, identity.sub)

    return {
        "document_id": document_id,
        "filename": paper.filename,
        "page_count": paper.page_count,
        "detected": {
            "title": paper.detected_title,
            "duration_minutes": paper.detected_duration_minutes,
            "question_refs": paper.detected_question_refs,
        },
        "verification_required": True,
        "note": "Detected fields are heuristic guesses and must be confirmed before the exam.",
    }


# --------------------------------------------------------------------------
# Sessions
# --------------------------------------------------------------------------


@router.post("/sessions")
async def create_session(
    body: CreateSessionIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    if body.subject_code not in KNOWN_SUBJECTS:
        raise HTTPException(status_code=404, detail={"code": "unknown_subject", "message": "unknown subject code"})
    if body.paper_document_id and body.paper_document_id not in _papers(request):
        raise HTTPException(status_code=404, detail={"code": "unknown_paper", "message": "paper not found"})
    session = ExamSession(
        id=str(uuid.uuid4()),
        student_id=identity.sub,
        config=ExamConfig(
            title=body.title,
            subject_code=body.subject_code,
            duration_seconds=body.duration_seconds,
            restrictions=ExamRestrictions(**body.restrictions.model_dump()),
            paper_document_id=body.paper_document_id,
        ),
        questions=body.questions,
    )
    _sessions(request)[session.id] = session
    _timers(request)[session.id] = ExamTimer(session)
    _schemes(request).setdefault(session.id, [])

    db = _db(request)
    if db is not None and _persistable(identity.sub):
        # record the uploaded paper first so the session's FK is satisfied
        paper = _papers(request).get(body.paper_document_id or "")
        if paper is not None and body.paper_document_id:
            doc = paper["paper"]
            db.upsert(
                "exam_papers",
                {
                    "id": body.paper_document_id,
                    "owner_id": identity.sub,
                    "subject_code": body.subject_code,
                    "storage_path": paper["path"],
                    "original_name": doc.filename,
                    "page_count": doc.page_count,
                    "detected": {
                        "title": doc.detected_title,
                        "duration_minutes": doc.detected_duration_minutes,
                        "question_refs": doc.detected_question_refs,
                    },
                },
                on_conflict="id",
            )
        _persist_session(request, session)

    return session.model_dump(mode="json")


@router.get("/sessions/{session_id}")
async def get_session(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    timer = _timers(request)[session_id]
    status = timer.tick()
    _sync(request, session)  # tick may have emitted a warning/expiry event
    payload = session.model_dump(mode="json")
    payload["timer"] = {
        "remaining_seconds": round(status.remaining_seconds, 1),
        "state": status.state.value,
        "warning_due": status.warning_due,
        "ends_at": status.ends_at.isoformat() if status.ends_at else None,
    }
    payload["report"] = _reports(request).get(session_id).model_dump(mode="json") if _reports(request).get(session_id) else None
    return payload


@router.post("/sessions/{session_id}/start")
async def start_session(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    timer = _timers(request)[session_id]
    try:
        timer.start()
    except ValueError as exc:
        raise HTTPException(status_code=409, detail={"code": "invalid_state", "message": str(exc)})
    status = timer.status()
    _sync(request, session)
    return {
        "ok": True,
        "state": session.state.value,
        "remaining_seconds": round(status.remaining_seconds, 1),
        "ends_at": session.ends_at.isoformat() if session.ends_at else None,
    }


@router.post("/sessions/{session_id}/events")
async def log_event(
    session_id: str,
    body: EventIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    _timers(request)[session_id].tick()
    event = session.log(body.type, detail=body.detail, question_ref=body.question_ref)
    _sync(request, session)
    return {"ok": True, "event": event.model_dump(mode="json")}


@router.post("/sessions/{session_id}/answers")
async def save_answer(
    session_id: str,
    body: AnswerIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    timer = _timers(request)[session_id]
    if session.state in (ExamState.SUBMITTED, ExamState.TIME_EXPIRED, ExamState.DRAFT):
        raise HTTPException(status_code=409, detail={"code": "invalid_state", "message": f"cannot save answers in state {session.state.value}"})
    timer.tick()
    session.answers[body.question_ref] = body.text
    session.log(ExamEventType.ANSWER_SAVED, question_ref=body.question_ref)
    db = _db(request)
    if db is not None and _persistable(session.student_id):
        db.upsert(
            "exam_answers",
            {"session_id": session.id, "question_ref": body.question_ref, "answer": body.text},
            on_conflict="session_id,question_ref",
        )
    _sync(request, session)
    return {"ok": True, "saved": len(session.answers)}


@router.post("/sessions/{session_id}/break/start")
async def start_break(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    timer = _timers(request)[session_id]
    try:
        remaining = timer.start_break()
    except (TimerExpired, ValueError) as exc:
        raise HTTPException(status_code=409, detail={"code": "break_denied", "message": str(exc)})
    _sync(request, session)  # snapshot freezes the remaining time for restarts
    return {"ok": True, "state": session.state.value, "remaining_seconds": round(remaining, 1)}


@router.post("/sessions/{session_id}/break/end")
async def end_break(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    """End the current break. Duration is measured server-side from the clock
    (the client cannot extend its own free time by reporting a short break)."""
    session = _session_for(request, session_id, identity)
    timer = _timers(request)[session_id]
    try:
        timer.end_break()
    except ValueError as exc:
        raise HTTPException(status_code=409, detail={"code": "invalid_state", "message": str(exc)})
    _sync(request, session)
    return {
        "ok": True,
        "state": session.state.value,
        "remaining_seconds": round(timer.remaining(), 1),
        "break_seconds_used": session.break_seconds_used,
    }


@router.post("/sessions/{session_id}/mark-scheme")
async def upload_mark_scheme(
    session_id: str,
    body: MarkSchemeIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    _schemes(request)[session_id] = body.schemes
    db = _db(request)
    if db is not None and _persistable(session.student_id):
        db.upsert(
            "exam_mark_schemes",
            {
                "session_id": session_id,
                "data": [s.model_dump(mode="json") for s in body.schemes],
            },
            on_conflict="session_id",
        )
    return {"ok": True, "questions": len(body.schemes)}


@router.post("/sessions/{session_id}/submit")
async def submit_session(
    session_id: str,
    body: SubmitIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = _session_for(request, session_id, identity)
    if session.state in (ExamState.SUBMITTED, ExamState.ABANDONED):
        raise HTTPException(status_code=409, detail={"code": "already_submitted", "message": "session already submitted"})
    timer = _timers(request)[session_id]
    if session.state is ExamState.DRAFT:
        raise HTTPException(status_code=409, detail={"code": "not_started", "message": "exam has not started"})
    if session.state is ExamState.ON_BREAK:
        raise HTTPException(status_code=409, detail={"code": "on_break", "message": "end the break before submitting"})

    session.answers.update(body.answers)
    time_expired = timer.tick().state is ExamState.TIME_EXPIRED
    if not time_expired:
        timer.submit()

    submission = Submission(session_id=session.id, answers=dict(session.answers))
    schemes = _schemes(request).get(session_id, [])
    report: Optional[ExamReport] = None
    if schemes:
        results, awarded, available, mistakes = mark_submission(submission, schemes)
        report = ExamReport(
            session_id=session.id,
            total_awarded=awarded,
            total_available=available,
            results=results,
            mistake_summaries=mistakes,
        )
    logger.info("exam %s submitted (expired=%s, answers=%d, marked=%s)",
                session_id, time_expired, len(session.answers), report is not None)

    # -- persistence: transcript of answers, the audit trail, the report,
    #    and any marked mistakes flowing into academic memory (Milestone 5)
    db = _db(request)
    persist = db is not None and _persistable(session.student_id)
    if persist:
        _persist_answers(request, session)
    if report is not None:
        already_reported = session.id in _reports(request)
        _reports(request)[session.id] = report
        if not already_reported:
            _record_exam_mistakes(request, session, report)
        if persist:
            db.upsert(
                "exam_reports",
                {
                    "session_id": session.id,
                    "total_awarded": report.total_awarded,
                    "total_available": report.total_available,
                    "results": [r.model_dump(mode="json") for r in report.results],
                    "mistake_summaries": report.mistake_summaries,
                },
                on_conflict="session_id",
            )
    _sync(request, session)

    return {
        "ok": True,
        "state": session.state.value,
        "time_expired": time_expired,
        "submitted_at": session.submitted_at.isoformat() if session.submitted_at else None,
        "answers_saved": len(session.answers),
        "report": report.model_dump(mode="json") if report else None,
        "report_note": None if report else "No mark scheme uploaded — submit the paper for tutor marking.",
    }
