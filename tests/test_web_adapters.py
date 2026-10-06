"""Unit tests for the five approved public-web collectors (recorded shapes)."""

from __future__ import annotations

from typing import Any

import httpx
import pytest

from auditova import web_mine
from auditova.sources import (
    DEFAULT_CATALOG,
    AdapterActivationError,
    AdapterContext,
    Attribution,
    QuotaGovernor,
    RawItem,
    ResultCache,
    SourceCapability,
    SourceLimit,
    SourceQuery,
)
from auditova.sources.web_adapters import (
    WEB_SOURCES,
    WebSearchAdapter,
    _parse_cordis,
    _parse_github,
    _parse_hacker_news,
    _parse_sec_edgar,
    _parse_stack_exchange,
)
from auditova.web_mine import mine_web, web_item_to_pain


def _context(**overrides: Any) -> AdapterContext:
    values: dict[str, Any] = {
        "governor": QuotaGovernor(default_limit=SourceLimit(requests_per_window=10, budget=10)),
        "cache": ResultCache(),
        "policy_approvals": frozenset(WEB_SOURCES),
        "feature_flags": frozenset({"sources.web"}),
        "legal_acknowledgements": frozenset({"source_policy_v1"}),
    }
    values.update(overrides)
    return AdapterContext(**values)


def test_web_parsers_use_verified_public_api_shapes() -> None:
    hn = _parse_hacker_news(
        {
            "hits": [
                {
                    "objectID": "123",
                    "title": "Ask HN: invoice pain?",
                    "url": "",
                    "author": "pg",
                    "points": 10,
                    "num_comments": 5,
                    "created_at": "2012-06-18T15:56:45Z",
                    "story_text": "story body",
                },
                {"objectID": "124", "title": "", "url": "https://example.test/x"},
            ]
        },
        10,
    )
    assert len(hn) == 1
    assert hn[0].attribution.canonical_url == "https://news.ycombinator.com/item?id=123"
    assert hn[0].attribution.author == "pg"
    assert hn[0].text == "story body"
    assert hn[0].published_at is not None and hn[0].published_at.year == 2012
    assert hn[0].metadata == {"points": 10, "num_comments": 5}

    se = _parse_stack_exchange(
        {
            "items": [
                {
                    "question_id": 1,
                    "title": "What&#39;s wrong with invoices?",
                    "link": "https://stackoverflow.com/questions/1/x",
                    "score": 3,
                    "view_count": 100,
                    "answer_count": 2,
                    "is_answered": True,
                    "creation_date": 1710000000,
                    "owner": {"display_name": "Ada"},
                    "body": "<p>Help with <b>overdue</b> invoices</p>",
                    "content_license": "CC BY-SA 4.0",
                },
                {"question_id": 2, "title": "No link", "link": ""},
            ]
        },
        10,
    )
    assert len(se) == 1
    assert se[0].title == "What's wrong with invoices?"
    assert se[0].text == "Help with overdue invoices"
    assert se[0].attribution.author == "Ada"
    assert se[0].attribution.license == "CC BY-SA 4.0"
    assert se[0].metadata["answer_count"] == 2
    assert se[0].published_at is not None and se[0].published_at.year == 2024

    gh = _parse_github(
        {
            "items": [
                {
                    "id": 9,
                    "full_name": "acme/invoicer",
                    "description": None,
                    "html_url": "https://github.com/acme/invoicer",
                    "stargazers_count": 42,
                    "created_at": "2020-01-01T00:00:00Z",
                    "language": "Python",
                    "owner": {"login": "acme"},
                },
                {"id": 10, "full_name": "", "html_url": "https://github.com/x/y"},
            ]
        },
        10,
    )
    assert len(gh) == 1
    assert gh[0].text == ""
    assert gh[0].metadata == {"stargazers": 42, "language": "Python"}
    assert gh[0].attribution.author == "acme"

    edgar = _parse_sec_edgar(
        {
            "hits": {
                "total": {"value": 5},
                "hits": [
                    {
                        "_id": "0001493152-25-024858:ex99-37.htm",
                        "_source": {
                            "display_names": [
                                "Onity Loan Investment HB Depositor II LLC  (CIK 0002097752"
                            ],
                            "ciks": ["0002097752"],
                            "adsh": "0001493152-25-024858",
                            "form": "ABS-15G",
                            "file_date": "2025-11-24",
                            "file_description": "EX-99.37",
                        },
                    },
                    {"_id": "bad", "_source": {}},
                ],
            }
        },
        10,
    )
    assert len(edgar) == 1
    assert (
        edgar[0].attribution.canonical_url
        == "https://www.sec.gov/Archives/edgar/data/2097752/000149315225024858/ex99-37.htm"
    )
    assert edgar[0].title.startswith("ABS-15G — Onity")
    assert edgar[0].metadata["cik"] == 2097752
    assert edgar[0].published_at is not None and edgar[0].published_at.year == 2025

    cordis = _parse_cordis(
        {
            "hits": {
                "total": {"value": 3},
                "hit": [
                    {
                        "@attributes": {"score": "45.1"},
                        "project": {
                            "id": "190116067",
                            "rcn": "190116067",
                            "acronym": "INV",
                            "title": "Invoice project",
                            "teaser": "Project teaser",
                            "objective": "Project objective",
                            "lastUpdateDate": "2026-02-18 16:58:36",
                        },
                    },
                    {
                        "@attributes": {"score": "3.9"},
                        "article": {
                            "id": "430264-aircraft-costs",
                            "rcn": "430264",
                            "title": "Article title",
                            "teaser": "Article teaser",
                            "lastUpdateDate": "2026-02-18 16:58:36",
                        },
                    },
                    {
                        "@attributes": {"score": "7.0"},
                        "result": {
                            "id": "190116067_PSHORIZON",
                            "title": "Result title",
                            "teaser": "Result teaser",
                        },
                    },
                    {"@attributes": {"score": "1.0"}, "weird": {"title": "Skip me"}},
                ],
            }
        },
        10,
    )
    assert len(cordis) == 3
    assert cordis[0].attribution.canonical_url == "https://cordis.europa.eu/project/id/190116067"
    assert cordis[0].metadata["contenttype"] == "project"
    assert cordis[1].attribution.canonical_url == (
        "https://cordis.europa.eu/article/id/430264-aircraft-costs"
    )
    assert cordis[2].attribution.canonical_url == (
        "https://cordis.europa.eu/project/id/190116067/reporting"
    )


