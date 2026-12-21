"""Conversation and academic session state.

Holds everything the teacher remembers for one classroom session: dialogue
turns, lesson notes, focus, mistakes and mastery. `ConversationStore` is the
persistence boundary — the in-memory implementation below backs Milestone 1-2;
a Supabase-backed implementation slots in behind the same interface for
cross-session memory (Milestone 5) without touching the agent.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

from academic_engine.mastery import apply_attempt
from academic_engine.models import AttemptOutcome, MasteryRecord, Mistake

from .academic_repo import AcademicRepository
from .protocol import Personality, RoomMode, SessionContext
from .providers.base import Turn

MAX_HISTORY_TURNS = 60


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class SessionState:
    session_id: str
    student_id: str
    mode: RoomMode
    personality: Personality
    subject_code: Optional[str] = None
    topic_id: Optional[str] = None
    topic_name: Optional[str] = None
    turns: list[Turn] = field(default_factory=list)
    lesson_notes: list[str] = field(default_factory=list)
    mistakes: list[Mistake] = field(default_factory=list)
    mastery: dict[str, MasteryRecord] = field(default_factory=dict)
    created_at: datetime = field(default_factory=_utcnow)
    academic: Optional[AcademicRepository] = field(default=None, repr=False, compare=False)

    @property
    def weak_topics(self) -> list[str]:
        merged: dict[str, float] = {m.topic_id: m.score for m in self.mastery.values()}
        if self.academic is not None:
            for tid, rec in self.academic.mastery(self.student_id).items():
                merged[tid] = rec.score
        return [tid for tid, score in merged.items() if score < 0.4]

    def context(self, provider_configured: bool) -> SessionContext:
        return SessionContext(
            subject_code=self.subject_code,
            topic_id=self.topic_id,
            topic_name=self.topic_name,
            weak_topics=self.weak_topics,
            provider_configured=provider_configured,
        )

    def text_history(self) -> list[dict[str, str]]:
        """Text-only view of the conversation for reconnecting clients."""
        out: list[dict[str, str]] = []
        for turn in self.turns:
            if turn.text and turn.role in ("user", "assistant"):
                out.append({"role": turn.role, "text": turn.text})
        return out

    def trim(self) -> None:
        if len(self.turns) <= MAX_HISTORY_TURNS:
            return
        self.turns = self.turns[-MAX_HISTORY_TURNS:]

    # -- academic memory ------------------------------------------------
    def add_note(self, note: str) -> None:
        stamp = _utcnow().strftime("%Y-%m-%d")
        entry = f"[{stamp}] {note}"
        if entry in self.lesson_notes:
            return
        self.lesson_notes.append(entry)
        if self.academic is not None:
            self.academic.add_note(self.student_id, entry)

    def focus(self, subject_code: Optional[str], topic_id: Optional[str], topic_name: Optional[str]) -> None:
        if subject_code:
            self.subject_code = subject_code
        if topic_id:
            self.topic_id = topic_id
        if topic_name:
            self.topic_name = topic_name
        label = topic_name or topic_id
        if label:
            self.add_note(f"Lesson moved to: {label}")

    def record_mistake(
        self,
        summary: str,
        topic_id: Optional[str] = None,
        diagnosis: Optional[str] = None,
        subject_code: Optional[str] = None,
    ) -> Mistake:
        subject = subject_code or self.subject_code or ""
        mistake = Mistake(
            id=uuid.uuid4().hex[:12],
            student_id=self.student_id,
            subject_code=subject,
            topic_id=topic_id,
            source="lesson",
            summary=summary,
            diagnosis=diagnosis,
        )
        self.mistakes.append(mistake)
        if self.academic is not None:
            self.academic.add_mistake(mistake)
        self.add_note(f"Mistake: {summary}" + (f" — {diagnosis}" if diagnosis else ""))
        return mistake

    def record_attempt(self, outcome: str, topic_id: Optional[str] = None) -> Optional[MasteryRecord]:
        """Update mastery when the outcome can be tied to a known topic id."""
        if not topic_id:
            return None  # never fabricate syllabus topics from free text
        if self.academic is not None:
            return self.academic.record_attempt(self.student_id, topic_id, outcome)
        record = self.mastery.get(topic_id)
        if record is None:
            record = MasteryRecord(student_id=self.student_id, topic_id=topic_id)
            self.mastery[topic_id] = record
        try:
            attempt = AttemptOutcome(outcome)
        except ValueError:
            attempt = AttemptOutcome.PARTIAL
        return apply_attempt(record, attempt)


class ConversationStore:
    def __init__(self, academic: AcademicRepository | None = None) -> None:
        self.academic = academic
        self._sessions: dict[str, SessionState] = {}

    def create(
        self,
        student_id: str,
        mode: RoomMode,
        personality: Personality,
        subject_code: Optional[str] = None,
        topic_id: Optional[str] = None,
    ) -> SessionState:
        state = SessionState(
            session_id=uuid.uuid4().hex[:16],
            student_id=student_id,
            mode=mode,
            personality=personality,
            subject_code=subject_code,
            topic_id=topic_id,
            academic=self.academic,
        )
        if subject_code and self.academic is not None:
            self.academic.enrol(student_id, subject_code)
        self._sessions[state.session_id] = state
        return state

    def get(self, session_id: str) -> Optional[SessionState]:
        return self._sessions.get(session_id)

    def by_student(self, student_id: str) -> list[SessionState]:
        return [s for s in self._sessions.values() if s.student_id == student_id]

    def drop(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)
