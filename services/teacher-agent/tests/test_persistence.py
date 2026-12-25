"""Persistence layer tests: hydration, write-through and outage safety.

A `FakeDB` stands in for PostgREST so these tests exercise the exact code
paths the live database uses (filters, upsert conflict keys, failure modes)
without any network access.
"""

from __future__ import annotations

import uuid

from academic_engine.models import Mistake, Topic
from teacher_agent.academic_repo import AcademicRepository
from teacher_agent.db import is_uuid
from teacher_agent.memory import ConversationStore
from teacher_agent.protocol import Personality, RoomMode
from teacher_agent.providers.base import Turn

STUDENT_A = "11111111-1111-4111-8111-111111111111"
STUDENT_B = "22222222-2222-4222-8222-222222222222"
PRIOR_SESSION = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


class FakeDB:
    """In-memory stand-in for `SupabaseDB` with the same call contract."""

    def __init__(self, rows: dict[str, list[dict]] | None = None) -> None:
        self.rows: dict[str, list[dict]] = {k: list(v) for k, v in (rows or {}).items()}
        self.calls: list[tuple] = []
        self.fail = False  # simulate a database outage

    def insert(self, table: str, row: dict) -> bool:
        self.calls.append(("insert", table, row))
        if self.fail:
            return False
        self.rows.setdefault(table, []).append(row)
        return True

    def insert_many(self, table: str, rows: list[dict]) -> bool:
        self.calls.append(("insert_many", table, rows))
        if self.fail:
            return False
        self.rows.setdefault(table, []).extend(rows)
        return True

    def upsert(self, table: str, row: dict, on_conflict: str) -> bool:
        self.calls.append(("upsert", table, row, on_conflict))
        if self.fail:
            return False
        store = self.rows.setdefault(table, [])
        if on_conflict:
            keys = on_conflict.split(",")
            store[:] = [r for r in store if not all(r.get(k) == row.get(k) for k in keys)]
        store.append(row)
        return True

    def update(self, table: str, match: dict, body: dict) -> bool:
        self.calls.append(("update", table, match, body))
        if self.fail:
            return False
        for row in self.rows.get(table, []):
            if all(str(row.get(k)) == v[3:] for k, v in match.items() if v.startswith("eq.")):
                row.update(body)
        return True

    def select(self, table: str, params: dict) -> list[dict] | None:
        self.calls.append(("select", table, params))
        if self.fail:
            return None
        out = list(self.rows.get(table, []))
        for key, value in params.items():
            if key in ("select", "order", "limit"):
                continue
            if isinstance(value, str) and value.startswith("eq."):
                needle = value[3:]
                out = [r for r in out if str(r.get(key)) == needle]
        if str(params.get("order", "")).endswith(".desc"):
            out = list(reversed(out))
        if "limit" in params:
            out = out[: int(params["limit"])]
        return out

    def calls_to(self, table: str) -> list[tuple]:
        return [c for c in self.calls if c[1] == table]


# -- is_uuid -------------------------------------------------------------


def test_is_uuid_accepts_real_ids_only() -> None:
    assert is_uuid(str(uuid.uuid4()))
    assert not is_uuid("dev-student")
    assert not is_uuid("")
    assert not is_uuid(None)
    assert not is_uuid("not-a-uuid")


# -- AcademicRepository: hydration ---------------------------------------


def test_student_rows_are_hydrated_once() -> None:
    mistake_id = str(uuid.uuid4())
    db = FakeDB(
        {
            "student_enrolments": [{"student_id": STUDENT_A, "subject_code": "0620"}],
            "mistakes": [
                {
                    "id": mistake_id,
                    "student_id": STUDENT_A,
                    "subject_code": "0620",
                    "topic_id": None,
                    "source": "lesson",
                    "summary": "sign error on rearranging",
                    "diagnosis": "moved the minus",
                    "occurred_at": "2026-12-01T10:00:00+00:00",
                    "resolved": False,
                }
            ],
            "topic_mastery": [
                {
                    "student_id": STUDENT_A,
                    "topic_id": "0620-01",
                    "score": 0.7,
                    "attempts": 4,
                    "correct_streak": 2,
                    "last_practised_at": "2026-12-01T10:00:00+00:00",
                    "updated_at": "2026-12-01T10:00:00+00:00",
                }
            ],
            "lesson_notes": [{"student_id": STUDENT_A, "note": "[2026-12-01] revisit moles"}],
        }
    )
    repo = AcademicRepository(db=db)

    assert [s.code for s in repo.enrolled_subjects(STUDENT_A)] == ["0620"]
    mistakes = repo.mistakes(STUDENT_A)
    assert len(mistakes) == 1
    assert mistakes[0].summary == "sign error on rearranging"
    assert mistakes[0].diagnosis == "moved the minus"
    assert repo.mastery(STUDENT_A)["0620-01"].score == 0.7
    assert repo.notes(STUDENT_A) == ["[2026-12-01] revisit moles"]

    # second access must not re-query (hydrated once)
    repo.mistakes(STUDENT_A)
    repo.notes(STUDENT_A)
    assert len(db.calls_to("mistakes")) == 1
    assert len(db.calls_to("lesson_notes")) == 1


