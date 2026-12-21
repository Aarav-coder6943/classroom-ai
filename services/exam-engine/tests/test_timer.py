"""Deterministic timer tests using an injected clock."""

from __future__ import annotations

import pytest

from exam_engine import ExamConfig, ExamEventType, ExamSession, ExamState, ExamTimer
from exam_engine.models import ExamRestrictions
from exam_engine.timer import TimerExpired


class FakeClock:
    def __init__(self) -> None:
        self.t = 0.0

    def __call__(self) -> float:
        return self.t

    def advance(self, seconds: float) -> None:
        self.t += seconds


def _session(duration: int = 600, allow_breaks: bool = False, warn: int = 120) -> ExamSession:
    return ExamSession(
        id="exam1",
        student_id="s1",
        config=ExamConfig(
            title="Mock paper",
            subject_code="0620",
            duration_seconds=duration,
            restrictions=ExamRestrictions(
                allow_breaks=allow_breaks, warn_before_end_seconds=warn,
                break_limit_seconds=60,
            ),
        ),
    )


def test_start_sets_state_and_remaining() -> None:
    clock = FakeClock()
    session = _session(600)
    timer = ExamTimer(session, clock=clock)

    timer.start()
    assert session.state is ExamState.IN_PROGRESS
    assert timer.remaining() == 600
    assert session.events[0].type is ExamEventType.SESSION_STARTED
    assert session.ends_at is not None

    clock.advance(100)
    assert timer.remaining() == 500


def test_warning_fires_once_near_the_end() -> None:
    clock = FakeClock()
    session = _session(600, warn=120)
    timer = ExamTimer(session, clock=clock)
    timer.start()

    clock.advance(490)  # 110 remaining → inside the 120s warning zone
    timer.tick()
    clock.advance(10)
    timer.tick()
    warnings = [e for e in session.events if e.type is ExamEventType.WARNING]
    assert len(warnings) == 1


def test_expiry_transitions_state() -> None:
    clock = FakeClock()
    session = _session(600, warn=50)
    timer = ExamTimer(session, clock=clock)
    timer.start()

    clock.advance(601)
    status = timer.tick()
    assert status.state is ExamState.TIME_EXPIRED
    assert timer.remaining() == 0.0
    assert any(e.type is ExamEventType.TIME_EXPIRED for e in session.events)


def test_breaks_denied_when_not_permitted() -> None:
    session = _session(allow_breaks=False)
    timer = ExamTimer(session, clock=FakeClock())
    timer.start()
    with pytest.raises(TimerExpired):
        timer.start_break()


def test_break_freezes_then_consumes_time_up_to_limit() -> None:
    clock = FakeClock()
    session = _session(600, allow_breaks=True, warn=60)
    timer = ExamTimer(session, clock=clock)
    timer.start()
    clock.advance(100)

    timer.start_break()
    assert session.state is ExamState.ON_BREAK
    frozen = timer.remaining()
    clock.advance(45)  # student away — exam clock must not move
    assert timer.remaining() == frozen

    timer.end_break()  # 45s break, within the 60s free allowance
    assert session.state is ExamState.IN_PROGRESS
    assert timer.remaining() == 500  # break time is free: exam elapsed stays 100

    # a break beyond the allowance is charged against the exam clock
    clock.advance(100)  # exam elapsed now 200, remaining 400
    timer.start_break()
    clock.advance(90)
    timer.end_break()
    assert session.break_seconds_used == 45 + 60  # only 60s free in the second break
    assert timer.remaining() == 600 - (335 - 105)  # 30 over-limit seconds charged


def test_submit_finalises_session() -> None:
    clock = FakeClock()
    session = _session(600)
    timer = ExamTimer(session, clock=clock)
    timer.start()
    clock.advance(300)
    timer.submit()
    assert session.state is ExamState.SUBMITTED
    assert session.submitted_at is not None
    assert timer.remaining() == 0.0
    with pytest.raises(TimerExpired):
        timer.submit()


def test_cannot_start_twice() -> None:
    timer = ExamTimer(_session(), clock=FakeClock())
    timer.start()
    with pytest.raises(ValueError):
        timer.start()
