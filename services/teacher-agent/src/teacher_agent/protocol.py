"""WebSocket protocol for the classroom channel.

This is the single source of truth for the Python side of the contract; the
TypeScript mirror lives in `packages/shared/src/protocol.ts`. Keep them in sync
— contract tests in both suites depend on the event names below.
"""

from __future__ import annotations

from enum import Enum
from typing import Annotated, Any, Literal, Optional, Union

from pydantic import BaseModel, Field

PROTOCOL_VERSION = 1


class Personality(str, Enum):
    FRIENDLY_TUTOR = "friendly_tutor"
    SCHOOLTEACHER = "schoolteacher"
    STRICT_PROFESSOR = "strict_professor"
    INVIGILATOR = "invigilator"


class RoomMode(str, Enum):
    STUDY = "study"
    EXAM = "exam"


# --------------------------------------------------------------------------
# Client → server
# --------------------------------------------------------------------------


class Hello(BaseModel):
    type: Literal["hello"] = "hello"
    token: str = ""
    mode: RoomMode = RoomMode.STUDY
    personality: Personality = Personality.FRIENDLY_TUTOR
    subject_code: Optional[str] = None
    topic_id: Optional[str] = None
    student_id: Optional[str] = None  # only used when dev_auth_bypass is enabled
    protocol_version: int = PROTOCOL_VERSION


class UserMessage(BaseModel):
    type: Literal["user_message"] = "user_message"
    turn_id: str
    text: str = Field(min_length=1, max_length=8000)


class UserInterim(BaseModel):
    type: Literal["user_interim"] = "user_interim"
    turn_id: str
    text: str = Field(default="", max_length=8000)


class Interrupt(BaseModel):
    type: Literal["interrupt"] = "interrupt"
    turn_id: str
    reason: str = "barge_in"


class Ping(BaseModel):
    type: Literal["ping"] = "ping"


ClientEvent = Annotated[
    Union[Hello, UserMessage, UserInterim, Interrupt, Ping],
    Field(discriminator="type"),
]


# --------------------------------------------------------------------------
# Server → client
# --------------------------------------------------------------------------


class HistoryMessage(BaseModel):
    role: Literal["user", "assistant"]
    text: str


class SessionContext(BaseModel):
    subject_code: Optional[str] = None
    topic_id: Optional[str] = None
    topic_name: Optional[str] = None
    weak_topics: list[str] = Field(default_factory=list)
    provider_configured: bool = False


class SessionReady(BaseModel):
    type: Literal["session_ready"] = "session_ready"
    session_id: str
    mode: RoomMode
    personality: Personality
    teacher_name: str
    provider_configured: bool
    history: list[HistoryMessage] = Field(default_factory=list)
    context: SessionContext = Field(default_factory=SessionContext)


class AssistantDelta(BaseModel):
    type: Literal["assistant_delta"] = "assistant_delta"
    turn_id: str
    text: str


class AssistantMessage(BaseModel):
    type: Literal["assistant_message"] = "assistant_message"
    turn_id: str
    text: str


class WhiteboardEvent(BaseModel):
    type: Literal["whiteboard"] = "whiteboard"
    turn_id: str
    command: dict[str, Any]


class GestureEvent(BaseModel):
    type: Literal["gesture"] = "gesture"
    turn_id: str
    name: str
    intensity: float = 0.6


class ContextUpdate(BaseModel):
    type: Literal["context_update"] = "context_update"
    context: SessionContext


class TurnCancelled(BaseModel):
    type: Literal["turn_cancelled"] = "turn_cancelled"
    turn_id: str


class ErrorEvent(BaseModel):
    type: Literal["error"] = "error"
    code: str
    message: str
    recoverable: bool = True
    turn_id: Optional[str] = None


class Pong(BaseModel):
    type: Literal["pong"] = "pong"


ServerEvent = Annotated[
    Union[
        SessionReady,
        AssistantDelta,
        AssistantMessage,
        WhiteboardEvent,
        GestureEvent,
        ContextUpdate,
        TurnCancelled,
        ErrorEvent,
        Pong,
    ],
    Field(discriminator="type"),
]


def encode(model: BaseModel) -> str:
    return model.model_dump_json()