def test_web_adapter_rejects_unsupported_source_and_host_mismatch() -> None:
    with pytest.raises(ValueError, match="unsupported web adapter"):
        WebSearchAdapter(SourceCapability(source="openalex"))
    with pytest.raises(ValueError, match="host mismatch"):
        WebSearchAdapter(SourceCapability(source="github", allowed_hosts=("evil.example",)))


@pytest.mark.asyncio
async def test_web_adapter_caches_results_and_bounds_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, Any]] = []

    async def fake_request(
        capability: SourceCapability,
        method: str,
        url: str,
        *,
        params: Any = None,
        headers: Any = None,
    ) -> httpx.Response:
        calls.append({"url": url, "params": dict(params or {})})
        request = httpx.Request("GET", url)
        return httpx.Response(
            200,
            json={
                "items": [
                    {
                        "id": 1,
                        "full_name": "acme/one",
                        "description": "d1",
                        "html_url": "https://github.com/acme/one",
                        "stargazers_count": 1,
                        "created_at": "2020-01-01T00:00:00Z",
                        "language": "Python",
                        "owner": {"login": "acme"},
                    },
                    {
                        "id": 2,
                        "full_name": "acme/two",
                        "description": "d2",
                        "html_url": "https://github.com/acme/two",
                        "stargazers_count": 2,
                        "created_at": "2020-01-01T00:00:00Z",
                        "language": "Go",
                        "owner": {"login": "acme"},
                    },
                ]
            },
            request=request,
        )

    context = _context()
    monkeypatch.setattr(context, "request", fake_request)
    adapter = WebSearchAdapter(DEFAULT_CATALOG.entry("github").capability)

    first = await adapter.collect(SourceQuery("invoice", limit=50), context)
    second = await adapter.collect(SourceQuery("invoice", limit=50), context)

    assert len(first) == 2
    assert first == second
    assert len(calls) == 1
    assert calls[0]["url"] == "https://api.github.com/search/repositories"
    # SourceQuery allows up to 50, but the capability bounds collection at 25.
    assert calls[0]["params"]["per_page"] == 25


