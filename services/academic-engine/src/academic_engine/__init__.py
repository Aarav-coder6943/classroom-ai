"""Academic engine: subject specifications, mastery tracking and revision planning.

Syllabus *content* (topics, learning objectives, marking rules) must come from
uploaded official documents — this package never invents syllabus specifications.
"""

from .models import (
    MasteryRecord,
    Mistake,
    RevisionRecommendation,
    StudentProgress,
    SubjectSpec,
    Topic,
)
from .subjects import KNOWN_SUBJECTS, get_subject
from .mastery import apply_attempt, build_recommendations, mastery_decay

__all__ = [
    "MasteryRecord",
    "Mistake",
    "RevisionRecommendation",
    "StudentProgress",
    "SubjectSpec",
    "Topic",
    "KNOWN_SUBJECTS",
    "get_subject",
    "apply_attempt",
    "build_recommendations",
    "mastery_decay",
]
