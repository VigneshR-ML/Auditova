from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

_WHITESPACE = re.compile(r"\s+")
MAX_SOURCE_QUERY_CHARS = 500
MAX_CACHED_DOCUMENTS = 100
MAX_CACHE_DOCUMENT_BYTES = 1_000_000


@dataclass(frozen=True)
class SourceQueryScope:
    """Exact scope for one reusable public-source query."""

    source_kind: str
    query: str
    sources: tuple[str, ...]
    max_results_per_source: int
    policy_signature: str
    methodology_version: str
    environment: str
    shareable: bool
    case_compatibility_key: str = ""


@dataclass(frozen=True)
class CachedSourceQuery:
    documents: tuple[dict[str, Any], ...]
    policy_signature: str
    methodology_version: str
    created_at: datetime | None = None


class SourceQueryCache(Protocol):
    async def get_source_query(self, *, query_key: str) -> CachedSourceQuery | None: ...

    async def store_source_query(
        self,
        *,
        query_key: str,
        scope: SourceQueryScope,
        documents: list[dict[str, Any]],
        payload_bytes: int,
        expires_at: datetime,
    ) -> None: ...


def normalize_source_query(query: str) -> str:
    normalized = _WHITESPACE.sub(" ", str(query or "")).strip().lower()
    if not normalized:
        raise ValueError("Source query must be a non-empty string.")
    if len(normalized) > MAX_SOURCE_QUERY_CHARS:
        raise ValueError("Source query exceeds the cacheable length.")
    return normalized


def source_query_key(scope: SourceQueryScope) -> str:
    normalized_query = normalize_source_query(scope.query)
    canonical = {
        "source_kind": scope.source_kind,
        "query": normalized_query,
        "sources": sorted(set(scope.sources)),
        "max_results_per_source": int(scope.max_results_per_source),
        "policy_signature": scope.policy_signature,
        "methodology_version": scope.methodology_version,
        "environment": scope.environment,
    }
    payload = json.dumps(canonical, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(payload.encode()).hexdigest()


def cache_expiry(now: datetime | None = None, ttl_days: int = 90) -> datetime:
    current = now or datetime.now(UTC)
    if current.tzinfo is None:
        current = current.replace(tzinfo=UTC)
    if ttl_days < 1:
        raise ValueError("Cache TTL must be at least one day.")
    return current + timedelta(days=ttl_days)


def checked_documents(documents: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    if len(documents) > MAX_CACHED_DOCUMENTS:
        raise ValueError("Too many source documents for one cache row.")
    cleaned: list[dict[str, Any]] = []
    for document in documents:
        if not isinstance(document, dict):
            raise TypeError("Cached source documents must be JSON objects.")
        cleaned.append(json.loads(json.dumps(document, ensure_ascii=True, default=str)))
    payload_bytes = len(json.dumps(cleaned, separators=(",", ":")).encode())
    if payload_bytes > MAX_CACHE_DOCUMENT_BYTES:
        raise ValueError("Source query payload exceeds the cacheable size.")
    return cleaned, payload_bytes
