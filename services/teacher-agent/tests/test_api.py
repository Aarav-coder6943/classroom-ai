"""End-to-end API tests (FastAPI TestClient): health, academic, exam, WebSocket."""

from __future__ import annotations

import time

import jwt
import pytest
from fastapi.testclient import TestClient

from teacher_agent.config import Settings
from teacher_agent.main import create_app

from test_pdf_helpers import minimal_pdf


def make_client(**settings_overrides) -> TestClient:
    settings = Settings(
        _env_file=None,
        dev_auth_bypass=True,
        upload_dir=str(settings_overrides.pop("upload_dir", "var/test-uploads")),
        **settings_overrides,
    )
    app = create_app(settings)
    return TestClient(app)


@pytest.fixture()
def client(tmp_path):
    with make_client(upload_dir=str(tmp_path / "uploads")) as c:
        yield c


# -- system -------------------------------------------------------------


def test_health_reports_configuration_state_honestly(client: TestClient) -> None:
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["provider"]["configured"] is False  # no key in tests
    assert body["auth"]["dev_auth_bypass"] is True


# -- academic -----------------------------------------------------------


def test_subject_registry_and_enrolment(client: TestClient) -> None:
    body = client.get("/api/academic/subjects").json()
    codes = {s["code"] for s in body["subjects"]}
    assert codes == {"0606", "0620", "0625"}
    assert "does not invent syllabus" in body["note"]

    assert client.post("/api/academic/enrol", json={"subject_code": "0620"}).status_code == 200
    assert client.post("/api/academic/enrol", json={"subject_code": "9999"}).status_code == 404

    progress = client.get("/api/academic/progress").json()
    assert [s["code"] for s in progress["subjects"]] == ["0620"]
    assert progress["mastery"] == []
    assert progress["recommendations"] == []  # no syllabus topics yet


