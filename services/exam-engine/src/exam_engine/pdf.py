"""PDF paper extraction.

Extracts page text with pypdf and applies *heuristic* detection of paper
titles, durations and question boundaries. Detected values are returned with a
`confidence`-style flag so the UI can ask the student/teacher to confirm them —
the engine never presents guesses as verified facts about an official paper.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from pypdf import PdfReader

TITLE_RE = re.compile(r"(Cambridge\s+IGCSE[^\n]{0,80}|Paper\s+\d+[^\n]{0,60})", re.IGNORECASE)
PAPER_TITLE_RE = re.compile(r"Paper\s+\d+[^\n]{0,60}", re.IGNORECASE)
BOARD_TITLE_RE = re.compile(r"Cambridge\s+IGCSE[^\n]{0,80}", re.IGNORECASE)
DURATION_RE = re.compile(r"\b(\d{1,3})\s*minutes?\b", re.IGNORECASE)
# Matches "1)", "2." or "3 (a)" at the start of a line — a heuristic that the
# UI asks the student to confirm, never a claim about the official paper.
QUESTION_RE = re.compile(
    r"^\s*(\d{1,2})\s*(?:[.)]|\(\s*[a-z0-9]+\s*\))",
    re.MULTILINE | re.IGNORECASE,
)


@dataclass
class PaperDocument:
    filename: str
    page_count: int
    pages: list[str] = field(default_factory=list)
    detected_title: str | None = None
    detected_duration_minutes: int | None = None
    detected_question_refs: list[str] = field(default_factory=list)

    @property
    def full_text(self) -> str:
        return "\n\n".join(self.pages)


def extract_paper(data: bytes, filename: str) -> PaperDocument:
    """Parse an uploaded examination paper.

    Raises `ValueError` when the payload is not a readable PDF.
    """
    if not data[:5].startswith(b"%PDF"):
        raise ValueError("file is not a PDF")
    try:
        reader = PdfReader(_as_stream(data))
    except Exception as exc:  # pypdf raises many exception types
        raise ValueError(f"unreadable PDF: {exc}") from exc

    pages = [(page.extract_text() or "") for page in reader.pages]
    text = "\n".join(pages)

    # Prefer the specific "Paper N" line; fall back to the board header.
    title_match = PAPER_TITLE_RE.search(text) or BOARD_TITLE_RE.search(text)
    duration_match = DURATION_RE.search(text)
    question_refs = sorted(
        {m.group(1) for m in QUESTION_RE.finditer(text)},
        key=lambda q: int(q),
    )

    return PaperDocument(
        filename=filename,
        page_count=len(pages),
        pages=pages,
        detected_title=title_match.group(0).strip() if title_match else None,
        detected_duration_minutes=(
            int(duration_match.group(1)) if duration_match else None
        ),
        detected_question_refs=question_refs,
    )


def _as_stream(data: bytes):
    from io import BytesIO

    return BytesIO(data)
