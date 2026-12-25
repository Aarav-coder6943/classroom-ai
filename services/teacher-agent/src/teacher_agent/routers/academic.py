"""Academic API: enrolment, progress, mistakes, revision and syllabus ingestion."""

from __future__ import annotations

import logging
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from ..academic_repo import AcademicRepository
from ..auth import Identity
from ..deps import require_identity
from ..syllabus_repo import SyllabusRepository, public_document
from academic_engine.models import Topic
from academic_engine.subjects import KNOWN_SUBJECTS
from academic_engine.syllabus import extract_syllabus

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/academic", tags=["academic"])

MAX_SYLLABUS_BYTES = 25 * 1024 * 1024


def _repo(request: Request) -> AcademicRepository:
    return request.app.state.academic


def _syllabus(request: Request) -> SyllabusRepository:
    return request.app.state.syllabus


class EnrolRequest(BaseModel):
    subject_code: str


class ResolveMistakeRequest(BaseModel):
    mistake_id: str


class SetTopicsRequest(BaseModel):
    topics: list[Topic] = Field(max_length=500)


def _require_subject(subject_code: str) -> None:
    if subject_code not in KNOWN_SUBJECTS:
        raise HTTPException(
            status_code=404,
            detail={"code": "unknown_subject", "message": "unknown subject code"},
        )


@router.get("/subjects")
async def list_subjects(request: Request, identity: Identity = Depends(require_identity)) -> dict:
    repo = _repo(request)
    enrolled = [s.code for s in repo.enrolled_subjects(identity.sub)]
    return {
        "subjects": [s.model_dump() for s in KNOWN_SUBJECTS.values()],
        "enrolled": enrolled,
        "note": "Topic lists appear only after an official syllabus document is "
        "uploaded — this platform does not invent syllabus specifications.",
    }


@router.post("/enrol")
async def enrol(
    body: EnrolRequest,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    _require_subject(body.subject_code)
    _repo(request).enrol(identity.sub, body.subject_code)
    return {"ok": True, "enrolled": [s.code for s in _repo(request).enrolled_subjects(identity.sub)]}


@router.get("/progress")
async def progress(request: Request, identity: Identity = Depends(require_identity)) -> dict:
    repo = _repo(request)
    enrolled = repo.enrolled_subjects(identity.sub)
    # Topics are attached only from uploaded official syllabus documents, so
    # this is simply every topic the student's subjects actually have.
    topics = [t.model_dump(mode="json") for code in (s.code for s in enrolled) for t in repo.topics(code)]
    return {
        "student_id": identity.sub,
        "subjects": [s.model_dump() for s in enrolled],
        "topics": topics,
        "mastery": [m.model_dump(mode="json") for m in repo.mastery(identity.sub).values()],
        "mistakes": [m.model_dump(mode="json") for m in repo.mistakes(identity.sub)],
        "notes": repo.notes(identity.sub),
        "recommendations": [
            r.model_dump(mode="json") for r in repo.recommendations(identity.sub)
        ],
    }


@router.get("/topics/{subject_code}")
async def list_topics(
    subject_code: str,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    """Syllabus topics currently attached to a subject (possibly none)."""
    _require_subject(subject_code)
    return {
        "subject_code": subject_code,
        "topics": [t.model_dump(mode="json") for t in _repo(request).topics(subject_code)],
    }


@router.post("/mistakes/resolve")
async def resolve_mistake(
    body: ResolveMistakeRequest,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    ok = _repo(request).resolve_mistake(identity.sub, body.mistake_id)
    if not ok:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "mistake not found"})
    return {"ok": True}


# ---------------------------------------------------------------------------
# Syllabus ingestion: upload an official syllabus PDF, review candidates,
# confirm topics. Nothing is saved as a topic until the student confirms.
# ---------------------------------------------------------------------------


@router.post("/syllabus")
async def upload_syllabus(
    request: Request,
    file: UploadFile = File(...),
    subject_code: str = Form(...),
    identity: Identity = Depends(require_identity),
) -> dict:
    _require_subject(subject_code)
    data = await file.read()
    if len(data) > MAX_SYLLABUS_BYTES:
        raise HTTPException(
            status_code=413,
            detail={"code": "too_large", "message": "syllabus document exceeds 25 MB"},
        )
    filename = file.filename or "syllabus.pdf"
    try:
        parsed = extract_syllabus(data, filename, subject_code)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail={"code": "invalid_pdf", "message": str(exc)})

    doc_id = str(uuid.uuid4())
    upload_dir = Path(request.app.state.settings.upload_dir) / "syllabus"
    upload_dir.mkdir(parents=True, exist_ok=True)
    stored_path = upload_dir / f"{doc_id}.pdf"
    stored_path.write_bytes(data)

    repo = _syllabus(request)
    doc = repo.add(
        doc_id=doc_id,
        owner_id=identity.sub,
        subject_code=subject_code,
        storage_path=str(stored_path),
        original_name=parsed.filename,
        page_count=parsed.page_count,
    )
    logger.info(
        "stored syllabus document %s (%s, %d pages, %d candidate topics) for %s",
        doc_id, parsed.filename, parsed.page_count, len(parsed.candidates), identity.sub,
    )
    return {
        "document": public_document(doc),
        "page_count": parsed.page_count,
        "candidates": [
            {
                "number": c.number,
                "name": c.name,
                "id": c.id,
                "parent_id": c.parent_id,
            }
            for c in parsed.candidates
        ],
        "verification_required": True,
        "note": "Candidate topics are heuristic suggestions from the uploaded PDF. "
        "Review, edit and confirm them before they are saved as syllabus topics.",
    }


