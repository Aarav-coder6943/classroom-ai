"""Mastery updates and revision recommendation heuristics.

The model is intentionally simple and explainable:

* Each attempt moves the mastery score towards 1 (correct) or away from it
  (incorrect), using a fixed learning rate so behaviour is deterministic.
* Untouched topics decay slowly, so old confidence does not masquerade as
  current ability.
* Recommendations rank topics by "expected value of revision": low mastery,
  recent mistakes and long gaps all raise priority, and the reason is recorded
  so the teacher can explain *why* it is suggesting a topic.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .models import AttemptOutcome, MasteryRecord, Mistake, RevisionRecommendation, Topic

LEARNING_RATE = 0.25
DECAY_PER_DAY = 0.01
MISTAKE_WEIGHT = 0.35
MAX_DECAY = 0.2


def _days_since(when: datetime | None, now: datetime) -> float:
    if when is None:
        return 0.0
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return max(0.0, (now - when).total_seconds() / 86400.0)


def apply_attempt(
    record: MasteryRecord,
    outcome: AttemptOutcome,
    when: datetime | None = None,
) -> MasteryRecord:
    """Return the updated mastery record for a single attempt."""
    when = when or datetime.now(timezone.utc)
    score = record.score

    if outcome is AttemptOutcome.CORRECT:
        score += LEARNING_RATE * (1.0 - score)
        streak = record.correct_streak + 1
    elif outcome is AttemptOutcome.PARTIAL:
        score += LEARNING_RATE * 0.5 * (0.7 - score)
        streak = 0
    else:
        score -= LEARNING_RATE * max(score, 0.15)
        streak = 0

    record.score = min(1.0, max(0.0, score))
    record.attempts += 1
    record.correct_streak = streak
    record.last_practised_at = when
    record.updated_at = when
    return record


def mastery_decay(record: MasteryRecord, now: datetime | None = None) -> float:
    """Score after forgetting: linear decay capped at MAX_DECAY."""
    now = now or datetime.now(timezone.utc)
    days = _days_since(record.last_practised_at, now)
    decay = min(MAX_DECAY, days * DECAY_PER_DAY)
    return max(0.0, record.score - decay)


def build_recommendations(
    topics: list[Topic],
    mastery: list[MasteryRecord],
    mistakes: list[Mistake],
    now: datetime | None = None,
    limit: int = 5,
) -> list[RevisionRecommendation]:
    """Rank topics for revision, each with a human-readable reason."""
    now = now or datetime.now(timezone.utc)
    mastery_by_topic = {m.topic_id: m for m in mastery}
    open_mistakes: dict[str, list[Mistake]] = {}
    for m in mistakes:
        if not m.resolved and m.topic_id:
            open_mistakes.setdefault(m.topic_id, []).append(m)

    results: list[RevisionRecommendation] = []
    for topic in topics:
        record = mastery_by_topic.get(topic.id)
        current = mastery_decay(record, now) if record else 0.0
        topic_mistakes = open_mistakes.get(topic.id, [])

        priority = (1.0 - current) + MISTAKE_WEIGHT * len(topic_mistakes)

        reasons: list[str] = []
        if record is None:
            reasons.append("not covered yet")
            priority += 0.1
        elif current < 0.4:
            reasons.append("low mastery")
        elif record and record.correct_streak == 0 and record.attempts > 0:
            reasons.append("recent incorrect answers")
        if topic_mistakes:
            reasons.append(f"{len(topic_mistakes)} unresolved mistake(s)")
        if not reasons:
            continue  # solid mastery, no need to recommend

        results.append(
            RevisionRecommendation(
                topic_id=topic.id,
                subject_code=topic.subject_code,
                topic_name=topic.name,
                priority=round(priority, 4),
                reason="; ".join(reasons),
            )
        )

    results.sort(key=lambda r: r.priority, reverse=True)
    return results[:limit]
