from __future__ import annotations

import pytest

from auditova import scholarly_mine
from auditova.tools.scholarly import ScholarlyResult


def _result(
    title: str,
    url: str,
    source: str = "openalex",
    abstract: str = "Manual follow-up takes hours every week and teams hate the workaround.",
    doi: str = "",
    authors: list[str] | None = None,
) -> ScholarlyResult:
    return ScholarlyResult(
        source=source,  # type: ignore[typeddict-item]
        title=title,
        url=url,
        snippet=abstract[:800],
        abstract=abstract,
        authors=authors if authors is not None else ["Ada Author"],
        published_date="2024-01-01",
        doi=doi,
        open_access_url="",
    )


def test_result_to_pain_maps_scholarly_metadata():
    pain = scholarly_mine.result_to_pain(
        _result("Invoice follow-up pain", "https://example.org/paper-1", doi="10.1000/one"),
        "invoice follow-up",
        "run1",
        "invoice follow-up",
    )
    assert pain is not None
    assert pain.post_url == "https://example.org/paper-1"
    assert pain.subreddit == "scholarly/openalex"
    assert pain.evidence_urls == ["https://example.org/paper-1"]
    assert pain.post_ids == ["openalex:10.1000/one"]
    assert pain.relevance_score >= 0


def test_result_to_pain_rejects_missing_title_or_url():
    assert (
        scholarly_mine.result_to_pain(_result("", "https://example.org/x"), "niche", "run1", "q")
        is None
    )
    assert scholarly_mine.result_to_pain(_result("Title", ""), "niche", "run1", "q") is None


def test_selected_scholarly_sources_filters_unknown():
    assert scholarly_mine.selected_scholarly_sources(["openalex", "nope", "arxiv"]) == [
        "openalex",
        "arxiv",
    ]
    assert scholarly_mine.selected_scholarly_sources([]) == list(
        scholarly_mine.selected_scholarly_sources(None)
    )


@pytest.mark.asyncio
async def test_mine_scholarly_collects_and_dedupes(monkeypatch):
    calls: list[tuple[str, list[str]]] = []

    async def fake_search(query, sources, per_source, user_agent, contact_email):
        calls.append((query, list(sources)))
        return [
            _result(
                "Shared paper",
                "https://example.org/shared",
                doi="10.1000/shared",
                authors=["Ada Author"],
            ),
            _result(
                "Shared paper",
                "https://doi.org/10.1000/shared",
                source="crossref",
                doi="10.1000/shared",
                authors=["Cara Crossref"],
            ),
            _result(
                "Unrelated clinical study",
                "https://example.org/unique",
                source="arxiv",
                abstract="A randomized trial of a novel compound with measured endpoints.",
                authors=["Uma Unique"],
            ),
        ]

    monkeypatch.setattr(scholarly_mine, "search_scholarly", fake_search)
    pains, stats = await scholarly_mine.mine_scholarly(
        "invoice follow-up",
        run_id="run-scholarly",
        sources=["openalex", "crossref", "arxiv"],
        max_results_per_source=3,
        max_queries=2,
    )
    assert stats["data_mode"] == "scholarly"
    assert stats["sources_contacted"] == ["openalex", "crossref", "arxiv"]
    assert stats["queries_run"] == 2
    assert stats["total_results"] == 6
    # Shared DOI collapses across queries/providers; unrelated study survives.
    assert {p.title for p in pains} == {"Shared paper", "Unrelated clinical study"}
    assert all(p.run_id == "run-scholarly" for p in pains)


@pytest.mark.asyncio
async def test_scholarly_pipeline_reaches_publishable_citation_audit(monkeypatch):
    """Production path: scholarly mining -> gate -> courtroom must clear the 8000bps gate."""
    from auditova import graph
    from auditova.worker import citation_audit

    async def fake_search(query, sources, per_source, user_agent, contact_email):
        return [
            _result(
                "Manual invoice follow-up consumes Fridays",
                "https://example.org/p1",
                abstract="Teams waste hours on manual follow-up and hate the spreadsheet workaround.",
                doi="10.1000/p1",
                authors=["Ada Author"],
            ),
            _result(
                "Automated reminders reduce overdue invoices",
                "https://example.org/p2",
                source="arxiv",
                abstract="A study of reminder automation for small agencies with measured outcomes.",
                doi="10.1000/p2",
                authors=["Bob Builder"],
            ),
        ]

    monkeypatch.setattr(scholarly_mine, "search_scholarly", fake_search)
    report = await graph.run_pipeline(
        "invoice follow-up for agencies",
        run_id="pipeline-audit",
        persist=False,
        sources=["openalex", "arxiv", "europe_pmc", "crossref"],
    )
    payload = report.model_dump(mode="json")
    assert payload["stats"]["data_mode"] == "scholarly"
    assert payload["stats"]["sources_contacted"] == [
        "openalex",
        "arxiv",
        "europe_pmc",
        "crossref",
    ]
    assert len(payload["top5"]) > 0
    assert citation_audit(payload) >= 8_000


@pytest.mark.asyncio
async def test_mine_scholarly_without_sources_returns_empty():
    pains, stats = await scholarly_mine.mine_scholarly(
        "invoice follow-up", run_id="run-empty", sources=["github"]
    )
    assert pains == []
    assert stats["sources_contacted"] == []
    assert "No approved scholarly source" in stats["source_note"]


@pytest.mark.asyncio
async def test_mine_scholarly_isolates_query_failures(monkeypatch):
    async def fake_search(query, sources, per_source, user_agent, contact_email):
        if "expensive" in query:
            raise ValueError("bad query")
        return [_result("Surviving paper", "https://example.org/survivor")]

    monkeypatch.setattr(scholarly_mine, "search_scholarly", fake_search)
    pains, stats = await scholarly_mine.mine_scholarly(
        "invoice follow-up",
        run_id="run-partial",
        sources=["openalex"],
        max_results_per_source=2,
        max_queries=6,
    )
    assert stats["queries_run"] == 6
    # Five queries succeed with the same paper; dedup collapses them to one.
    assert [p.title for p in pains] == ["Surviving paper"]
