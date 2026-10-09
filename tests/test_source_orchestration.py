from __future__ import annotations

from types import SimpleNamespace

import pytest

from auditova import graph
from auditova.config import settings
from auditova.worker import ResearchWorker


@pytest.mark.asyncio
async def test_mixed_source_pipeline_only_contacts_selected_sources(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, list[str] | None]] = []

    async def fake_scholarly(niche: str, run_id: str, sources: list[str], **_: object):
        calls.append(("scholarly", sources))
        return [], {
            "data_mode": "scholarly",
            "sources_contacted": sources,
            "queries_run": 2,
            "total_results": 3,
            "total_posts": 3,
            "unique_pains": 0,
            "run_id": run_id,
            "source_note": "scholarly evidence",
        }

    async def fake_reddit(niche: str, run_id: str, **_: object):
        calls.append(("reddit", None))
        return [], {
            "data_mode": "live",
            "sources_contacted": ["reddit"],
            "queries_run": 4,
            "total_posts": 5,
            "unique_pains": 0,
            "run_id": run_id,
            "source_note": "official Reddit evidence",
        }

    async def fake_gate(pains):
        return []

    monkeypatch.setattr(graph, "mine_scholarly", fake_scholarly)
    monkeypatch.setattr(graph, "recursive_mine", fake_reddit)
    monkeypatch.setattr(graph, "gate_classify_batch", fake_gate)

    result = await graph._mine_node(
        {"niche": "invoice follow-up", "run_id": "mixed-run", "sources": ["openalex", "reddit"]}
    )

    assert calls == [("scholarly", ["openalex"]), ("reddit", None)]
    assert result["report"]["sources_contacted"] == ["openalex", "reddit"]
    assert result["report"]["data_mode"] == "scholarly+live"
    assert result["report"]["queries_run"] == 6


@pytest.mark.asyncio
async def test_research_depth_and_scope_control_collector_budgets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, object] = {}

    async def fake_scholarly(niche: str, run_id: str, sources: list[str], **kwargs: object):
        captured.update(kwargs)
        return [], {
            "data_mode": "scholarly",
            "sources_contacted": sources,
            "queries_run": 0,
            "total_results": 0,
            "total_posts": 0,
            "unique_pains": 0,
            "run_id": run_id,
            "source_note": "test",
        }

    async def fake_gate(pains):
        return []

    monkeypatch.setattr(graph, "mine_scholarly", fake_scholarly)
    monkeypatch.setattr(graph, "gate_classify_batch", fake_gate)
    scope = {
        "depth": "deep",
        "customerHint": "Creative agencies",
        "geographies": ["US"],
        "constraints": ["QuickBooks integration"],
        "excludedTerms": ["freelancer"],
    }

    await graph._mine_node(
        {
            "niche": "invoice follow-up",
            "run_id": "scope-run",
            "sources": ["openalex"],
            "case_input": scope,
        }
    )

    assert captured["max_queries"] == 8
    assert captured["max_results_per_source"] == 20
    assert captured["case_input"] == scope


