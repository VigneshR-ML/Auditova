from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from auditova.config import settings
from auditova.store.orm import (
    EMBEDDING_DIMENSIONS,
    ActivationGate,
    Case,
    Competitor,
    CompetitorSnapshot,
    CostLedgerEntry,
    EvalRun,
    EvidenceCorpus,
    IdempotencyRecord,
    MarketStat,
    PainCluster,
    ResearchRun,
    SourcePolicy,
    SourceRegistry,
    VerdictRun,
    utcnow,
)
from auditova.store.repository import CaseCursor, Database, RepositoryError
from auditova.worker import export_content


def case_payload(cache_mode: str = "allow") -> dict:
    return {
        "title": "Invoice follow-up assistant",
        "thesis": "A relationship-aware assistant helps small agencies follow up on unpaid invoices.",
        "customerHint": "Small agencies",
        "geographies": ["US"],
        "language": "en",
        "constraints": [],
        "excludedTerms": [],
        "requestedSources": ["github"],
        "depth": "brief",
        "cacheMode": cache_mode,
    }


@pytest.fixture
async def database(tmp_path: Path):
    store = Database(f"sqlite+aiosqlite:///{tmp_path / 'auditova.db'}")
    await store.initialize()
    await store.ensure_principal("user-a", "a@example.com", "User A")
    await store.ensure_principal("user-b", "b@example.com", "User B")
    yield store
    await store.dispose()


@pytest.mark.asyncio
async def test_case_reservation_is_idempotent_and_owner_scoped(database: Database) -> None:
    source_plan = [{"source": "github", "status": "enabled"}]
    status_code, first = await database.create_case_and_run(
        "user-a", case_payload(), "case-create-0001", source_plan
    )
    duplicate_code, duplicate = await database.create_case_and_run(
        "user-a", case_payload(), "case-create-0001", source_plan
    )

    assert status_code == 202
    assert duplicate_code == 202
    assert duplicate == first
    entitlement = await database.entitlement("user-a")
    assert entitlement["reserved"] == 1

    with pytest.raises(RepositoryError, match="Case not found"):
        await database.get_case("user-b", first["caseId"])


