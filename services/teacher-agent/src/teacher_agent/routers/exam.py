"""Examination API: paper uploads, sessions, timers, events, answers, marking."""

from __future__ import annotations

import logging
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from ..auth import Identity
from ..deps import owned_or_404, require_identity
from exam_engine import (
    ExamConfig,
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

    document_id = uuid.uuid4().hex[:16]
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
    if body.paper_document_id and body.paper_document_id not in _papers(request):
        raise HTTPException(status_code=404, detail={"code": "unknown_paper", "message": "paper not found"})
    session = ExamSession(
        id=uuid.uuid4().hex[:16],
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
    return session.model_dump(mode="json")


@router.get("/sessions/{session_id}")
async def get_session(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
    timer = _timers(request)[session_id]
    status = timer.tick()
    payload = session.model_dump(mode="json")
    payload["timer"] = {
        "remaining_seconds": round(status.remaining_seconds, 1),
        "state": status.state.value,
        "warning_due": status.warning_due,
        "ends_at": status.ends_at.isoformat() if status.ends_at else None,
    }
    return payload


@router.post("/sessions/{session_id}/start")
async def start_session(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
    timer = _timers(request)[session_id]
    try:
        timer.start()
    except ValueError as exc:
        raise HTTPException(status_code=409, detail={"code": "invalid_state", "message": str(exc)})
    status = timer.status()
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
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
    _timers(request)[session_id].tick()
    event = session.log(body.type, detail=body.detail, question_ref=body.question_ref)
    return {"ok": True, "event": event.model_dump(mode="json")}


@router.post("/sessions/{session_id}/answers")
async def save_answer(
    session_id: str,
    body: AnswerIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
    timer = _timers(request)[session_id]
    if session.state in (ExamState.SUBMITTED, ExamState.TIME_EXPIRED, ExamState.DRAFT):
        raise HTTPException(status_code=409, detail={"code": "invalid_state", "message": f"cannot save answers in state {session.state.value}"})
    timer.tick()
    session.answers[body.question_ref] = body.text
    session.log(ExamEventType.ANSWER_SAVED, question_ref=body.question_ref)
    return {"ok": True, "saved": len(session.answers)}


@router.post("/sessions/{session_id}/break/start")
async def start_break(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
    timer = _timers(request)[session_id]
    try:
        remaining = timer.start_break()
    except (TimerExpired, ValueError) as exc:
        raise HTTPException(status_code=409, detail={"code": "break_denied", "message": str(exc)})
    return {"ok": True, "state": session.state.value, "remaining_seconds": round(remaining, 1)}


@router.post("/sessions/{session_id}/break/end")
async def end_break(
    session_id: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    """End the current break. Duration is measured server-side from the clock
    (the client cannot extend its own free time by reporting a short break)."""
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
    timer = _timers(request)[session_id]
    try:
        timer.end_break()
    except ValueError as exc:
        raise HTTPException(status_code=409, detail={"code": "invalid_state", "message": str(exc)})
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
    owned_or_404(_sessions(request), session_id, identity, "exam session")
    _schemes(request)[session_id] = body.schemes
    return {"ok": True, "questions": len(body.schemes)}


@router.post("/sessions/{session_id}/submit")
async def submit_session(
    session_id: str,
    body: SubmitIn,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    session = owned_or_404(_sessions(request), session_id, identity, "exam session")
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

    return {
        "ok": True,
        "state": session.state.value,
        "time_expired": time_expired,
        "submitted_at": session.submitted_at.isoformat() if session.submitted_at else None,
        "answers_saved": len(session.answers),
        "report": report.model_dump(mode="json") if report else None,
        "report_note": None if report else "No mark scheme uploaded — submit the paper for tutor marking.",
    }
