from fastapi import APIRouter, Request

import teacher_agent

router = APIRouter(tags=["system"])


@router.get("/api/health")
async def health(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "status": "ok",
        "service": "teacher-agent",
        "version": teacher_agent.__version__,
        "provider": {
            "name": settings.ai_provider,
            "configured": settings.provider_configured,
            "model_reasoning": settings.model_reasoning,
        },
        "auth": {
            "configured": bool(settings.supabase_jwt_secret or settings.supabase_url),
            "dev_auth_bypass": settings.dev_auth_bypass,
        },
    }
