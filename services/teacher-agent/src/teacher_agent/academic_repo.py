"""Cross-session academic repository.

Aggregates mistakes, mastery and lesson notes per student across classroom
sessions. The in-memory implementation makes Milestone 1-2 runnable with zero
infrastructure; a Supabase-backed implementation (Milestone 5) will implement
the same methods so the agent and routers do not change.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional

from academic_engine.mastery import apply_attempt, build_recommendations
from academic_engine.models import (
    AttemptOutcome,
    MasteryRecord,
    Mistake,
    RevisionRecommendation,
    SubjectSpec,
    Topic,
)
from academic_engine.subjects import KNOWN_SUBJECTS


class AcademicRepository:
    def __init__(self) -> None:
        self._mistakes: dict[str, list[Mistake]] = {}
        self._mastery: dict[str, dict[str, MasteryRecord]] = {}
        self._topics: dict[str, list[Topic]] = {}  # syllabus topics by subject
        self._notes: dict[str, list[str]] = {}
        self._enrolled: dict[str, list[str]] = {}  # student -> subject codes

    # -- enrolment ------------------------------------------------------
    def enrol(self, student_id: str, subject_code: str) -> None:
        subjects = self._enrolled.setdefault(student_id, [])
        if subject_code in KNOWN_SUBJECTS and subject_code not in subjects:
            subjects.append(subject_code)

    def enrolled_subjects(self, student_id: str) -> list[SubjectSpec]:
        return [KNOWN_SUBJECTS[c] for c in self._enrolled.get(student_id, []) if c in KNOWN_SUBJECTS]

    # -- syllabus topics (uploaded documents populate this) -------------
    def set_topics(self, subject_code: str, topics: list[Topic]) -> None:
        self._topics[subject_code] = topics

    def topics(self, subject_code: str) -> list[Topic]:
        return list(self._topics.get(subject_code, []))

    def resolve_topic(self, name: str, subject_code: Optional[str] = None) -> Optional[Topic]:
        needle = name.strip().lower()
        for code, topics in self._topics.items():
            if subject_code and code != subject_code:
                continue
            for topic in topics:
                if topic.name.lower() == needle:
                    return topic
        return None

    # -- mistakes -------------------------------------------------------
    def add_mistake(self, mistake: Mistake) -> None:
        self._mistakes.setdefault(mistake.student_id, []).append(mistake)

    def mistakes(self, student_id: str) -> list[Mistake]:
        return list(self._mistakes.get(student_id, []))

    def resolve_mistake(self, student_id: str, mistake_id: str) -> bool:
        for m in self._mistakes.get(student_id, []):
            if m.id == mistake_id:
                m.resolved = True
                return True
        return False

    # -- mastery --------------------------------------------------------
    def mastery(self, student_id: str) -> dict[str, MasteryRecord]:
        return dict(self._mastery.get(student_id, {}))

    def record_attempt(
        self,
        student_id: str,
        topic_id: str,
        outcome: str,
        when: datetime | None = None,
    ) -> MasteryRecord:
        when = when or datetime.now(timezone.utc)
        per_student = self._mastery.setdefault(student_id, {})
        record = per_student.get(topic_id)
        if record is None:
            record = MasteryRecord(student_id=student_id, topic_id=topic_id)
            per_student[topic_id] = record
        try:
            attempt = AttemptOutcome(outcome)
        except ValueError:
            attempt = AttemptOutcome.PARTIAL
        return apply_attempt(record, attempt, when)

    # -- notes ----------------------------------------------------------
    def add_note(self, student_id: str, note: str) -> None:
        notes = self._notes.setdefault(student_id, [])
        if note not in notes:
            notes.append(note)

    def notes(self, student_id: str) -> list[str]:
        return list(self._notes.get(student_id, []))

    # -- reporting ------------------------------------------------------
    def weak_topics(self, student_id: str) -> list[str]:
        return [tid for tid, rec in self.mastery(student_id).items() if rec.score < 0.4]

    def recommendations(self, student_id: str, limit: int = 5) -> list[RevisionRecommendation]:
        topics = [t for code in self._enrolled.get(student_id, []) for t in self.topics(code)]
        if not topics:
            return []
        return build_recommendations(
            topics,
            list(self.mastery(student_id).values()),
            self.mistakes(student_id),
            limit=limit,
        )