def test_syllabus_upload_candidates_and_confirmed_topics(client: TestClient) -> None:
    # Invalid uploads are rejected.
    fake = client.post(
        "/api/academic/syllabus",
        data={"subject_code": "0620"},
        files={"file": ("fake.pdf", b"not a pdf", "application/pdf")},
    )
    assert fake.status_code == 400
    assert fake.json()["detail"]["code"] == "invalid_pdf"
    unknown = client.post(
        "/api/academic/syllabus",
        data={"subject_code": "9999"},
        files={"file": ("s.pdf", minimal_pdf(["1 Topic"]), "application/pdf")},
    )
    assert unknown.status_code == 404

    upload = client.post(
        "/api/academic/syllabus",
        data={"subject_code": "0620"},
        files={"file": ("chem_syllabus.pdf", minimal_pdf([
            "Cambridge IGCSE Chemistry 0620",
            "1 The particulate nature of matter",
            "1.1 Kinetic particle theory",
            "1 describe the characteristics of solids, liquids and gases",
            "2 Experimental techniques",
        ]), "application/pdf")},
    )
    assert upload.status_code == 200, upload.text
    body = upload.json()
    assert body["verification_required"] is True
    assert body["page_count"] == 1
    assert body["document"]["status"] == "uploaded"
    assert body["document"]["original_name"] == "chem_syllabus.pdf"
    assert [c["id"] for c in body["candidates"]] == ["0620-1", "0620-1-1", "0620-2"]
    assert body["candidates"][1]["parent_id"] == "0620-1"
    doc_id = body["document"]["id"]

    # Listed for its owner, filterable by subject.
    docs = client.get("/api/academic/syllabus").json()["documents"]
    assert [d["id"] for d in docs] == [doc_id]
    assert client.get("/api/academic/syllabus?subject_code=0625").json()["documents"] == []

    # Nothing becomes a topic until the student confirms it.
    assert client.get("/api/academic/topics/0620").json()["topics"] == []

    # Provenance is enforced: no document, wrong subject, unknown document.
    no_doc = client.put(
        "/api/academic/topics/0620",
        json={"topics": [{"id": "0620-01", "subject_code": "0620", "name": "The particulate nature of matter"}]},
    )
    assert no_doc.status_code == 400
    assert no_doc.json()["detail"]["code"] == "missing_source_document"

    mismatch = client.put(
        "/api/academic/topics/0620",
        json={"topics": [{"id": "x", "subject_code": "0625", "name": "Wrong subject", "source_document_id": doc_id}]},
    )
    assert mismatch.status_code == 400
    assert mismatch.json()["detail"]["code"] == "subject_mismatch"

    unknown_doc = client.put(
        "/api/academic/topics/0620",
        json={"topics": [{"id": "0620-x", "subject_code": "0620", "name": "Unknown doc",
                          "source_document_id": "00000000-0000-0000-0000-000000000000"}]},
    )
    assert unknown_doc.status_code == 400
    assert unknown_doc.json()["detail"]["code"] == "unknown_source_document"

    wrong_doc_subject = client.put(
        "/api/academic/topics/0625",
        json={"topics": [{"id": "0625-1", "subject_code": "0625", "name": "Chemistry topic",
                          "source_document_id": doc_id}]},
    )
    assert wrong_doc_subject.status_code == 400
    assert wrong_doc_subject.json()["detail"]["code"] == "document_subject_mismatch"

    # Confirm reviewed topics: children are listed before parents, and a
    # dangling parent reference is dropped.
    confirmed = client.put(
        "/api/academic/topics/0620",
        json={"topics": [
            {"id": "0620-1-1", "subject_code": "0620", "name": "Kinetic particle theory",
             "parent_id": "0620-1", "source_document_id": doc_id},
            {"id": "0620-1", "subject_code": "0620", "name": "The particulate nature of matter",
             "parent_id": None, "source_document_id": doc_id},
            {"id": "0620-2", "subject_code": "0620", "name": "Experimental techniques",
             "parent_id": "does-not-exist", "source_document_id": doc_id},
        ]},
    )
    assert confirmed.status_code == 200, confirmed.text
    assert confirmed.json()["count"] == 3

    # Topics are readable per subject and travel with progress so mastery can
    # be shown with real syllabus names.
    listed = client.get("/api/academic/topics/0620")
    assert listed.status_code == 200
    topics = listed.json()["topics"]
    assert [t["name"] for t in topics] == [
        "The particulate nature of matter",
        "Kinetic particle theory",
        "Experimental techniques",
    ]
    assert topics[1]["parent_id"] == "0620-1"
    assert topics[2]["parent_id"] is None
    assert all(t["source_document_id"] == doc_id for t in topics)
    assert client.get("/api/academic/topics/9999").status_code == 404
    assert client.get("/api/academic/topics/0625").json()["topics"] == []

    # The document is marked extracted with the confirmed count.
    docs = client.get("/api/academic/syllabus").json()["documents"]
    assert docs[0]["status"] == "topics_extracted"
    assert docs[0]["topic_count"] == 3

    # Enrolled subject's topics are included in progress; unenrolled stay out.
    client.post("/api/academic/enrol", json={"subject_code": "0620"})
    progress = client.get("/api/academic/progress").json()
    assert [t["id"] for t in progress["topics"]] == ["0620-1", "0620-1-1", "0620-2"]


def test_syllabus_documents_are_private_between_students(tmp_path) -> None:
    secret = "unit-test-secret"
    settings = Settings(_env_file=None, supabase_jwt_secret=secret,
                        upload_dir=str(tmp_path / "uploads"))
    app = create_app(settings)

    def token(sub: str) -> str:
        return jwt.encode({"sub": sub, "role": "authenticated", "aud": "authenticated",
                           "exp": int(time.time()) + 600}, secret, algorithm="HS256")

    alice = {"Authorization": f"Bearer {token('alice')}"}
    bob = {"Authorization": f"Bearer {token('bob')}"}
    with TestClient(app) as client:
        upload = client.post(
            "/api/academic/syllabus",
            data={"subject_code": "0625"},
            files={"file": ("physics.pdf", minimal_pdf(["1 Forces", "1.1 Motion"]), "application/pdf")},
            headers=alice,
        )
        assert upload.status_code == 200, upload.text
        doc_id = upload.json()["document"]["id"]

        # Bob cannot list Alice's document or attach topics from it.
        assert client.get("/api/academic/syllabus", headers=bob).json()["documents"] == []
        steal = client.put(
            "/api/academic/topics/0625",
            json={"topics": [{"id": "0625-1", "subject_code": "0625", "name": "Forces",
                              "source_document_id": doc_id}]},
            headers=bob,
        )
        assert steal.status_code == 400
        assert steal.json()["detail"]["code"] == "unknown_source_document"

        # Alice can confirm topics from her own document.
        ok = client.put(
            "/api/academic/topics/0625",
            json={"topics": [{"id": "0625-1", "subject_code": "0625", "name": "Forces",
                              "source_document_id": doc_id}]},
            headers=alice,
        )
        assert ok.status_code == 200


