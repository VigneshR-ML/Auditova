"""Stable contracts for governed external research sources.

Adapters return provider-neutral records. They do not write database models, which
keeps source rollout independent from the control-plane schema.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import StrEnum
from typing import TYPE_CHECKING, Any, Protocol
from urllib.parse import urlsplit

import httpx

from ..config import settings
from ..logging_utils import get_logger

if TYPE_CHECKING:
    from .governor import QuotaGovernor, ResultCache

log = get_logger(__name__)


class SourceState(StrEnum):
    LIVE = "LIVE"
    SHADOW = "SHADOW"
    DORMANT = "DORMANT"
    GATED = "GATED"
    BLOCKED = "BLOCKED"


class HealthStatus(StrEnum):
    HEALTHY = "healthy"
    DEGRADED = "degraded"
    UNAVAILABLE = "unavailable"
    DISABLED = "disabled"


@dataclass(frozen=True)
class SourceCapability:
    """A source's operational contract, not a user entitlement."""

    source: str
    operations: frozenset[str] = frozenset({"search"})
    allowed_hosts: tuple[str, ...] = ()
    feature_flag: str = ""
    required_capability: str | None = None
    credential_name: str | None = None
    legal_acknowledgement: str | None = None
    max_query_length: int = 500
    max_items: int = 25
    policy_verified: bool = False


@dataclass(frozen=True)
class SourceQuery:
    text: str
    limit: int = 10
    cursor: str | None = None
    language: str | None = None
    geography: str | None = None
    published_after: datetime | None = None
    published_before: datetime | None = None

    def __post_init__(self) -> None:
        text = self.text.strip()
        if not text:
            raise ValueError("source query text must not be empty")
        if len(text) > 500:
            raise ValueError("source query text must not exceed 500 characters")
        if not 1 <= self.limit <= 50:
            raise ValueError("source query limit must be between 1 and 50")
        if self.cursor is not None and len(self.cursor) > 1_000:
            raise ValueError("source query cursor must not exceed 1000 characters")
        if (
            self.published_after
            and self.published_before
            and self.published_after > self.published_before
        ):
            raise ValueError("published_after must precede published_before")
        object.__setattr__(self, "text", text)


@dataclass(frozen=True)
class Attribution:
    source: str
    canonical_url: str
    retrieved_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    author: str | None = None
    license: str | None = None
    required_notice: str | None = None

    def __post_init__(self) -> None:
        parsed = urlsplit(self.canonical_url)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("attribution canonical_url must be an absolute HTTP(S) URL")


@dataclass(frozen=True)
class RawItem:
    source: str
    external_id: str
    title: str
    text: str
    attribution: Attribution
    published_at: datetime | None = None
    language: str | None = None
    metadata: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not self.source or not self.external_id:
            raise ValueError("raw items require source and external_id")
        if self.source != self.attribution.source:
            raise ValueError("raw item and attribution sources must match")
        if len(self.title) > 2_000 or len(self.text) > 20_000:
            raise ValueError("raw item exceeds bounded text limits")


@dataclass(frozen=True)
class Health:
    source: str
    status: HealthStatus
    checked_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    message: str = ""
    retry_after_seconds: float | None = None
    details: Mapping[str, str] = field(default_factory=dict)


def _rebuild_response(
    status_code: int,
    headers: httpx.Headers,
    content: bytes,
    request: httpx.Request,
) -> httpx.Response:
    """Rebuild a response from already-decoded bytes.

    The framing headers must not travel to the rebuilt response: httpx would
    otherwise decode the bytes a second time and fail on gzip payloads.
    """
    headers_without_framing = httpx.Headers(
        [
            (key, value)
            for key, value in headers.multi_items()
            if key.lower() not in {"content-encoding", "content-length", "transfer-encoding"}
        ]
    )
    return httpx.Response(
        status_code,
        headers=headers_without_framing,
        content=content,
        request=request,
    )


class SourceAdapter(Protocol):
    """A source implementation that can be registered without ORM coupling."""

    capability: SourceCapability

    async def collect(self, query: SourceQuery, context: AdapterContext) -> Sequence[RawItem]: ...

    async def health(self, context: AdapterContext) -> Health: ...


