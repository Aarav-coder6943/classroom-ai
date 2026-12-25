"""Uploaded official syllabus documents.

Each document row records who uploaded the PDF, which subject it belongs to
and whether its candidate topics have been confirmed. Topics themselves are
stored by `AcademicRepository` with `source_document_id` pointing here, so
every syllabus topic traces back to a real uploaded document.

Like the other repositories: in-memory by default, write-through to Supabase
when a database is configured, and a database failure never blocks a request
(memory keeps serving and reads retry later).
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any, Optional

from .db import SupabaseDB, is_uuid

logger = logging.getLogger(__name__)

_PUBLIC_FIELDS = (
    "id",
    "subject_code",
    "original_name",
    "status",
    "topic_count",
    "created_at",
)


def _normalise(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "owner_id": str(row.get("owner_id") or ""),
        "subject_code": row.get("subject_code") or "",
        "storage_path": row.get("storage_path") or "",
        "original_name": row.get("original_name") or "syllabus.pdf",
        "status": row.get("status") or "uploaded",
        "topic_count": int(row.get("topic_count") or 0),
        "created_at": row.get("created_at") or "",
    }


def public_document(doc: dict[str, Any]) -> dict[str, Any]:
    """The document fields safe to return to the client."""
    return {key: doc.get(key) for key in _PUBLIC_FIELDS}


class SyllabusRepository:
    def __init__(self, db: SupabaseDB | None = None) -> None:
        self._db = db
        self._docs: dict[str, dict[str, Any]] = {}
        self._hydrated_owners: set[str] = set()

    @property
    def persistent(self) -> bool:
        return self._db is not None

    def _persistable(self, owner_id: str) -> bool:
        return self._db is not None and is_uuid(owner_id)

    def _hydrate(self, owner_id: str) -> None:
        if (
            self._db is None
            or owner_id in self._hydrated_owners
            or not is_uuid(owner_id)
        ):
            return
        rows = self._db.select(
            "syllabus_documents",
            {
                "owner_id": f"eq.{owner_id}",
                "select": "*",
                "order": "created_at.desc",
            },
        )
        if rows is None:
            return  # transient failure — retried on the next access
        self._hydrated_owners.add(owner_id)
        for row in rows:
            if row.get("id") and row["id"] not in self._docs:
                self._docs[str(row["id"])] = _normalise(row)

    def add(
        self,
        *,
        doc_id: str,
        owner_id: str,
        subject_code: str,
        storage_path: str,
        original_name: str,
        page_count: int,
    ) -> dict[str, Any]:
        doc = {
            "id": doc_id,
            "owner_id": owner_id,
            "subject_code": subject_code,
            "storage_path": storage_path,
            "original_name": original_name,
            "status": "uploaded",
            "topic_count": 0,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "page_count": page_count,
        }
        self._docs[doc_id] = doc
        if self._persistable(owner_id):
            self._db.insert(
                "syllabus_documents",
                {
                    "id": doc_id,
                    "owner_id": owner_id,
                    "subject_code": subject_code,
                    "storage_path": storage_path,
                    "original_name": original_name,
                    "status": doc["status"],
                    "topic_count": 0,
                },
            )
        return doc

    def documents(
        self, owner_id: str, subject_code: Optional[str] = None
    ) -> list[dict[str, Any]]:
        self._hydrate(owner_id)
        rows = [
            doc
            for doc in self._docs.values()
            if doc["owner_id"] == owner_id
            and (subject_code is None or doc["subject_code"] == subject_code)
        ]
        rows.sort(key=lambda d: d.get("created_at") or "", reverse=True)
        return [public_document(doc) for doc in rows]

    def get(self, owner_id: str, doc_id: str) -> Optional[dict[str, Any]]:
        """A document owned by `owner_id`, or None (never another user's)."""
        self._hydrate(owner_id)
        doc = self._docs.get(doc_id)
        if doc is None or doc["owner_id"] != owner_id:
            return None
        return doc

    def mark_extracted(self, owner_id: str, doc_id: str, topic_count: int) -> None:
        doc = self.get(owner_id, doc_id)
        if doc is None:
            return
        doc["status"] = "topics_extracted"
        doc["topic_count"] = topic_count
        if self._persistable(owner_id):
            self._db.update(
                "syllabus_documents",
                {"id": f"eq.{doc_id}", "owner_id": f"eq.{owner_id}"},
                {"status": "topics_extracted", "topic_count": topic_count},
            )
