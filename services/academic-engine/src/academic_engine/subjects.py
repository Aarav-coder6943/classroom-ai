"""Curated subject registry.

Cambridge IGCSE subject codes and titles are public board identifiers.
Topic-level content is deliberately NOT stored here: it must be derived from
official syllabus documents uploaded through the application, so the platform
never invents or misrepresents a syllabus specification.
"""

from __future__ import annotations

from .models import SubjectSpec

CAMBRIDGE_IGCSE_SUBJECTS: list[SubjectSpec] = [
    SubjectSpec(
        code="0606",
        title="Mathematics (Additional)",
        description="Cambridge IGCSE Additional Mathematics 0606.",
    ),
    SubjectSpec(
        code="0620",
        title="Chemistry",
        description="Cambridge IGCSE Chemistry 0620.",
    ),
    SubjectSpec(
        code="0625",
        title="Physics",
        description="Cambridge IGCSE Physics 0625.",
    ),
]

KNOWN_SUBJECTS: dict[str, SubjectSpec] = {s.code: s for s in CAMBRIDGE_IGCSE_SUBJECTS}


def get_subject(code: str) -> SubjectSpec | None:
    return KNOWN_SUBJECTS.get(code)