@dataclass
class AdapterContext:
    """Run-scoped controls supplied to adapters instead of global mutable state."""

    governor: QuotaGovernor
    cache: ResultCache
    policy_approvals: frozenset[str] = frozenset()
    feature_flags: frozenset[str] = frozenset()
    credentials: Mapping[str, str] = field(default_factory=dict)
    legal_acknowledgements: frozenset[str] = frozenset()
    fixture_mode: bool = False
    timeout_seconds: float = 15.0
    connect_timeout_seconds: float = 5.0
    max_response_bytes: int = 8 * 1024 * 1024
    max_connections: int = 8

    @classmethod
    def from_settings(
        cls,
        governor: QuotaGovernor,
        cache: ResultCache,
        *,
        credentials: Mapping[str, str] | None = None,
    ) -> AdapterContext:
        return cls(
            governor=governor,
            cache=cache,
            policy_approvals=_csv_set(settings.SOURCE_ADAPTER_POLICY_APPROVALS),
            feature_flags=_csv_set(settings.SOURCE_ADAPTER_FEATURE_FLAGS),
            credentials=credentials or {},
            legal_acknowledgements=_csv_set(settings.SOURCE_ADAPTER_LEGAL_ACKNOWLEDGEMENTS),
            fixture_mode=settings.SOURCE_ADAPTER_FIXTURES_ENABLED,
            timeout_seconds=settings.SOURCE_ADAPTER_TIMEOUT_SECONDS,
            connect_timeout_seconds=settings.SOURCE_ADAPTER_CONNECT_TIMEOUT_SECONDS,
            max_response_bytes=settings.SOURCE_ADAPTER_MAX_RESPONSE_BYTES,
            max_connections=settings.SOURCE_ADAPTER_MAX_CONNECTIONS,
        )

    def has_credential(self, capability: SourceCapability) -> bool:
        if not capability.credential_name:
            return True
        return bool(self.credentials.get(capability.credential_name, "").strip())

    @asynccontextmanager
    async def client(self) -> AsyncIterator[httpx.AsyncClient]:
        """Create a non-redirecting client with bounded connections and timeouts."""
        timeout = httpx.Timeout(
            self.timeout_seconds,
            connect=self.connect_timeout_seconds,
            read=self.timeout_seconds,
            write=self.timeout_seconds,
            pool=self.connect_timeout_seconds,
        )
        limits = httpx.Limits(
            max_connections=max(1, self.max_connections),
            max_keepalive_connections=max(0, self.max_connections - 1),
        )
        async with httpx.AsyncClient(
            follow_redirects=False,
            timeout=timeout,
            limits=limits,
            headers={"User-Agent": settings.SCHOLARLY_USER_AGENT[:256]},
        ) as client:
            yield client

    async def request(
        self,
        capability: SourceCapability,
        method: str,
        url: str,
        *,
        params: Mapping[str, str | int] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> httpx.Response:
        """Guard a single precise API request for future client adapters.

        This intentionally accepts no arbitrary request body, redirects, or host.
        Skeleton and fixture adapters never call this method.
        """
        parsed = urlsplit(url)
        host = (parsed.hostname or "").lower()
        if (
            parsed.scheme != "https"
            or parsed.port not in {None, 443}
            or not host
            or host not in capability.allowed_hosts
        ):
            raise ValueError(f"{capability.source} attempted a non-allowlisted URL")
        if method.upper() not in {"GET", "HEAD"}:
            raise ValueError("adapter requests are limited to GET and HEAD")

        async def send() -> httpx.Response:
            async with self.client() as client:
                request = client.build_request(method.upper(), url, params=params, headers=headers)
                response = await client.send(request, stream=True)
                content = bytearray()
                try:
                    async for chunk in response.aiter_bytes():
                        content.extend(chunk)
                        if len(content) > self.max_response_bytes:
                            raise ValueError("source response exceeded configured byte limit")
                finally:
                    await response.aclose()
                # aiter_bytes() already decoded the body; see _rebuild_response.
                return _rebuild_response(
                    response.status_code,
                    response.headers,
                    bytes(content),
                    request,
                )

        return await self.governor.run(capability.source, host, send)


def _csv_set(value: str) -> frozenset[str]:
    return frozenset(part.strip() for part in value.split(",") if part.strip())
