"""Core academic data models.

All models are plain Pydantic types so they can be persisted (PostgreSQL via
Supabase), serialised over the API and unit-tested without any database.
"""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Board(str, Enum):
    CAMBRIDGE = "cambridge_igcse"


class SubjectSpec(BaseModel):
    """An examination board subject, e.g. Cambridge IGCSE 0620 Chemistry.

    Only board-published identifiers (code/title) are stored here. Topic lists
    are attached separately once an official syllabus document is uploaded.
    """

    board: Board = Board.CAMBRIDGE
    code: str
    title: str
    description: str = ""


class Topic(BaseModel):
    """A syllabus topic. Created from an uploaded official syllabus document."""

    id: str
    subject_code: str
    name: str
    parent_id: Optional[str] = None
    source_document_id: Optional[str] = None


class AttemptOutcome(str, Enum):
    CORRECT = "correct"
    PARTIAL = "partial"
    INCORRECT = "incorrect"


class MasteryRecord(BaseModel):
    """Mastery of one topic for one student.

    `score` in [0, 1]. 0 = never demonstrated, 1 = consistently demonstrated.
    """

    student_id: str
    topic_id: str
    score: float = 0.0
    attempts: int = 0
    correct_streak: int = 0
    last_practised_at: Optional[datetime] = None
    updated_at: datetime = Field(default_factory=utcnow)

    def model_post_init(self, __context: object) -> None:
        self.score = min(1.0, max(0.0, self.score))


class Mistake(BaseModel):
    """A recorded academic error, used for diagnosis and revision planning."""

    id: str
    student_id: str
    subject_code: str
    topic_id: Optional[str] = None
    source: str  # "lesson" | "exam" | "quiz"
    source_id: Optional[str] = None
    question_ref: Optional[str] = None
    summary: str
    diagnosis: Optional[str] = None  # e.g. "sign error", "misread the graph axis"
    occurred_at: datetime = Field(default_factory=utcnow)
    resolved: bool = False


class StudentProgress(BaseModel):
    student_id: str
    subjects: list[SubjectSpec] = Field(default_factory=list)
    mastery: list[MasteryRecord] = Field(default_factory=list)
    mistakes: list[Mistake] = Field(default_factory=list)
    completed_lessons: int = 0
    exam_results: list[dict] = Field(default_factory=list)


class RevisionRecommendation(BaseModel):
    topic_id: str
    subject_code: str
    topic_name: str
    priority: float
    reason: str
