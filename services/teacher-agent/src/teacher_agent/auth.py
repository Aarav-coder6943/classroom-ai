"""Authentication for the teacher-agent API.

Verifies Supabase-issued JWTs (HS256 with the project JWT secret, or RS256/ES256
via the Supabase JWKS endpoint). `DEV_AUTH_BYPASS=1` allows fully local
development before Supabase exists — it must stay off in production.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional

import jwt

from .config import Settings


class AuthError(Exception):
    def __init__(self, code: str, message: str, status: int = 401) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


@dataclass(frozen=True)
class Identity:
    sub: str
    role: str = "authenticated"
    email: Optional[str] = None
    dev: bool = False


# Supabase issues access tokens with aud="authenticated"; PyJWT rejects any
# token that carries an `aud` claim when no expected audience is supplied.
SUPABASE_AUDIENCE = "authenticated"


def _verify_with_secret(token: str, secret: str) -> Identity:
    try:
        claims = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            audience=SUPABASE_AUDIENCE,
            options={"require": ["exp", "sub"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthError("token_expired", "Session token expired — sign in again.") from exc
    except jwt.InvalidTokenError as exc:
        raise AuthError("invalid_token", "Invalid session token.") from exc
    return Identity(
        sub=str(claims["sub"]),
        role=str(claims.get("role", "authenticated")),
        email=claims.get("email"),
    )


def _verify_with_jwks(token: str, supabase_url: str) -> Identity:
    jwks_url = f"{supabase_url.rstrip('/')}/auth/v1/.well-known/jwks.json"
    try:
        client = jwt.PyJWKClient(jwks_url, cache_keys=True, timeout=5)
        signing_key = client.get_signing_key_from_jwt(token)
        claims = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256", "ES256"],
            audience=SUPABASE_AUDIENCE,
            issuer=f"{supabase_url.rstrip('/')}/auth/v1",
            options={"require": ["exp", "sub"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise AuthError("token_expired", "Session token expired — sign in again.") from exc
    except Exception as exc:  # network or key problems are auth failures too
        raise AuthError("invalid_token", f"Could not verify token: {exc}") from exc
    return Identity(
        sub=str(claims["sub"]),
        role=str(claims.get("role", "authenticated")),
        email=claims.get("email"),
    )


def authenticate(token: str, settings: Settings, student_id: str | None = None) -> Identity:
    """Resolve the caller identity or raise `AuthError`."""
    if settings.dev_auth_bypass:
        if not token or token == "dev":
            return Identity(sub=student_id or "dev-student", role="dev", dev=True)
        # A real token supplied during bypass mode is still verified if possible.

    if not token:
        raise AuthError("missing_token", "Authentication required.")

    if settings.supabase_jwt_secret:
        return _verify_with_secret(token, settings.supabase_jwt_secret)
    if settings.supabase_url:
        return _verify_with_jwks(token, settings.supabase_url)

    raise AuthError(
        "auth_not_configured",
        "Server authentication is not configured: set SUPABASE_JWT_SECRET "
        "(or SUPABASE_URL), or enable DEV_AUTH_BYPASS for local development.",
        status=503,
    )
