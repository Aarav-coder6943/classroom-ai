"""Gemini adapter: thought-signature capture and replay.

Gemini 2.5+ returns `thoughtSignature` alongside functionCall parts and
rejects (400) any follow-up request that replays those calls without it.
The adapter must carry the signature from response → Turn → next payload.
"""

from __future__ import annotations

import httpx
import pytest

from teacher_agent.providers.base import ChatRequest, ToolCall, ToolSpec, ToolCallEvent, TextDelta, DoneEvent, Turn, ProviderError
from teacher_agent.providers.gemini import GeminiProvider

SSE_FUNCTION_CALL = (
    'data: {"candidates":[{"content":{"parts":['
    '{"text":"Let me mark that."},'
    '{"functionCall":{"name":"write_equation","args":{"latex":"E=mc^2"}},'
    '"thoughtSignature":"sig-abc123"}'
    ']},"finishReason":"STOP"}]}\n\n'
)


def _request(turns) -> ChatRequest:
    return ChatRequest(
        system="You are a teacher.",
        turns=turns,
        tools=[ToolSpec(name="write_equation", description="write", parameters={"type": "object"})],
        model="gemini-2.5-flash",
    )


def _client_returning(body: str) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def _collect(provider: GeminiProvider, request: ChatRequest):
    return [event async for event in provider.stream(request)]


@pytest.mark.asyncio
async def test_stream_captures_thought_signature_from_function_call_part():
    provider = GeminiProvider(api_key="test-key", base_url="https://example.test/v1beta",
                              client=_client_returning(SSE_FUNCTION_CALL))
    events = await _collect(provider, _request([]))

    calls = [e.call for e in events if isinstance(e, ToolCallEvent)]
    assert len(calls) == 1
    assert calls[0].name == "write_equation"
    assert calls[0].thought_signature == "sig-abc123"
    assert any(isinstance(e, TextDelta) and e.text == "Let me mark that." for e in events)
    assert any(isinstance(e, DoneEvent) for e in events)


def test_payload_replays_thought_signature_when_present():
    provider = GeminiProvider(api_key="k", base_url="https://example.test/v1beta")
    call = ToolCall(id="c1", name="write_equation", arguments={"latex": "x"},
                    thought_signature="sig-abc123")

    payload = provider._to_payload(_request([Turn(role="assistant", text="hi", tool_calls=[call])]))
    model_part = payload["contents"][0]["parts"][1]
    assert model_part["functionCall"]["name"] == "write_equation"
    assert model_part["thoughtSignature"] == "sig-abc123"


def test_payload_omits_signature_field_when_none():
    provider = GeminiProvider(api_key="k", base_url="https://example.test/v1beta")
    call = ToolCall(id="c1", name="write_equation", arguments={"latex": "x"})

    payload = provider._to_payload(_request([Turn(role="assistant", tool_calls=[call])]))
    model_part = payload["contents"][0]["parts"][0]
    assert "thoughtSignature" not in model_part


async def test_error_body_is_surfaced_with_detail():
    provider = GeminiProvider(
        api_key="k",
        base_url="https://example.test/v1beta",
        client=httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda req: httpx.Response(
                    400, json={"error": {"message": "missing thought_signature"}}
                )
            )
        ),
    )

    with pytest.raises(ProviderError) as exc:
        async for _ in provider.stream(_request([])):
            pass
    assert "missing thought_signature" in exc.value.message
