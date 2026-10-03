"""Small, dependency-free source quota, retry, circuit, and cache controls."""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from email.utils import parsedate_to_datetime
from typing import Any, Protocol, TypeVar

import httpx

from ..logging_utils import get_logger
from .types import RawItem, SourceQuery

log = get_logger(__name__)
T = TypeVar("T")


class QuotaDenied(RuntimeError):
    def __init__(self, code: str, message: str, retry_after_seconds: float | None = None):
        super().__init__(message)
        self.code = code
        self.retry_after_seconds = retry_after_seconds


@dataclass(frozen=True)
class SourceLimit:
    requests_per_window: int = 30
    window_seconds: float = 60.0
    max_concurrent: int = 2
    budget: int = 250

    def __post_init__(self) -> None:
        if self.requests_per_window < 1 or self.window_seconds <= 0:
            raise ValueError("source limit window must allow at least one request")
        if self.max_concurrent < 1 or self.budget < 1:
            raise ValueError("source limit concurrency and budget must be positive")


class StateStore(Protocol):
    async def get(self, key: str) -> Mapping[str, Any] | None: ...

    async def set(self, key: str, value: Mapping[str, Any], ttl_seconds: float) -> None: ...


class InMemoryStateStore:
    """Process-local store used in development and when Postgres is unavailable."""

    def __init__(self) -> None:
        self._values: dict[str, tuple[float, dict[str, Any]]] = {}

    async def get(self, key: str) -> Mapping[str, Any] | None:
        value = self._values.get(key)
        if not value:
            return None
        expires_at, payload = value
        if expires_at <= time.monotonic():
            self._values.pop(key, None)
            return None
        return dict(payload)

    async def set(self, key: str, value: Mapping[str, Any], ttl_seconds: float) -> None:
        self._values[key] = (time.monotonic() + max(1.0, ttl_seconds), dict(value))


class PostgresFallbackStore:
    """Use a supplied Postgres store when available, otherwise fail closed to memory.

    The primary is deliberately a protocol rather than a new table: deployments can
    bind it to their approved Postgres KV/advisory-lock implementation without a
    schema migration. A primary outage never disables quota enforcement.
    """

    def __init__(self, postgres: StateStore, fallback: StateStore | None = None) -> None:
        self.postgres = postgres
        self.fallback = fallback or InMemoryStateStore()
        self.using_fallback = False

    async def get(self, key: str) -> Mapping[str, Any] | None:
        if not self.using_fallback:
            try:
                return await self.postgres.get(key)
            except Exception as exc:  # noqa: BLE001 - quota must remain available
                self.using_fallback = True
                log.warning("source_quota_postgres_unavailable", error=str(exc))
        return await self.fallback.get(key)

    async def set(self, key: str, value: Mapping[str, Any], ttl_seconds: float) -> None:
        if not self.using_fallback:
            try:
                await self.postgres.set(key, value, ttl_seconds)
                return
            except Exception as exc:  # noqa: BLE001 - quota must remain available
                self.using_fallback = True
                log.warning("source_quota_postgres_unavailable", error=str(exc))
        await self.fallback.set(key, value, ttl_seconds)


@dataclass
class _QuotaState:
    request_times: list[float] = field(default_factory=list)
    spent: int = 0
    in_flight: int = 0
    failures: int = 0
    open_until: float = 0.0

    @classmethod
    def from_mapping(cls, value: Mapping[str, Any] | None) -> _QuotaState:
        if not value:
            return cls()
        raw_times = value.get("request_times", [])
        return cls(
            request_times=[float(item) for item in raw_times if isinstance(item, (int, float))],
            spent=max(0, int(value.get("spent", 0))),
            in_flight=max(0, int(value.get("in_flight", 0))),
            failures=max(0, int(value.get("failures", 0))),
            open_until=max(0.0, float(value.get("open_until", 0.0))),
        )


