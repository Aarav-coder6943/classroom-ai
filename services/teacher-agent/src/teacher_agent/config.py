"""Server configuration.

Every secret is read from the environment. The application starts without any
keys so the UI/voice/avatar pipeline can be developed locally; the AI provider
clearly reports "not configured" instead of returning fabricated replies.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", "../../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # runtime
    api_host: str = "127.0.0.1"
    api_port: int = 8000
    cors_origins: str = "http://localhost:3000"
    dev_auth_bypass: bool = False
    upload_dir: str = "var/uploads"
    log_level: str = "INFO"

    # AI provider
    ai_provider: str = "gemini"
    gemini_api_key: str = ""
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta"
    model_reasoning: str = "gemini-2.5-flash"
    model_fast: str = "gemini-2.5-flash-lite"

    # auth
    supabase_url: str = ""
    supabase_jwt_secret: str = ""
    supabase_service_role_key: str = ""  # server-side only; enables persistence
    session_token_secret: str = ""

    # teacher identity
    teacher_name: str = "Ms. Priya Sharma"

    @property
    def provider_configured(self) -> bool:
        return self.ai_provider == "gemini" and bool(self.gemini_api_key)

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