def test_topics_hydrate_from_documents_table() -> None:
    db = FakeDB(
        {
            "topics": [
                {"id": "0620-01", "subject_code": "0620", "name": "Moles"},
                {"id": "0620-02", "subject_code": "0620", "name": "Electrolysis"},
            ]
        }
    )
    repo = AcademicRepository(db=db)
    names = [t.name for t in repo.topics("0620")]
    assert names == ["Moles", "Electrolysis"]
    assert repo.resolve_topic("moles", "0620").id == "0620-01"
    # hydration happened once
    assert len(db.calls_to("topics")) == 1


# -- AcademicRepository: write-through -----------------------------------


def test_writes_reach_the_database() -> None:
    db = FakeDB()
    repo = AcademicRepository(db=db)

    repo.enrol(STUDENT_A, "0620")
    repo.add_note(STUDENT_A, "[2026-12-24] started topic 3")
    mistake = Mistake(
        id=str(uuid.uuid4()),
        student_id=STUDENT_A,
        subject_code="0620",
        source="lesson",
        summary="forgot to convert units",
    )
    repo.add_mistake(mistake)
    repo.resolve_mistake(STUDENT_A, mistake.id)

    assert db.calls_to("student_enrolments"), "enrolment must persist"
    assert db.calls_to("lesson_notes"), "notes must persist"
    assert db.calls_to("mistakes"), "mistakes must persist"
    assert any(c[0] == "update" for c in db.calls_to("mistakes")), "resolve must persist"

    # progress endpoint data comes back after a fresh repository reads the same rows
    fresh = AcademicRepository(db=FakeDB({k: v for k, v in db.rows.items()}))
    assert fresh.resolve_mistake(STUDENT_A, mistake.id) is True
    assert fresh.mistakes(STUDENT_A)[0].resolved is True


def test_mastery_is_only_written_for_real_syllabus_topics() -> None:
    db = FakeDB({"topics": [{"id": "0620-01", "subject_code": "0620", "name": "Moles"}]})
    repo = AcademicRepository(db=db)

    repo.record_attempt(STUDENT_A, "0620-01", "correct")
    assert any(c[0] == "upsert" for c in db.calls_to("topic_mastery")), "real topic must persist"

    repo.record_attempt(STUDENT_A, "0620-invented", "correct")
    invented = [
        c for c in db.calls_to("topic_mastery")
        if c[0] == "upsert" and c[2]["topic_id"] == "0620-invented"
    ]
    assert not invented, "topics not from an uploaded document must not persist"


def test_set_topics_persists_every_topic() -> None:
    db = FakeDB()
    repo = AcademicRepository(db=db)
    repo.set_topics(
        "0625",
        [Topic(id="0625-01", subject_code="0625", name="Motion"), Topic(id="0625-02", subject_code="0625", name="Energy")],
    )
    stored = db.rows["topics"]
    assert {t["id"] for t in stored} == {"0625-01", "0625-02"}
    # a second repository instance (fresh process) reads them back
    fresh = AcademicRepository(db=FakeDB({k: list(v) for k, v in db.rows.items()}))
    assert len(fresh.topics("0625")) == 2


def test_syllabus_document_persists_and_hydrates_after_restart(tmp_path) -> None:
    from teacher_agent.syllabus_repo import SyllabusRepository

    db = FakeDB()
    repo = SyllabusRepository(db=db)
    doc_id = str(uuid.uuid4())
    repo.add(
        doc_id=doc_id,
        owner_id=STUDENT_A,
        subject_code="0620",
        storage_path=str(tmp_path / f"{doc_id}.pdf"),
        original_name="chem_syllabus.pdf",
        page_count=12,
    )
    assert db.calls_to("syllabus_documents"), "upload must insert the document row"
    assert repo.get(STUDENT_A, doc_id) is not None
    assert repo.get(STUDENT_B, doc_id) is None
    assert repo.documents(STUDENT_B) == []

    repo.mark_extracted(STUDENT_A, doc_id, 4)
    assert any(c[0] == "update" for c in db.calls_to("syllabus_documents")), "confirmation must update the row"

    # Fresh instance (simulated restart) hydrates the same document.
    fresh = SyllabusRepository(db=FakeDB({k: [dict(r) for r in v] for k, v in db.rows.items()}))
    docs = fresh.documents(STUDENT_A)
    assert len(docs) == 1
    assert docs[0]["id"] == doc_id
    assert docs[0]["status"] == "topics_extracted"
    assert docs[0]["topic_count"] == 4
    assert docs[0]["original_name"] == "chem_syllabus.pdf"
    assert fresh.get(STUDENT_A, doc_id) is not None

    # Dev identity (non-UUID) stays in memory only.
    before = len(db.calls)
    repo.add(
        doc_id=str(uuid.uuid4()),
        owner_id="dev-student",
        subject_code="0620",
        storage_path="var/x.pdf",
        original_name="dev.pdf",
        page_count=1,
    )
    assert len(db.calls) == before


