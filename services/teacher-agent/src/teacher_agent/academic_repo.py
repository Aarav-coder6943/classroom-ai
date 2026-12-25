"""Cross-session academic repository.

Aggregates mistakes, mastery and lesson notes per student across classroom
sessions. Two implementations share this interface:

* **in-memory** (default, `db=None`) — zero-infrastructure local runs and
  tests; state lives only for the process lifetime.
* **persistent** (`db=SupabaseDB(...)`) — rows are hydrated from Postgres on
  first access per student/subject and written through on every mutation, so
  progress, mistakes and notes survive restarts and follow the student
  across devices. A database failure never breaks a lesson: writes are
  logged, memory still updates, and reads retry on the next access.

Domain rule preserved here: topics only exist in the database when they
came from an uploaded official syllabus document, so mastery rows are only
written for topics that actually exist in `topics`.
"""

from __future__ import annotations

import logging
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

from .db import SupabaseDB, is_uuid

logger = logging.getLogger(__name__)


def _ts(value: str | None) -> datetime | None:
    """Parse a PostgREST timestamptz string (tolerates 'Z')."""
    if not value:
        return None
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None


class AcademicRepository:
    def __init__(self, db: SupabaseDB | None = None) -> None:
        self._db = db
        self._mistakes: dict[str, list[Mistake]] = {}
        self._mastery: dict[str, dict[str, MasteryRecord]] = {}
        self._topics: dict[str, list[Topic]] = {}  # syllabus topics by subject
        self._notes: dict[str, list[str]] = {}
        self._enrolled: dict[str, list[str]] = {}  # student -> subject codes
        self._hydrated_students: set[str] = set()
        self._hydrated_subjects: set[str] = set()
        self._known_topic_ids: Optional[set[str]] = None  # None = not loaded

    @property
    def persistent(self) -> bool:
        return self._db is not None

    # -- hydration (persistent mode only) ------------------------------
    def _ensure_student(self, student_id: str) -> None:
        """Load a student's rows from the database once, before first use."""
        if (
            self._db is None
            or student_id in self._hydrated_students
            or not is_uuid(student_id)  # dev-bypass identity: memory only
        ):
            return
        db = self._db
        enrol_rows = db.select(
            "student_enrolments",
            {"student_id": f"eq.{student_id}", "select": "subject_code"},
        )
        mistake_rows = db.select(
            "mistakes",
            {"student_id": f"eq.{student_id}", "select": "*", "order": "occurred_at.asc"},
        )
        mastery_rows = db.select(
            "topic_mastery", {"student_id": f"eq.{student_id}", "select": "*"}
        )
        note_rows = db.select(
            "lesson_notes",
            {"student_id": f"eq.{student_id}", "select": "note", "order": "created_at.asc"},
        )
        if any(r is None for r in (enrol_rows, mistake_rows, mastery_rows, note_rows)):
            return  # transient failure — retried on the next access
        self._hydrated_students.add(student_id)

        enrolled = self._enrolled.setdefault(student_id, [])
        for row in enrol_rows or []:
            code = row.get("subject_code")
            if code and code not in enrolled:
                enrolled.append(code)

        mistakes = self._mistakes.setdefault(student_id, [])
        seen = {m.id for m in mistakes}
        for row in mistake_rows or []:
            if row.get("id") in seen:
                continue
            mistakes.append(
                Mistake(
                    id=row["id"],
                    student_id=student_id,
                    subject_code=row.get("subject_code") or "",
                    topic_id=row.get("topic_id"),
                    source=row.get("source") or "lesson",
                    source_id=row.get("source_id"),
                    question_ref=row.get("question_ref"),
                    summary=row.get("summary") or "",
                    diagnosis=row.get("diagnosis"),
                    occurred_at=_ts(row.get("occurred_at")) or datetime.now(timezone.utc),
                    resolved=bool(row.get("resolved")),
                )
            )

        per_student = self._mastery.setdefault(student_id, {})
        for row in mastery_rows or []:
            topic_id = row.get("topic_id")
            if not topic_id or topic_id in per_student:
                continue
            per_student[topic_id] = MasteryRecord(
                student_id=student_id,
                topic_id=topic_id,
                score=float(row.get("score") or 0.0),
                attempts=int(row.get("attempts") or 0),
                correct_streak=int(row.get("correct_streak") or 0),
                last_practised_at=_ts(row.get("last_practised_at")),
                updated_at=_ts(row.get("updated_at")) or datetime.now(timezone.utc),
            )

        notes = self._notes.setdefault(student_id, [])
        for row in note_rows or []:
            note = row.get("note")
            if note and note not in notes:
                notes.append(note)

    def _ensure_subject(self, subject_code: str) -> None:
        """Load a subject's syllabus topics from the database once."""
        if (
            self._db is None
            or subject_code in self._hydrated_subjects
            or subject_code not in KNOWN_SUBJECTS
        ):
            return
        rows = self._db.select(
            "topics",
            {"subject_code": f"eq.{subject_code}", "select": "*", "order": "id.asc"},
        )
        if rows is None:
            return  # transient failure — retried on the next access
        self._hydrated_subjects.add(subject_code)
        topics = [
            Topic(
                id=row["id"],
                subject_code=subject_code,
                name=row.get("name") or row["id"],
                parent_id=row.get("parent_id"),
                source_document_id=row.get("source_document_id"),
            )
            for row in rows
        ]
        # merge with anything already set this process (set_topics ran first)
        existing = {t.id: t for t in self._topics.get(subject_code, [])}
        for topic in topics:
            existing.setdefault(topic.id, topic)
        self._topics[subject_code] = list(existing.values())
        if self._known_topic_ids is not None:
            self._known_topic_ids.update(existing)

    def _topic_index(self) -> set[str]:
        """Ids of every syllabus topic in the database (loaded once).

        An empty set means "unknown" (no syllabus uploaded, or the query
        failed) — either way we must not write mastery for invented topics.
        """
        if self._db is None:
            return set()
        if self._known_topic_ids is None:
            rows = self._db.select("topics", {"select": "id"})
            if rows is None:
                return set()  # failure: do not cache
            self._known_topic_ids = {r["id"] for r in rows if r.get("id")}
        return self._known_topic_ids

    def _persistable(self, student_id: str) -> bool:
        return self._db is not None and is_uuid(student_id)

    # -- enrolment ------------------------------------------------------
    def enrol(self, student_id: str, subject_code: str) -> None:
        self._ensure_student(student_id)
        if subject_code not in KNOWN_SUBJECTS:
            return
        subjects = self._enrolled.setdefault(student_id, [])
        if subject_code in subjects:
            return
        subjects.append(subject_code)
        if self._persistable(student_id):
            self._db.insert(
                "student_enrolments",
                {"student_id": student_id, "subject_code": subject_code},
            )

    def enrolled_subjects(self, student_id: str) -> list[SubjectSpec]:
        self._ensure_student(student_id)
        return [KNOWN_SUBJECTS[c] for c in self._enrolled.get(student_id, []) if c in KNOWN_SUBJECTS]

    # -- syllabus topics (uploaded documents populate this) -------------
    def set_topics(self, subject_code: str, topics: list[Topic]) -> None:
        self._topics[subject_code] = list(topics)
        self._hydrated_subjects.add(subject_code)
        if self._known_topic_ids is not None:
            self._known_topic_ids.update(t.id for t in topics)
        if self._db is None:
            return
        for topic in topics:
            self._db.upsert(
                "topics",
                {
                    "id": topic.id,
                    "subject_code": topic.subject_code,
                    "name": topic.name,
                    "parent_id": topic.parent_id,
                    "source_document_id": topic.source_document_id,
                },
                on_conflict="id",
            )

    def topics(self, subject_code: str) -> list[Topic]:
        self._ensure_subject(subject_code)
        return list(self._topics.get(subject_code, []))

    def resolve_topic(self, name: str, subject_code: Optional[str] = None) -> Optional[Topic]:
        needle = name.strip().lower()
        codes = [subject_code] if subject_code else list(KNOWN_SUBJECTS)
        for code in codes:
            for topic in self.topics(code):
                if topic.name.lower() == needle:
                    return topic
        return None

    # -- mistakes -------------------------------------------------------
    def add_mistake(self, mistake: Mistake) -> None:
        self._ensure_student(mistake.student_id)
        mistakes = self._mistakes.setdefault(mistake.student_id, [])
        if any(m.id == mistake.id for m in mistakes):
            return
        mistakes.append(mistake)
        if not self._persistable(mistake.student_id) or not is_uuid(mistake.id):
            return
        topic_id = mistake.topic_id
        if topic_id and topic_id not in self._topic_index():
            topic_id = None  # never persist a topic that no document created
        self._db.insert(
            "mistakes",
            {
                "id": mistake.id,
                "student_id": mistake.student_id,
                "subject_code": mistake.subject_code or None,
                "topic_id": topic_id,
                "source": mistake.source,
                "source_id": mistake.source_id,
                "question_ref": mistake.question_ref,
                "summary": mistake.summary,
                "diagnosis": mistake.diagnosis,
                "occurred_at": mistake.occurred_at.isoformat(),
                "resolved": mistake.resolved,
            },
        )

    def mistakes(self, student_id: str) -> list[Mistake]:
        self._ensure_student(student_id)
        return list(self._mistakes.get(student_id, []))

    def resolve_mistake(self, student_id: str, mistake_id: str) -> bool:
        self._ensure_student(student_id)
        for m in self._mistakes.get(student_id, []):
            if m.id == mistake_id:
                if m.resolved:
                    return True
                m.resolved = True
                if self._persistable(student_id):
                    self._db.update(
                        "mistakes",
                        {"id": f"eq.{mistake_id}", "student_id": f"eq.{student_id}"},
                        {"resolved": True},
                    )
                return True
        return False

    # -- mastery --------------------------------------------------------
    def mastery(self, student_id: str) -> dict[str, MasteryRecord]:
        self._ensure_student(student_id)
        return dict(self._mastery.get(student_id, {}))

    def record_attempt(
        self,
        student_id: str,
        topic_id: str,
        outcome: str,
        when: datetime | None = None,
    ) -> MasteryRecord:
        self._ensure_student(student_id)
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
        result = apply_attempt(record, attempt, when)
        if self._persistable(student_id) and topic_id in self._topic_index():
            self._db.upsert(
                "topic_mastery",
                {
                    "student_id": student_id,
                    "topic_id": topic_id,
                    "score": result.score,
                    "attempts": result.attempts,
                    "correct_streak": result.correct_streak,
                    "last_practised_at": (
                        result.last_practised_at.isoformat()
                        if result.last_practised_at
                        else None
                    ),
                    "updated_at": result.updated_at.isoformat(),
                },
                on_conflict="student_id,topic_id",
            )
        return result

    # -- notes ----------------------------------------------------------
    def add_note(self, student_id: str, note: str) -> None:
        self._ensure_student(student_id)
        notes = self._notes.setdefault(student_id, [])
        if note in notes:
            return
        notes.append(note)
        if self._persistable(student_id):
            self._db.insert("lesson_notes", {"student_id": student_id, "note": note})

    def notes(self, student_id: str) -> list[str]:
        self._ensure_student(student_id)
        return list(self._notes.get(student_id, []))

    # -- reporting ------------------------------------------------------
    def weak_topics(self, student_id: str) -> list[str]:
        return [tid for tid, rec in self.mastery(student_id).items() if rec.score < 0.4]

    def recommendations(self, student_id: str, limit: int = 5) -> list[RevisionRecommendation]:
        codes = [s.code for s in self.enrolled_subjects(student_id)]
        topics = [t for code in codes for t in self.topics(code)]
        if not topics:
            return []
        return build_recommendations(
            topics,
            list(self.mastery(student_id).values()),
            self.mistakes(student_id),
            limit=limit,
        )
