"""Marking tests: explicit mark schemes, normalised matching, no guessing."""

from exam_engine import MarkScheme, MarkSchemePoint, Submission, mark_submission
from exam_engine.marking import point_matches


def test_text_match_is_case_and_whitespace_insensitive() -> None:
    point = MarkSchemePoint(id="a", kind="text", value="oxidising agent")
    assert point_matches(point, "  The Oxidising   Agent ")
    assert not point_matches(point, "reducing agent")
    assert not point_matches(point, "")


def test_numeric_match_handles_fractions_and_tolerance() -> None:
    point = MarkSchemePoint(id="n", kind="numeric", value="0.5", tolerance=0.01)
    assert point_matches(point, "1/2")
    assert point_matches(point, "0.50")
    assert not point_matches(point, "0.9")

    exact = MarkSchemePoint(id="e", kind="numeric", value="9.81", tolerance=0.0)
    assert point_matches(exact, "9.81")
    assert not point_matches(exact, "9.8")


def test_regex_requires_full_match() -> None:
    point = MarkSchemePoint(id="r", kind="regex", value=r"\d+\s*m/s")
    assert point_matches(point, "12 m/s")
    assert not point_matches(point, "about 12 m/s")


def test_mark_submission_totals_and_mistake_report() -> None:
    schemes = [
        MarkScheme(question_ref="1", points=[
            MarkSchemePoint(id="1a", value="proton", marks=1),
            MarkSchemePoint(id="1b", value="nucleus", marks=1),
        ]),
        MarkScheme(question_ref="2", points=[
            MarkSchemePoint(id="2a", kind="numeric", value="16", tolerance=0.5, marks=2),
        ]),
    ]
    submission = Submission(session_id="s", answers={"1": "A proton", "2": "15.8"})
    results, awarded, available, mistakes = mark_submission(submission, schemes)

    assert available == 4
    assert awarded == 3  # 1a matched, 1b missed, 2a matched
    by_ref = {r.question_ref: r for r in results}
    assert by_ref["1"].marks_awarded == 1
    assert by_ref["1"].matched_point_ids == ["1a"]
    assert "nucleus" in by_ref["1"].feedback
    assert len(mistakes) == 1
    assert mistakes[0].startswith("Q1:")


def test_unanswered_question_awards_nothing() -> None:
    schemes = [MarkScheme(question_ref="3", points=[MarkSchemePoint(id="3a", value="energy")])]
    results, awarded, available, mistakes = mark_submission(
        Submission(session_id="s", answers={}), schemes
    )
    assert awarded == 0 and available == 1
    assert len(mistakes) == 1
    assert results[0].marks_awarded == 0