def test_dev_identity_never_touches_the_database() -> None:
    db = FakeDB()
    repo = AcademicRepository(db=db)
    repo.enrol("dev-student", "0620")
    repo.add_note("dev-student", "hello")
    repo.add_mistake(
        Mistake(id=str(uuid.uuid4()), student_id="dev-student", subject_code="0620",
                source="lesson", summary="x")
    )
    assert db.calls == [], "non-UUID dev identity must stay memory-only"
    assert [s.code for s in repo.enrolled_subjects("dev-student")] == ["0620"]


def test_outage_keeps_the_lesson_running() -> None:
    db = FakeDB()
    db.fail = True
    repo = AcademicRepository(db=db)

    repo.enrol(STUDENT_A, "0620")  # hydration select fails → not marked hydrated
    mistake = Mistake(id=str(uuid.uuid4()), student_id=STUDENT_A, subject_code="0620",
                      source="lesson", summary="kept in memory")
    repo.add_mistake(mistake)
    repo.add_note(STUDENT_A, "note during outage")

    assert [s.code for s in repo.enrolled_subjects(STUDENT_A)] == ["0620"]
    assert repo.mistakes(STUDENT_A)[0].summary == "kept in memory"
    assert repo.notes(STUDENT_A) == ["note during outage"]


# -- ConversationStore ----------------------------------------------------


def test_lesson_session_and_messages_persist() -> None:
    db = FakeDB()
    store = ConversationStore(academic=AcademicRepository(db=db), db=db)
    state = store.create(STUDENT_A, RoomMode.STUDY, Personality.FRIENDLY_TUTOR, subject_code="0620")

    assert is_uuid(state.session_id), "session id doubles as the lesson_sessions uuid"
    sessions = [c for c in db.calls_to("lesson_sessions") if c[0] == "insert"]
    assert len(sessions) == 1
    assert sessions[0][2]["student_id"] == STUDENT_A
    assert sessions[0][2]["mode"] == "study"

    state.append_turn(Turn(role="user", text="explain moles"))
    state.append_turn(Turn(role="assistant", text="one mole is 6.02e23 particles"))
    state.append_turn(Turn(role="user", results=[{"name": "x", "ok": True}]))  # tool results: no transcript row

    messages = db.calls_to("lesson_messages")
    assert len(messages) == 2
    assert messages[0][2]["role"] == "user"
    assert messages[1][2]["content"] == "one mole is 6.02e23 particles"


def test_prior_lesson_is_seeded_into_new_session() -> None:
    db = FakeDB(
        {
            "lesson_sessions": [
                {"id": PRIOR_SESSION, "student_id": STUDENT_A, "subject_code": "0620", "mode": "study"}
            ],
            "lesson_messages": [
                {"session_id": PRIOR_SESSION, "role": "user", "content": "I struggled with moles"},
                {"session_id": PRIOR_SESSION, "role": "assistant", "content": "Let's revisit that"},
            ],
        }
    )
    store = ConversationStore(db=db)
    state = store.create(STUDENT_A, RoomMode.STUDY, Personality.FRIENDLY_TUTOR, subject_code="0620")

    texts = [t.text for t in state.turns]
    assert texts == ["I struggled with moles", "Let's revisit that"]
    # the new session's own row must not be mistaken for the prior one
    new_rows = [c for c in db.calls_to("lesson_sessions") if c[0] == "insert"]
    assert new_rows and new_rows[0][2]["id"] != PRIOR_SESSION


def test_exam_mode_does_not_replay_prior_lessons() -> None:
    db = FakeDB(
        {
            "lesson_sessions": [
                {"id": PRIOR_SESSION, "student_id": STUDENT_A, "subject_code": "0620", "mode": "study"}
            ],
            "lesson_messages": [
                {"session_id": PRIOR_SESSION, "role": "user", "content": "old chatter"}
            ],
        }
    )
    store = ConversationStore(db=db)
    state = store.create(STUDENT_A, RoomMode.EXAM, Personality.INVIGILATOR, subject_code="0620")
    assert state.turns == []