@pytest.mark.asyncio
async def test_web_catalog_collect_stays_fail_closed_without_policy() -> None:
    context = _context(policy_approvals=frozenset())
    with pytest.raises(AdapterActivationError, match="verified current source policy"):
        await DEFAULT_CATALOG.collect("github", SourceQuery("invoice"), context)


@pytest.mark.asyncio
async def test_cordis_query_sanitizes_hyphens_that_break_cordis_search(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, Any]] = []

    async def fake_request(
        capability: SourceCapability,
        method: str,
        url: str,
        *,
        params: Any = None,
        headers: Any = None,
    ) -> httpx.Response:
        calls.append({"url": url, "params": dict(params or {})})
        request = httpx.Request("GET", url)
        return httpx.Response(
            200, json={"hits": {"total": {"value": 0}, "hit": []}}, request=request
        )

    context = _context()
    monkeypatch.setattr(context, "request", fake_request)
    adapter = WebSearchAdapter(DEFAULT_CATALOG.entry("cordis").capability)

    assert await adapter.collect(SourceQuery("invoice follow-up"), context) == ()
    assert calls[0]["url"] == "https://cordis.europa.eu/search/en"
    assert calls[0]["params"] == {"q": "invoice follow up", "format": "json"}


def test_web_item_to_pain_maps_evidence_fields() -> None:
    item = RawItem(
        source="github",
        external_id="9",
        title="Invoice follow-up is painful",
        text="We pay too much for overdue invoices",
        attribution=Attribution(
            source="github",
            canonical_url="https://github.com/acme/invoicer",
            author="acme",
        ),
        metadata={"stargazers": 42},
    )
    pain = web_item_to_pain(item, "invoice follow-up", "run-1", "invoice")
    assert pain is not None
    assert pain.subreddit == "web/github"
    assert pain.post_ids == ["github:9"]
    assert pain.author_ids == ["acme"]
    assert pain.upvotes == 42
    assert pain.post_url == "https://github.com/acme/invoicer"
    assert pain.evidence_urls == ["https://github.com/acme/invoicer"]
    assert pain.run_id == "run-1"
    assert (
        web_item_to_pain(
            RawItem(
                source="github",
                external_id="9",
                title="   ",
                text="",
                attribution=Attribution(
                    source="github", canonical_url="https://github.com/acme/invoicer"
                ),
            ),
            "niche",
            "run-1",
            "q",
        )
        is None
    )


def test_web_item_to_pain_ignores_non_vote_provider_scores() -> None:
    item = RawItem(
        source="cordis",
        external_id="190116067",
        title="Invoice project",
        text="Project teaser",
        attribution=Attribution(
            source="cordis",
            canonical_url="https://cordis.europa.eu/project/id/190116067",
        ),
        metadata={"contenttype": "project", "search_score": "18.334473"},
    )
    pain = web_item_to_pain(item, "invoice follow-up", "run-1", "invoice")
    assert pain is not None
    assert pain.upvotes == 0
    assert pain.post_ids == ["cordis:190116067"]


@pytest.mark.asyncio
async def test_mine_web_survives_total_collector_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fake_seeds(niche: str, scope: Any = None) -> list[str]:
        return ["invoice follow-up"]

    async def fake_collect(source: str, query: Any, context: AdapterContext) -> Any:
        raise AdapterActivationError(source, ["blocked for test"])

    monkeypatch.setattr(web_mine, "generate_seed_queries", fake_seeds)
    monkeypatch.setattr(DEFAULT_CATALOG, "collect", fake_collect)

    pains, stats = await mine_web("invoice follow-up", run_id="web-fail")

    assert pains == []
    assert stats["data_mode"] == "web"
    assert stats["sources_contacted"] == []
    assert stats["queries_run"] == 1
    assert stats["unique_pains"] == 0
    assert "No approved public-web source responded" in stats["source_note"]
