"""Structured whiteboard commands.

The teacher never emits free-form drawing prose. Every board action is one of
these validated commands, which the frontend executes deterministically.
Mirrors `packages/whiteboard/src/commands.ts`.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, Field, TypeAdapter, ValidationError


class Position(BaseModel):
    x: float = 0
    y: float = 0


class WriteEquation(BaseModel):
    kind: Literal["write_equation"] = "write_equation"
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    latex: str = Field(min_length=1, max_length=2000)
    label: Optional[str] = None
    animate: bool = True
    position: Position = Field(default_factory=Position)


class PlotGraph(BaseModel):
    kind: Literal["plot_graph"] = "plot_graph"
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    expression: str = Field(min_length=1, max_length=500)
    x_min: float
    x_max: float
    y_min: Optional[float] = None
    y_max: Optional[float] = None
    label: Optional[str] = None
    animate: bool = True


class DiagramShape(BaseModel):
    type: Literal["line", "arrow", "rect", "circle", "text"]
    x: float
    y: float
    x2: Optional[float] = None
    y2: Optional[float] = None
    w: Optional[float] = None
    h: Optional[float] = None
    label: Optional[str] = None


class DrawDiagram(BaseModel):
    kind: Literal["draw_diagram"] = "draw_diagram"
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    description: str = ""
    shapes: list[DiagramShape] = Field(min_length=1, max_length=60)
    position: Position = Field(default_factory=Position)
    animate: bool = True


class Highlight(BaseModel):
    kind: Literal["highlight"] = "highlight"
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    target_id: Optional[str] = None
    note: Optional[str] = None


class Erase(BaseModel):
    kind: Literal["erase"] = "erase"
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    target_id: Optional[str] = None


class ClearBoard(BaseModel):
    kind: Literal["clear"] = "clear"
    id: str = Field(default_factory=lambda: uuid.uuid4().hex[:12])
    scope: Literal["all", "teacher"] = "all"


WhiteboardCommand = Annotated[
    Union[WriteEquation, PlotGraph, DrawDiagram, Highlight, Erase, ClearBoard],
    Field(discriminator="kind"),
]

_adapter: TypeAdapter[WhiteboardCommand] = TypeAdapter(WhiteboardCommand)


def parse_command(data: dict[str, Any]) -> WhiteboardCommand:
    """Validate a model-supplied command dict. Raises `ValidationError`."""
    return _adapter.validate_python(data)


# JSON Schema advertised to the LLM for the `write_board` tool -------------
DRAW_DIAGRAM_JSON_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "kind": {"type": "string", "enum": ["write_equation"]},
        "latex": {"type": "string"},
        "label": {"type": "string"},
        "animate": {"type": "boolean"},
    },
    "required": ["kind", "latex"],
}