@pytest.mark.asyncio
async def test_production_worker_runs_only_enabled_mixed_sources(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run = SimpleNamespace(
        id="run-1",
        owner_id="owner-1",
        case_id="case-1",
        depth="full",
        lease_token="lease-1",
        source_plan=[
            {"source": "openalex", "status": "enabled"},
            {"source": "reddit", "status": "enabled"},
            {"source": "youtube", "status": "under_review"},
        ],
    )

    class DatabaseStub:
        published: dict | None = None
        failed: tuple[str, str, str] | None = None

        async def claim_next_run(self, release: str):
            return run

        async def has_capability(self, owner_id: str, capability: str) -> bool:
            return capability == "source.reddit"

        async def heartbeat_run(self, run_id: str, lease_token: str) -> bool:
            return True

        async def revalidate_run_source_plan(self, claimed_run):
            # GitHub is policy-approved with a live collector, so production keeps it.
            return ["openalex", "reddit", "github"]

        async def transition_run(self, *args, **kwargs):
            return None

        async def get_case(self, owner_id: str, case_id: str):
            return {"input": {"thesis": "Invoice follow-up for agencies"}, "cacheMode": "fresh"}

        async def source_policy_signature(self, sources: list[str]) -> str:
            return "test-policy"

        def compatibility_key(self, payload: dict, source_plan=None) -> str:
            return "test-compatibility"

        async def publish_report(
            self,
            run_id: str,
            lease_token: str,
            report: dict,
            audit: int,
            sources: dict,
            model: dict,
        ):
            self.published = {"run_id": run_id, "report": report, "sources": sources}

        async def fail_run(self, run_id: str, lease_token: str, code: str, message: str):
            self.failed = (run_id, code, message)

    captured_sources: list[str] = []

    class PipelineResult:
        def model_dump(self, mode: str):
            return {
                "top5": [],
                "stats": {"data_mode": "scholarly+live", "sources_contacted": captured_sources},
            }

    async def fake_pipeline(
        thesis: str,
        run_id: str,
        *,
        persist: bool,
        sources: list[str],
        case_input: dict,
        scholarly_cache=None,
    ):
        captured_sources.extend(sources)
        return PipelineResult()

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "official")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "reddit-id")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_SECRET", "reddit-secret")
    monkeypatch.setattr("auditova.worker.run_pipeline", fake_pipeline)
    database = DatabaseStub()

    assert await ResearchWorker(database).process_once() is True  # type: ignore[arg-type]
    assert captured_sources == ["openalex", "reddit", "github"]
    assert database.published and database.published["sources"]["contacted"] == [
        "openalex",
        "reddit",
        "github",
    ]
    assert database.failed is None


@pytest.mark.asyncio
async def test_web_sources_route_to_mine_web(monkeypatch: pytest.MonkeyPatch) -> None:
    captured: dict[str, object] = {}

    async def fake_web(niche: str, run_id: str, sources: list[str], **kwargs: object):
        captured.update({"niche": niche, "sources": sources, **kwargs})
        return [], {
            "data_mode": "web",
            "sources_contacted": sources,
            "queries_run": 4,
            "total_results": 2,
            "total_posts": 2,
            "unique_pains": 0,
            "run_id": run_id,
            "source_note": "web evidence",
        }

    async def fake_gate(pains):
        return []

    monkeypatch.setattr(graph, "mine_web", fake_web)
    monkeypatch.setattr(graph, "gate_classify_batch", fake_gate)

    result = await graph._mine_node(
        {"niche": "invoice follow-up", "run_id": "web-run", "sources": ["github", "cordis"]}
    )

    assert captured["sources"] == ["github", "cordis"]
    assert captured["max_queries"] == 4
    assert captured["max_results_per_source"] == 10
    assert result["report"]["data_mode"] == "web"
    assert result["report"]["sources_contacted"] == ["github", "cordis"]


@pytest.mark.asyncio
async def test_production_worker_fails_closed_without_official_reddit_configuration(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run = SimpleNamespace(
        id="run-2",
        owner_id="owner-1",
        case_id="case-1",
        depth="full",
        lease_token="lease-2",
        source_plan=[{"source": "reddit", "status": "enabled"}],
    )

    class DatabaseStub:
        failed: tuple[str, str, str] | None = None

        async def claim_next_run(self, release: str):
            return run

        async def has_capability(self, owner_id: str, capability: str) -> bool:
            return True

        async def heartbeat_run(self, run_id: str, lease_token: str) -> bool:
            return True

        async def revalidate_run_source_plan(self, claimed_run):
            return ["reddit"]

        async def transition_run(self, *args):
            return None

        async def fail_run(self, run_id: str, lease_token: str, code: str, message: str):
            self.failed = (run_id, code, message)

    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "official")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_SECRET", "")
    database = DatabaseStub()

    assert await ResearchWorker(database).process_once() is True  # type: ignore[arg-type]
    assert database.failed == (
        "run-2",
        "SOURCE_POLICY_BLOCKED",
        "Official Reddit API credentials are required for production research.",
    )
