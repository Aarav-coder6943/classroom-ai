"""Conversation and academic session state.

Holds everything the teacher remembers for one classroom session: dialogue
turns, lesson notes, focus, mistakes and mastery. `ConversationStore` is the
persistence boundary — the in-memory implementation backs keyless local
runs; when a `SupabaseDB` is configured, session rows, messages and academic
records are written through to Postgres so memory survives restarts and
follows the student across devices (Milestone 5).
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Optional

from academic_engine.mastery import apply_attempt
from academic_engine.models import AttemptOutcome, MasteryRecord, Mistake

from .academic_repo import AcademicRepository
from .db import SupabaseDB, is_uuid
from .protocol import Personality, RoomMode, SessionContext
from .providers.base import Turn

MAX_HISTORY_TURNS = 60
PRIOR_LESSON_TURNS = 6  # how much of the previous lesson to remember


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
    db: Optional[SupabaseDB] = field(default=None, repr=False, compare=False)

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

    def append_turn(self, turn: Turn) -> None:
        """Record a dialogue turn and persist it to the lesson transcript.

        Only spoken/written content goes to `lesson_messages` — tool results
        and empty turns stay memory-only, exactly as `text_history()` shows
        them to a reconnecting client.
        """
        self.turns.append(turn)
        if (
            self.db is not None
            and turn.text
            and turn.role in ("user", "assistant")
            and is_uuid(self.student_id)
            and is_uuid(self.session_id)
        ):
            self.db.insert(
                "lesson_messages",
                {"session_id": self.session_id, "role": turn.role, "content": turn.text},
            )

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
            id=str(uuid.uuid4()),  # uuid: mistakes rows live in Postgres too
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
    def __init__(
        self,
        academic: AcademicRepository | None = None,
        db: SupabaseDB | None = None,
    ) -> None:
        self.academic = academic
        self.db = db
        self._sessions: dict[str, SessionState] = {}

    def create(
        self,
        student_id: str,
        mode: RoomMode,
        personality: Personality,
        subject_code: Optional[str] = None,
        topic_id: Optional[str] = None,
    ) -> SessionState:
        # A real UUID doubles as `lesson_sessions.id` when persistence is on.
        session_id = str(uuid.uuid4())
        state = SessionState(
            session_id=session_id,
            student_id=student_id,
            mode=mode,
            personality=personality,
            subject_code=subject_code,
            topic_id=topic_id,
            academic=self.academic,
            db=self.db,
        )
        if mode is RoomMode.STUDY:
            self._remember_prior_lesson(state)
        if subject_code and self.academic is not None:
            self.academic.enrol(student_id, subject_code)
        self._open_lesson_row(state)
        self._sessions[state.session_id] = state
        return state

    def _remember_prior_lesson(self, state: SessionState) -> None:
        """Seed the teacher's context with the tail of the student's last
        study lesson, so she genuinely remembers across sessions (Milestone 5).
        Skipped for the keyless dev identity, which owns no database rows."""
        if self.db is None or not is_uuid(state.student_id):
            return
        params: dict[str, str] = {
            "student_id": f"eq.{state.student_id}",
            "mode": "eq.study",
            "select": "id,subject_code",
            "order": "started_at.desc",
            "limit": "1",
        }
        if state.subject_code:
            filtered = dict(params)
            filtered["subject_code"] = f"eq.{state.subject_code}"
            rows = self.db.select("lesson_sessions", filtered) or []
            if not rows:
                rows = self.db.select("lesson_sessions", params) or []
        else:
            rows = self.db.select("lesson_sessions", params) or []
        if not rows:
            return
        messages = self.db.select(
            "lesson_messages",
            {
                "session_id": f"eq.{rows[0]['id']}",
                "select": "role,content",
                "order": "created_at.desc",
                "limit": str(PRIOR_LESSON_TURNS),
            },
        )
        if not messages:
            return
        for row in reversed(messages):
            if row.get("role") in ("user", "assistant") and row.get("content"):
                state.turns.append(Turn(role=row["role"], text=row["content"]))

    def _open_lesson_row(self, state: SessionState) -> None:
        """Insert the `lesson_sessions` row for a new lesson (best effort)."""
        if self.db is None or not is_uuid(state.student_id):
            return
        topic_fk: Optional[str] = None
        if state.topic_id and state.subject_code and self.academic is not None:
            known = {t.id for t in self.academic.topics(state.subject_code)}
            if state.topic_id in known:
                topic_fk = state.topic_id  # FK: only real syllabus topics
        self.db.insert(
            "lesson_sessions",
            {
                "id": state.session_id,
                "student_id": state.student_id,
                "mode": state.mode.value,
                "personality": state.personality.value,
                "subject_code": state.subject_code,
                "topic_id": topic_fk,
                "started_at": state.created_at.isoformat(),
            },
        )

    def get(self, session_id: str) -> Optional[SessionState]:
        return self._sessions.get(session_id)

    def by_student(self, student_id: str) -> list[SessionState]:
        return [s for s in self._sessions.values() if s.student_id == student_id]

    def drop(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)
