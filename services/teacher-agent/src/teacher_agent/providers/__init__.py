from __future__ import annotations

from ..config import Settings
from .base import (
    ChatRequest,
    DoneEvent,
    LLMProvider,
    ProviderError,
    ProviderEvent,
    TextDelta,
    ToolCall,
    ToolCallEvent,
    ToolSpec,
    Turn,
)
from .gemini import GeminiProvider

__all__ = [
    "ChatRequest",
    "DoneEvent",
    "LLMProvider",
    "ProviderError",
    "ProviderEvent",
    "TextDelta",
    "ToolCall",
    "ToolCallEvent",
    "ToolSpec",
    "Turn",
    "GeminiProvider",
    "get_provider",
]


def get_provider(settings: Settings) -> LLMProvider:
    """Return the configured provider.

    Currently Gemini; adding a provider means implementing `LLMProvider`
    and selecting it here via `AI_PROVIDER`.
    """
    if settings.ai_provider == "gemini":
        return GeminiProvider(
            api_key=settings.gemini_api_key,
            base_url=settings.gemini_base_url,
        )
    raise ValueError(f"unknown AI provider: {settings.ai_provider}")