def test_resolve_mistake_endpoint(client: TestClient) -> None:
    assert client.post("/api/academic/mistakes/resolve", json={"mistake_id": "nope"}).status_code == 404

    # Record a mistake through the repository that backs this app, then resolve it.
    from academic_engine.models import Mistake

    repo = client.app.state.academic  # type: ignore[attr-defined]
    repo.add_mistake(Mistake(id="m-1", student_id="dev-student", subject_code="0620", source="lesson", summary="Forgot units"))
    progress = client.get("/api/academic/progress").json()
    assert [m["id"] for m in progress["mistakes"]] == ["m-1"]
    assert progress["mistakes"][0]["resolved"] is False

    resolved = client.post("/api/academic/mistakes/resolve", json={"mistake_id": "m-1"})
    assert resolved.status_code == 200
    assert client.get("/api/academic/progress").json()["mistakes"][0]["resolved"] is True


# -- examination --------------------------------------------------------


def test_full_exam_lifecycle(client: TestClient) -> None:
    # 1. upload a paper
    upload = client.post(
        "/api/exam/papers",
        files={"file": ("chem.pdf", minimal_pdf([
            "Cambridge IGCSE Chemistry 0620",
            "Paper 4 Theory",
            "75 minutes",
            "1 (a) Define relative atomic mass",
        ]), "application/pdf")},
    )
    assert upload.status_code == 200, upload.text
    paper = upload.json()
    assert paper["verification_required"] is True
    assert paper["detected"]["duration_minutes"] == 75

    # 2. create + start a session
    created = client.post("/api/exam/sessions", json={
        "title": "Chemistry mock 1",
        "subject_code": "0620",
        "duration_seconds": 600,
        "paper_document_id": paper["document_id"],
        "restrictions": {"require_fullscreen": True, "allow_breaks": False},
    })
    assert created.status_code == 200
    session_id = created.json()["id"]
    assert created.json()["state"] == "draft"

    started = client.post(f"/api/exam/sessions/{session_id}/start")
    assert started.status_code == 200
    assert started.json()["state"] == "in_progress"
    assert 595 <= started.json()["remaining_seconds"] <= 600

    # 3. event log + answers
    event = client.post(f"/api/exam/sessions/{session_id}/events",
                        json={"type": "fullscreen_exit", "detail": "switched window"})
    assert event.status_code == 200

    answer = client.post(f"/api/exam/sessions/{session_id}/answers",
                         json={"question_ref": "1", "text": "The average mass of an atom"})
    assert answer.status_code == 200

    # breaks are disabled for this paper
    assert client.post(f"/api/exam/sessions/{session_id}/break/start").status_code == 409

    # 4. mark scheme + submission produce a real report
    scheme = client.post(f"/api/exam/sessions/{session_id}/mark-scheme", json={
        "schemes": [{
            "question_ref": "1",
            "points": [
                {"id": "1a", "kind": "text", "value": "average mass", "marks": 1},
                {"id": "1b", "kind": "text", "value": "naturally occurring isotopes", "marks": 1},
            ],
        }],
    })
    assert scheme.status_code == 200

    submission = client.post(f"/api/exam/sessions/{session_id}/submit", json={})
    assert submission.status_code == 200
    body = submission.json()
    assert body["state"] == "submitted"
    assert body["report"]["total_awarded"] == 1
    assert body["report"]["total_available"] == 2
    assert body["report"]["mistake_summaries"]

    # double submission is rejected
    assert client.post(f"/api/exam/sessions/{session_id}/submit", json={}).status_code == 409

    # the session log captured the lifecycle
    fetched = client.get(f"/api/exam/sessions/{session_id}").json()
    event_types = [e["type"] for e in fetched["events"]]
    assert "session_started" in event_types
    assert "answer_saved" in event_types
    assert "submitted" in event_types
    assert "fullscreen_exit" in event_types


