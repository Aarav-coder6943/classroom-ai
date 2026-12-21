"""The teacher agent: one conversation loop per classroom session.

Responsibilities: build the prompt, stream model output, execute tool calls
(whiteboard / gesture / memory) as they arrive so the board updates *while*
the teacher is still speaking, feed results back to the model, and stop
promptly when the student interrupts.
"""

from __future__ import annotations

import logging
from typing import Awaitable, Callable

from pydantic import ValidationError

from ..config import Settings
from ..memory import SessionState
from ..protocol import (
    AssistantDelta,
    AssistantMessage,
    ContextUpdate,
    GestureEvent,
    ServerEvent,
    TurnCancelled,
    WhiteboardEvent,
)
from ..providers.base import (
    ChatRequest,
    DoneEvent,
    FunctionResult,
    LLMProvider,
    ProviderError,
    TextDelta,
    ToolCall,
    ToolCallEvent,
    Turn,
)
from .prompts import build_system_prompt
from .tools import build_tools
from .whiteboard_commands import parse_command

logger = logging.getLogger(__name__)

MAX_TOOL_ITERATIONS = 4

GESTURE_NAMES = {
    "wave",
    "nod",
    "think",
    "point_to_board",
    "write_on_board",
    "explain",
    "applaud",
    "caution",
}

EmitFn = Callable[[ServerEvent], Awaitable[None]]
CancelFn = Callable[[], bool]


