"""Academic API: enrolment, progress, mistakes and revision recommendations."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..academic_repo import AcademicRepository
from ..auth import Identity
from ..deps import require_identity
from academic_engine.models import Topic
from academic_engine.subjects import KNOWN_SUBJECTS

router = APIRouter(prefix="/api/academic", tags=["academic"])


def _repo(request: Request) -> AcademicRepository:
    return request.app.state.academic


class EnrolRequest(BaseModel):
    subject_code: str


class ResolveMistakeRequest(BaseModel):
    mistake_id: str


class SetTopicsRequest(BaseModel):
    topics: list[Topic] = Field(max_length=500)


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
    if body.subject_code not in KNOWN_SUBJECTS:
        raise HTTPException(status_code=404, detail={"code": "unknown_subject", "message": "unknown subject code"})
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
    if subject_code not in KNOWN_SUBJECTS:
        raise HTTPException(status_code=404, detail={"code": "unknown_subject", "message": "unknown subject code"})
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


@router.put("/topics/{subject_code}")
async def set_topics(
    subject_code: str,
    body: SetTopicsRequest,
    request: Request,
    identity: Identity = Depends(require_identity),
) -> dict:
    """Attach syllabus topics extracted from an uploaded official document.

    Used by the syllabus-ingestion pipeline; the caller is responsible for
    only passing topics derived from the uploaded document.
    """
    if subject_code not in KNOWN_SUBJECTS:
        raise HTTPException(status_code=404, detail={"code": "unknown_subject", "message": "unknown subject code"})
    for topic in body.topics:
        if topic.subject_code != subject_code:
            raise HTTPException(status_code=400, detail={"code": "subject_mismatch", "message": f"topic {topic.id} belongs to {topic.subject_code}"})
    _repo(request).set_topics(subject_code, body.topics)
    return {"ok": True, "count": len(body.topics)}
