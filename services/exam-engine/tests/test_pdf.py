"""PDF paper extraction tests, using a handcrafted minimal PDF."""

from __future__ import annotations

import pytest

from exam_engine import extract_paper
from exam_engine.pdf import PaperDocument


def build_pdf(lines: list[str]) -> bytes:
    """Build a minimal, valid single-page PDF containing `lines` as text."""
    escaped = []
    for line in lines:
        escaped.append(line.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)"))
    ops = ["BT", "/F1 12 Tf", "50 750 Td"]
    for i, line in enumerate(escaped):
        if i:
            ops.append("0 -16 Td")
        ops.append(f"({line}) Tj")
    ops.append("ET")
    stream = "\n".join(ops).encode("latin-1")

    bodies = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
    ]

    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for i, body in enumerate(bodies, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode("latin-1") + body + b"\nendobj\n"
    xref_pos = len(out)
    out += f"xref\n0 {len(bodies) + 1}\n".encode("latin-1")
    out += b"0000000000 65535 f \n"
    for off in offsets:
        out += f"{off:010d} 00000 n \n".encode("latin-1")
    out += (
        f"trailer\n<< /Size {len(bodies) + 1} /Root 1 0 R >>\n"
        f"startxref\n{xref_pos}\n%%EOF"
    ).encode("latin-1")
    return bytes(out)


def test_extracts_pages_and_detects_paper_metadata() -> None:
    pdf = build_pdf([
        "Cambridge IGCSE",
        "Chemistry 0620",
        "Paper 4 Theory (Extended)",
        "Candidates must answer all questions.",
        "Time allowed: 75 minutes",
        "1 (a) Define the term relative atomic mass",
        " (b) Explain what happens during electrolysis",
    ])
    paper = extract_paper(pdf, "chemistry_paper4.pdf")

    assert isinstance(paper, PaperDocument)
    assert paper.page_count == 1
    assert "Chemistry" in paper.full_text
    assert paper.detected_title is not None
    assert "Paper 4" in paper.detected_title
    assert paper.detected_duration_minutes == 75
    assert "1" in paper.detected_question_refs


def test_rejects_non_pdf_payload() -> None:
    with pytest.raises(ValueError, match="not a PDF"):
        extract_paper(b"<html>not a pdf</html>", "fake.pdf")


def test_unreadable_pdf_raises_value_error() -> None:
    with pytest.raises(ValueError):
        extract_paper(b"%PDF-1.4\ngarbage that pypdf cannot parse", "broken.pdf")


def test_blank_pdf_returns_none_detections_rather_than_guessing() -> None:
    paper = extract_paper(build_pdf([""]), "blank.pdf")
    assert paper.page_count == 1
    assert paper.detected_title is None
    assert paper.detected_duration_minutes is None
