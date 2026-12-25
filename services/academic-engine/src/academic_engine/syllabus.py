"""Official syllabus document extraction.

Extracts *candidate* topic headings from an uploaded official syllabus PDF
using conservative, text-only heuristics. Candidates are suggestions for the
student to review, edit and confirm — this module never claims to reproduce
the authoritative wording of a syllabus, and no topic is saved anywhere until
the student confirms it against the uploaded document.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from io import BytesIO

from pypdf import PdfReader

# Matches numbered headings such as "1 The particulate nature of matter",
# "1.1 Kinetic particle theory" or "2.1.3 Something specific". Learning
# outcomes ("1 describe the ...") do not match because they are lowercase.
NUMBERED_HEADING_RE = re.compile(r"^\s*(\d{1,2}(?:\.\d{1,2}){0,2})\s+([A-Z][^\n]{2,110})$")

# Page furniture and paper rubric lines are not syllabus topics.
_RUBRIC_RES = (
    re.compile(r"\bPaper\s+\d", re.IGNORECASE),
    re.compile(r"\b(?:marks?|minutes?|hours?)\b", re.IGNORECASE),
    re.compile(r"\b(?:Cambridge|IGCSE|syllabus|appendix|contents|introduction)\b", re.IGNORECASE),
)

_SENTENCE_END = (".", "?", "!", ":", ";", ",")


@dataclass
class SyllabusCandidate:
    """A suggested topic heading with a stable, subject-scoped id."""

    number: str
    name: str
    id: str
    parent_id: str | None = None


@dataclass
class SyllabusDocument:
    filename: str
    page_count: int
    pages: list[str] = field(default_factory=list)
    candidates: list[SyllabusCandidate] = field(default_factory=list)

    @property
    def full_text(self) -> str:
        return "\n\n".join(self.pages)


def topic_id(subject_code: str, number: str) -> str:
    """Stable topic id from a syllabus section number, e.g. '0620-1-1'."""
    return f"{subject_code}-{number.replace('.', '-')}"


def extract_syllabus_candidates(text: str, subject_code: str, limit: int = 400) -> list[SyllabusCandidate]:
    """Return candidate topic headings found in `text`, in document order.

    Heuristics only: numbered lines with a capitalised, title-like phrase are
    kept; sentences, rubrics and table-of-contents leaders are dropped.
    Duplicate numbers or names keep the first occurrence.
    """
    raw: list[tuple[str, str]] = []
    seen_numbers: set[str] = set()
    seen_names: set[str] = set()
    for line in text.splitlines():
        match = NUMBERED_HEADING_RE.match(line.strip())
        if not match:
            continue
        number, name = match.group(1), " ".join(match.group(2).split())
        name = name.strip()
        if not _looks_like_topic(number, name):
            continue
        normalised = name.lower()
        if number in seen_numbers or normalised in seen_names:
            continue
        seen_numbers.add(number)
        seen_names.add(normalised)
        raw.append((number, name))
        if len(raw) >= limit:
            break

    ids = {number: topic_id(subject_code, number) for number, _ in raw}
    candidates: list[SyllabusCandidate] = []
    for number, name in raw:
        parent_number = number.rsplit(".", 1)[0] if "." in number else None
        candidates.append(
            SyllabusCandidate(
                number=number,
                name=name,
                id=ids[number],
                parent_id=ids.get(parent_number) if parent_number else None,
            )
        )
    return candidates


def _looks_like_topic(number: str, name: str) -> bool:
    if not name or name.endswith(_SENTENCE_END) or ".." in name or "…" in name:
        return False
    words = name.split()
    if len(words) < 1 or len(words) > 16:
        return False
    parts = [int(p) for p in number.split(".")]
    if parts[0] < 1 or parts[0] > 40 or any(p < 1 or p > 30 for p in parts[1:]):
        return False
    if any(rx.search(name) for rx in _RUBRIC_RES):
        return False
    return True


def extract_syllabus(data: bytes, filename: str, subject_code: str) -> SyllabusDocument:
    """Parse an uploaded official syllabus PDF.

    Raises `ValueError` when the payload is not a readable PDF.
    """
    if not data[:5].startswith(b"%PDF"):
        raise ValueError("file is not a PDF")
    try:
        reader = PdfReader(BytesIO(data))
    except Exception as exc:  # pypdf raises many exception types
        raise ValueError(f"unreadable PDF: {exc}") from exc

    pages = [(page.extract_text() or "") for page in reader.pages]
    return SyllabusDocument(
        filename=filename,
        page_count=len(pages),
        pages=pages,
        candidates=extract_syllabus_candidates("\n".join(pages), subject_code),
    )