@pytest.mark.asyncio
async def test_queued_run_source_policy_is_revalidated_at_execution_time(
    database: Database, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    run = SimpleNamespace(
        source_plan=[{"source": "openalex", "status": "enabled", "policyVersion": "1"}]
    )

    assert await database.revalidate_run_source_plan(run) == ["openalex"]
    async with database.sessions.begin() as session:
        policy = await session.get(SourcePolicy, "openalex")
        assert policy
        policy.review_due_at = utcnow() - timedelta(minutes=1)

    with pytest.raises(RepositoryError, match="no longer approved"):
        await database.revalidate_run_source_plan(run)


@pytest.mark.asyncio
async def test_failed_checkout_reservation_can_be_retried(database: Database) -> None:
    assert await database.begin_checkout("user-a", "pro", "checkout-retry-0001") is None
    await database.abandon_checkout("user-a", "checkout-retry-0001")

    assert await database.begin_checkout("user-a", "pro", "checkout-retry-0001") is None


@pytest.mark.asyncio
async def test_stale_checkout_reservation_can_be_retried(
    database: Database, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "CHECKOUT_PENDING_SECONDS", 30)
    assert await database.begin_checkout("user-a", "pro", "checkout-stale-0001") is None
    async with database.sessions.begin() as session:
        record = await session.scalar(
            select(IdempotencyRecord).where(IdempotencyRecord.key == "checkout-stale-0001")
        )
        assert record
        record.created_at = utcnow() - timedelta(seconds=31)

    assert await database.begin_checkout("user-a", "pro", "checkout-stale-0001") is None


def test_compatibility_key_includes_scope_depth_and_source_policy(database: Database) -> None:
    payload = case_payload()
    source_plan = [{"source": "openalex", "status": "enabled", "policyVersion": "1"}]
    baseline = database._compatibility_key(payload, source_plan)

    assert baseline != database._compatibility_key(
        {**payload, "customerHint": "Enterprise agencies"}, source_plan
    )
    assert baseline != database._compatibility_key(
        {**payload, "constraints": ["Must integrate with QuickBooks"]}, source_plan
    )
    assert baseline != database._compatibility_key(
        {**payload, "excludedTerms": ["freelancer"]}, source_plan
    )
    assert baseline != database._compatibility_key({**payload, "depth": "deep"}, source_plan)
    assert baseline != database._compatibility_key(
        payload, [{"source": "openalex", "status": "enabled", "policyVersion": "2"}]
    )


@pytest.mark.asyncio
async def test_completed_report_consumes_quota_and_reuses_owner_cache(database: Database) -> None:
    source_plan = [{"source": "github", "status": "enabled"}]
    _, created = await database.create_case_and_run(
        "user-a", case_payload(), "case-create-0002", source_plan
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    for expected, next_status in (
        ("preflight", "collecting"),
        ("collecting", "normalizing"),
        ("normalizing", "deliberating"),
        ("deliberating", "judging"),
        ("judging", "publishing"),
    ):
        await database.transition_run(run.id, run.lease_token, expected, next_status, next_status)
    report = {
        "niche": "invoice follow-up",
        "top5": [{"final_score": 7.2, "jev": {"confidence": 0.58}, "evidence": {"facts": []}}],
    }
    artifact = await database.publish_report(run.id, run.lease_token, report, 10_000, {}, {})

    entitlement = await database.entitlement("user-a")
    assert entitlement["reserved"] == 0
    assert entitlement["consumed"] == 1
    assert artifact.version == 1

    cache_code, cache_result = await database.create_case_and_run(
        "user-a", case_payload(), "case-create-0003", source_plan
    )
    assert cache_code == 200
    assert cache_result["reportId"] == artifact.id


@pytest.mark.asyncio
async def test_cancelled_queued_run_releases_quota(database: Database) -> None:
    _, created = await database.create_case_and_run(
        "user-a",
        case_payload(cache_mode="fresh"),
        "case-create-0004",
        [{"source": "github", "status": "enabled"}],
    )
    cancelled = await database.cancel_run("user-a", created["runId"])

    assert cancelled["status"] == "cancelled"
    entitlement = await database.entitlement("user-a")
    assert entitlement["reserved"] == 0
    assert entitlement["released"] == 1


@pytest.mark.asyncio
async def test_case_pagination_uses_id_tiebreaker_for_equal_timestamps(database: Database) -> None:
    updated_at = utcnow()
    case_ids = [f"00000000-0000-0000-0000-{index:012d}" for index in range(1, 5)]
    async with database.sessions.begin() as session:
        for case_id in case_ids:
            session.add(
                Case(
                    id=case_id,
                    owner_id="user-a",
                    title=f"Case {case_id[-1]}",
                    case_input=case_payload("private"),
                    normalized_input={},
                    cache_mode="private",
                    created_at=updated_at,
                    updated_at=updated_at,
                )
            )

    first_page, next_cursor = await database.list_cases("user-a", None, 2)
    assert next_cursor == CaseCursor(updated_at=updated_at, case_id=case_ids[2])
    second_page, final_cursor = await database.list_cases("user-a", next_cursor, 2)
    legacy_page, migrated_cursor = await database.list_cases(
        "user-a", CaseCursor(updated_at=updated_at), 2
    )

    assert final_cursor is None
    assert [row["id"] for row in first_page + second_page] == list(reversed(case_ids))
    assert [row["id"] for row in legacy_page] == list(reversed(case_ids[-2:]))
    assert migrated_cursor == CaseCursor(updated_at=updated_at, case_id=case_ids[2])


async def published_report(database: Database, owner_id: str, idempotency_key: str) -> str:
    _, created = await database.create_case_and_run(
        owner_id,
        case_payload(cache_mode="private"),
        idempotency_key,
        [{"source": "github", "status": "enabled"}],
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    for expected, next_status in (
        ("preflight", "collecting"),
        ("collecting", "normalizing"),
        ("normalizing", "deliberating"),
        ("deliberating", "judging"),
        ("judging", "publishing"),
    ):
        await database.transition_run(run.id, run.lease_token, expected, next_status, next_status)
    artifact = await database.publish_report(
        run.id,
        run.lease_token,
        {
            "niche": "invoice follow-up",
            "top5": [{"final_score": 7.2, "jev": {"confidence": 0.58}, "evidence": {"facts": []}}],
        },
        10_000,
        {},
        {},
    )
    return artifact.id


@pytest.mark.asyncio
async def test_campaign_analytics_only_aggregates_owner_campaign_data(database: Database) -> None:
    report_id = await published_report(database, "user-a", "campaign-report-0001")
    campaign = await database.create_campaign(
        "user-a",
        report_id,
        {
            "slug": "invoice-follow-up-test",
            "content": {
                "problemStatement": "Invoice follow-up is often manual and relationship-sensitive.",
                "proposedOutcome": "Test whether operators want help with the follow-up workflow.",
                "qualificationQuestion": "Do you manage agency invoices?",
                "responseOptions": ["Interested", "Not interested"],
                "privacyUrl": "https://example.test/privacy",
            },
            "consentConfig": {"allowFeedback": True, "allowEmail": True},
            "analyticsConfig": {"allowExplicitCountry": False},
        },
        "campaign-create-0001",
    )
    await database.publish_campaign("user-a", campaign.id)
    await database.record_validation_response(
        campaign.slug,
        "Interested",
        "This would save follow-up time.",
        None,
        None,
        None,
        False,
        "anonymous-hash",
        "response-key-0001",
    )

    analytics = await database.campaign_analytics("user-a", campaign.id)
    public = await database.get_public_campaign(campaign.slug)

    assert analytics["responseCount"] == 1
    assert analytics["responseCounts"] == {"Interested": 1}
    assert public["allowExplicitCountry"] is False


@pytest.mark.asyncio
async def test_showcase_requires_internal_moderation_before_publication(database: Database) -> None:
    report_id = await published_report(database, "user-a", "showcase-report-0001")
    entry = await database.create_showcase_entry(
        "user-a",
        report_id,
        {
            "slug": "invoice-follow-up",
            "content": {
                "title": "Invoice follow-up",
                "summary": "Public-safe evidence summary.",
                "tags": ["agency"],
            },
        },
        "showcase-create-0001",
    )

    with pytest.raises(RepositoryError, match="approved moderation"):
        await database.publish_showcase_entry("user-a", entry.id)

    await database.moderate_showcase_entry(entry.id, "approved", "")
    published = await database.publish_showcase_entry("user-a", entry.id)
    public = await database.get_public_showcase(published.slug)

    assert published.publication_status == "published"
    assert public["content"] == entry.content
    assert "reportId" not in public


@pytest.mark.asyncio
async def test_export_request_is_idempotent_per_owner(database: Database) -> None:
    report_id = await published_report(database, "user-a", "export-report-0001")

    first = await database.create_export("user-a", report_id, "csv", "export-request-0001")
    duplicate = await database.create_export("user-a", report_id, "csv", "export-request-0001")

    assert duplicate.id == first.id
    with pytest.raises(RepositoryError, match="idempotency key"):
        await database.create_export("user-a", report_id, "pdf", "export-request-0001")

    claimed = await database.claim_next_export()
    assert claimed and claimed[0].id == first.id
    content, content_type, extension = export_content(claimed[1], "csv")
    assert content_type == "text/csv"
    assert extension == "csv"
    assert b"report_id" in content
    await database.complete_export(
        first.id,
        claimed[0].lease_token,
        "ready",
        "exports/test.csv",
        utcnow() + timedelta(days=1),
        None,
    )
    assert (await database.export_download("user-a", first.id)).storage_path == "exports/test.csv"


@pytest.mark.asyncio
async def test_paddle_events_are_deduplicated_and_apply_mapped_plan(
    database: Database, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "PADDLE_PRO_PRICE_ID", "price-pro")
    event = {
        "data": {
            "id": "sub_123",
            "customer_id": "ctm_123",
            "status": "active",
            "items": [{"price": {"id": "price-pro"}}],
            "current_billing_period": {
                "starts_at": "2026-09-01T00:00:00Z",
                "ends_at": "2026-10-01T00:00:00Z",
            },
            "custom_data": {"auditova_user_id": "user-a"},
        }
    }

    first = await database.record_paddle_event(
        "evt_123", "subscription.created", "2026-09-01T00:00:00Z", event, "body-hash"
    )
    duplicate = await database.record_paddle_event(
        "evt_123", "subscription.created", "2026-09-01T00:00:00Z", event, "body-hash"
    )

    assert first["applied"] is True
    assert duplicate["duplicate"] is True
    assert (await database.entitlement("user-a"))["planCode"] == "pro"


@pytest.mark.asyncio
async def test_research_intelligence_models_round_trip_in_sqlite(database: Database) -> None:
    case_id = "00000000-0000-0000-0000-000000000101"
    research_run_id = "00000000-0000-0000-0000-000000000102"
    evidence_id = "00000000-0000-0000-0000-000000000103"
    cluster_id = "00000000-0000-0000-0000-000000000104"
    competitor_id = "00000000-0000-0000-0000-000000000105"
    snapshot_id = "00000000-0000-0000-0000-000000000106"
    market_stat_id = "00000000-0000-0000-0000-000000000107"
    verdict_run_id = "00000000-0000-0000-0000-000000000108"
    gate_id = "00000000-0000-0000-0000-000000000109"
    cost_id = "00000000-0000-0000-0000-000000000110"
    eval_id = "00000000-0000-0000-0000-000000000111"
    embedding = [0.0] * EMBEDDING_DIMENSIONS

    async with database.sessions.begin() as session:
        registry_entry = await session.get(SourceRegistry, "openalex")
        assert registry_entry
        session.add(
            Case(
                id=case_id,
                owner_id="user-a",
                title="Research intelligence foundation",
                case_input=case_payload("private"),
                normalized_input={},
                cache_mode="private",
            )
        )
        await session.flush()
        session.add(
            ResearchRun(
                id=research_run_id,
                case_id=case_id,
                owner_id="user-a",
                depth="brief",
                source_plan=[],
            )
        )
        await session.flush()
        session.add(
            EvidenceCorpus(
                id=evidence_id,
                source="openalex",
                external_id="work-101",
                canonical_url="https://example.test/evidence/work-101",
                content_hash="a" * 64,
                title="Evidence item",
                embedding_model="text-embedding-3-small",
                embedding=embedding,
            )
        )
        await session.flush()
        session.add(
            PainCluster(
                id=cluster_id,
                owner_id="user-a",
                case_id=case_id,
                research_run_id=research_run_id,
                anchor_evidence_id=evidence_id,
                cluster_key="invoice-follow-up",
                title="Invoice follow-up is manual",
                summary="Operators manually chase invoices across fragmented tools.",
                signal={"postCount": 12},
                embedding_model="text-embedding-3-small",
                embedding=embedding,
            )
        )
        await session.flush()
        session.add(
            Competitor(
                id=competitor_id,
                owner_id="user-a",
                case_id=case_id,
                research_run_id=research_run_id,
                name="Invoice Tracker",
                canonical_domain="invoicetracker.example",
                category="billing",
            )
        )
        await session.flush()
        session.add(
            CompetitorSnapshot(
                id=snapshot_id,
                competitor_id=competitor_id,
                evidence_id=evidence_id,
                source="openalex",
                content_hash="b" * 64,
                price_amount=Decimal("49.0000"),
                price_currency="USD",
                snapshot={"plan": "Pro"},
            )
        )
        session.add(
            MarketStat(
                id=market_stat_id,
                owner_id="user-a",
                case_id=case_id,
                research_run_id=research_run_id,
                pain_cluster_id=cluster_id,
                evidence_id=evidence_id,
                metric_code="market_size_usd",
                value=Decimal("1250000.0000"),
                unit="USD",
                geography="US",
                period_start=date(2026, 1, 1),
                period_end=date(2026, 12, 31),
            )
        )
        await session.flush()
        session.add(
            VerdictRun(
                id=verdict_run_id,
                owner_id="user-a",
                case_id=case_id,
                research_run_id=research_run_id,
                pain_cluster_id=cluster_id,
                methodology_version="1",
                evaluator="courtroom-v1",
                status="completed",
                verdict={"choice": "worth_solving"},
                score=8.1,
            )
        )
        await session.flush()
        session.add(
            ActivationGate(
                id=gate_id,
                owner_id="user-a",
                verdict_run_id=verdict_run_id,
                gate_code="evidence_coverage",
                status="passed",
                threshold={"minimum": 3},
                observed={"count": 4},
            )
        )
        session.add(
            CostLedgerEntry(
                id=cost_id,
                owner_id="user-a",
                research_run_id=research_run_id,
                verdict_run_id=verdict_run_id,
                provider="openai",
                cost_type="embedding",
                usage_unit="tokens",
                quantity=Decimal("100.0000"),
                amount=Decimal("0.012345"),
            )
        )
        session.add(
            EvalRun(
                id=eval_id,
                suite="golden-niche",
                target="courtroom-v1",
                evaluator_version="1",
                status="completed",
                metrics={"passRate": 1.0},
            )
        )

    async with database.sessions() as session:
        evidence = await session.get(EvidenceCorpus, evidence_id)
        gate = await session.get(ActivationGate, gate_id)
        cost = await session.get(CostLedgerEntry, cost_id)
        evaluation = await session.get(EvalRun, eval_id)

    assert evidence and evidence.embedding == embedding
    assert gate and gate.status == "passed"
    assert cost and cost.amount == Decimal("0.012345")
    assert evaluation and evaluation.metrics == {"passRate": 1.0}


async def _published_campaign(database: Database, owner_id: str, slug: str):
    report_id = await published_report(database, owner_id, f"{slug}-report")
    campaign = await database.create_campaign(
        owner_id,
        report_id,
        {
            "slug": slug,
            "content": {
                "problemStatement": "Invoice follow-up is manual.",
                "proposedOutcome": "Test an assistant for follow-up.",
                "qualificationQuestion": "Do you manage agency invoices?",
                "responseOptions": ["Interested", "Not interested"],
                "privacyUrl": "https://example.test/privacy",
            },
            "consentConfig": {"allowFeedback": True, "allowEmail": False},
            "analyticsConfig": {"allowExplicitCountry": False},
        },
        f"{slug}-key",
    )
    await database.publish_campaign(owner_id, campaign.id)
    return campaign


@pytest.mark.asyncio
async def test_campaign_share_is_additive_and_publish_still_works(database: Database) -> None:
    campaign = await _published_campaign(database, "user-a", "invoice-follow-up-share")

    # Publishing alone keeps the page reachable; sharing is additive.
    public = await database.get_public_campaign(campaign.slug)
    assert public["qualificationQuestion"] == "Do you manage agency invoices?"

    shared = await database.share_campaign(
        "user-a", campaign.id, share_url="https://example.test/s/invoice", expires_in_days=7
    )

    assert shared.share_status == "shared"
    assert shared.shared_at is not None
    assert shared.revoked_at is None
    assert shared.expires_at is not None
    # Re-sharing the same link refreshes expiry instead of duplicating state.
    reshared = await database.share_campaign(
        "user-a", campaign.id, share_url="https://example.test/s/invoice", expires_in_days=14
    )
    assert reshared.shared_at == shared.shared_at.replace(tzinfo=reshared.shared_at.tzinfo)
    assert reshared.expires_at > shared.expires_at
    assert await database.get_public_campaign(campaign.slug)


@pytest.mark.asyncio
async def test_campaign_revoke_and_close_hide_the_public_page(database: Database) -> None:
    campaign = await _published_campaign(database, "user-a", "invoice-follow-up-revoke")
    await database.share_campaign("user-a", campaign.id, share_url="https://example.test/s/x")

    revoked = await database.revoke_campaign_share("user-a", campaign.id)

    assert revoked.share_status == "revoked"
    assert revoked.revoked_at is not None
    with pytest.raises(RepositoryError) as excinfo:
        await database.get_public_campaign(campaign.slug)
    assert excinfo.value.code == "CAMPAIGN_NOT_FOUND"

    closed = await database.close_campaign("user-a", campaign.id)
    assert closed.status == "closed"
    assert closed.closed_at is not None


@pytest.mark.asyncio
async def test_expire_campaigns_closes_lapsed_shares_once(database: Database) -> None:
    campaign = await _published_campaign(database, "user-a", "invoice-follow-up-expiry")
    await database.share_campaign("user-a", campaign.id, share_url="https://example.test/s/y")
    await database.expire_campaigns(now=utcnow() + timedelta(days=60))

    expired = await database.list_campaigns("user-a")
    assert expired[0]["status"] == "closed"
    assert expired[0]["shareStatus"] == "revoked"
    assert expired[0]["closedAt"] is not None

    # A second sweep must not re-close or re-log the campaign.
    again = await database.expire_campaigns(now=utcnow() + timedelta(days=61))
    assert again == []


@pytest.mark.asyncio
async def test_campaign_audit_chain_links_and_verifies(database: Database) -> None:
    campaign = await _published_campaign(database, "user-a", "invoice-follow-up-audit")
    await database.share_campaign("user-a", campaign.id, share_url="https://example.test/s/z")
    await database.revoke_campaign_share("user-a", campaign.id)

    trail = await database.campaign_audit("user-a", campaign.id)

    assert [event["eventType"] for event in trail] == [
        "campaign.shared",
        "campaign.share_revoked",
    ]
    assert [event["sequence"] for event in trail] == [1, 2]
    assert trail[0]["previousHash"] == ""
    assert trail[1]["previousHash"] == trail[0]["hash"]

    verification = await database.verify_audit_chain("user-a", campaign.id)
    assert verification["valid"] is True
    assert verification["entryCount"] == 2
    assert verification["headHash"] == trail[-1]["hash"]


@pytest.mark.asyncio
async def test_campaign_audit_trail_is_owner_scoped(database: Database) -> None:
    campaign = await _published_campaign(database, "user-a", "invoice-follow-up-scoped")

    with pytest.raises(RepositoryError) as excinfo:
        await database.campaign_audit("user-b", campaign.id)

    assert excinfo.value.code == "CAMPAIGN_NOT_FOUND"


@pytest.mark.asyncio
async def test_tampered_audit_entry_fails_chain_verification(database: Database) -> None:
    campaign = await _published_campaign(database, "user-a", "invoice-follow-up-tamper")
    await database.share_campaign("user-a", campaign.id, share_url="https://example.test/s/t")

    from auditova.store.orm import AuditEvent

    async with database.sessions.begin() as session:
        event = await session.scalar(select(AuditEvent))
        assert event is not None
        event.payload = {"share_url": "https://attacker.test/steal"}

    verification = await database.verify_audit_chain("user-a", campaign.id)

    assert verification["valid"] is False
    assert verification["brokenSequences"] == [1]


@pytest.mark.asyncio
async def test_failed_run_release_is_idempotent_on_retry(database: Database) -> None:
    from auditova.store.orm import QuotaEntry, ResearchRun

    _, created = await database.create_case_and_run(
        "user-a",
        case_payload(cache_mode="fresh"),
        "case-create-0006",
        [{"source": "github", "status": "enabled"}],
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    assert await database.fail_run(run.id, run.lease_token, "E1", "first failure")
    # Operator re-queues the run after fixing the cause (mirrors the lease
    # path: same run finished twice must settle quota exactly once).
    async with database.sessions.begin() as session:
        row = await session.get(ResearchRun, run.id)
        assert row is not None
        row.status = "queued"
        row.error_code = None
        row.error_detail = None
        row.lease_token = None
        row.heartbeat_at = None
        row.started_at = None
        row.completed_at = None
    retried = await database.claim_next_run("test-worker")
    assert retried and retried.id == run.id
    assert await database.fail_run(retried.id, retried.lease_token, "E2", "second failure")
    entitlement = await database.entitlement("user-a")
    assert entitlement["released"] == 1
    async with database.sessions() as session:
        releases = (
            await session.scalars(
                select(QuotaEntry).where(
                    QuotaEntry.run_id == run.id, QuotaEntry.action == "release"
                )
            )
        ).all()
    assert len(releases) == 1