@router.get("/syllabus")
async def list_syllabus(
    request: Request,
    subject_code: str | None = None,
    identity: Identity = Depends(require_identity),
) -> dict:
    if subject_code is not None:
        _require_subject(subject_code)
    return {"documents": _syllabus(request).documents(identity.sub, subject_code)}


def _parents_first(topics: list[Topic]) -> list[Topic]:
    """Order topics so every parent is saved before its children (FK-safe).

    Preserves the submitted order as closely as possible: a child listed
    before its parent pulls the parent ahead of it. Parent cycles are broken
    by detaching the earlier member.
    """
    by_id = {t.id: t for t in topics}
    ordered: list[Topic] = []
    emitted: set[str] = set()
    visiting: set[str] = set()

    def emit(topic: Topic) -> None:
        if topic.id in emitted or topic.id in visiting:
            return
        visiting.add(topic.id)
        parent = topic.parent_id
        if parent and parent in by_id:
            emit(by_id[parent])
        visiting.discard(topic.id)
        if topic.id not in emitted:
            emitted.add(topic.id)
            ordered.append(topic)

    for topic in topics:
        emit(topic)

    position = {t.id: index for index, t in enumerate(ordered)}
    result: list[Topic] = []
    for index, topic in enumerate(ordered):
        parent = topic.parent_id
        if parent and parent in position and position[parent] > index:
            topic = topic.model_copy(update={"parent_id": None})
        result.append(topic)
    return result


@router.put("/topics/{subject_code}")
async def set_topics(
    subject_code: str,
    body: SetTopicsRequest,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    """Attach confirmed syllabus topics from a document the caller uploaded.

    Domain rule: a topic is only accepted when it carries the id of a syllabus
    document owned by the caller for the same subject. Nothing is invented or
    accepted without provenance.
    """
    _require_subject(subject_code)
    docs = _syllabus(request)
    seen_ids: set[str] = set()
    for topic in body.topics:
        if topic.subject_code != subject_code:
            raise HTTPException(
                status_code=400,
                detail={"code": "subject_mismatch", "message": f"topic {topic.id} belongs to {topic.subject_code}"},
            )
        if not topic.id.strip() or len(topic.id) > 80 or not topic.name.strip() or len(topic.name) > 200:
            raise HTTPException(
                status_code=400,
                detail={"code": "invalid_topic", "message": "each topic needs a short id and a name"},
            )
        if topic.id in seen_ids:
            raise HTTPException(
                status_code=400,
                detail={"code": "duplicate_topic_id", "message": f"topic {topic.id} appears more than once"},
            )
        seen_ids.add(topic.id)
        if not topic.source_document_id:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "missing_source_document",
                    "message": f"topic {topic.id} must come from an uploaded syllabus document",
                },
            )
        doc = docs.get(identity.sub, topic.source_document_id)
        if doc is None:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "unknown_source_document",
                    "message": f"topic {topic.id} references a syllabus document you have not uploaded",
                },
            )
        if doc["subject_code"] != subject_code:
            raise HTTPException(
                status_code=400,
                detail={
                    "code": "document_subject_mismatch",
                    "message": f"document {doc['id']} is for {doc['subject_code']}, not {subject_code}",
                },
            )

    repo = _repo(request)
    existing = {t.id for t in repo.topics(subject_code)}
    normalised: list[Topic] = []
    for topic in body.topics:
        parent_id = topic.parent_id
        if parent_id and parent_id not in seen_ids and parent_id not in existing:
            parent_id = None  # never reference a parent that does not exist
        normalised.append(
            topic.model_copy(update={"name": topic.name.strip(), "parent_id": parent_id})
        )
    ordered = _parents_first(normalised)
    repo.set_topics(subject_code, ordered)

    counts: dict[str, int] = {}
    for topic in ordered:
        if topic.source_document_id:
            counts[topic.source_document_id] = counts.get(topic.source_document_id, 0) + 1
    for doc_id, count in counts.items():
        docs.mark_extracted(identity.sub, doc_id, count)

    return {"ok": True, "count": len(ordered)}
