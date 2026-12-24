import time

import jwt
import pytest

from teacher_agent.auth import AuthError, Identity, authenticate
from teacher_agent.config import Settings


def _settings(**kwargs) -> Settings:
    return Settings(_env_file=None, **kwargs)


def test_missing_token_rejected_when_auth_configured() -> None:
    settings = _settings(supabase_jwt_secret="test-secret")
    with pytest.raises(AuthError) as exc:
        authenticate("", settings)
    assert exc.value.code == "missing_token"


def test_valid_hs256_token_accepted() -> None:
    settings = _settings(supabase_jwt_secret="test-secret")
    token = jwt.encode(
        {"sub": "student-1", "role": "authenticated", "email": "s@x.dev",
         "aud": "authenticated", "exp": int(time.time()) + 600},
        "test-secret",
        algorithm="HS256",
    )
    identity = authenticate(token, settings)
    assert identity == Identity(sub="student-1", role="authenticated", email="s@x.dev")


def test_wrong_secret_rejected() -> None:
    settings = _settings(supabase_jwt_secret="test-secret")
    token = jwt.encode({"sub": "x", "exp": int(time.time()) + 600}, "other", algorithm="HS256")
    with pytest.raises(AuthError) as exc:
        authenticate(token, settings)
    assert exc.value.code == "invalid_token"


def test_wrong_audience_rejected() -> None:
    """Supabase tokens must carry aud=authenticated; anything else fails."""
    settings = _settings(supabase_jwt_secret="test-secret")
    token = jwt.encode(
        {"sub": "x", "aud": "someone-else", "exp": int(time.time()) + 600},
        "test-secret",
        algorithm="HS256",
    )
    with pytest.raises(AuthError) as exc:
        authenticate(token, settings)
    assert exc.value.code == "invalid_token"


def test_expired_token_rejected() -> None:
    settings = _settings(supabase_jwt_secret="test-secret")
    token = jwt.encode({"sub": "x", "exp": int(time.time()) - 5}, "test-secret", algorithm="HS256")
    with pytest.raises(AuthError) as exc:
        authenticate(token, settings)
    assert exc.value.code == "token_expired"


def test_dev_bypass_issues_dev_identity() -> None:
    settings = _settings(dev_auth_bypass=True)
    identity = authenticate("", settings, student_id="local-student")
    assert identity.dev is True
    assert identity.sub == "local-student"


def test_unconfigured_auth_fails_closed() -> None:
    settings = _settings()  # no secret, no supabase url, no bypass
    with pytest.raises(AuthError) as exc:
        authenticate("anything", settings)
    assert exc.value.code == "auth_not_configured"
    assert exc.value.status == 503
