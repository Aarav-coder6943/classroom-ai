from datetime import datetime, timedelta, timezone

from academic_engine.mastery import apply_attempt, build_recommendations, mastery_decay
from academic_engine.models import AttemptOutcome, MasteryRecord, Mistake, Topic
from academic_engine.subjects import KNOWN_SUBJECTS


def _record(score: float = 0.0, last: datetime | None = None) -> MasteryRecord:
    return MasteryRecord(
        student_id="s1",
        topic_id="t1",
        score=score,
        attempts=1 if last else 0,
        last_practised_at=last,
    )


def test_subject_registry_contains_igcse_specs_without_invented_topics() -> None:
    assert set(KNOWN_SUBJECTS) == {"0606", "0620", "0625"}
    assert KNOWN_SUBJECTS["0620"].title == "Chemistry"


def test_correct_attempt_raises_mastery_towards_one() -> None:
    r = _record(0.4)
    apply_attempt(r, AttemptOutcome.CORRECT)
    assert 0.4 < r.score <= 1.0
    assert r.correct_streak == 1
    assert r.attempts == 1


def test_incorrect_attempt_lowers_mastery_and_never_goes_negative() -> None:
    r = _record(0.05)
    apply_attempt(r, AttemptOutcome.INCORRECT)
    assert 0.0 <= r.score < 0.05
    assert r.correct_streak == 0


def test_mastery_decays_after_gap_but_is_capped() -> None:
    now = datetime.now(timezone.utc)
    r = _record(0.8, last=now - timedelta(days=365))
    decayed = mastery_decay(r, now)
    assert decayed <= 0.8
    assert decayed >= 0.8 - 0.2 - 1e-9  # MAX_DECAY cap


def test_recommendations_prioritise_mistakes_and_low_mastery() -> None:
    now = datetime.now(timezone.utc)
    topics = [
        Topic(id="weak", subject_code="0620", name="Stoichiometry"),
        Topic(id="strong", subject_code="0620", name="Atomic structure"),
        Topic(id="new", subject_code="0625", name="Kinematics"),
    ]
    mastery = [
        MasteryRecord(student_id="s1", topic_id="weak", score=0.2, attempts=3,
                      last_practised_at=now),
        MasteryRecord(student_id="s1", topic_id="strong", score=0.95, attempts=6,
                      last_practised_at=now, correct_streak=4),
    ]
    mistakes = [
        Mistake(id="m1", student_id="s1", subject_code="0620", topic_id="weak",
                source="lesson", summary="got mole ratio wrong"),
    ]
    recs = build_recommendations(topics, mastery, mistakes, now=now)
    ids = [r.topic_id for r in recs]
    assert ids[0] == "weak"
    assert "unresolved mistake" in recs[0].reason
    assert "strong" not in ids  # well-mastered topics are not recommended
