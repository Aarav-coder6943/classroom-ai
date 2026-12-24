"""Gemini adapter over the public Generative Language REST API.

Implemented directly with httpx (no vendor SDK) so the provider boundary stays
thin, testable with a mocked transport, and free of vendor-specific types.
The API key is only ever read server-side from the environment.

Docs: https://ai.google.dev/api/generate-content
"""

from __future__ import annotations

import asyncio
import json
from typing import Any, AsyncIterator

import httpx

from .base import (
    ChatRequest,
    DoneEvent,
    ProviderError,
    ProviderEvent,
    TextDelta,
    ToolCall,
    ToolCallEvent,
)

MAX_RETRIES = 2
RETRYABLE_STATUS = {429, 500, 502, 503, 529}


class GeminiProvider:
    name = "gemini"

    def __init__(self, api_key: str, base_url: str, client: httpx.AsyncClient | None = None) -> None:
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")
        self._client = client

    def is_configured(self) -> bool:
        return bool(self._api_key)

    # ------------------------------------------------------------------
    def _to_payload(self, request: ChatRequest) -> dict[str, Any]:
        contents: list[dict[str, Any]] = []
        for turn in request.turns:
            if turn.role == "user":
                parts: list[dict[str, Any]] = []
                if turn.text:
                    parts.append({"text": turn.text})
                for result in turn.results:
                    parts.append(
                        {
                            "functionResponse": {
                                "name": result.name,
                                "response": result.response,
                            }
                        }
                    )
                contents.append({"role": "user", "parts": parts})
            else:
                model_parts: list[dict[str, Any]] = []
                if turn.text:
                    model_parts.append({"text": turn.text})
                for call in turn.tool_calls:
                    call_part: dict[str, Any] = {
                        "functionCall": {"name": call.name, "args": call.arguments}
                    }
                    if call.thought_signature:
                        # Required by Gemini for replayed function calls (400 otherwise)
                        call_part["thoughtSignature"] = call.thought_signature
                    model_parts.append(call_part)
                if model_parts:
                    contents.append({"role": "model", "parts": model_parts})

        payload: dict[str, Any] = {
            "systemInstruction": {"parts": [{"text": request.system}]},
            "contents": contents,
            "generationConfig": {"temperature": request.temperature},
        }
        if request.tools:
            payload["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t.name,
                            "description": t.description,
                            "parameters": t.parameters,
                        }
                        for t in request.tools
                    ]
                }
            ]
        return payload

    # ------------------------------------------------------------------
    async def stream(self, request: ChatRequest) -> AsyncIterator[ProviderEvent]:
        if not self.is_configured():
            raise ProviderError(
                "provider_not_configured",
                "GEMINI_API_KEY is not set on the server. Add it to .env — see .env.example.",
                recoverable=True,
            )

        url = f"{self._base_url}/models/{request.model}:streamGenerateContent"
        params = {"alt": "sse"}
        headers = {"x-goog-api-key": self._api_key, "Content-Type": "application/json"}
        payload = self._to_payload(request)

        owns_client = self._client is None
        client = self._client or httpx.AsyncClient(timeout=httpx.Timeout(60.0, connect=10.0))
        try:
            response, last_error = None, None
            for attempt in range(MAX_RETRIES + 1):
                try:
                    response = await client.post(url, params=params, headers=headers, json=payload)
                    if response.status_code in RETRYABLE_STATUS:
                        last_error = ProviderError(
                            "provider_unavailable",
                            f"Gemini returned {response.status_code}",
                        )
                        response = None
                        await asyncio.sleep(0.5 * (attempt + 1))
                        continue
                    break
                except httpx.HTTPError as exc:
                    last_error = ProviderError("provider_transport", str(exc))
                    await asyncio.sleep(0.5 * (attempt + 1))

            if response is None:
                raise last_error or ProviderError("provider_transport", "request failed")

            if response.status_code != 200:
                detail = _error_detail(response)
                raise ProviderError(
                    "provider_error" if response.status_code != 401 and response.status_code != 403
                    else "provider_auth",
                    f"Gemini error {response.status_code}: {detail}",
                    recoverable=response.status_code not in (401, 403),
                )

            saw_content = False
            finish_reason = "stop"
            async for line in response.aiter_lines():
                if not line.startswith("data:"):
                    continue
                raw = line[5:].strip()
                if not raw:
                    continue
                try:
                    chunk = json.loads(raw)
                except json.JSONDecodeError:
                    continue

                feedback = chunk.get("promptFeedback") or {}
                if feedback.get("blockReason"):
                    raise ProviderError(
                        "provider_blocked",
                        f"request blocked: {feedback['blockReason']}",
                        recoverable=True,
                    )

                candidates = chunk.get("candidates") or []
                if not candidates:
                    continue
                candidate = candidates[0]
                finish_reason = candidate.get("finishReason", finish_reason)
                for part in (candidate.get("content") or {}).get("parts") or []:
                    if part.get("text"):
                        saw_content = True
                        yield TextDelta(text=part["text"])
                    elif part.get("functionCall"):
                        fc = part["functionCall"]
                        yield ToolCallEvent(
                            call=ToolCall(
                                id=f"call_{abs(hash(fc.get('name', ''))) % 10**8}",
                                name=fc.get("name", ""),
                                arguments=fc.get("args") or {},
                                thought_signature=part.get("thoughtSignature"),
                            )
                        )
            if finish_reason == "STOP" or saw_content:
                yield DoneEvent(finish_reason=finish_reason)
        finally:
            if owns_client:
                await client.aclose()


def _error_detail(response: httpx.Response) -> str:
    try:
        body = response.json()
        err = body.get("error") or {}
        return str(err.get("message") or body)
    except Exception:
        return response.text[:500]
