"""Server-authoritative examination timer.

The timer runs on monotonic time injected by the caller so tests are
deterministic. Break time, when allowed, is subtracted from the remaining
duration; every transition produces an `ExamEvent` for the session log.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Callable, Optional

from .models import ExamEventType, ExamSession, ExamState


class TimerExpired(RuntimeError):
    """Raised when an operation requires remaining time that no longer exists."""


Clock = Callable[[], float]


@dataclass
class TimerStatus:
    state: ExamState
    remaining_seconds: float
    ends_at: Optional[datetime]
    warning_due: bool


class ExamTimer:
    def __init__(
        self,
        session: ExamSession,
        clock: Clock = time.monotonic,
        wall_clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    ) -> None:
        self.session = session
        self._clock = clock
        self._wall = wall_clock
        self._started_at: Optional[float] = None
        self._paused_at: Optional[float] = None

    # -- lifecycle ------------------------------------------------------
    def start(self) -> None:
        if self.session.state not in (ExamState.DRAFT, ExamState.ON_BREAK):
            raise ValueError(f"cannot start exam in state {self.session.state}")
        now = self._clock()
        self._started_at = now
        self._paused_at = None
        wall = self._wall()
        self.session.state = ExamState.IN_PROGRESS
        self.session.started_at = wall
        self.session.ends_at = wall + timedelta(seconds=self.session.config.duration_seconds)
        self.session.log(ExamEventType.SESSION_STARTED, detail=self.session.config.title)

    def restore(self, remaining_seconds: float | None = None) -> None:
        """Re-anchor the monotonic clock after a process restart.

        The monotonic origin does not survive a restart, so the persisted
        remaining time (derived from the wall-clock `ends_at`, or a snapshot
        taken at the last write) is converted back into a monotonic start
        offset. A session that was on break resumes on break with its break
        clock restarted from now; if the persisted time already ran out,
        the next `tick()` expires the session as usual.
        """
        session = self.session
        if session.state in (
            ExamState.DRAFT,
            ExamState.SUBMITTED,
            ExamState.TIME_EXPIRED,
            ExamState.ABANDONED,
        ):
            return
        duration = session.config.duration_seconds
        if remaining_seconds is None:
            if session.ends_at is None:
                return  # nothing persisted to restore from
            remaining_seconds = (
                session.ends_at - datetime.now(timezone.utc)
            ).total_seconds() + session.break_seconds_used
        remaining = max(0.0, min(float(remaining_seconds), duration))
        elapsed = duration - remaining  # == (clock - started) - break_used
        self._started_at = self._clock() - elapsed - session.break_seconds_used
        if session.state is ExamState.ON_BREAK:
            self._paused_at = self._clock()

    def _elapsed_seconds(self) -> float:
        if self._started_at is None:
            return 0.0
        end = self._paused_at if self._paused_at is not None else self._clock()
        return end - self._started_at - self.session.break_seconds_used

    def remaining(self) -> float:
        if self.session.state in (ExamState.SUBMITTED, ExamState.TIME_EXPIRED):
            return 0.0
        remaining = self.session.config.duration_seconds - self._elapsed_seconds()
        return max(0.0, remaining)

    def status(self) -> TimerStatus:
        warning_at = self.session.config.restrictions.warn_before_end_seconds
        return TimerStatus(
            state=self.session.state,
            remaining_seconds=self.remaining(),
            ends_at=self.session.ends_at,
            warning_due=(
                self.session.state is ExamState.IN_PROGRESS
                and 0 < self.remaining() <= warning_at
            ),
        )

    def tick(self) -> TimerStatus:
        """Advance the session: emit a warning once, expire when time runs out."""
        status = self.status()
        if status.warning_due and not any(
            e.type is ExamEventType.WARNING for e in self.session.events
        ):
            self.session.log(
                ExamEventType.WARNING,
                detail=f"{self.session.config.restrictions.warn_before_end_seconds}s remaining",
            )
        if self.session.state is ExamState.IN_PROGRESS and self.remaining() <= 0:
            self.session.state = ExamState.TIME_EXPIRED
            self.session.log(ExamEventType.TIME_EXPIRED)
        return self.status()

    # -- breaks ---------------------------------------------------------
    def start_break(self) -> float:
        if not self.session.config.restrictions.allow_breaks:
            raise TimerExpired("breaks are not permitted for this examination")
        if self.session.state is not ExamState.IN_PROGRESS:
            raise ValueError(f"cannot take a break in state {self.session.state}")
        if self._paused_at is None:
            self._paused_at = self._clock()
        self.session.state = ExamState.ON_BREAK
        self.session.log(ExamEventType.BREAK_STARTED)
        return self.remaining()

    def end_break(self) -> None:
        """End the break. The server clock is authoritative: only the first
        `break_limit_seconds` of each break are credited back to the exam;
        time beyond the limit consumes the exam clock."""
        if self.session.state is not ExamState.ON_BREAK:
            raise ValueError("exam is not on a break")
        assert self._paused_at is not None
        actual = max(0.0, self._clock() - self._paused_at)
        limit = self.session.config.restrictions.break_limit_seconds
        free = min(actual, limit)
        self.session.break_seconds_used += free
        self._paused_at = None
        self.session.state = ExamState.IN_PROGRESS
        self.session.log(
            ExamEventType.BREAK_ENDED,
            detail=(
                f"break lasted {actual:.0f}s, {free:.0f}s free"
                + (f", {actual - free:.0f}s charged to the exam" if actual > free else "")
            ),
        )

    # -- completion -----------------------------------------------------
    def submit(self) -> datetime:
        if self.session.state is ExamState.SUBMITTED:
            raise TimerExpired("already submitted")
        if self.session.state is ExamState.DRAFT:
            raise ValueError("exam has not started")
        now = self._wall()
        self.session.state = ExamState.SUBMITTED
        self.session.submitted_at = now
        self.session.log(ExamEventType.SUBMITTED)
        return now