class TeacherAgent:
    def __init__(
        self,
        provider: LLMProvider,
        state: SessionState,
        settings: Settings,
        emit: EmitFn,
        is_cancelled: CancelFn,
        time_remaining: Callable[[], str | None] | None = None,
    ) -> None:
        self.provider = provider
        self.state = state
        self.settings = settings
        self.emit = emit
        self.is_cancelled = is_cancelled
        self.time_remaining = time_remaining or (lambda: None)

    # ------------------------------------------------------------------
    def _system_prompt(self) -> str:
        subject_title = None
        if self.state.subject_code:
            from academic_engine.subjects import get_subject

            spec = get_subject(self.state.subject_code)
            subject_title = spec.title if spec else None

        return build_system_prompt(
            self.settings.teacher_name,
            self.state.personality,
            self.state.mode,
            subject_code=self.state.subject_code,
            subject_title=subject_title,
            topic_name=self.state.topic_name,
            weak_topics=self.state.weak_topics,
            lesson_notes=self.state.lesson_notes,
            time_remaining=self.time_remaining(),
        )

    # ------------------------------------------------------------------
    async def handle_user_message(self, turn_id: str, text: str) -> None:
        """Process one student utterance end-to-end."""
        self.state.turns.append(Turn(role="user", text=text))
        self.state.trim()

        if not self.provider.is_configured():
            await self.emit(
                _error(
                    "provider_not_configured",
                    "The AI provider is not configured on the server. "
                    "Set GEMINI_API_KEY in the backend .env file (see .env.example), "
                    "then reconnect.",
                    turn_id=turn_id,
                )
            )
            return

        tools = build_tools(self.state.mode)
        model = self.settings.model_reasoning
        spoken: list[str] = []  # accumulates across tool iterations

        for _iteration in range(MAX_TOOL_ITERATIONS):
            if self.is_cancelled():
                await self.emit(TurnCancelled(turn_id=turn_id))
                return

            iteration_text: list[str] = []
            tool_calls: list[ToolCall] = []
            results: list[FunctionResult] = []
            finished = False

            request = ChatRequest(
                system=self._system_prompt(),
                turns=list(self.state.turns),  # snapshot: history keeps growing after this call
                tools=tools,
                model=model,
            )

            try:
                async for event in self.provider.stream(request):
                    if self.is_cancelled():
                        self._record_partial(spoken, tool_calls)
                        await self.emit(TurnCancelled(turn_id=turn_id))
                        return

                    if isinstance(event, TextDelta):
                        iteration_text.append(event.text)
                        spoken.append(event.text)
                        await self.emit(AssistantDelta(turn_id=turn_id, text=event.text))
                    elif isinstance(event, ToolCallEvent):
                        tool_calls.append(event.call)
                        result = await self._execute_tool(turn_id, event.call)
                        if result is not None:
                            results.append(result)
                    elif isinstance(event, DoneEvent):
                        finished = True
            except ProviderError as exc:
                await self.emit(_error(exc.code, exc.message, exc.recoverable, turn_id))
                # keep whatever was already spoken as context
                self._record_partial(spoken, tool_calls)
                return
            except Exception:
                logger.exception("teacher turn failed")
                await self.emit(
                    _error(
                        "internal_error",
                        "The teacher hit an unexpected error. Please try again.",
                        turn_id=turn_id,
                    )
                )
                self._record_partial(spoken, tool_calls)
                return

            if tool_calls and results:
                # Hand tool results back to the model for its spoken follow-up.
                self.state.turns.append(
                    Turn(
                        role="assistant",
                        text="".join(iteration_text),
                        tool_calls=tool_calls,
                    )
                )
                self.state.turns.append(Turn(role="user", results=results))
                continue

            if tool_calls and not results:
                logger.warning("tool calls produced no results: %s", [c.name for c in tool_calls])

            # Final spoken turn for this user message.
            final_text = "".join(spoken)
            self.state.turns.append(Turn(role="assistant", text=final_text))
            self.state.trim()
            await self.emit(AssistantMessage(turn_id=turn_id, text=final_text))
            return

        # Exhausted tool iterations — close the turn with whatever we have.
        final_text = "".join(spoken)
        self.state.turns.append(Turn(role="assistant", text=final_text))
        self.state.trim()
        await self.emit(AssistantMessage(turn_id=turn_id, text=final_text))

    # ------------------------------------------------------------------
    def _record_partial(self, partial_text: list[str], tool_calls: list[ToolCall]) -> None:
        text = "".join(partial_text).strip()
        if text or tool_calls:
            self.state.turns.append(
                Turn(role="assistant", text=text, tool_calls=tool_calls)
            )
            self.state.trim()

    async def _execute_tool(self, turn_id: str, call: ToolCall) -> FunctionResult | None:
        """Run a tool for real: board commands are validated, then emitted."""
        try:
            if call.name in (
                "write_equation",
                "plot_graph",
                "draw_diagram",
                "highlight_board",
                "clear_board",
            ):
                command = self._board_command(call)
                await self.emit(WhiteboardEvent(turn_id=turn_id, command=command))
                return FunctionResult(
                    call_id=call.id,
                    name=call.name,
                    response={"ok": True, "command_id": command["id"]},
                )

            if call.name == "gesture":
                name = str(call.arguments.get("name", ""))
                if name not in GESTURE_NAMES:
                    return FunctionResult(
                        call_id=call.id, name=call.name,
                        response={"ok": False, "error": f"unknown gesture '{name}'"},
                    )
                intensity = float(call.arguments.get("intensity", 0.6))
                await self.emit(
                    GestureEvent(
                        turn_id=turn_id,
                        name=name,
                        intensity=max(0.0, min(1.0, intensity)),
                    )
                )
                return FunctionResult(call_id=call.id, name=call.name, response={"ok": True})

            if call.name == "focus_topic":
                self.state.focus(
                    subject_code=call.arguments.get("subject_code"),
                    topic_id=call.arguments.get("topic_id"),
                    topic_name=call.arguments.get("topic_name"),
                )
                await self.emit(
                    ContextUpdate(context=self.state.context(self.provider.is_configured()))
                )
                return FunctionResult(call_id=call.id, name=call.name, response={"ok": True})

            if call.name == "record_mistake":
                self.state.record_mistake(
                    summary=str(call.arguments.get("summary", "")),
                    diagnosis=call.arguments.get("diagnosis"),
                )
                return FunctionResult(call_id=call.id, name=call.name, response={"ok": True})

            if call.name == "record_attempt":
                record = self.state.record_attempt(
                    outcome=str(call.arguments.get("outcome", "partial")),
                    topic_id=call.arguments.get("topic_id"),
                )
                return FunctionResult(
                    call_id=call.id,
                    name=call.name,
                    response={
                        "ok": True,
                        "mastery_updated": record is not None,
                        "note": (
                            "mastery updated"
                            if record is not None
                            else "attempt recorded without mastery update: unknown topic_id"
                        ),
                    },
                )

            return FunctionResult(
                call_id=call.id, name=call.name, response={"ok": False, "error": "unknown tool"}
            )
        except ValidationError as exc:
            logger.warning("invalid tool call %s: %s", call.name, exc)
            return FunctionResult(
                call_id=call.id,
                name=call.name,
                response={"ok": False, "error": "invalid_arguments", "detail": str(exc)[:400]},
            )

    def _board_command(self, call: ToolCall) -> dict:
        args = dict(call.arguments)
        if call.name == "highlight_board":
            args["kind"] = "highlight"
        elif call.name == "clear_board":
            args.setdefault("kind", "clear")
            args["scope"] = args.pop("scope", "all")
        else:
            args["kind"] = call.name  # write_equation | plot_graph | draw_diagram
        if call.name == "erase_board":
            args["kind"] = "erase"
        command = parse_command(args)
        return command.model_dump(mode="json")


def _error(code: str, message: str, recoverable: bool = True, turn_id: str | None = None):
    from ..protocol import ErrorEvent

    return ErrorEvent(code=code, message=message, recoverable=recoverable, turn_id=turn_id)
