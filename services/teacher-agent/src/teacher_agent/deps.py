from fastapi import Depends, HTTPException, Request

from .auth import AuthError, Identity, authenticate


async def require_identity(request: Request) -> Identity:
    """FastAPI dependency: resolve the authenticated caller from the
    Authorization: Bearer <supabase access token> header."""
    header = request.headers.get("Authorization", "")
    token = header[7:] if header.startswith("Bearer ") else ""
    settings = request.app.state.settings
    try:
        return authenticate(token, settings)
    except AuthError as exc:
        raise HTTPException(status_code=exc.status, detail={"code": exc.code, "message": exc.message})


def owned_or_404(collection: dict, key: str, identity: Identity, label: str):
    item = collection.get(key)
    if item is None:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": f"{label} not found"})
    owner = getattr(item, "student_id", None)
    if owner is not None and owner != identity.sub and identity.role not in ("service_role", "dev"):
        raise HTTPException(status_code=403, detail={"code": "forbidden", "message": "not your session"})
    return item
