"""Classroom AI — teacher-agent service.

Run locally:
    uv run --directory services/teacher-agent uvicorn teacher_agent.main:app --reload
or simply:
    uv run teacher-agent
"""

from __future__ import annotations

import logging

from fastapi import FastAPI, WebSocket
from fastapi.middleware.cors import CORSMiddleware

from .academic_repo import AcademicRepository
from .config import Settings, get_settings
from .db import SupabaseDB
from .memory import ConversationStore
from .routers import academic, exam, health
from .syllabus_repo import SyllabusRepository
from .ws import classroom_websocket

logger = logging.getLogger(__name__)


def configure_logging(settings: Settings) -> None:
    logging.basicConfig(
        level=getattr(logging, settings.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    configure_logging(settings)

    app = FastAPI(
        title="Classroom AI — teacher-agent",
        version="0.1.0",
        description=(
            "Conversation, whiteboard tool calls, academic memory and the "
            "examination engine HTTP API."
        ),
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    # Persistence: enabled only when both the project URL and the
    # server-side service-role key are configured; otherwise everything
    # stays in memory (keyless local runs keep working unchanged).
    db = (
        SupabaseDB(settings.supabase_url, settings.supabase_service_role_key)
        if settings.supabase_url and settings.supabase_service_role_key
        else None
    )
    academic_repo = AcademicRepository(db=db)
    app.state.settings = settings
    app.state.db = db
    app.state.academic = academic_repo
    app.state.syllabus = SyllabusRepository(db=db)
    app.state.store = ConversationStore(academic=academic_repo, db=db)
    app.state.exam_sessions = {}
    app.state.exam_timers = {}
    app.state.exam_schemes = {}
    app.state.exam_papers = {}
    app.state.exam_event_counts = {}
    app.state.exam_reports = {}

    app.include_router(health.router)
    app.include_router(academic.router)
    app.include_router(exam.router)

    @app.websocket("/ws/classroom")
    async def classroom_ws(websocket: WebSocket) -> None:
        await classroom_websocket(websocket)

    @app.get("/")
    async def root() -> dict:
        return {
            "service": "classroom-ai/teacher-agent",
            "docs": "/docs",
            "health": "/api/health",
            "classroom_ws": "/ws/classroom",
        }

    logger.info(
        "teacher-agent ready (provider=%s configured=%s auth=%s dev_bypass=%s persistence=%s)",
        settings.ai_provider,
        settings.provider_configured,
        bool(settings.supabase_jwt_secret or settings.supabase_url),
        settings.dev_auth_bypass,
        "on" if db is not None else "off",
    )
    return app


app = create_app()


def run() -> None:
    import uvicorn

    settings = get_settings()
    uvicorn.run(
        "teacher_agent.main:app",
        host=settings.api_host,
        port=settings.api_port,
        reload=False,
    )


if __name__ == "__main__":
    run()
