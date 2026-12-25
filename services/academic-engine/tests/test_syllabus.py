"""Syllabus candidate extraction tests, using a handcrafted minimal PDF."""

from __future__ import annotations

import pytest

from academic_engine.syllabus import (
    extract_syllabus,
    extract_syllabus_candidates,
    topic_id,
)


def build_pdf(lines: list[str]) -> bytes:
    """Build a minimal, valid single-page PDF containing `lines` as text."""
    escaped = [
        line.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
        for line in lines
    ]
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


def test_extracts_numbered_topic_headings_and_links_parents() -> None:
    text = "\n".join([
        "Cambridge IGCSE Chemistry 0620 Syllabus",
        "Paper 4 Theory 75 minutes 80 marks",
        "1 The particulate nature of matter",
        "1.1 Kinetic particle theory",
        "1 describe the characteristics of solids, liquids and gases",
        "1.2 Diffusion",
        "2 Experimental techniques",
        "2.1 Methods of separation and purification",
        "2.2 Paper chromatography",
        "3.1.2 Sub-topic example",
    ])
    items = extract_syllabus_candidates(text, "0620")
    assert [c.number for c in items] == ["1", "1.1", "1.2", "2", "2.1", "2.2", "3.1.2"]
    by_number = {c.number: c for c in items}
    assert by_number["1"].name == "The particulate nature of matter"
    assert by_number["1"].id == "0620-1"
    assert by_number["1"].parent_id is None
    assert by_number["1.1"].id == "0620-1-1"
    assert by_number["1.1"].parent_id == "0620-1"
    # A heading whose intermediate parent is absent stays top-level.
    assert by_number["3.1.2"].parent_id is None
    # "Paper chromatography" is a real topic, not a rubric line.
    assert by_number["2.2"].name == "Paper chromatography"


def test_drops_sentences_duplicates_and_table_of_contents_leaders() -> None:
    text = "\n".join([
        "1 States of matter .... 12",
        "1.1 Diffusion",
        "1.1 Diffusion",
        "2.1 Chemical equations:",
        "3.1 Explain why the temperature rises?",
        "4.1 Marks are awarded for correct answers",
        "5.3 This topic heading is repeated",
        "6.1 this starts lowercase",
        "2.1",
        "1.2 Verdana",
        "1.2 Verdana",
    ])
    items = extract_syllabus_candidates(text, "0625")
    assert [(c.number, c.name) for c in items] == [
        ("1.1", "Diffusion"),
        ("5.3", "This topic heading is repeated"),
        ("1.2", "Verdana"),
    ]


def test_extract_syllabus_reads_pdf_metadata_and_candidates() -> None:
    pdf = build_pdf([
        "Subject content",
        "1 The particulate nature of matter",
        "1.1 Kinetic particle theory",
        "2 Experimental techniques",
    ])
    doc = extract_syllabus(pdf, "chemistry_syllabus.pdf", "0620")
    assert doc.filename == "chemistry_syllabus.pdf"
    assert doc.page_count == 1
    assert [c.id for c in doc.candidates] == ["0620-1", "0620-1-1", "0620-2"]


def test_extract_syllabus_rejects_non_pdf_and_garbage() -> None:
    with pytest.raises(ValueError, match="not a PDF"):
        extract_syllabus(b"<html>nope</html>", "fake.pdf", "0620")
    with pytest.raises(ValueError, match="unreadable PDF"):
        extract_syllabus(b"%PDF-1.4\ngarbage", "broken.pdf", "0620")


def test_topic_id_is_subject_scoped() -> None:
    assert topic_id("0606", "2.1.3") == "0606-2-1-3"
    assert topic_id("0620", "1") == "0620-1"
