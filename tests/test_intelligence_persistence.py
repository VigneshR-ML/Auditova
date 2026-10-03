from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import func, select

from auditova.intelligence import IntelligencePipeline
from auditova.sources.types import Attribution, RawItem
from auditova.store.orm import (
    ActivationGate,
    AuditEvent,
    Competitor,
    CompetitorSnapshot,
    CostLedgerEntry,
    EvidenceCorpus,
    MarketStat,
    PainCluster,
    ResearchSnapshot,
    VerdictRun,
)
from auditova.store.repository import (
    Database,
    evidence_row_id,
    pain_cluster_row_id,
)


def item(source: str, ext: str, title: str, text: str, url: str) -> RawItem:
    return RawItem(
        source=source,
        external_id=ext,
        title=title,
        text=text,
        attribution=Attribution(source=source, canonical_url=url, author="A. Author"),
        published_at=datetime(2026, 1, 1, tzinfo=UTC),
    )


@pytest.fixture
def corpus() -> list[RawItem]:
    return [
        item(
            "openalex",
            "doi:10.1/a",
            "Clinician burnout is documented at scale",
            "A systematic review of clinician burnout reports 43% prevalence across "
            "emergency departments. Compared to current scheduling tools, teams report "
            "shift fatigue and turnover. Pricing for existing tools starts at $29 per "
            "user per month.",
            "https://doi.org/10.1/a",
        ),
        item(
            "crossref",
            "doi:10.1/b",
            "Burnout in emergency medicine: a longitudinal review",
            "Independent longitudinal work confirms clinician burnout and shift fatigue. "
            "Existing scheduling alternatives cost $49 per seat monthly.",
            "https://doi.org/10.1/b",
        ),
        item(
            "arxiv",
            "2401.0001",
            "Rota fatigue and clinical error rates",
            "We examine rota fatigue. Documentation burden and staffing gaps drive error "
            "rates. Alternatives are priced at $19 per user per month.",
            "https://arxiv.org/abs/2401.0001",
        ),
        item(
            "europe_pmc",
            "PMC123",
            "Retention costs in emergency nursing",
            "Retention costs are estimated from survey data; docs compare 3 tools.",
            "https://europepmc.org/article/PMC/PMC123",
        ),
        item(
            "producthunt",
            "ph-rota-1",
            "RotaRoster: a rota fatigue tracker for emergency teams",
            "RotaRoster is a new rota fatigue tracker for emergency departments, priced "
            "at $19 per user per month with rota fatigue and burnout dashboards.",
            "https://producthunt.com/posts/rotaroster",
        ),
    ]


@pytest.fixture
async def store(tmp_path: Path):
    database = Database(f"sqlite+aiosqlite:///{tmp_path / 'auditova.db'}")
    await database.initialize()
    await database.ensure_principal("user-a", "a@example.com", "User A")
    yield database
    await database.dispose()


