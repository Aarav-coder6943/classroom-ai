"""Examination session models and state machine.

Design constraints:
* Exam restrictions are configurable per session, with webcam monitoring
  opt-in only. The engine never claims that gaze or facial movement proves
  cheating — events are recorded as observations, not verdicts.
* The invigilator must not teach during an active examination; the session
  state drives what the teacher agent is allowed to do (see `teacher_agent`).
"""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Optional

from pydantic import BaseModel, Field


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ExamState(str, Enum):
    DRAFT = "draft"
    IN_PROGRESS = "in_progress"
    ON_BREAK = "on_break"
    SUBMITTED = "submitted"
    TIME_EXPIRED = "time_expired"
    ABANDONED = "abandoned"


class ExamRestrictions(BaseModel):
    """Configurable per-exam restrictions."""

    require_fullscreen: bool = True
    webcam_monitoring: bool = False  # opt-in, transparent; no video retained by default
    allow_copy_paste: bool = False
    allow_breaks: bool = False
    break_limit_seconds: int = 300
    warn_before_end_seconds: int = 300


class ExamConfig(BaseModel):
    title: str
    subject_code: str
    duration_seconds: int = Field(ge=60)
    restrictions: ExamRestrictions = Field(default_factory=ExamRestrictions)
    paper_document_id: Optional[str] = None


class ExamEventType(str, Enum):
    SESSION_STARTED = "session_started"
    QUESTION_FOCUS = "question_focus"
    ANSWER_SAVED = "answer_saved"
    FULLSCREEN_ENTER = "fullscreen_enter"
    FULLSCREEN_EXIT = "fullscreen_exit"
    TAB_BLUR = "tab_blur"
    WEBCAM_PRESENCE = "webcam_presence"
    BREAK_STARTED = "break_started"
    BREAK_ENDED = "break_ended"
    WARNING = "warning"
    SUBMITTED = "submitted"
    TIME_EXPIRED = "time_expired"


class ExamEvent(BaseModel):
    type: ExamEventType
    at: datetime = Field(default_factory=utcnow)
    detail: str = ""
    question_ref: Optional[str] = None


class Question(BaseModel):
    ref: str  # e.g. "1", "3(b)"
    marks: int = 0
    text: str = ""


class ExamSession(BaseModel):
    id: str
    student_id: str
    config: ExamConfig
    state: ExamState = ExamState.DRAFT
    started_at: Optional[datetime] = None
    ends_at: Optional[datetime] = None
    submitted_at: Optional[datetime] = None
    events: list[ExamEvent] = Field(default_factory=list)
    questions: list[Question] = Field(default_factory=list)
    answers: dict[str, str] = Field(default_factory=dict)  # question ref -> answer text
    break_seconds_used: int = 0

    def log(self, type_: ExamEventType, detail: str = "", question_ref: str | None = None) -> ExamEvent:
        event = ExamEvent(type=type_, detail=detail, question_ref=question_ref)
        self.events.append(event)
        return event


class Submission(BaseModel):
    session_id: str
    answers: dict[str, str] = Field(default_factory=dict)  # question ref -> answer text
    submitted_at: datetime = Field(default_factory=utcnow)


class MarkSchemePoint(BaseModel):
    """One mark-awarding point. Matching is deliberately explicit — no guessing."""

    id: str
    kind: str = "text"  # "text" | "regex" | "numeric"
    value: str
    tolerance: float = 0.0  # for numeric
    marks: float = 1.0


class MarkScheme(BaseModel):
    question_ref: str
    points: list[MarkSchemePoint] = Field(default_factory=list)


class MarkResult(BaseModel):
    question_ref: str
    marks_awarded: float
    marks_available: float
    matched_point_ids: list[str] = Field(default_factory=list)
    feedback: str = ""


class ExamReport(BaseModel):
    session_id: str
    total_awarded: float
    total_available: float
    results: list[MarkResult] = Field(default_factory=list)
    mistake_summaries: list[str] = Field(default_factory=list)
