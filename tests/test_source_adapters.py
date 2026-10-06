from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest

from auditova.sources import (
    DEFAULT_CATALOG,
    AdapterActivationError,
    AdapterContext,
    Attribution,
    HealthStatus,
    InMemoryStateStore,
    PostgresFallbackStore,
    QuotaDenied,
    QuotaGovernor,
    RawItem,
    RecordedFixtureAdapter,
    ResultCache,
    SourceCapability,
    SourceLimit,
    SourceQuery,
    SourceState,
    parse_retry_after,
)


def _context(*, policy: bool = True, fixtures: bool = False) -> AdapterContext:
    return AdapterContext(
        governor=QuotaGovernor(default_limit=SourceLimit(requests_per_window=10, budget=10)),
        cache=ResultCache(),
        policy_approvals=frozenset({"openalex"}) if policy else frozenset(),
        feature_flags=frozenset({"sources.scholarly"}),
        legal_acknowledgements=frozenset({"scholarly_metadata_v1"}),
        fixture_mode=fixtures,
    )


def _item(source: str = "github") -> RawItem:
    return RawItem(
        source=source,
        external_id="item-1",
        title="Recorded item",
        text="A bounded fixture",
        attribution=Attribution(source=source, canonical_url="https://example.test/items/1"),
    )


def test_catalog_has_80_plus_sources_and_only_reviewed_sources_are_live() -> None:
    live = {
        entry.source
        for entry in DEFAULT_CATALOG.entries.values()
        if entry.state is SourceState.LIVE
    }

    assert len(DEFAULT_CATALOG.entries) >= 80
    assert live == {
        "openalex",
        "arxiv",
        "europe_pmc",
        "crossref",
        "hacker_news",
        "stack_exchange",
        "github",
        "sec_edgar",
        "cordis",
    }
    assert {entry.state for entry in DEFAULT_CATALOG.entries.values()} == set(SourceState)
    assert all(
        entry.capability.policy_verified
        for entry in DEFAULT_CATALOG.entries.values()
        if entry.state is SourceState.LIVE
    )
    web_entries = {
        entry.source: entry
        for entry in DEFAULT_CATALOG.entries.values()
        if entry.source in {"hacker_news", "stack_exchange", "github", "sec_edgar", "cordis"}
    }
    assert {entry.capability.feature_flag for entry in web_entries.values()} == {"sources.web"}
    assert {entry.capability.legal_acknowledgement for entry in web_entries.values()} == {
        "source_policy_v1"
    }


@pytest.mark.asyncio
async def test_policy_gate_blocks_before_live_adapter_can_collect(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    adapter = DEFAULT_CATALOG.adapters["openalex"]
    called = False

    async def collect(_: SourceQuery, __: AdapterContext) -> Sequence[RawItem]:
        nonlocal called
        called = True
        return []

    monkeypatch.setattr(adapter, "collect", collect)

    with pytest.raises(AdapterActivationError, match="verified current source policy"):
        await DEFAULT_CATALOG.collect(
            "openalex", SourceQuery("invoice follow-up"), _context(policy=False)
        )

    assert not called


@pytest.mark.asyncio
async def test_non_live_catalogued_source_cannot_make_a_live_request() -> None:
    context = _context(fixtures=True)

    with pytest.raises(AdapterActivationError, match="catalog state is SHADOW"):
        await DEFAULT_CATALOG.collect("g2", SourceQuery("payments"), context)


@pytest.mark.asyncio
async def test_recorded_fixture_adapter_never_requires_network() -> None:
    capability = SourceCapability(source="github", max_items=5)
    item = _item()
    adapter = RecordedFixtureAdapter(capability, {"payments": [item]})

    assert await adapter.collect(SourceQuery("payments"), _context(fixtures=True)) == (item,)
    assert (await adapter.health(_context(fixtures=False))).status is HealthStatus.DISABLED


@pytest.mark.asyncio
async def test_result_cache_is_keyed_by_source_and_bounded_query() -> None:
    cache = ResultCache(ttl_seconds=60, max_entries=1)
    query = SourceQuery("payments", limit=2)
    item = _item()
    await cache.put("github", query, (item,))

    assert await cache.get("github", query) == (item,)
    assert await cache.get("github", SourceQuery("other", limit=2)) is None


@pytest.mark.asyncio
async def test_quota_enforces_source_and_host_budget_before_work_runs() -> None:
    governor = QuotaGovernor(
        default_limit=SourceLimit(requests_per_window=10, budget=1), max_retries=0
    )
    calls = 0

    async def work() -> str:
        nonlocal calls
        calls += 1
        return "ok"

    assert await governor.run("openalex", "api.openalex.org", work) == "ok"
    with pytest.raises(QuotaDenied, match="budget") as error:
        await governor.run("openalex", "api.openalex.org", work)

    assert error.value.code == "BUDGET_EXHAUSTED"
    assert calls == 1


@pytest.mark.asyncio
async def test_circuit_opens_after_bounded_failures_and_honours_retry_after() -> None:
    governor = QuotaGovernor(
        default_limit=SourceLimit(requests_per_window=10, budget=10),
        circuit_failure_threshold=2,
        circuit_open_seconds=1,
        max_retries=0,
    )
    request = httpx.Request("GET", "https://api.openalex.org/works")
    response = httpx.Response(429, headers={"Retry-After": "2"}, request=request)

    async def failed() -> None:
        raise httpx.HTTPStatusError("limited", request=request, response=response)

    for _ in range(2):
        with pytest.raises(httpx.HTTPStatusError):
            await governor.run("openalex", "api.openalex.org", failed)
    with pytest.raises(QuotaDenied, match="circuit") as error:
        await governor.run("openalex", "api.openalex.org", failed)

    assert error.value.code == "CIRCUIT_OPEN"
    assert error.value.retry_after_seconds is not None
    assert error.value.retry_after_seconds >= 1.9


def test_retry_after_parses_delta_and_http_dates() -> None:
    now = datetime(2026, 10, 2, tzinfo=UTC)
    future = (now + timedelta(seconds=7)).strftime("%a, %d %b %Y %H:%M:%S GMT")

    assert parse_retry_after("5", now) == 5
    assert parse_retry_after(future, now) == 7
    assert parse_retry_after("not-a-date", now) is None


def test_rebuilt_adapter_response_does_not_decode_gzip_twice() -> None:
    import gzip

    from auditova.sources.types import _rebuild_response

    decoded = b'{"items": []}'
    request = httpx.Request("GET", "https://api.github.com/search/repositories")
    rebuilt = _rebuild_response(
        200,
        httpx.Headers({"content-encoding": "gzip", "content-type": "application/json"}),
        gzip.decompress(gzip.compress(decoded)),
        request,
    )

    assert rebuilt.json() == {"items": []}
    assert "content-encoding" not in rebuilt.headers


class _UnavailablePostgres:
    async def get(self, key: str) -> Mapping[str, Any] | None:
        del key
        raise RuntimeError("connection refused")

    async def set(self, key: str, value: Mapping[str, Any], ttl_seconds: float) -> None:
        del key, value, ttl_seconds
        raise RuntimeError("connection refused")


@pytest.mark.asyncio
async def test_postgres_fallback_store_keeps_quota_state_when_primary_is_down() -> None:
    store = PostgresFallbackStore(_UnavailablePostgres(), InMemoryStateStore())

    await store.set("key", {"spent": 1}, 60)

    assert store.using_fallback
    assert await store.get("key") == {"spent": 1}
