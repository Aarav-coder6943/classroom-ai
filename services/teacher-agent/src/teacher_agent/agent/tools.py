"""Tool definitions exposed to the LLM.

Study mode exposes whiteboard, gesture and academic-memory tools; examination
mode exposes no tools at all, so the invigilator physically cannot write on
the board or coach during a live exam.
"""

from __future__ import annotations

from ..protocol import RoomMode
from ..providers.base import ToolSpec

_SHAPE_SCHEMA = {
    "type": "object",
    "properties": {
        "type": {"type": "string", "enum": ["line", "arrow", "rect", "circle", "text"]},
        "x": {"type": "number"},
        "y": {"type": "number"},
        "x2": {"type": "number"},
        "y2": {"type": "number"},
        "w": {"type": "number"},
        "h": {"type": "number"},
        "label": {"type": "string"},
    },
    "required": ["type", "x", "y"],
}

STUDY_TOOLS: list[ToolSpec] = [
    ToolSpec(
        name="write_equation",
        description=(
            "Write a mathematical expression on the whiteboard in LaTeX. "
            "Use this whenever you show working, a formula or a solution step. "
            "The board writes it with a handwriting animation while you speak."
        ),
        parameters={
            "type": "object",
            "properties": {
                "latex": {"type": "string", "description": "LaTeX, e.g. 'x = \\\\frac{-b \\\\pm \\\\sqrt{b^2-4ac}}{2a}'"},
                "label": {"type": "string", "description": "Short caption shown under the equation"},
                "animate": {"type": "boolean", "description": "Handwriting reveal animation (default true)"},
            },
            "required": ["latex"],
        },
    ),
    ToolSpec(
        name="plot_graph",
        description=(
            "Plot a function on the whiteboard graph area with labelled axes. "
            "Use for anything visual: quadratics, trig graphs, gradients, curves."
        ),
        parameters={
            "type": "object",
            "properties": {
                "expression": {"type": "string", "description": "Python-style expression in x, e.g. 'x**2 - 4*x + 3'"},
                "x_min": {"type": "number"},
                "x_max": {"type": "number"},
                "y_min": {"type": "number"},
                "y_max": {"type": "number"},
                "label": {"type": "string"},
                "animate": {"type": "boolean", "description": "Curve draw-in animation (default true)"},
            },
            "required": ["expression", "x_min", "x_max"],
        },
    ),
    ToolSpec(
        name="draw_diagram",
        description=(
            "Draw a simple labelled diagram (shapes on a 0-100 coordinate grid): "
            "circles, rectangles, lines, arrows and text labels. Use for physics/"
            "chemistry diagrams, geometry figures, force arrows, circuit sketches."
        ),
        parameters={
            "type": "object",
            "properties": {
                "description": {"type": "string", "description": "What the diagram shows"},
                "shapes": {"type": "array", "items": _SHAPE_SCHEMA},
                "animate": {"type": "boolean", "description": "Staggered shape reveal animation (default true)"},
            },
            "required": ["description", "shapes"],
        },
    ),
    ToolSpec(
        name="highlight_board",
        description="Draw attention to something already on the whiteboard by its id or caption.",
        parameters={
            "type": "object",
            "properties": {
                "target_id": {"type": "string", "description": "id of an earlier board command, if known"},
                "note": {"type": "string", "description": "Short spoken note, e.g. 'focus on the discriminant'"},
            },
        },
    ),
    ToolSpec(
        name="clear_board",
        description="Clear the whiteboard (e.g. when starting a new problem).",
        parameters={
            "type": "object",
            "properties": {
                "scope": {"type": "string", "enum": ["all", "teacher"]},
            },
        },
    ),
    ToolSpec(
        name="gesture",
        description=(
            "Play a body gesture on the avatar. Use sparingly and only when natural: "
            "wave (lesson start), nod (correct answer), think, point_to_board, "
            "write_on_board, explain, applaud, caution."
        ),
        parameters={
            "type": "object",
            "properties": {
                "name": {
                    "type": "string",
                    "enum": ["wave", "nod", "think", "point_to_board", "write_on_board", "explain", "applaud", "caution"],
                },
                "intensity": {"type": "number", "description": "0.0-1.0, default 0.6"},
            },
            "required": ["name"],
        },
    ),
    ToolSpec(
        name="focus_topic",
        description=(
            "Declare what subject/topic the lesson has moved to. Keeps lesson context "
            "and persistent memory accurate as the conversation progresses."
        ),
        parameters={
            "type": "object",
            "properties": {
                "subject_code": {"type": "string", "description": "e.g. 0620"},
                "topic_id": {"type": "string", "description": "Syllabus topic id if known"},
                "topic_name": {"type": "string", "description": "Free-text topic name if no syllabus topic id"},
            },
        },
    ),
    ToolSpec(
        name="record_mistake",
        description=(
            "Record a conceptual error the student made so it is remembered across "
            "lessons and feeds revision planning. Only for genuine mistakes, not for "
            "honestly wrong guesses you have not yet diagnosed."
        ),
        parameters={
            "type": "object",
            "properties": {
                "summary": {"type": "string", "description": "What went wrong, one sentence"},
                "topic_name": {"type": "string"},
                "diagnosis": {"type": "string", "description": "Root cause, e.g. 'sign error' or 'confused moles with mass'"},
            },
            "required": ["summary"],
        },
    ),
    ToolSpec(
        name="record_attempt",
        description=(
            "Record the outcome of a quick check question you set: correct, partial or "
            "incorrect. Updates topic mastery for the student."
        ),
        parameters={
            "type": "object",
            "properties": {
                "topic_id": {"type": "string", "description": "Known syllabus topic id (only if one exists)"},
                "topic_name": {"type": "string"},
                "outcome": {"type": "string", "enum": ["correct", "partial", "incorrect"]},
            },
            "required": ["outcome"],
        },
    ),
]


def build_tools(mode: RoomMode) -> list[ToolSpec]:
    if mode is RoomMode.EXAM:
        return []
    return list(STUDY_TOOLS)