def parse_retry_after(value: str | None, now: datetime | None = None) -> float | None:
    """Parse delta-seconds or an HTTP date, never returning a negative delay."""
    if not value:
        return None
    stripped = value.strip()
    if stripped.isdigit():
        return float(min(int(stripped), 86_400))
    try:
        parsed = parsedate_to_datetime(stripped)
    except (TypeError, ValueError, IndexError, OverflowError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return max(0.0, min((parsed - (now or datetime.now(UTC))).total_seconds(), 86_400.0))


class QuotaGovernor:
    """Enforces source and host limits before a network request is attempted."""

    def __init__(
        self,
        *,
        default_limit: SourceLimit | None = None,
        source_limits: Mapping[str, SourceLimit] | None = None,
        host_limits: Mapping[str, SourceLimit] | None = None,
        store: StateStore | None = None,
        circuit_failure_threshold: int = 3,
        circuit_open_seconds: float = 60.0,
        max_retries: int = 1,
    ) -> None:
        self.default_limit = default_limit or SourceLimit()
        self.source_limits = dict(source_limits or {})
        self.host_limits = dict(host_limits or {})
        self.store = store or InMemoryStateStore()
        self.circuit_failure_threshold = max(1, circuit_failure_threshold)
        self.circuit_open_seconds = max(1.0, circuit_open_seconds)
        self.max_retries = max(0, min(max_retries, 3))
        self._lock = asyncio.Lock()

    @classmethod
    def from_settings(cls) -> QuotaGovernor:
        from ..config import settings

        return cls(
            default_limit=SourceLimit(
                requests_per_window=settings.SOURCE_ADAPTER_REQUESTS_PER_MINUTE,
                window_seconds=60.0,
                max_concurrent=settings.SOURCE_ADAPTER_MAX_CONCURRENT_REQUESTS,
                budget=settings.SOURCE_ADAPTER_REQUEST_BUDGET,
            ),
            circuit_failure_threshold=settings.SOURCE_ADAPTER_CIRCUIT_FAILURE_THRESHOLD,
            circuit_open_seconds=settings.SOURCE_ADAPTER_CIRCUIT_OPEN_SECONDS,
            max_retries=settings.SOURCE_ADAPTER_MAX_RETRIES,
        )

    async def check(self, source: str, host: str, cost: int = 1) -> QuotaDenied | None:
        """Return the current admission failure without consuming a request budget."""
        if not source or not host or cost < 1:
            return QuotaDenied("INVALID_LIMIT", "source, host, and positive cost are required")
        async with self._lock:
            now = time.monotonic()
            for key, limit in self._keys(source, host):
                state = await self._load(key)
                self._trim(state, now, limit)
                if state.open_until > now:
                    return QuotaDenied(
                        "CIRCUIT_OPEN", f"{key} circuit is open", state.open_until - now
                    )
                if state.spent + cost > limit.budget:
                    return QuotaDenied("BUDGET_EXHAUSTED", f"{key} source budget is exhausted")
                if len(state.request_times) >= limit.requests_per_window:
                    retry_after = limit.window_seconds - (now - state.request_times[0])
                    return QuotaDenied(
                        "RATE_LIMITED", f"{key} rate limit is exhausted", retry_after
                    )
                if state.in_flight >= limit.max_concurrent:
                    return QuotaDenied("CONCURRENCY_LIMIT", f"{key} concurrency limit is exhausted")
        return None

    async def run(self, source: str, host: str, work: Callable[[], Awaitable[T]]) -> T:
        await self.reserve(source, host)
        try:
            for attempt in range(self.max_retries + 1):
                try:
                    result = await work()
                    await self._record(source, host, success=True)
                    return result
                except Exception as exc:
                    retry_after = _retry_after_from_exception(exc)
                    retryable = _retryable(exc)
                    if retryable and attempt < self.max_retries:
                        await asyncio.sleep(min(retry_after or 0.25 * (attempt + 1), 30.0))
                        continue
                    await self._record(source, host, success=False, retry_after=retry_after)
                    raise
            raise RuntimeError("unreachable source retry state")
        finally:
            await self._release(source, host)

    async def reserve(self, source: str, host: str, cost: int = 1) -> None:
        if not source or not host or cost < 1:
            raise ValueError("source, host, and positive cost are required")
        async with self._lock:
            now = time.monotonic()
            keys = (
                (f"source:{source}", self.source_limits.get(source, self.default_limit)),
                (f"host:{host}", self.host_limits.get(host, self.default_limit)),
            )
            states = [(key, limit, await self._load(key)) for key, limit in keys]
            for key, limit, state in states:
                self._trim(state, now, limit)
                if state.open_until > now:
                    raise QuotaDenied(
                        "CIRCUIT_OPEN",
                        f"{key} circuit is open",
                        state.open_until - now,
                    )
                if state.spent + cost > limit.budget:
                    raise QuotaDenied("BUDGET_EXHAUSTED", f"{key} source budget is exhausted")
                if len(state.request_times) >= limit.requests_per_window:
                    retry_after = limit.window_seconds - (now - state.request_times[0])
                    raise QuotaDenied("RATE_LIMITED", f"{key} rate limit is exhausted", retry_after)
                if state.in_flight >= limit.max_concurrent:
                    raise QuotaDenied("CONCURRENCY_LIMIT", f"{key} concurrency limit is exhausted")
            for key, limit, state in states:
                state.request_times.append(now)
                state.spent += cost
                state.in_flight += 1
                await self._save(key, state, limit)
            log.info("source_quota_reserved", source=source, host=host, cost=cost)

    async def _record(
        self, source: str, host: str, *, success: bool, retry_after: float | None = None
    ) -> None:
        async with self._lock:
            now = time.monotonic()
            for key, limit in self._keys(source, host):
                state = await self._load(key)
                self._trim(state, now, limit)
                if success:
                    state.failures = 0
                else:
                    state.failures += 1
                    if state.failures >= self.circuit_failure_threshold:
                        state.open_until = now + max(retry_after or 0.0, self.circuit_open_seconds)
                        log.warning(
                            "source_circuit_opened",
                            source=source,
                            host=host,
                            retry_after_seconds=round(state.open_until - now, 3),
                        )
                await self._save(key, state, limit)

    async def _release(self, source: str, host: str) -> None:
        async with self._lock:
            for key, limit in self._keys(source, host):
                state = await self._load(key)
                state.in_flight = max(0, state.in_flight - 1)
                await self._save(key, state, limit)

    def _keys(
        self, source: str, host: str
    ) -> tuple[tuple[str, SourceLimit], tuple[str, SourceLimit]]:
        return (
            (f"source:{source}", self.source_limits.get(source, self.default_limit)),
            (f"host:{host}", self.host_limits.get(host, self.default_limit)),
        )

    async def _load(self, key: str) -> _QuotaState:
        return _QuotaState.from_mapping(await self.store.get(key))

    async def _save(self, key: str, state: _QuotaState, limit: SourceLimit) -> None:
        ttl = max(limit.window_seconds, self.circuit_open_seconds) + 60.0
        await self.store.set(key, asdict(state), ttl)

    @staticmethod
    def _trim(state: _QuotaState, now: float, limit: SourceLimit) -> None:
        state.request_times = [
            item for item in state.request_times if now - item < limit.window_seconds
        ]


class ResultCache:
    """Bounded process-local cache for normalized source results."""

    def __init__(self, ttl_seconds: float = 300.0, max_entries: int = 256) -> None:
        self.ttl_seconds = max(1.0, ttl_seconds)
        self.max_entries = max(1, max_entries)
        self._values: dict[str, tuple[float, tuple[RawItem, ...]]] = {}
        self._lock = asyncio.Lock()

    @staticmethod
    def key(source: str, query: SourceQuery) -> str:
        payload = {
            "source": source,
            "text": query.text,
            "limit": query.limit,
            "cursor": query.cursor,
            "language": query.language,
            "geography": query.geography,
            "published_after": query.published_after.isoformat() if query.published_after else None,
            "published_before": query.published_before.isoformat()
            if query.published_before
            else None,
        }
        return hashlib.sha256(
            json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()

    async def get(self, source: str, query: SourceQuery) -> tuple[RawItem, ...] | None:
        key = self.key(source, query)
        async with self._lock:
            value = self._values.get(key)
            if not value:
                return None
            expires_at, items = value
            if expires_at <= time.monotonic():
                self._values.pop(key, None)
                return None
            log.info("source_result_cache_hit", source=source)
            return items

    async def put(self, source: str, query: SourceQuery, items: tuple[RawItem, ...]) -> None:
        key = self.key(source, query)
        async with self._lock:
            self._values[key] = (time.monotonic() + self.ttl_seconds, items)
            if len(self._values) > self.max_entries:
                oldest = min(self._values, key=lambda item: self._values[item][0])
                self._values.pop(oldest, None)


def _retry_after_from_exception(exc: Exception) -> float | None:
    if isinstance(exc, httpx.HTTPStatusError):
        return parse_retry_after(exc.response.headers.get("Retry-After"))
    return None


def _retryable(exc: Exception) -> bool:
    if isinstance(exc, (httpx.ConnectError, httpx.ReadTimeout, httpx.RemoteProtocolError)):
        return True
    if isinstance(exc, httpx.HTTPStatusError):
        return exc.response.status_code == 429 or exc.response.status_code >= 500
    return False
