"""Thin synchronous Supabase (PostgREST) client behind the persistence layer.

Used by `AcademicRepository`, `ConversationStore` and the examination router
to persist rows with the project's **service-role** key (server-side only —
never shipped to the browser). Every call is deliberately forgiving: a
database problem must never break a live lesson or an examination, so
failures are logged and reported as `None`/`False` while the in-memory
state continues to serve the request.
"""

from __future__ import annotations

import logging
import uuid
from typing import Any, Optional

import httpx

logger = logging.getLogger(__name__)

FAILURE = object()  # sentinel distinguishing "query failed" from "no rows"


class SupabaseDB:
    """Synchronous PostgREST wrapper (insert / upsert / select / update)."""

    def __init__(self, url: str, service_role_key: str, timeout: float = 5.0) -> None:
        self._url = url.rstrip("/")
        self._client = httpx.Client(
            base_url=f"{self._url}/rest/v1",
            headers={
                "apikey": service_role_key,
                "Authorization": f"Bearer {service_role_key}",
                "Content-Type": "application/json",
                "Prefer": "return=minimal",
            },
            timeout=timeout,
        )

    @property
    def base_url(self) -> str:
        return self._url

    # -- writes --------------------------------------------------------
    def insert(self, table: str, row: dict[str, Any]) -> bool:
        return self.insert_many(table, [row])

    def insert_many(self, table: str, rows: list[dict[str, Any]]) -> bool:
        if not rows:
            return True
        try:
            response = self._client.post(f"/{table}", json=rows)
        except httpx.HTTPError as exc:
            logger.warning("persistence insert into %s failed: %s", table, exc)
            return False
        if response.status_code >= 400:
            logger.warning(
                "persistence insert into %s rejected (%s): %s",
                table, response.status_code, response.text[:300],
            )
            return False
        return True

    def upsert(self, table: str, row: dict[str, Any], on_conflict: str) -> bool:
        if not on_conflict:
            return self.insert(table, row)
        try:
            response = self._client.post(
                f"/{table}?on_conflict={on_conflict}",
                json=[row],
                headers={"Prefer": "return=minimal,resolution=merge-duplicates"},
            )
        except httpx.HTTPError as exc:
            logger.warning("persistence upsert into %s failed: %s", table, exc)
            return False
        if response.status_code >= 400:
            logger.warning(
                "persistence upsert into %s rejected (%s): %s",
                table, response.status_code, response.text[:300],
            )
            return False
        return True

    def update(self, table: str, match: dict[str, str], body: dict[str, Any]) -> bool:
        try:
            response = self._client.patch(
                f"/{table}", params=_params(match), json=body
            )
        except httpx.HTTPError as exc:
            logger.warning("persistence update on %s failed: %s", table, exc)
            return False
        if response.status_code >= 400:
            logger.warning(
                "persistence update on %s rejected (%s): %s",
                table, response.status_code, response.text[:300],
            )
            return False
        return True

    # -- reads ---------------------------------------------------------
    def select(
        self,
        table: str,
        params: dict[str, str],
    ) -> list[dict[str, Any]] | None:
        """Fetch rows. Returns `None` when the query failed (so callers can
        tell "database down" apart from "table empty" and retry later),
        and a (possibly empty) list on success."""
        try:
            response = self._client.get(f"/{table}", params=_params(params))
        except httpx.HTTPError as exc:
            logger.warning("persistence select on %s failed: %s", table, exc)
            return None
        if response.status_code >= 400:
            logger.warning(
                "persistence select on %s rejected (%s): %s",
                table, response.status_code, response.text[:300],
            )
            return None
        try:
            data = response.json()
        except ValueError:
            return None
        return data if isinstance(data, list) else None

    def close(self) -> None:
        self._client.close()


def _params(params: dict[str, str]) -> list[tuple[str, str]]:
    return [(k, v) for k, v in params.items() if v is not None]


def is_uuid(value: str | None) -> bool:
    """True when `value` is a real UUID.

    Authenticated Supabase users have UUID ids; the keyless dev-bypass
    identity (`dev-student`) does not, and foreign keys to `auth.users`
    would reject it — so dev sessions simply stay in memory.
    """
    if not value:
        return False
    try:
        uuid.UUID(value)
        return True
    except (ValueError, AttributeError, TypeError):
        return False
