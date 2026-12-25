"""Teacher agent behaviour tests.

`FakeProvider` is test infrastructure: it scripts a provider stream so the
agent loop, tool dispatch, memory writes and interruption handling can be
verified deterministically. The product never serves scripted replies.
"""

from __future__ import annotations

import asyncio
from typing import AsyncIterator

import pytest
from pydantic import ValidationError

from teacher_agent.agent import TeacherAgent
from teacher_agent.agent.personalities import PERSONAS
from teacher_agent.agent.prompts import build_system_prompt
from teacher_agent.agent.whiteboard_commands import parse_command
from teacher_agent.config import Settings
from teacher_agent.memory import ConversationStore
from teacher_agent.protocol import (
    AssistantDelta,
    AssistantMessage,
    ErrorEvent,
    GestureEvent,
    Personality,
    RoomMode,
    ServerEvent,
    TurnCancelled,
    WhiteboardEvent,
)
from teacher_agent.providers.base import (
    ChatRequest,
    DoneEvent,
    ProviderEvent,
    TextDelta,
    ToolCall,
    ToolCallEvent,
    ToolSpec,
)


class FakeProvider:
    """Replays a scripted sequence of stream events for every request."""

    name = "fake"

    def __init__(self, script: list[list[ProviderEvent]], configured: bool = True) -> None:
        self.script = script
        self.configured = configured
        self.requests: list[ChatRequest] = []

    def is_configured(self) -> bool:
        return self.configured

    async def stream(self, request: ChatRequest) -> AsyncIterator[ProviderEvent]:
        self.requests.append(request)
        step = self.script.pop(0) if self.script else [DoneEvent()]
        for event in step:
            yield event


def _settings(**kwargs) -> Settings:
    return Settings(_env_file=None, gemini_api_key="test-key", **kwargs)


def _run_agent(
    provider: FakeProvider,
    mode: RoomMode = RoomMode.STUDY,
    personality: Personality = Personality.SCHOOLTEACHER,
    message: str = "Explain simultaneous equations.",
    cancelled: bool = False,
    subject_code: str | None = "0606",
    store: ConversationStore | None = None,
) -> tuple[list[ServerEvent], ConversationStore]:
    store = store or ConversationStore()
    existing = store.by_student("s1")
    state = existing[-1] if existing else store.create(
        student_id="s1", mode=mode, personality=personality, subject_code=subject_code
    )
    events: list[ServerEvent] = []

    async def emit(event: ServerEvent) -> None:
        events.append(event)

    cancel_flag = {"value": cancelled}

    agent = TeacherAgent(
        provider=provider,
        state=state,
        settings=_settings(),
        emit=emit,
        is_cancelled=lambda: cancel_flag["value"],
    )
    asyncio.run(agent.handle_user_message("t1", message))
    return events, store


# -- streaming ----------------------------------------------------------


def test_streams_deltas_then_final_message() -> None:
    provider = FakeProvider(
        [[TextDelta("Let's "), TextDelta("solve this together."), DoneEvent()]]
    )
    events, store = _run_agent(provider)

    deltas = [e for e in events if isinstance(e, AssistantDelta)]
    finals = [e for e in events if isinstance(e, AssistantMessage)]
    assert [d.text for d in deltas] == ["Let's ", "solve this together."]
    assert len(finals) == 1
    assert finals[0].text == "Let's solve this together."

    # context is retained for the next turn
    state = store.by_student("s1")[0]
    assert [t.role for t in state.turns] == ["user", "assistant"]
    assert state.turns[1].text == "Let's solve this together."


def test_follow_up_turn_includes_previous_context() -> None:
    provider = FakeProvider(
        [
            [TextDelta("Hi."), DoneEvent()],
            [TextDelta("Second reply."), DoneEvent()],
        ]
    )
    store = ConversationStore()
    _run_agent(provider, message="first", store=store)
    _run_agent(provider, message="second", store=store)

    second_request = provider.requests[1]
    roles = [t.role for t in second_request.turns]
    texts = [t.text for t in second_request.turns]
    assert roles == ["user", "assistant", "user"]
    assert texts[0] == "first"
    assert texts[1] == "Hi."
    assert texts[2] == "second"

    # once the second reply completes, the full four-turn history is retained
    state = store.by_student("s1")[0]
    assert [t.role for t in state.turns] == ["user", "assistant", "user", "assistant"]
    assert state.turns[3].text == "Second reply."


def test_system_prompt_carries_identity_personality_and_subject() -> None:
    prompt = build_system_prompt(
        "Ms. Priya Sharma",
        Personality.STRICT_PROFESSOR,
        RoomMode.STUDY,
        subject_code="0620",
        subject_title="Chemistry",
        topic_name="Stoichiometry",
        weak_topics=["Mole calculations"],
        lesson_notes=["[2026-12-20] Mistake: mixed up mass and moles"],
    )
    assert "Ms. Priya Sharma" in prompt
    assert "never claim to be an AI" in prompt
    assert "Strict professor" in prompt
    assert "Chemistry (0620)" in prompt
    assert "Mole calculations" in prompt
    assert "mixed up mass and moles" in prompt
    assert "voice" in prompt.lower()


