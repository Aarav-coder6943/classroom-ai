"""Post-examination marking against an explicit mark scheme.

Mark schemes are supplied (uploaded or authored) — never invented. Matching
modes:
  * text    — normalised substring/phrase match
  * regex   — full-match regular expression
  * numeric — float comparison with tolerance (covers "0.5", "1/2", "5.0e1")
"""

from __future__ import annotations

import re
from typing import Iterable

from .models import MarkResult, MarkScheme, MarkSchemePoint, Submission


def _normalise(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def _to_float(text: str) -> float | None:
    cleaned = text.strip().rstrip(".,;:")
    # allow simple fractions like 1/2
    if "/" in cleaned:
        parts = cleaned.split("/")
        if len(parts) == 2:
            try:
                return float(parts[0]) / float(parts[1])
            except (ValueError, ZeroDivisionError):
                return None
    try:
        return float(cleaned)
    except ValueError:
        return None


def point_matches(point: MarkSchemePoint, answer: str) -> bool:
    if not answer.strip():
        return False
    if point.kind == "regex":
        return re.fullmatch(point.value.strip(), answer.strip(), re.IGNORECASE) is not None
    if point.kind == "numeric":
        value = _to_float(answer)
        if value is None:
            return False
        target = _to_float(point.value)
        if target is None:
            return False
        return abs(value - target) <= point.tolerance
    return _normalise(point.value) in _normalise(answer)


def mark_submission(
    submission: Submission,
    schemes: Iterable[MarkScheme],
) -> tuple[list[MarkResult], float, float, list[str]]:
    """Returns (per-question results, awarded, available, mistake summaries)."""
    results: list[MarkResult] = []
    awarded_total = 0.0
    available_total = 0.0
    mistakes: list[str] = []

    for scheme in schemes:
        answer = submission.answers.get(scheme.question_ref, "")
        matched: list[str] = []
        earned = 0.0
        missed_labels: list[str] = []
        for point in scheme.points:
            if point_matches(point, answer):
                matched.append(point.id)
                earned += point.marks
            else:
                missed_labels.append(point.value)
        available = sum(p.marks for p in scheme.points)
        awarded_total += earned
        available_total += available

        feedback = (
            "All mark-scheme points matched."
            if not missed_labels
            else "Missing: " + "; ".join(missed_labels)
        )
        if missed_labels:
            mistakes.append(f"Q{scheme.question_ref}: {feedback}")

        results.append(
            MarkResult(
                question_ref=scheme.question_ref,
                marks_awarded=earned,
                marks_available=available,
                matched_point_ids=matched,
                feedback=feedback,
            )
        )

    return results, awarded_total, available_total, mistakes
