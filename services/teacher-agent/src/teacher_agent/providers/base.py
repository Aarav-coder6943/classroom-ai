"""Provider-independent LLM interface.

Anything with a `stream()` implementation (Gemini today, local Ollama or
OpenAI-compatible servers later) can drive the teacher. Tool calling and
streaming text are the only capabilities the agent depends on.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Literal, Optional, Protocol


class ProviderError(RuntimeError):
    def __init__(self, code: str, message: str, recoverable: bool = True) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.recoverable = recoverable


@dataclass
class ToolCall:
    id: str
    name: str
    arguments: dict[str, Any]
    # Gemini thinking models reject replayed function calls that lost their
    # thought signature; other providers never set it. Carried verbatim from
    # the response part back into the next request's payload.
    thought_signature: str | None = None


@dataclass
class FunctionResult:
    call_id: str
    name: str
    response: dict[str, Any]


@dataclass
class Turn:
    """One assistant or user turn in the conversation history."""

    role: Literal["user", "assistant"]
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    results: list[FunctionResult] = field(default_factory=list)


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: dict[str, Any]  # JSON Schema object


@dataclass
class ChatRequest:
    system: str
    turns: list[Turn]
    tools: list[ToolSpec]
    model: str
    temperature: float = 0.7


@dataclass
class TextDelta:
    text: str


@dataclass
class ToolCallEvent:
    call: ToolCall


@dataclass
class DoneEvent:
    finish_reason: str = "stop"


ProviderEvent = TextDelta | ToolCallEvent | DoneEvent


class LLMProvider(Protocol):
    name: str

    def is_configured(self) -> bool: ...

    async def stream(self, request: ChatRequest) -> AsyncIterator[ProviderEvent]:
        """Yield text deltas and tool calls, then a single DoneEvent."""
        ...