def test_rejects_non_pdf_paper(client: TestClient) -> None:
    resp = client.post("/api/exam/papers",
                       files={"file": ("fake.pdf", b"not a pdf", "application/pdf")})
    assert resp.status_code == 400


def test_exam_sessions_are_private_between_students(tmp_path) -> None:
    """With real JWTs, one student cannot read another's exam session."""
    secret = "unit-test-secret"
    settings = Settings(_env_file=None, supabase_jwt_secret=secret,
                        upload_dir=str(tmp_path / "uploads"))
    app = create_app(settings)

    def token(sub: str) -> str:
        return jwt.encode({"sub": sub, "role": "authenticated", "aud": "authenticated",
                           "exp": int(time.time()) + 600}, secret, algorithm="HS256")

    with TestClient(app) as client:
        created = client.post(
            "/api/exam/sessions",
            json={"title": "Private", "subject_code": "0625", "duration_seconds": 600},
            headers={"Authorization": f"Bearer {token('alice')}"},
        )
        session_id = created.json()["id"]

        forbidden = client.get(
            f"/api/exam/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token('bob')}"},
        )
        assert forbidden.status_code == 403

        allowed = client.get(
            f"/api/exam/sessions/{session_id}",
            headers={"Authorization": f"Bearer {token('alice')}"},
        )
        assert allowed.status_code == 200

        # unauthenticated access fails
        assert client.get(f"/api/exam/sessions/{session_id}").status_code == 401


# -- websocket ----------------------------------------------------------


def test_classroom_ws_session_ready_and_clear_provider_error(client: TestClient) -> None:
    with client.websocket_connect("/ws/classroom") as ws:
        ws.send_json({
            "type": "hello",
            "token": "dev",
            "mode": "study",
            "personality": "friendly_tutor",
            "subject_code": "0606",
        })
        ready = ws.receive_json()
        assert ready["type"] == "session_ready"
        assert ready["provider_configured"] is False
        assert ready["teacher_name"]
        assert ready["context"]["subject_code"] == "0606"

        # No fake AI: without a provider key the server reports the exact fix.
        ws.send_json({"type": "user_message", "turn_id": "t1", "text": "Hello?"})
        event = ws.receive_json()
        assert event["type"] == "error"
        assert event["code"] == "provider_not_configured"
        assert "GEMINI_API_KEY" in event["message"]

        # protocol still healthy afterwards
        ws.send_json({"type": "ping"})
        assert ws.receive_json()["type"] == "pong"


def test_classroom_ws_exam_mode_uses_invigilator(client: TestClient) -> None:
    with client.websocket_connect("/ws/classroom") as ws:
        ws.send_json({
            "type": "hello",
            "token": "dev",
            "mode": "exam",
            "personality": "invigilator",
        })
        ready = ws.receive_json()
        assert ready["mode"] == "exam"
        assert ready["personality"] == "invigilator"


def test_classroom_ws_rejects_first_message_that_is_not_hello(tmp_path) -> None:
    with make_client(upload_dir=str(tmp_path / "up")) as client:
        with client.websocket_connect("/ws/classroom") as ws:
            ws.send_json({"type": "ping"})
            event = ws.receive_json()
            assert event["code"] == "expected_hello"


def test_classroom_ws_fails_closed_when_auth_unconfigured(tmp_path) -> None:
    settings = Settings(_env_file=None, dev_auth_bypass=False,
                        upload_dir=str(tmp_path / "up"))
    with TestClient(create_app(settings)) as client:
        with client.websocket_connect("/ws/classroom") as ws:
            ws.send_json({"type": "hello", "token": "x", "mode": "study"})
            event = ws.receive_json()
            assert event["type"] == "error"
            assert event["code"] == "auth_not_configured"
            with pytest.raises(Exception):
                # server closes the socket after the auth failure
                ws.receive_json()