def test_dev_identity_sessions_stay_in_memory() -> None:
    db = FakeDB()
    store = ConversationStore(db=db)
    state = store.create("dev-student", RoomMode.STUDY, Personality.FRIENDLY_TUTOR)
    state.append_turn(Turn(role="user", text="hi"))
    assert db.calls == []
    assert state.text_history() == [{"role": "user", "text": "hi"}]


# -- end-to-end: exam lifecycle across a simulated restart ----------------


def test_exam_lifecycle_persists_and_hydrates_after_restart(tmp_path) -> None:
    import time as _time

    import jwt
    from fastapi.testclient import TestClient

    from teacher_agent.config import Settings
    from teacher_agent.main import create_app

    secret = "unit-test-secret"
    settings = Settings(
        _env_file=None,
        supabase_jwt_secret=secret,
        dev_auth_bypass=False,
        upload_dir=str(tmp_path / "uploads"),
    )
    app = create_app(settings)

    # simulate a configured database (production wires both in create_app)
    db = FakeDB()
    app.state.db = db
    repo = AcademicRepository(db=db)
    app.state.academic = repo
    app.state.store.academic = repo

    token = jwt.encode(
        {"sub": STUDENT_A, "role": "authenticated", "aud": "authenticated",
         "exp": int(_time.time()) + 600},
        secret, algorithm="HS256",
    )
    headers = {"Authorization": f"Bearer {token}"}

    with TestClient(app) as client:
        created = client.post(
            "/api/exam/sessions",
            json={
                "title": "Mock paper 1",
                "subject_code": "0620",
                "duration_seconds": 600,
                "questions": [{"ref": "1", "marks": 2, "text": "Define the mole."}],
            },
            headers=headers,
        )
        assert created.status_code == 200, created.text
        sid = created.json()["id"]
        assert any(
            c[0] == "upsert" and c[1] == "exam_sessions" and c[2]["id"] == sid
            for c in db.calls
        ), "session row must be written on create"

        assert client.post(f"/api/exam/sessions/{sid}/start", headers=headers).status_code == 200
        assert any(c[1] == "exam_events" for c in db.calls if c[0] == "insert_many")

        client.post(
            f"/api/exam/sessions/{sid}/events",
            json={"type": "question_focus", "detail": "Q1"},
            headers=headers,
        )
        assert client.post(
            f"/api/exam/sessions/{sid}/answers",
            json={"question_ref": "1", "text": "A mole is 6.02e23 particles"},
            headers=headers,
        ).status_code == 200
        assert client.post(
            f"/api/exam/sessions/{sid}/mark-scheme",
            json={"schemes": [{"question_ref": "1",
                               "points": [{"id": "p1", "kind": "text",
                                           "value": "6.02", "marks": 2}]}]},
            headers=headers,
        ).status_code == 200

        # ---- simulated backend restart: all in-memory state is gone ----
        app.state.exam_sessions.clear()
        app.state.exam_timers.clear()
        app.state.exam_event_counts.clear()
        app.state.exam_schemes.clear()
        app.state.exam_reports.clear()

        got = client.get(f"/api/exam/sessions/{sid}", headers=headers)
        assert got.status_code == 200, got.text
        body = got.json()
        assert body["state"] == "in_progress"
        assert body["answers"]["1"] == "A mole is 6.02e23 particles"
        assert body["questions"][0]["ref"] == "1", "question list must survive a restart"
        assert body["timer"]["remaining_seconds"] > 500, "timer re-anchored from ends_at"
        assert any(e["type"] == "session_started" for e in body["events"])
        assert any(e["type"] == "question_focus" for e in body["events"])

        # another student still cannot touch it after hydration
        other = jwt.encode(
            {"sub": STUDENT_B, "role": "authenticated", "aud": "authenticated",
             "exp": int(_time.time()) + 600},
            secret, algorithm="HS256",
        )
        assert client.get(
            f"/api/exam/sessions/{sid}", headers={"Authorization": f"Bearer {other}"}
        ).status_code == 403

        # submit after the restart: marking uses the hydrated mark scheme;
        # a wrong answer guarantees a mistake summary for the academic flow
        submitted = client.post(
            f"/api/exam/sessions/{sid}/submit",
            json={"answers": {"1": "not sure"}},
            headers=headers,
        )
        assert submitted.status_code == 200, submitted.text
        report = submitted.json()["report"]
        assert report is not None and report["total_available"] == 2

        assert any(c[1] == "exam_reports" for c in db.calls if c[0] in ("insert", "upsert"))
        assert any(m.get("source") == "exam" for m in db.rows.get("mistakes", [])), \
            "marked mistakes must flow into academic memory"
        assert any(
            c[0] == "upsert" and c[1] == "exam_answers" for c in db.calls
        ), "answers must be written through"