def test_exam_prompt_blocks_teaching() -> None:
    prompt = build_system_prompt(
        "Mr. Invigilator", Personality.INVIGILATOR, RoomMode.EXAM, time_remaining="12:00"
    )
    assert "examination" in prompt.lower()
    assert "Do not explain, hint, coach" in prompt
    assert "12:00" in prompt


# -- tools --------------------------------------------------------------


def test_whiteboard_tool_call_emits_structured_command() -> None:
    provider = FakeProvider(
        [
            [
                TextDelta("Watch this."),
                ToolCallEvent(
                    call=ToolCall(
                        id="c1",
                        name="write_equation",
                        arguments={"latex": "x + y = 10", "label": "first equation"},
                    )
                ),
                DoneEvent(),
            ],
            [TextDelta("That is the first equation."), DoneEvent()],
        ]
    )
    events, store = _run_agent(provider)

    board_events = [e for e in events if isinstance(e, WhiteboardEvent)]
    assert len(board_events) == 1
    command = board_events[0].command
    assert command["kind"] == "write_equation"
    assert command["latex"] == "x + y = 10"
    assert command["id"]  # server assigns a stable id

    # the model received the tool result and produced a follow-up
    assert len(provider.requests) == 2
    follow_up = provider.requests[1]
    assert follow_up.turns[-1].results[0].response["ok"] is True
    assert follow_up.turns[-2].tool_calls[0].name == "write_equation"

    finals = [e for e in events if isinstance(e, AssistantMessage)]
    assert finals[0].text == "Watch this.That is the first equation."


def test_gesture_tool_emits_gesture_event() -> None:
    provider = FakeProvider(
        [
            [
                ToolCallEvent(call=ToolCall(id="c1", name="gesture", arguments={"name": "nod"})),
                DoneEvent(),
            ],
            [TextDelta("Right."), DoneEvent()],
        ]
    )
    events, _ = _run_agent(provider)
    gestures = [e for e in events if isinstance(e, GestureEvent)]
    assert len(gestures) == 1
    assert gestures[0].name == "nod"


def test_unknown_gesture_is_rejected_not_executed() -> None:
    provider = FakeProvider(
        [
            [
                ToolCallEvent(call=ToolCall(id="c1", name="gesture", arguments={"name": "backflip"})),
                DoneEvent(),
            ],
            [TextDelta("ok"), DoneEvent()],
        ]
    )
    events, _ = _run_agent(provider)
    assert not any(isinstance(e, GestureEvent) for e in events)
    follow_up = provider.requests[1]
    assert follow_up.turns[-1].results[0].response["ok"] is False


def test_malformed_whiteboard_command_returns_error_to_model() -> None:
    provider = FakeProvider(
        [
            [
                ToolCallEvent(call=ToolCall(id="c1", name="write_equation", arguments={"latex": ""})),
                DoneEvent(),
            ],
            [TextDelta("Let me rephrase."), DoneEvent()],
        ]
    )
    events, _ = _run_agent(provider)
    assert not any(isinstance(e, WhiteboardEvent) for e in events)
    follow_up = provider.requests[1]
    assert follow_up.turns[-1].results[0].response["ok"] is False


def test_exam_mode_exposes_no_tools() -> None:
    provider = FakeProvider([[TextDelta("Proceed."), DoneEvent()]])
    _run_agent(provider, mode=RoomMode.EXAM, personality=Personality.INVIGILATOR)
    assert provider.requests[0].tools == []


def test_study_mode_exposes_teaching_tools() -> None:
    provider = FakeProvider([[TextDelta("Hello."), DoneEvent()]])
    _run_agent(provider)
    names = [t.name for t in provider.requests[0].tools]
    assert "write_equation" in names
    assert "record_mistake" in names
    assert "gesture" in names


# -- interruption -------------------------------------------------------


def test_interruption_stops_turn_and_emits_cancelled() -> None:
    provider = FakeProvider(
        [[TextDelta("I was going to say "), TextDelta("more"), DoneEvent()]]
    )
    events, store = _run_agent(provider, cancelled=True)
    assert any(isinstance(e, TurnCancelled) for e in events)
    assert not any(isinstance(e, AssistantMessage) for e in events)


