from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import select

from auditova.api import main as api_main
from auditova.store.orm import ResearchRun
from auditova.store.repository import Database, RepositoryError


def case_payload(requested_sources: list[str]) -> dict[str, object]:
    return {
        "title": "Invoice follow-up assistant",
        "thesis": "A relationship-aware assistant helps agencies follow up on unpaid invoices.",
        "customerHint": "Small agencies",
        "geographies": ["US"],
        "language": "en",
        "constraints": [],
        "excludedTerms": [],
        "requestedSources": requested_sources,
        "depth": "brief",
        "cacheMode": "private",
    }


@pytest.fixture
async def database(tmp_path: Path):
    store = Database(f"sqlite+aiosqlite:///{tmp_path / 'source-capabilities.db'}")
    await store.initialize()
    await store.ensure_principal("user-a", "a@example.com", "User A")
    yield store
    await store.dispose()


@pytest.mark.asyncio
async def test_default_sources_exclude_reddit_and_explicit_reddit_requires_capability(
    database: Database,
) -> None:
    entitlement = await database.entitlement("user-a")

    defaults = await api_main.build_source_plan(database, [], set(entitlement["capabilities"]))
    reddit = await api_main.build_source_plan(
        database, ["reddit"], set(entitlement["capabilities"])
    )

    assert [row["source"] for row in defaults] == [
        "openalex",
        "arxiv",
        "europe_pmc",
        "crossref",
        "hacker_news",
        "stack_exchange",
        "github",
        "sec_edgar",
        "cordis",
    ]
    assert {row["status"] for row in defaults} == {"enabled"}
    assert reddit == [
        {
            "source": "reddit",
            "status": "entitlement_required",
            "reason": "Your plan does not include the source.reddit capability.",
            "policyStatus": "contract_required",
            "policyReason": "Commercial authorization is not active.",
            "policyVersion": "1",
            "requiredCapability": "source.reddit",
        }
    ]


@pytest.mark.asyncio
async def test_create_and_refresh_cannot_enqueue_unentitled_reddit_runs(database: Database) -> None:
    with pytest.raises(RepositoryError, match="does not include access to reddit"):
        await database.create_case_and_run(
            "user-a",
            case_payload(["reddit"]),
            "reddit-create-0001",
            [{"source": "reddit", "status": "enabled"}],
        )

    _, created = await database.create_case_and_run(
        "user-a",
        case_payload(["reddit"]),
        "reddit-seed-0001",
        [{"source": "openalex", "status": "enabled"}],
    )
    with pytest.raises(RepositoryError, match="does not include access to reddit"):
        await database.create_case_and_run(
            "user-a",
            {"depth": "brief"},
            "reddit-refresh-0001",
            [{"source": "reddit", "status": "enabled"}],
            refresh_case_id=created["caseId"],
        )

    async with database.sessions() as session:
        runs = list((await session.scalars(select(ResearchRun))).all())
    assert [run.id for run in runs] == [created["runId"]]