async def _run(database: Database, corpus: list[RawItem]):
    """Create a real case/run pair so foreign keys resolve, then run the pipeline."""
    _, created = await database.create_case_and_run(
        "user-a",
        {
            "title": "Clinician rota fatigue",
            "thesis": "Rota fatigue drives clinical error rates and turnover.",
            "customerHint": "Emergency departments",
            "geographies": ["US"],
            "language": "en",
            "constraints": [],
            "excludedTerms": [],
            "requestedSources": ["github"],
            "depth": "brief",
            "cacheMode": "private",
        },
        "intelligence-case-0001",
        [{"source": "github", "status": "enabled"}],
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    outcome = await IntelligencePipeline().run(corpus, case_id=run.case_id, run_id=run.id)
    await database.sync_source_registry(
        [{"source": record.source, "display_name": record.source} for record in outcome.evidence]
    )
    return run, outcome


@pytest.mark.asyncio
async def test_persisting_an_outcome_writes_every_derived_table(
    store: Database, corpus: list[RawItem]
) -> None:
    run, outcome = await _run(store, corpus)

    counts = await store.persist_intelligence_outcome("user-a", outcome)

    assert counts["evidence"] == len(outcome.evidence)
    assert counts["clusters"] == len(outcome.clusters.clusters)
    assert counts["competitors"] == len(outcome.competitors.competitors)
    assert counts["verdict_runs"] == len(outcome.verdicts)
    assert counts["activation_gates"] == sum(len(v.gates) for v in outcome.verdicts)
    assert counts["snapshots"] >= 1

    async with store.sessions() as session:
        for model in (
            EvidenceCorpus,
            PainCluster,
            Competitor,
            CompetitorSnapshot,
            VerdictRun,
            ActivationGate,
            CostLedgerEntry,
            ResearchSnapshot,
        ):
            total = await session.scalar(select(func.count()).select_from(model))
            assert total, f"{model.__tablename__} was not written"

        market = (
            (await session.execute(select(MarketStat).where(MarketStat.research_run_id == run.id)))
            .scalars()
            .all()
        )
        # Only known figures are persisted, and every one keeps its formula.
        assert market
        for stat in market:
            assert stat.attributes["known"] is True
            assert stat.value is not None
            assert stat.unit


@pytest.mark.asyncio
async def test_persisting_twice_does_not_duplicate_rows(
    store: Database, corpus: list[RawItem]
) -> None:
    _, outcome = await _run(store, corpus)

    first = await store.persist_intelligence_outcome("user-a", outcome)
    async with store.sessions() as session:
        before = {
            model.__tablename__: await session.scalar(select(func.count()).select_from(model))
            for model in (EvidenceCorpus, PainCluster, Competitor, VerdictRun, CostLedgerEntry)
        }

    second = await store.persist_intelligence_outcome("user-a", outcome)

    async with store.sessions() as session:
        after = {
            model.__tablename__: await session.scalar(select(func.count()).select_from(model))
            for model in (EvidenceCorpus, PainCluster, Competitor, VerdictRun, CostLedgerEntry)
        }

    assert first == second
    assert before == after


@pytest.mark.asyncio
async def test_persisting_keeps_evidence_row_ids_stable_for_long_keys(
    store: Database, corpus: list[RawItem]
) -> None:
    _, outcome = await _run(store, corpus)
    await store.persist_intelligence_outcome("user-a", outcome)

    async with store.sessions() as session:
        rows = (await session.execute(select(EvidenceCorpus))).scalars().all()

    assert rows
    for row in rows:
        # Row ids stay inside the 36-character column even for DOI-length keys.
        assert len(row.id) == 36
        assert row.id == evidence_row_id(row.attributes["item_key"])
        assert row.attributes["independence_key"] == f"{row.source}|{row.attributes['domain']}"


@pytest.mark.asyncio
async def test_unknown_market_figures_are_not_stored_as_zero(
    store: Database, corpus: list[RawItem]
) -> None:
    _, outcome = await _run(store, corpus)
    await store.persist_intelligence_outcome("user-a", outcome)

    async with store.sessions() as session:
        rows = (
            await session.execute(
                select(MarketStat.pain_cluster_id, MarketStat.metric_code).where(
                    MarketStat.research_run_id == outcome.run_id
                )
            )
        ).all()

    # A metric code can be known for one cluster and unknown for another, so the
    # check has to be scoped to the cluster the figure belongs to.
    stored_by_cluster: dict[str, set[str]] = {}
    for cluster_id, metric_code in rows:
        stored_by_cluster.setdefault(cluster_id, set()).add(metric_code)

    unknown_seen = False
    for sizing in outcome.sizings:
        cluster_id = pain_cluster_row_id(outcome.run_id, sizing.cluster_key)
        stored = stored_by_cluster.get(cluster_id, set())
        for metric in sizing.metrics:
            if metric.known:
                assert metric.code in stored
            else:
                unknown_seen = True
                assert metric.code not in stored
    assert unknown_seen, "the fixture should produce at least one unknown figure"


@pytest.mark.asyncio
async def test_serialised_unknown_metrics_expose_no_value(
    store: Database, corpus: list[RawItem]
) -> None:
    _, outcome = await _run(store, corpus)

    metrics = [metric for sizing in outcome.sizings for metric in sizing.metrics]
    unknown = [metric for metric in metrics if not metric.known]
    assert unknown, "the fixture should produce at least one unknown metric"

    for metric in unknown:
        payload = metric.as_dict()
        # A serialised unknown must not carry a number a client could render.
        assert payload["value"] is None
        assert payload["reason"]
        if metric.value is not None:
            assert payload["illustrative_value"] == metric.value

    for sizing in outcome.sizings:
        for row in sizing.as_dict()["metrics"]:
            if row["known"] is False:
                assert row["value"] is None


@pytest.mark.asyncio
async def test_persisting_records_a_verifiable_audit_event(
    store: Database, corpus: list[RawItem]
) -> None:
    _, outcome = await _run(store, corpus)
    await store.persist_intelligence_outcome("user-a", outcome)

    async with store.sessions() as session:
        event = await session.scalar(
            select(AuditEvent).where(AuditEvent.event_type == "intelligence.persisted")
        )

    assert event is not None
    assert event.subject_type == "case"
    assert event.payload["manifest_id"] == outcome.manifest.manifest_id
    assert event.payload["counts"]["evidence"] == len(outcome.evidence)
    assert event.chain_sequence == 1
    assert len(event.entry_hash) == 64


@pytest.mark.asyncio
async def test_persisting_another_owners_run_is_rejected(
    store: Database, corpus: list[RawItem]
) -> None:
    from auditova.store.repository import RepositoryError

    _, outcome = await _run(store, corpus)

    with pytest.raises(RepositoryError) as excinfo:
        await store.persist_intelligence_outcome("user-b", outcome)

    assert excinfo.value.code == "RUN_NOT_FOUND"