def test_interruption_mid_stream_keeps_partial_context() -> None:
    """When the student barges in, the partial reply stays in history."""
    # Simulate: cancellation flips on after the first delta is observed.
    provider = FakeProvider(
        [[TextDelta("partial "), TextDelta("thought"), DoneEvent()],
         [TextDelta("new answer"), DoneEvent()]]
    )
    store = ConversationStore()
    state = store.create(student_id="s1", mode=RoomMode.STUDY,
                         personality=Personality.FRIENDLY_TUTOR)
    events: list[ServerEvent] = []
    flag = {"value": False}

    async def emit(event: ServerEvent) -> None:
        events.append(event)
        if isinstance(event, AssistantDelta):
            flag["value"] = True  # student starts talking over the teacher

    agent = TeacherAgent(
        provider=provider, state=state, settings=_settings(), emit=emit,
        is_cancelled=lambda: flag["value"],
    )
    asyncio.run(agent.handle_user_message("t1", "first question"))

    assert any(isinstance(e, TurnCancelled) for e in events)
    assert state.turns[-1].role == "assistant"
    assert state.turns[-1].text.startswith("partial")


# -- provider not configured -------------------------------------------


def test_unconfigured_provider_reports_clear_error_without_faking_ai() -> None:
    provider = FakeProvider([], configured=False)
    events, _ = _run_agent(provider)
    errors = [e for e in events if isinstance(e, ErrorEvent)]
    assert len(errors) == 1
    assert errors[0].code == "provider_not_configured"
    assert "GEMINI_API_KEY" in errors[0].message
    assert not any(isinstance(e, AssistantMessage) for e in events)


# -- academic memory ----------------------------------------------------


def test_focus_and_mistake_tools_update_memory() -> None:
    provider = FakeProvider(
        [
            [
                ToolCallEvent(call=ToolCall(id="c1", name="focus_topic",
                                            arguments={"subject_code": "0620",
                                                       "topic_name": "Electrolysis"})),
                ToolCallEvent(call=ToolCall(id="c2", name="record_mistake",
                                            arguments={"summary": "thought anode was negative in electrolysis",
                                                       "diagnosis": "forgotten electron flow direction"})),
                DoneEvent(),
            ],
            [TextDelta("Noted."), DoneEvent()],
        ]
    )
    _, store = _run_agent(provider, subject_code="0620")
    state = store.by_student("s1")[0]
    assert state.topic_name == "Electrolysis"
    assert len(state.mistakes) == 1
    assert "anode" in state.mistakes[0].summary
    assert any("Electrolysis" in note for note in state.lesson_notes)


def test_record_attempt_without_known_topic_does_not_invent_one() -> None:
    provider = FakeProvider(
        [
            [
                ToolCallEvent(call=ToolCall(id="c1", name="record_attempt",
                                            arguments={"topic_name": "Invented topic",
                                                       "outcome": "correct"})),
                DoneEvent(),
            ],
            [TextDelta("Good."), DoneEvent()],
        ]
    )
    events, store = _run_agent(provider)
    state = store.by_student("s1")[0]
    assert state.mastery == {}
    follow_up = provider.requests[1]
    assert follow_up.turns[-1].results[0].response["mastery_updated"] is False


# -- whiteboard command schemas ----------------------------------------


def test_all_board_command_kinds_validate() -> None:
    assert parse_command({"kind": "write_equation", "latex": "E=mc^2"}).kind == "write_equation"
    graph = parse_command({"kind": "plot_graph", "expression": "x**2", "x_min": -5, "x_max": 5})
    assert graph.x_max == 5
    diagram = parse_command(
        {"kind": "draw_diagram", "description": "ray diagram",
         "shapes": [{"type": "line", "x": 0, "y": 0, "x2": 10, "y2": 10}]}
    )
    assert len(diagram.shapes) == 1
    assert parse_command({"kind": "highlight", "note": "look here"}).kind == "highlight"
    assert parse_command({"kind": "clear"}).kind == "clear"


def test_content_commands_animate_by_default_and_can_opt_out() -> None:
    equation = parse_command({"kind": "write_equation", "latex": "x=1"})
    graph = parse_command({"kind": "plot_graph", "expression": "x**2", "x_min": -5, "x_max": 5})
    diagram = parse_command(
        {"kind": "draw_diagram", "description": "ray diagram",
         "shapes": [{"type": "line", "x": 0, "y": 0, "x2": 10, "y2": 10}]}
    )
    assert equation.animate is True
    assert graph.animate is True
    assert diagram.animate is True
    still_graph = parse_command(
        {"kind": "plot_graph", "expression": "x", "x_min": -1, "x_max": 1, "animate": False}
    )
    still_diagram = parse_command(
        {"kind": "draw_diagram", "shapes": [{"type": "rect", "x": 0, "y": 0}], "animate": False}
    )
    assert still_graph.animate is False
    assert still_diagram.animate is False


def test_invalid_board_command_rejected() -> None:
    with pytest.raises(ValidationError):
        parse_command({"kind": "write_equation"})  # missing latex
    with pytest.raises(ValidationError):
        parse_command({"kind": "launch_missiles"})


def test_personas_cover_all_four_personalities() -> None:
    assert len(PERSONAS) == 4
    assert "invigilat" in PERSONAS[Personality.INVIGILATOR].directives[0].lower()
