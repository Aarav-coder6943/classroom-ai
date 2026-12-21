"""WS protocol contract tests.

These event names/shapes are mirrored in packages/shared/src/protocol.ts —
if you change one side, change the other.
"""

from teacher_agent.protocol import (
    AssistantDelta,
    AssistantMessage,
    ErrorEvent,
    GestureEvent,
    Hello,
    Interrupt,
    Personality,
    RoomMode,
    ServerEvent,
    SessionReady,
    TurnCancelled,
    UserMessage,
    WhiteboardEvent,
)
from pydantic import TypeAdapter, ValidationError

import pytest


def test_client_events_roundtrip() -> None:
    hello = Hello(token="dev", mode=RoomMode.EXAM, personality=Personality.INVIGILATOR)
    assert hello.type == "hello"
    assert hello.mode is RoomMode.EXAM

    msg = UserMessage(turn_id="t1", text="What is a mole?")
    assert msg.text == "What is a mole?"

    with pytest.raises(ValidationError):
        UserMessage(turn_id="t1", text="")  # empty speech is rejected


def test_server_events_encode_with_discriminators() -> None:
    adapter = TypeAdapter(ServerEvent)
    events = [
        SessionReady(session_id="s", mode=RoomMode.STUDY, personality=Personality.FRIENDLY_TUTOR,
                     teacher_name="T", provider_configured=True),
        AssistantDelta(turn_id="t", text="hello"),
        AssistantMessage(turn_id="t", text="hello"),
        WhiteboardEvent(turn_id="t", command={"kind": "clear", "id": "x"}),
        GestureEvent(turn_id="t", name="nod"),
        TurnCancelled(turn_id="t"),
        ErrorEvent(code="x", message="y"),
    ]
    for event in events:
        # validates that every event encodes into the shared contract
        parsed = adapter.validate_python(event.model_dump(mode="json"))
        assert parsed.type == event.type


def test_unknown_client_event_type_is_rejected() -> None:
    from teacher_agent.ws import _parse_client_event

    assert _parse_client_event('{"type": "launch_missiles"}') is None
    assert _parse_client_event("not json") is None
    parsed = _parse_client_event('{"type": "ping"}')
    assert parsed is not None and parsed.type == "ping"
