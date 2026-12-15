from __future__ import annotations

import hashlib
import json
from calendar import monthrange
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import NAMESPACE_URL, uuid4, uuid5

from sqlalchemy import Select, and_, delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from ..config import settings
from ..epistemic import build_knowledge_ledger, threshold_snapshot
from ..learning import diff_verdicts, summarize_campaign_signals
from ..source_capabilities import required_capability_for_source
from ..source_query_cache import (
    CachedSourceQuery,
    SourceQueryScope,
    checked_documents,
    normalize_source_query,
)
from .orm import (
    ActivationGate,
    AuditEvent,
    Base,
    BillingEvent,
    Case,
    Competitor,
    CompetitorSnapshot,
    ConsentEvent,
    CostLedgerEntry,
    DispatchAttempt,
    EvidenceCorpus,
    ExportJob,
    IdempotencyRecord,
    MarketStat,
    PainCluster,
    Profile,
    QuotaEntry,
    QuotaPeriod,
    ReportArtifact,
    ResearchEvidenceCache,
    ResearchRun,
    ResearchSnapshot,
    RunStage,
    ShowcaseEntry,
    SourcePolicy,
    SourceRegistry,
    Subscription,
    ValidationCampaign,
    ValidationResponse,
    VerdictRun,
    WaitlistEntry,
    utcnow,
)

PLAN_ALLOWANCES = {"free": 1, "pro": 10, "ultra": 40}
PLAN_CAPABILITIES = {
    "free": {"report.brief", "validation.1", "export.share", "compare.0"},
    "pro": {
        "report.brief",
        "report.full",
        "source.reddit",
        "validation.3",
        "export.csv",
        "compare.3",
    },
    "ultra": {
        "report.brief",
        "report.full",
        "report.deep",
        "source.reddit",
        "validation.20",
        "export.csv",
        "export.json",
        "compare.10",
    },
}
TERMINAL_RUN_STATES = {"completed", "failed", "cancelled"}
ACTIVE_RUN_STATES = {
    "preflight",
    "collecting",
    "normalizing",
    "deliberating",
    "judging",
    "publishing",
}
ALLOWED_TRANSITIONS = {
    "queued": {"preflight", "cancelled", "failed"},
    "preflight": {"collecting", "cancelled", "failed"},
    "collecting": {"normalizing", "cancelled", "failed"},
    "normalizing": {"deliberating", "cancelled", "failed"},
    "deliberating": {"judging", "cancelled", "failed"},
    "judging": {"publishing", "cancelled", "failed"},
    "publishing": {"completed", "failed"},
}


class RepositoryError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class CaseCursor:
    updated_at: datetime
    case_id: str | None = None


def canonical_json_hash(value: Any) -> str:
    payload = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(payload.encode()).hexdigest()


def utc_instant(value: datetime | None) -> str | None:
    """Render a datetime as a canonical UTC instant.

    Datetimes come back naive from SQLite, so a hash written with an aware value
    would not recompute after a reload. Coercing to UTC first keeps audit chains
    verifiable across backends.
    """
    if value is None:
        return None
    moment = value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    return moment.astimezone(UTC).isoformat()


def _aware_instant(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


def audit_entry_hash(
    *,
    actor_id: str,
    chain_sequence: int,
    event_type: str,
    payload: dict[str, Any],
    previous_hash: str,
    recorded_at: datetime,
    subject_id: str,
    subject_type: str,
) -> str:
    return canonical_json_hash(
        {
            "actor_id": actor_id,
            "chain_sequence": chain_sequence,
            "event_type": event_type,
            "payload": payload,
            "previous_hash": previous_hash,
            "recorded_at": utc_instant(recorded_at),
            "subject_id": subject_id,
            "subject_type": subject_type,
        }
    )


def evidence_row_id(item_key: str) -> str:
    """Map a pipeline `item_key` onto a fixed-width primary key.

    Corpus keys are `source:external_id`, which overflows the 36-character id
    column for DOIs and long provider ids. A uuid5 keeps the mapping stable
    across runs, so persisting the same corpus twice updates one row instead of
    creating a duplicate.
    """
    return str(uuid5(EVIDENCE_ID_NAMESPACE, item_key))


EVIDENCE_ID_NAMESPACE = uuid5(NAMESPACE_URL, "auditova/evidence")


def pain_cluster_row_id(research_run_id: str, cluster_key: str) -> str:
    """Row id for one cluster within a run."""
    return str(uuid5(EVIDENCE_ID_NAMESPACE, f"cluster:{research_run_id}:{cluster_key}"))


# Snapshot kinds worth keeping as standalone provenance rows. Market and verdict
# snapshots repeat per cluster, so they are stored on their own tables instead.
PERSISTED_SNAPSHOT_KINDS = frozenset({"corpus", "clustering", "competitors", "eval"})


def digest_text(value: Any) -> str:
    """Content digest used where a record has no digest of its own."""
    if not isinstance(value, str):
        value = canonical_json(value)
    return hashlib.sha256(value.encode()).hexdigest()


def canonical_json(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True, default=str)


def record_source(outcome: Any, evidence_keys: list[str]) -> str | None:
    """The source that produced the first available evidence key."""
    if not evidence_keys:
        return None
    wanted = evidence_keys[0]
    for record in outcome.evidence:
        if record.item_key == wanted:
            return record.source
    return None


def month_window(now: datetime | None = None) -> tuple[datetime, datetime]:
    current = now or utcnow()
    start = datetime(current.year, current.month, 1, tzinfo=UTC)
    last_day = monthrange(current.year, current.month)[1]
    end = datetime(current.year, current.month, last_day, 23, 59, 59, tzinfo=UTC)
    return start, end


class Database:
    def __init__(self, url: str | None = None):
        database_url = url or settings.DATABASE_URL
        if settings.ENVIRONMENT == "production" and not database_url.startswith(
            "postgresql+asyncpg://"
        ):
            raise RuntimeError("Production requires a PostgreSQL asyncpg database URL.")
        connect_args: dict[str, Any] = {}
        if database_url.startswith("postgresql+asyncpg://"):
            # Supabase's pooler runs in transaction mode (port 6543), which
            # does not support protocol-level prepared statements: server
            # sessions float between client checkouts, so prepared statements
            # neither survive nor keep unique names. Disable both the
            # asyncpg-level and the SQLAlchemy-dialect-level statement caches
            # and give any residual prepares unique names. aiosqlite
            # (dev/test) rejects these arguments, so they apply to asyncpg
            # only.
            connect_args = {
                "statement_cache_size": 0,
                "prepared_statement_cache_size": 0,
                "prepared_statement_name_func": lambda: f"__auditova_{uuid4().hex}__",
            }
        self.engine: AsyncEngine = create_async_engine(
            database_url, pool_pre_ping=True, connect_args=connect_args
        )
        self.sessions = async_sessionmaker(self.engine, expire_on_commit=False)

    async def initialize(self) -> None:
        if settings.ENVIRONMENT == "production":
            # Production schema, policies, and source governance are owned by Supabase migrations.
            return
        async with self.engine.begin() as connection:
            await connection.run_sync(Base.metadata.create_all)
        await self.seed_source_policies()

    async def dispose(self) -> None:
        await self.engine.dispose()

    async def healthcheck(self) -> bool:
        try:
            async with self.sessions() as session:
                await session.scalar(select(1))
            return True
        except SQLAlchemyError:
            return False

    async def seed_source_policies(self) -> None:
        policies = [
            ("openalex", "approved", True, "registered_api"),
            ("arxiv", "approved", True, "public_api"),
            ("europe_pmc", "approved", True, "public_api"),
            ("crossref", "approved", True, "public_api"),
            ("github", "approved", True, "public_api"),
            ("hacker_news", "approved", True, "public_api"),
            ("stack_exchange", "approved", True, "public_api"),
            ("cordis", "approved", True, "registered_api"),
            ("sec_edgar", "approved", True, "public_api"),
            ("youtube", "review", False, "registered_api"),
            ("reddit", "contract_required", False, "contract"),
            ("product_hunt", "contract_required", False, "contract"),
        ]
        now = utcnow()
        async with self.sessions.begin() as session:
            for source, commercial_status, production_enabled, access_class in policies:
                existing = await session.get(SourcePolicy, source)
                if not existing:
                    session.add(
                        SourcePolicy(
                            source=source,
                            policy_version="1",
                            access_class=access_class,
                            commercial_status=commercial_status,
                            production_enabled=production_enabled,
                            allowed_environments=["development", "staging", "production"],
                            attribution_rule={"link_required": True},
                            storage_rule={"raw_snapshot": False, "excerpt_max_chars": 500},
                            rate_rule={"requests_per_second": 1},
                            reviewed_at=now,
                            review_due_at=now + timedelta(days=90),
                        )
                    )
                registry_entry = await session.get(SourceRegistry, source)
                if not registry_entry:
                    session.add(
                        SourceRegistry(
                            source=source,
                            display_name=source.replace("_", " ").title(),
                            source_type="research",
                        )
                    )
            # Promote rows seeded before the review completed so existing
            # development databases converge on the approved policy (version 3).
            for source in (
                "github",
                "hacker_news",
                "stack_exchange",
                "cordis",
                "sec_edgar",
            ):
                row = await session.get(SourcePolicy, source)
                if row is not None:
                    row.commercial_status = "approved"
                    row.production_enabled = True
                    row.allowed_environments = ["development", "staging", "production"]
                    row.policy_version = "3"
                    row.reviewed_at = now
                    row.review_due_at = now + timedelta(days=90)

    async def ensure_principal(
        self, user_id: str, email: str | None, display_name: str | None
    ) -> None:
        async with self.sessions.begin() as session:
            profile = await session.get(Profile, user_id)
            if not profile:
                session.add(
                    Profile(
                        user_id=user_id,
                        display_name=display_name or (email or "").split("@")[0] or None,
                    )
                )
            subscription = await session.get(Subscription, user_id)
            if not subscription:
                session.add(Subscription(user_id=user_id, plan_code="free", status="free"))

    async def record_paddle_event(
        self,
        event_id: str,
        event_type: str,
        occurred_at: str,
        payload: dict[str, Any],
        body_sha256: str,
    ) -> dict[str, Any]:
        async with self.sessions.begin() as session:
            existing = await session.scalar(
                select(BillingEvent)
                .where(BillingEvent.provider_event_id == event_id)
                .with_for_update()
            )
            if existing:
                existing.replay_count += 1
                return {
                    "eventId": event_id,
                    "accepted": True,
                    "applied": existing.applied_at is not None,
                    "duplicate": True,
                }

            billing_event = BillingEvent(
                id=str(uuid4()),
                provider_event_id=event_id,
                event_type=event_type,
                body_sha256=body_sha256,
                signature_verified=True,
                payload=payload,
            )
            session.add(billing_event)

            if not event_type.startswith("subscription."):
                billing_event.applied_at = utcnow()
                return {"eventId": event_id, "accepted": True, "applied": True, "duplicate": False}

            data = payload.get("data", {})
            provider_subscription_id = str(data.get("id", ""))
            if not provider_subscription_id:
                billing_event.error_code = "SUBSCRIPTION_ID_MISSING"
                return {"eventId": event_id, "accepted": True, "applied": False, "duplicate": False}

            subscription = await session.scalar(
                select(Subscription)
                .where(Subscription.provider_subscription_id == provider_subscription_id)
                .with_for_update()
            )
            if not subscription:
                custom_data = data.get("custom_data") or {}
                owner_id = str(custom_data.get("auditova_user_id", ""))
                if not owner_id or not await session.get(Profile, owner_id):
                    billing_event.error_code = "SUBSCRIPTION_OWNER_UNRESOLVED"
                    return {
                        "eventId": event_id,
                        "accepted": True,
                        "applied": False,
                        "duplicate": False,
                    }
                subscription = await session.get(Subscription, owner_id, with_for_update=True)
                if not subscription:
                    subscription = Subscription(user_id=owner_id, plan_code="free", status="free")
                    session.add(subscription)

            event_time = self._parse_provider_time(occurred_at)
            if (
                subscription.last_event_at
                and event_time
                and subscription.last_event_at >= event_time
            ):
                billing_event.error_code = "STALE_EVENT"
                return {"eventId": event_id, "accepted": True, "applied": False, "duplicate": False}

            plan = self._paddle_plan_code(data)
            provider_status = str(data.get("status", "")).lower()
            cancellation = event_type.endswith(".canceled") or provider_status == "canceled"
            if not cancellation and plan is None:
                billing_event.error_code = "PLAN_NOT_MAPPED"
                return {"eventId": event_id, "accepted": True, "applied": False, "duplicate": False}

            if plan:
                subscription.plan_code = plan
            subscription.provider = "paddle"
            subscription.provider_subscription_id = provider_subscription_id
            customer_id = data.get("customer_id")
            if customer_id:
                subscription.provider_customer_id = str(customer_id)
            subscription.status = "cancelled" if cancellation else provider_status or "active"
            period = data.get("current_billing_period") or {}
            subscription.current_period_start = self._parse_provider_time(period.get("starts_at"))
            subscription.current_period_end = self._parse_provider_time(period.get("ends_at"))
            scheduled_change = data.get("scheduled_change") or {}
            subscription.cancel_at_period_end = scheduled_change.get("action") == "cancel"
            subscription.last_event_at = event_time or utcnow()
            subscription.updated_at = utcnow()
            billing_event.applied_at = utcnow()
            return {"eventId": event_id, "accepted": True, "applied": True, "duplicate": False}

    async def begin_checkout(
        self, owner_id: str, plan_code: str, idempotency_key: str
    ) -> dict[str, Any] | None:
        """Reserve an idempotency key before contacting the payment provider."""
        request_hash = canonical_json_hash({"planCode": plan_code})
        async with self.sessions.begin() as session:
            existing = await session.scalar(
                select(IdempotencyRecord).where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == "billing_checkout",
                    IdempotencyRecord.key == idempotency_key,
                )
            )
            if existing:
                if existing.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different checkout request.",
                    )
                if existing.response.get("state") == "pending":
                    created_at = existing.created_at
                    if created_at.tzinfo is None:
                        created_at = created_at.replace(tzinfo=UTC)
                    if created_at <= utcnow() - timedelta(
                        seconds=settings.CHECKOUT_PENDING_SECONDS
                    ):
                        # A retry reuses the provider idempotency key, so an abandoned local
                        # reservation cannot create a second hosted checkout.
                        await session.delete(existing)
                        await session.flush()
                    else:
                        raise RepositoryError(
                            "CHECKOUT_IN_PROGRESS",
                            "The checkout request is still being processed. Retry with the same key later.",
                        )
                else:
                    return existing.response
            session.add(
                IdempotencyRecord(
                    id=str(uuid4()),
                    owner_id=owner_id,
                    endpoint="billing_checkout",
                    key=idempotency_key,
                    request_hash=request_hash,
                    status_code=202,
                    response={"state": "pending"},
                )
            )
            return None

    async def complete_checkout(
        self, owner_id: str, idempotency_key: str, checkout: dict[str, Any]
    ) -> dict[str, Any]:
        async with self.sessions.begin() as session:
            record = await session.scalar(
                select(IdempotencyRecord)
                .where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == "billing_checkout",
                    IdempotencyRecord.key == idempotency_key,
                )
                .with_for_update()
            )
            if not record or record.response.get("state") != "pending":
                raise RepositoryError(
                    "CHECKOUT_CLAIM_LOST", "The checkout request is no longer pending."
                )
            record.status_code = 200
            record.response = checkout
            return checkout

    async def abandon_checkout(self, owner_id: str, idempotency_key: str) -> None:
        """Release a failed local checkout reservation for a safe retry."""
        async with self.sessions.begin() as session:
            record = await session.scalar(
                select(IdempotencyRecord)
                .where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == "billing_checkout",
                    IdempotencyRecord.key == idempotency_key,
                )
                .with_for_update()
            )
            if record and record.response.get("state") == "pending":
                await session.delete(record)

    async def entitlement(self, user_id: str) -> dict[str, Any]:
        async with self.sessions() as session:
            subscription = await session.get(Subscription, user_id)
            plan = self._effective_plan(subscription)
            start, end = month_window()
            quota = await session.scalar(
                select(QuotaPeriod).where(
                    QuotaPeriod.user_id == user_id,
                    QuotaPeriod.quota_type == "fresh_report",
                    QuotaPeriod.period_start == start,
                )
            )
            allowance = quota.allowance if quota else PLAN_ALLOWANCES[plan]
            reserved = quota.reserved if quota else 0
            consumed = quota.consumed if quota else 0
            released = quota.released if quota else 0
            return {
                "planCode": plan,
                "status": subscription.status if subscription else "free",
                "periodStart": start.isoformat(),
                "periodEnd": end.isoformat(),
                "allowance": allowance,
                "reserved": reserved,
                "consumed": consumed,
                "released": released,
                "remaining": max(0, allowance - reserved - consumed),
                "capabilities": sorted(PLAN_CAPABILITIES[plan]),
            }

    def _paddle_plan_code(self, payload: dict[str, Any]) -> str | None:
        price_ids = {
            settings.PADDLE_PRO_PRICE_ID: "pro",
            settings.PADDLE_ULTRA_PRICE_ID: "ultra",
        }
        for item in payload.get("items") or []:
            price = item.get("price") or {}
            price_id = str(price.get("id") or item.get("price_id") or "")
            if price_id and price_id in price_ids:
                return price_ids[price_id]
        return None

    def _parse_provider_time(self, value: Any) -> datetime | None:
        if not isinstance(value, str) or not value:
            return None
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            return None
        return parsed.astimezone(UTC) if parsed.tzinfo else parsed.replace(tzinfo=UTC)

    def _effective_plan(self, subscription: Subscription | None) -> str:
        if not subscription:
            return "free"
        if subscription.plan_code not in PLAN_ALLOWANCES:
            return "free"
        if subscription.status in {"active", "trialing"}:
            return subscription.plan_code
        if (
            subscription.status == "cancelled"
            and subscription.current_period_end
            and subscription.current_period_end > utcnow()
        ):
            return subscription.plan_code
        return "free"

    async def has_capability(self, user_id: str, capability: str) -> bool:
        entitlement = await self.entitlement(user_id)
        return capability in entitlement["capabilities"]

    async def revalidate_run_source_plan(self, run: ResearchRun) -> list[str]:
        """Fail closed if an approved source changes after a run was queued."""
        enabled_rows = [
            row
            for row in run.source_plan
            if isinstance(row, dict)
            and row.get("status") == "enabled"
            and isinstance(row.get("source"), str)
        ]
        if not enabled_rows:
            raise RepositoryError(
                "SOURCE_POLICY_BLOCKED", "No approved source is available for this research run."
            )
        sources = [row["source"] for row in enabled_rows]
        now = utcnow()
        async with self.sessions() as session:
            policies = {
                policy.source: policy
                for policy in (
                    await session.scalars(
                        select(SourcePolicy).where(SourcePolicy.source.in_(sources))
                    )
                ).all()
            }
        for row in enabled_rows:
            source = row["source"]
            policy = policies.get(source)
            if not policy:
                raise RepositoryError(
                    "SOURCE_POLICY_BLOCKED", f"No current source policy exists for {source}."
                )
            reviewed_at = policy.reviewed_at
            review_due_at = policy.review_due_at
            if reviewed_at.tzinfo is None:
                reviewed_at = reviewed_at.replace(tzinfo=UTC)
            if review_due_at.tzinfo is None:
                review_due_at = review_due_at.replace(tzinfo=UTC)
            if (
                policy.commercial_status != "approved"
                or not policy.production_enabled
                or settings.ENVIRONMENT not in policy.allowed_environments
                or reviewed_at > now
                or review_due_at <= now
                or row.get("policyVersion") != policy.policy_version
            ):
                raise RepositoryError(
                    "SOURCE_POLICY_BLOCKED",
                    f"The source policy for {source} changed or is no longer approved.",
                )
        return sources

    async def usage_ledger(self, user_id: str, limit: int = 100) -> dict[str, Any]:
        async with self.sessions() as session:
            entries = list(
                (
                    await session.scalars(
                        select(QuotaEntry)
                        .where(QuotaEntry.user_id == user_id)
                        .order_by(QuotaEntry.created_at.desc())
                        .limit(limit)
                    )
                ).all()
            )
            return {
                "entitlement": await self.entitlement(user_id),
                "entries": [
                    {
                        "id": entry.id,
                        "runId": entry.run_id,
                        "action": entry.action,
                        "amount": entry.amount,
                        "reason": entry.reason,
                        "createdAt": entry.created_at.isoformat(),
                    }
                    for entry in entries
                ],
            }

    async def _ensure_quota_period(self, session: AsyncSession, user_id: str) -> QuotaPeriod:
        start, end = month_window()
        quota = await session.scalar(
            select(QuotaPeriod)
            .where(
                QuotaPeriod.user_id == user_id,
                QuotaPeriod.quota_type == "fresh_report",
                QuotaPeriod.period_start == start,
            )
            .with_for_update()
        )
        subscription = await session.get(Subscription, user_id)
        plan = self._effective_plan(subscription)
        if quota:
            if PLAN_ALLOWANCES[plan] > quota.allowance:
                quota.allowance = PLAN_ALLOWANCES[plan]
                quota.plan_code = plan
                await session.flush()
            return quota
        quota = QuotaPeriod(
            id=str(uuid4()),
            user_id=user_id,
            plan_code=plan,
            period_start=start,
            period_end=end,
            allowance=PLAN_ALLOWANCES[plan],
        )
        session.add(quota)
        await session.flush()
        return quota

    async def preview_case(
        self, owner_id: str, payload: dict[str, Any], source_plan: list[dict[str, Any]]
    ) -> dict[str, Any]:
        if payload.get("cacheMode") != "allow":
            return {"disposition": "fresh"}
        async with self.sessions() as session:
            artifact = await session.scalar(
                select(ReportArtifact).where(
                    ReportArtifact.owner_id == owner_id,
                    ReportArtifact.compatibility_key
                    == self._compatibility_key(payload, source_plan),
                    ReportArtifact.invalidated_at.is_(None),
                    ReportArtifact.fresh_until > utcnow(),
                )
            )
            if not artifact:
                return {"disposition": "fresh"}
            return {
                "disposition": "cache_hit",
                "reportId": artifact.id,
                "freshUntil": artifact.fresh_until.isoformat(),
            }

    async def create_case_and_run(
        self,
        owner_id: str,
        payload: dict[str, Any],
        idempotency_key: str,
        source_plan: list[dict[str, Any]],
        refresh_case_id: str | None = None,
    ) -> tuple[int, dict[str, Any]]:
        endpoint = "refresh_case" if refresh_case_id else "create_case"
        request_hash = canonical_json_hash(payload)
        async with self.sessions.begin() as session:
            existing = await session.scalar(
                select(IdempotencyRecord).where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == endpoint,
                    IdempotencyRecord.key == idempotency_key,
                )
            )
            if existing:
                if existing.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different request.",
                    )
                return existing.status_code, existing.response

            subscription = await session.get(Subscription, owner_id)
            plan = self._effective_plan(subscription)
            for row in source_plan:
                source = row.get("source") if isinstance(row, dict) else None
                required_capability = (
                    required_capability_for_source(source) if isinstance(source, str) else None
                )
                if required_capability and required_capability not in PLAN_CAPABILITIES[plan]:
                    raise RepositoryError(
                        "ENTITLEMENT_REQUIRED",
                        f"Your plan does not include access to {source} research.",
                    )

            if refresh_case_id:
                case = await self._owner_case(session, owner_id, refresh_case_id)
                depth = payload.get("depth", case.case_input.get("depth", "full"))
                input_payload = {**case.case_input, "depth": depth}
            else:
                case = Case(
                    id=str(uuid4()),
                    owner_id=owner_id,
                    title=payload["title"],
                    case_input=payload,
                    normalized_input=self._normalized_input(payload),
                    cache_mode=payload["cacheMode"],
                )
                session.add(case)
                await session.flush()
                input_payload = payload
                depth = payload["depth"]

            if input_payload.get("cacheMode") == "allow":
                artifact = await session.scalar(
                    select(ReportArtifact).where(
                        ReportArtifact.owner_id == owner_id,
                        ReportArtifact.compatibility_key
                        == self._compatibility_key(input_payload, source_plan),
                        ReportArtifact.invalidated_at.is_(None),
                        ReportArtifact.fresh_until > utcnow(),
                    )
                )
                if artifact:
                    case.latest_report_id = artifact.id
                    response = {
                        "caseId": case.id,
                        "reportId": artifact.id,
                        "disposition": "cache_hit",
                        "freshUntil": artifact.fresh_until.isoformat(),
                    }
                    session.add(
                        IdempotencyRecord(
                            id=str(uuid4()),
                            owner_id=owner_id,
                            endpoint=endpoint,
                            key=idempotency_key,
                            request_hash=request_hash,
                            status_code=200,
                            response=response,
                        )
                    )
                    return 200, response

            quota = await self._ensure_quota_period(session, owner_id)
            if quota.reserved + quota.consumed >= quota.allowance:
                raise RepositoryError(
                    "QUOTA_EXHAUSTED", "No fresh reports remain in the current period."
                )
            plan_capability = f"report.{depth}"
            if plan_capability not in PLAN_CAPABILITIES[plan]:
                raise RepositoryError(
                    "ENTITLEMENT_REQUIRED", "Your plan does not include that research depth."
                )

            run_id = str(uuid4())
            quota.reserved += 1
            reservation_id = str(uuid4())
            run = ResearchRun(
                id=run_id,
                case_id=case.id,
                owner_id=owner_id,
                run_kind="refresh" if refresh_case_id else "initial",
                status="queued",
                coverage_status="pending",
                depth=depth,
                source_plan=source_plan,
                reservation_entry_id=None,
            )
            session.add(run)
            await session.flush()
            entry = QuotaEntry(
                id=reservation_id,
                user_id=owner_id,
                quota_period_id=quota.id,
                run_id=run_id,
                action="reserve",
                amount=1,
                reason="Fresh research run reserved",
                idempotency_key=f"{idempotency_key}:reserve",
            )
            session.add(entry)
            await session.flush()
            run.reservation_entry_id = reservation_id
            response = {
                "caseId": case.id,
                "runId": run_id,
                "disposition": "fresh",
                "status": "queued",
            }
            session.add(
                IdempotencyRecord(
                    id=str(uuid4()),
                    owner_id=owner_id,
                    endpoint=endpoint,
                    key=idempotency_key,
                    request_hash=request_hash,
                    status_code=202,
                    response=response,
                )
            )
            return 202, response

    async def list_cases(
        self, owner_id: str, cursor: CaseCursor | datetime | None, limit: int
    ) -> tuple[list[dict[str, Any]], CaseCursor | None]:
        async with self.sessions() as session:
            statement: Select[Any] = select(Case).where(
                Case.owner_id == owner_id, Case.archived_at.is_(None)
            )
            if isinstance(cursor, datetime):
                cursor = CaseCursor(updated_at=cursor)
            if cursor:
                if cursor.case_id:
                    statement = statement.where(
                        or_(
                            Case.updated_at < cursor.updated_at,
                            and_(
                                Case.updated_at == cursor.updated_at,
                                Case.id < cursor.case_id,
                            ),
                        )
                    )
                else:
                    # Legacy timestamp-only cursors may repeat boundary rows once,
                    # but cannot skip cases that share the timestamp.
                    statement = statement.where(Case.updated_at <= cursor.updated_at)
            records = list(
                (
                    await session.scalars(
                        statement.order_by(Case.updated_at.desc(), Case.id.desc()).limit(limit + 1)
                    )
                ).all()
            )
            has_more = len(records) > limit
            rows = records[:limit]
            report_ids = [row.latest_report_id for row in rows if row.latest_report_id]
            artifacts = {}
            if report_ids:
                artifacts = {
                    artifact.id: artifact
                    for artifact in (
                        await session.scalars(
                            select(ReportArtifact).where(ReportArtifact.id.in_(report_ids))
                        )
                    ).all()
                }
            data = [
                self.case_projection(row, artifacts.get(row.latest_report_id or "")) for row in rows
            ]
            cursor_updated_at = rows[-1].updated_at if rows else None
            if cursor_updated_at and cursor_updated_at.tzinfo is None:
                cursor_updated_at = cursor_updated_at.replace(tzinfo=UTC)
            next_cursor = (
                CaseCursor(updated_at=cursor_updated_at, case_id=rows[-1].id)
                if has_more and rows and cursor_updated_at
                else None
            )
            return data, next_cursor

    async def get_case(self, owner_id: str, case_id: str) -> dict[str, Any]:
        async with self.sessions() as session:
            case = await self._owner_case(session, owner_id, case_id)
            artifacts = list(
                (
                    await session.scalars(
                        select(ReportArtifact)
                        .where(ReportArtifact.case_id == case.id)
                        .order_by(ReportArtifact.version.desc())
                    )
                ).all()
            )
            return {
                "id": case.id,
                "title": case.title,
                "input": case.case_input,
                "cacheMode": case.cache_mode,
                "latestReportId": case.latest_report_id,
                "createdAt": case.created_at.isoformat(),
                "updatedAt": case.updated_at.isoformat(),
                "reports": [self.report_summary(artifact) for artifact in artifacts],
            }

    async def get_run(self, owner_id: str, run_id: str) -> dict[str, Any]:
        async with self.sessions() as session:
            run = await self._owner_run(session, owner_id, run_id)
            stages = list(
                (
                    await session.scalars(
                        select(RunStage)
                        .where(RunStage.run_id == run.id)
                        .order_by(RunStage.sequence)
                    )
                ).all()
            )
            return self.run_projection(run, stages)

    async def cancel_run(self, owner_id: str, run_id: str) -> dict[str, Any]:
        async with self.sessions.begin() as session:
            run = await self._owner_run(session, owner_id, run_id)
            if run.status == "publishing":
                raise RepositoryError(
                    "CANCELLATION_UNAVAILABLE", "Publication has started and cannot be cancelled."
                )
            if run.status in TERMINAL_RUN_STATES:
                return self.run_projection(run, [])
            if run.status == "queued":
                await self._finish_run(
                    session, run, "cancelled", "CANCELLED_BY_USER", "Cancelled before collection."
                )
            else:
                run.cancellation_requested_at = utcnow()
                run.updated_at = utcnow()
            return self.run_projection(run, [])

    async def claim_next_run(self, worker_release: str) -> ResearchRun | None:
        async with self.sessions.begin() as session:
            now = utcnow()
            stale_before = now - timedelta(seconds=settings.WORKER_LEASE_SECONDS)
            run = await session.scalar(
                select(ResearchRun)
                .where(
                    or_(
                        ResearchRun.status == "queued",
                        and_(
                            ResearchRun.status.in_(ACTIVE_RUN_STATES),
                            or_(
                                ResearchRun.heartbeat_at.is_(None),
                                ResearchRun.heartbeat_at < stale_before,
                            ),
                        ),
                    )
                )
                .order_by(ResearchRun.created_at)
                .with_for_update(skip_locked=True)
                .limit(1)
            )
            if not run:
                return None
            if run.cancellation_requested_at:
                await self._finish_run(
                    session, run, "cancelled", "CANCELLED_BY_USER", "Cancelled by user."
                )
                return None
            if run.status != "queued":
                if run.attempt >= settings.WORKER_MAX_ATTEMPTS:
                    await self._finish_run(
                        session,
                        run,
                        "failed",
                        "WORKER_LEASE_EXPIRED",
                        "Worker lease expired before the research run could finish.",
                    )
                    return None
                run.attempt += 1
                await self._append_stage(
                    session,
                    run,
                    "preflight",
                    "started",
                    f"Retry {run.attempt} started after the worker lease expired.",
                )
            run.status = "preflight"
            run.worker_release = worker_release
            run.lease_token = str(uuid4())
            run.started_at = run.started_at or now
            run.heartbeat_at = now
            run.updated_at = now
            if run.attempt == 1:
                await self._append_stage(session, run, "preflight", "started", "Preflight started.")
            return run

    async def heartbeat_run(self, run_id: str, lease_token: str) -> bool:
        async with self.sessions.begin() as session:
            run = await session.get(ResearchRun, run_id, with_for_update=True)
            if not run or run.status in TERMINAL_RUN_STATES or run.lease_token != lease_token:
                return False
            run.heartbeat_at = utcnow()
            run.updated_at = utcnow()
            return True

    async def record_dispatch_attempt(
        self, run_id: str, attempt: int, target_release: str, nonce: str, request_body: bytes
    ) -> DispatchAttempt:
        nonce_hash = hashlib.sha256(nonce.encode()).hexdigest()
        request_hash = hashlib.sha256(request_body).hexdigest()
        async with self.sessions.begin() as session:
            nonce_replay = await session.scalar(
                select(DispatchAttempt).where(DispatchAttempt.nonce_hash == nonce_hash)
            )
            if nonce_replay:
                raise RepositoryError(
                    "DISPATCH_NONCE_REPLAYED", "The dispatch nonce has already been used."
                )
            existing = await session.scalar(
                select(DispatchAttempt).where(
                    DispatchAttempt.run_id == run_id, DispatchAttempt.attempt == attempt
                )
            )
            if existing:
                if existing.nonce_hash != nonce_hash or existing.request_hash != request_hash:
                    raise RepositoryError(
                        "DISPATCH_ATTEMPT_REUSED",
                        "The dispatch attempt was already recorded with different data.",
                    )
                return existing
            run = await session.get(ResearchRun, run_id, with_for_update=True)
            if not run or run.status != "queued":
                raise RepositoryError(
                    "DISPATCH_NOT_ALLOWED", "Only a queued research run can be dispatched."
                )
            dispatch = DispatchAttempt(
                id=str(uuid4()),
                run_id=run_id,
                attempt=attempt,
                nonce_hash=nonce_hash,
                request_hash=request_hash,
                target_release=target_release,
                status="accepted",
                response_code=202,
            )
            session.add(dispatch)
            return dispatch

    async def transition_run(
        self,
        run_id: str,
        lease_token: str,
        expected_status: str,
        next_status: str,
        message: str,
        coverage: dict[str, Any] | None = None,
        error_code: str | None = None,
    ) -> ResearchRun:
        if next_status not in ALLOWED_TRANSITIONS.get(expected_status, set()):
            raise RepositoryError(
                "INVALID_STATE_TRANSITION", "The requested run transition is not allowed."
            )
        async with self.sessions.begin() as session:
            run = await session.get(ResearchRun, run_id, with_for_update=True)
            if not run or run.lease_token != lease_token or run.status != expected_status:
                raise RepositoryError(
                    "RUN_CLAIM_LOST", "The run is no longer in the expected state."
                )
            if run.cancellation_requested_at and next_status != "publishing":
                await self._finish_run(
                    session, run, "cancelled", "CANCELLED_BY_USER", "Cancelled by user."
                )
                return run
            run.status = next_status
            run.heartbeat_at = utcnow()
            run.updated_at = utcnow()
            if coverage:
                run.coverage_status = coverage.get("status", run.coverage_status)
            await self._append_stage(
                session,
                run,
                next_status,
                "completed" if next_status == "completed" else "started",
                message,
                coverage,
                error_code,
            )
            return run

    async def publish_report(
        self,
        run_id: str,
        lease_token: str,
        report: dict[str, Any],
        citation_audit_bps: int,
        source_manifest: dict[str, Any],
        model_manifest: dict[str, Any],
    ) -> ReportArtifact:
        async with self.sessions.begin() as session:
            run = await session.get(ResearchRun, run_id, with_for_update=True)
            if not run or run.lease_token != lease_token or run.status != "publishing":
                raise RepositoryError("RUN_CLAIM_LOST", "The run is not ready to publish.")
            if citation_audit_bps < 8_000:
                await self._finish_run(
                    session,
                    run,
                    "failed",
                    "CITATION_AUDIT_FAILED",
                    "Citation audit did not meet the publication threshold.",
                )
                raise RepositoryError(
                    "CITATION_AUDIT_FAILED",
                    "Citation audit did not meet the publication threshold.",
                )
            case = await session.get(Case, run.case_id, with_for_update=True)
            if not case:
                raise RepositoryError("CASE_NOT_FOUND", "The case no longer exists.")
            # Learning loop: every refreshed report shows exactly what moved
            # versus the previous report on this case.
            previous_report: dict[str, Any] | None = None
            if case.latest_report_id:
                previous = await session.get(ReportArtifact, case.latest_report_id)
                if previous and isinstance(previous.report, dict):
                    previous_report = previous.report
            stats = report.get("stats")
            if not isinstance(stats, dict):
                stats = {}
                report["stats"] = stats
            stats["verdictChanges"] = diff_verdicts(previous_report, report)
            version = (
                await session.scalar(
                    select(func.max(ReportArtifact.version)).where(
                        ReportArtifact.case_id == run.case_id
                    )
                )
                or 0
            ) + 1
            # Epistemic loop: knowledge ledger across this case's report
            # versions, plus the thresholds this run was judged against.
            report["knowledge_graph"] = build_knowledge_ledger(
                previous_report,
                {"top5": report.get("top5", []), "version": version},
            )
            run.threshold_snapshot = threshold_snapshot(run.id)
            artifact = ReportArtifact(
                id=str(uuid4()),
                case_id=run.case_id,
                run_id=run.id,
                owner_id=run.owner_id,
                public_fingerprint=self._public_fingerprint(report)
                if case.cache_mode == "allow"
                else None,
                compatibility_key=self._compatibility_key(
                    {**case.case_input, "depth": run.depth}, run.source_plan
                )
                if case.cache_mode == "allow"
                else None,
                version=version,
                report=report,
                summary=self._report_summary(report),
                methodology_version=settings.METHODOLOGY_VERSION,
                source_manifest=source_manifest,
                model_manifest=model_manifest,
                fresh_until=utcnow() + timedelta(days=settings.REPORT_FRESH_DAYS),
                citation_audit_bps=citation_audit_bps,
            )
            session.add(artifact)
            # PostgreSQL enforces the case -> report foreign key immediately;
            # flush the artifact before pointing the case at its new report.
            await session.flush()
            case.latest_report_id = artifact.id
            case.updated_at = utcnow()
            run.artifact_id = artifact.id
            await self._finish_run(session, run, "completed", None, "Report published.")
            return artifact

    async def source_policy_signature(self, sources: list[str]) -> str:
        """Digest the exact approved source-policy state used for a cache scope."""
        unique_sources = sorted({source for source in sources if source})
        if not unique_sources:
            raise RepositoryError(
                "SOURCE_POLICY_BLOCKED", "A cache scope requires at least one source."
            )
        async with self.sessions() as session:
            policies = {
                policy.source: policy
                for policy in (
                    await session.scalars(
                        select(SourcePolicy).where(SourcePolicy.source.in_(unique_sources))
                    )
                ).all()
            }
        rows = []
        for source in unique_sources:
            policy = policies.get(source)
            if not policy:
                raise RepositoryError(
                    "SOURCE_POLICY_BLOCKED", f"No current source policy exists for {source}."
                )
            rows.append(
                {
                    "source": source,
                    "policy_version": policy.policy_version,
                    "commercial_status": policy.commercial_status,
                    "production_enabled": policy.production_enabled,
                    "reviewed_at": utc_instant(policy.reviewed_at),
                    "review_due_at": utc_instant(policy.review_due_at),
                }
            )
        return canonical_json_hash(
            {
                "environment": settings.ENVIRONMENT,
                "methodology": settings.METHODOLOGY_VERSION,
                "sources": rows,
            }
        )

    async def get_source_query(self, *, query_key: str) -> CachedSourceQuery | None:
        async with self.sessions.begin() as session:
            row = await session.scalar(
                select(ResearchEvidenceCache).where(ResearchEvidenceCache.query_key == query_key)
            )
            if not row:
                return None
            expires_at = _aware_instant(row.expires_at)
            if expires_at <= utcnow():
                await session.delete(row)
                return None
            row.hit_count += 1
            row.last_used_at = utcnow()
            return CachedSourceQuery(
                documents=tuple(row.source_documents or []),
                policy_signature=row.policy_signature,
                methodology_version=row.methodology_version,
                created_at=_aware_instant(row.created_at),
            )

    async def store_source_query(
        self,
        *,
        query_key: str,
        scope: SourceQueryScope,
        documents: list[dict[str, Any]],
        payload_bytes: int,
        expires_at: datetime,
    ) -> None:
        if not scope.shareable:
            raise RepositoryError(
                "EVIDENCE_CACHE_PRIVATE",
                "Private research inputs must not enter the shared evidence cache.",
            )
        cleaned, measured_bytes = checked_documents(documents)
        if measured_bytes != payload_bytes:
            raise RepositoryError(
                "EVIDENCE_CACHE_SIZE_MISMATCH",
                "Cached payload size does not match the supplied document bytes.",
            )
        values = {
            "id": str(uuid4()),
            "query_key": query_key,
            "normalized_query": normalize_source_query(scope.query),
            "source_kind": scope.source_kind,
            "sources": sorted(set(scope.sources)),
            "policy_signature": scope.policy_signature,
            "methodology_version": scope.methodology_version,
            "shareable": True,
            "source_documents": cleaned,
            "document_count": len(cleaned),
            "payload_bytes": measured_bytes,
            "hit_count": 0,
            "case_compatibility_key": scope.case_compatibility_key or None,
            "expires_at": _aware_instant(expires_at),
        }
        async with self.sessions.begin() as session:
            await self._upsert(
                session,
                ResearchEvidenceCache,
                values,
                conflict_columns=["query_key"],
                update_columns=[name for name in values if name not in {"id", "query_key"}],
            )
            await self._enforce_source_query_cache_limits(session)

    async def purge_source_query_cache(self, *, now: datetime | None = None) -> int:
        current = _aware_instant(now) if now is not None else utcnow()
        async with self.sessions.begin() as session:
            expired = await session.execute(
                delete(ResearchEvidenceCache).where(ResearchEvidenceCache.expires_at <= current)
            )
            removed = expired.rowcount or 0
            removed += await self._enforce_source_query_cache_limits(session)
            return removed

    async def _enforce_source_query_cache_limits(self, session: AsyncSession) -> int:
        removed = 0
        rows = list(
            (
                await session.scalars(
                    select(ResearchEvidenceCache).order_by(
                        ResearchEvidenceCache.last_used_at.is_(None).desc(),
                        ResearchEvidenceCache.last_used_at.asc(),
                        ResearchEvidenceCache.created_at.asc(),
                    )
                )
            ).all()
        )
        over_rows = max(0, len(rows) - settings.EVIDENCE_CACHE_MAX_ROWS)
        for row in rows[:over_rows]:
            await session.delete(row)
            removed += 1
        remaining = rows[over_rows:]
        total_bytes = sum(row.payload_bytes or 0 for row in remaining)
        for row in remaining:
            if total_bytes <= settings.EVIDENCE_CACHE_MAX_BYTES:
                break
            total_bytes -= row.payload_bytes or 0
            await session.delete(row)
            removed += 1
        return removed

    async def fail_run(self, run_id: str, lease_token: str, code: str, message: str) -> bool:
        async with self.sessions.begin() as session:
            run = await session.get(ResearchRun, run_id, with_for_update=True)
            if run and run.status not in TERMINAL_RUN_STATES and run.lease_token == lease_token:
                await self._finish_run(session, run, "failed", code, message)
                return True
            return False

    async def get_report(self, owner_id: str, report_id: str) -> dict[str, Any]:
        async with self.sessions() as session:
            report = await session.scalar(
                select(ReportArtifact).where(
                    ReportArtifact.id == report_id, ReportArtifact.owner_id == owner_id
                )
            )
            if not report:
                raise RepositoryError("REPORT_NOT_FOUND", "Report not found.")
            return self.report_projection(report)

    async def compare_reports(self, owner_id: str, report_ids: list[str]) -> dict[str, Any]:
        if not 2 <= len(report_ids) <= 10:
            raise RepositoryError("INPUT_INVALID", "Choose between two and ten reports.")
        async with self.sessions() as session:
            reports = list(
                (
                    await session.scalars(
                        select(ReportArtifact).where(
                            ReportArtifact.owner_id == owner_id, ReportArtifact.id.in_(report_ids)
                        )
                    )
                ).all()
            )
            if len(reports) != len(set(report_ids)):
                raise RepositoryError("REPORT_NOT_FOUND", "One or more reports are not available.")
            return {"reports": [self.report_summary(report) for report in reports]}

    async def create_campaign(
        self, owner_id: str, report_id: str, payload: dict[str, Any], idempotency_key: str
    ) -> ValidationCampaign:
        async with self.sessions.begin() as session:
            request_hash = canonical_json_hash({"reportId": report_id, "payload": payload})
            idempotency = await session.scalar(
                select(IdempotencyRecord).where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == "create_campaign",
                    IdempotencyRecord.key == idempotency_key,
                )
            )
            if idempotency:
                if idempotency.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different request.",
                    )
                existing_campaign = await session.get(
                    ValidationCampaign, idempotency.response["campaignId"]
                )
                if existing_campaign:
                    return existing_campaign
                raise RepositoryError(
                    "CAMPAIGN_NOT_FOUND", "The original campaign is no longer available."
                )
            report = await session.scalar(
                select(ReportArtifact).where(
                    ReportArtifact.id == report_id, ReportArtifact.owner_id == owner_id
                )
            )
            if not report:
                raise RepositoryError("REPORT_NOT_FOUND", "Report not found.")
            subscription = await session.get(Subscription, owner_id, with_for_update=True)
            plan = self._effective_plan(subscription)
            validation_limit = max(
                (
                    int(capability.removeprefix("validation."))
                    for capability in PLAN_CAPABILITIES[plan]
                    if capability.startswith("validation.")
                ),
                default=0,
            )
            campaign_count = await session.scalar(
                select(func.count(ValidationCampaign.id)).where(
                    ValidationCampaign.owner_id == owner_id,
                    ValidationCampaign.status != "archived",
                )
            )
            if (campaign_count or 0) >= validation_limit:
                raise RepositoryError(
                    "ENTITLEMENT_REQUIRED",
                    "Your plan does not include additional validation campaigns.",
                )
            campaign = ValidationCampaign(
                id=str(uuid4()),
                owner_id=owner_id,
                case_id=report.case_id,
                report_id=report.id,
                slug=payload["slug"],
                content=payload["content"],
                consent_config=payload.get("consentConfig", {}),
                analytics_config=payload.get("analyticsConfig", {}),
            )
            session.add(campaign)
            session.add(
                IdempotencyRecord(
                    id=str(uuid4()),
                    owner_id=owner_id,
                    endpoint="create_campaign",
                    key=idempotency_key,
                    request_hash=request_hash,
                    status_code=201,
                    response={"campaignId": campaign.id},
                )
            )
            return campaign

    async def list_campaigns(self, owner_id: str) -> list[dict[str, Any]]:
        async with self.sessions() as session:
            campaigns = list(
                (
                    await session.scalars(
                        select(ValidationCampaign)
                        .where(ValidationCampaign.owner_id == owner_id)
                        .order_by(ValidationCampaign.updated_at.desc())
                    )
                ).all()
            )
            return [self.campaign_projection(campaign) for campaign in campaigns]

    async def campaign_analytics(self, owner_id: str, campaign_id: str) -> dict[str, Any]:
        async with self.sessions() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            response_rows = list(
                (
                    await session.execute(
                        select(ValidationResponse.response_value, func.count(ValidationResponse.id))
                        .where(ValidationResponse.campaign_id == campaign.id)
                        .group_by(ValidationResponse.response_value)
                    )
                ).all()
            )
            total = sum(count for _, count in response_rows)
            consented_email_count = await session.scalar(
                select(func.count(ValidationResponse.id)).where(
                    ValidationResponse.campaign_id == campaign.id,
                    ValidationResponse.contact_consent.is_(True),
                )
            )
            return {
                "campaign": self.campaign_projection(campaign),
                "responseCount": total,
                "responseCounts": {value: count for value, count in response_rows},
                "consentedEmailCount": consented_email_count or 0,
            }

    async def update_campaign(
        self, owner_id: str, campaign_id: str, updates: dict[str, Any]
    ) -> ValidationCampaign:
        async with self.sessions.begin() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            if campaign.status == "archived":
                raise RepositoryError("CAMPAIGN_ARCHIVED", "Archived campaigns cannot be changed.")
            for field, attribute in (
                ("content", "content"),
                ("consentConfig", "consent_config"),
                ("analyticsConfig", "analytics_config"),
            ):
                if field in updates:
                    setattr(campaign, attribute, updates[field])
            if campaign.status == "published":
                campaign.revision += 1
            campaign.updated_at = utcnow()
            return campaign

    async def publish_campaign(self, owner_id: str, campaign_id: str) -> ValidationCampaign:
        async with self.sessions.begin() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            if campaign.status == "archived":
                raise RepositoryError(
                    "CAMPAIGN_ARCHIVED", "Archived campaigns cannot be published."
                )
            required = {
                "problemStatement",
                "proposedOutcome",
                "qualificationQuestion",
                "responseOptions",
                "privacyUrl",
            }
            if not required.issubset(campaign.content):
                raise RepositoryError("INPUT_INVALID", "Campaign content is incomplete.")
            campaign.status = "published"
            campaign.published_at = utcnow()
            campaign.updated_at = utcnow()
            return campaign

    async def share_campaign(
        self,
        owner_id: str,
        campaign_id: str,
        *,
        share_url: str,
        expires_in_days: int | None = None,
    ) -> ValidationCampaign:
        """Make a published campaign reachable at a share URL.

        Sharing is idempotent for the same URL: re-sharing an already-shared
        campaign refreshes the expiry rather than duplicating state, so a client
        retry cannot produce two different links.
        """
        if not share_url or len(share_url) > 2_000:
            raise RepositoryError("INPUT_INVALID", "A share URL is required.")
        days = expires_in_days if expires_in_days is not None else settings.CAMPAIGN_SHARE_TTL_DAYS
        if not 1 <= days <= 365:
            raise RepositoryError("INPUT_INVALID", "Share expiry must be between 1 and 365 days.")
        async with self.sessions.begin() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            if campaign.status != "published":
                raise RepositoryError(
                    "CAMPAIGN_NOT_PUBLISHED", "Only a published campaign can be shared."
                )
            now = utcnow()
            campaign.share_status = "shared"
            campaign.share_url = share_url
            campaign.shared_at = campaign.shared_at or now
            campaign.revoked_at = None
            campaign.expires_at = now + timedelta(days=days)
            campaign.updated_at = now
            await self._append_audit(
                session,
                event_type="campaign.shared",
                actor_id=owner_id,
                subject_id=campaign.id,
                payload={
                    "share_url": share_url,
                    "expires_at": campaign.expires_at.isoformat(),
                },
            )
            return campaign

    async def revoke_campaign_share(self, owner_id: str, campaign_id: str) -> ValidationCampaign:
        """Stop a shared campaign from accepting responses without deleting it."""
        async with self.sessions.begin() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            if campaign.share_status != "shared":
                raise RepositoryError(
                    "CAMPAIGN_NOT_SHARED", "This campaign does not have an active share link."
                )
            now = utcnow()
            campaign.share_status = "revoked"
            campaign.revoked_at = now
            campaign.updated_at = now
            await self._append_audit(
                session,
                event_type="campaign.share_revoked",
                actor_id=owner_id,
                subject_id=campaign.id,
                payload={"revoked_at": now.isoformat()},
            )
            return campaign

    async def close_campaign(self, owner_id: str, campaign_id: str) -> ValidationCampaign:
        """Close a campaign: responses stop, collected data is preserved."""
        async with self.sessions.begin() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            if campaign.status == "archived":
                raise RepositoryError("CAMPAIGN_ARCHIVED", "Archived campaigns cannot be closed.")
            if campaign.status == "closed":
                return campaign
            now = utcnow()
            campaign.status = "closed"
            campaign.closed_at = now
            if campaign.share_status == "shared":
                campaign.share_status = "revoked"
                campaign.revoked_at = now
            campaign.updated_at = now
            await self._attach_campaign_signals(session, campaign, closed_at=now)
            await self._append_audit(
                session,
                event_type="campaign.closed",
                actor_id=owner_id,
                subject_id=campaign.id,
                payload={"closed_at": now.isoformat()},
            )
            return campaign

    async def _attach_campaign_signals(
        self, session: AsyncSession, campaign: ValidationCampaign, *, closed_at: datetime
    ) -> None:
        """Fold a closed campaign's responses back into its case (learning loop).

        Stored inside case_input so refreshes automatically pick the signals up
        in scout scope and cache compatibility — no schema change required.
        """
        responses = list(
            (
                await session.scalars(
                    select(ValidationResponse).where(ValidationResponse.campaign_id == campaign.id)
                )
            ).all()
        )
        summary = summarize_campaign_signals(
            [
                {
                    "response_value": row.response_value,
                    "feedback": row.feedback,
                    "contact_consent": row.contact_consent,
                }
                for row in responses
            ]
        )
        case = await session.get(Case, campaign.case_id)
        if not case:
            return
        existing = list((case.case_input or {}).get("validationSignals") or [])
        entry = {
            "campaignId": campaign.id,
            "closedAt": closed_at.isoformat(),
            "summary": summary,
        }
        existing = [item for item in existing if item.get("campaignId") != campaign.id]
        existing.append(entry)
        case.case_input = {**(case.case_input or {}), "validationSignals": existing[-20:]}
        case.updated_at = utcnow()

    async def archive_campaign(self, owner_id: str, campaign_id: str) -> ValidationCampaign:
        """Archive a campaign. Archiving is terminal, as it already was for reports."""
        async with self.sessions.begin() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            if campaign.status == "archived":
                return campaign
            now = utcnow()
            campaign.status = "archived"
            campaign.archived_at = now
            campaign.share_status = "revoked"
            campaign.revoked_at = campaign.revoked_at or now
            campaign.updated_at = now
            await self._append_audit(
                session,
                event_type="campaign.archived",
                actor_id=owner_id,
                subject_id=campaign.id,
                payload={"archived_at": now.isoformat()},
            )
            return campaign

    async def expire_campaigns(self, *, now: datetime | None = None) -> list[str]:
        """Close shared campaigns whose expiry has passed.

        Returns the affected campaign ids so a caller can log or notify. Safe to
        run repeatedly: already-closed campaigns are skipped.
        """
        moment = now or utcnow()
        async with self.sessions.begin() as session:
            rows = (
                (
                    await session.execute(
                        select(ValidationCampaign).where(
                            ValidationCampaign.expires_at.is_not(None),
                            ValidationCampaign.expires_at <= moment,
                            ValidationCampaign.status.in_(("published", "closed")),
                        )
                    )
                )
                .scalars()
                .all()
            )
            expired: list[str] = []
            for campaign in rows:
                if campaign.status == "closed":
                    # Still expire the share link even if the campaign is closed.
                    if campaign.share_status == "shared":
                        campaign.share_status = "revoked"
                        campaign.revoked_at = moment
                        campaign.updated_at = moment
                        expired.append(campaign.id)
                    continue
                campaign.status = "closed"
                campaign.closed_at = moment
                if campaign.share_status == "shared":
                    campaign.share_status = "revoked"
                    campaign.revoked_at = moment
                campaign.updated_at = moment
                await self._attach_campaign_signals(session, campaign, closed_at=moment)
                expired.append(campaign.id)
                await self._append_audit(
                    session,
                    event_type="campaign.expired",
                    actor_id=campaign.owner_id,
                    subject_id=campaign.id,
                    payload={"expired_at": campaign.expires_at.isoformat()},
                )
            return expired

    async def campaign_audit(
        self, owner_id: str, campaign_id: str, *, limit: int = 200
    ) -> list[dict[str, Any]]:
        """Return the audit trail for one campaign, oldest first."""
        async with self.sessions() as session:
            campaign = await self._owner_campaign(session, owner_id, campaign_id)
            return await self._audit_events(session, campaign.id, limit=limit)

    async def get_public_campaign(self, slug: str) -> dict[str, Any]:
        """Fetch a live campaign page.

        Publishing alone keeps a campaign reachable at its own slug, so sharing
        stays additive rather than becoming a new gate. Only an explicit revoke,
        a close, or a lapsed expiry hides the page.
        """
        async with self.sessions() as session:
            campaign = await session.scalar(
                select(ValidationCampaign).where(
                    ValidationCampaign.slug == slug,
                    ValidationCampaign.status == "published",
                    ValidationCampaign.share_status != "revoked",
                    or_(
                        ValidationCampaign.expires_at.is_(None),
                        ValidationCampaign.expires_at > utcnow(),
                    ),
                )
            )
            if not campaign:
                raise RepositoryError("CAMPAIGN_NOT_FOUND", "Validation page not found.")
            return self.public_campaign_projection(campaign)

    async def record_validation_response(
        self,
        slug: str,
        response_value: str,
        feedback: str | None,
        email_ciphertext: str | None,
        email_hash: str | None,
        country: str | None,
        contact_consent: bool,
        abuse_hash: str,
        idempotency_key: str,
    ) -> dict[str, Any]:
        async with self.sessions.begin() as session:
            campaign = await session.scalar(
                select(ValidationCampaign)
                .where(ValidationCampaign.slug == slug, ValidationCampaign.status == "published")
                .with_for_update()
            )
            if not campaign:
                raise RepositoryError("CAMPAIGN_NOT_FOUND", "Validation page not found.")
            duplicate = await session.scalar(
                select(ValidationResponse).where(
                    ValidationResponse.campaign_id == campaign.id,
                    ValidationResponse.idempotency_key == idempotency_key,
                )
            )
            if duplicate:
                return {"id": duplicate.id, "status": "accepted"}
            response = ValidationResponse(
                id=str(uuid4()),
                campaign_id=campaign.id,
                response_value=response_value,
                feedback=feedback,
                email_ciphertext=email_ciphertext,
                email_hash=email_hash,
                explicit_country=country,
                contact_consent=contact_consent,
                consent_policy_version=str(campaign.revision),
                abuse_hash=abuse_hash,
                idempotency_key=idempotency_key,
            )
            session.add(response)
            if contact_consent:
                session.add(
                    ConsentEvent(
                        id=str(uuid4()),
                        response_id=response.id,
                        campaign_id=campaign.id,
                        event="grant",
                        policy_version=str(campaign.revision),
                    )
                )
            return {"id": response.id, "status": "accepted"}

    async def upsert_waitlist(
        self,
        *,
        email_ciphertext: str,
        email_hash: str,
        use_case: str,
        source: str,
        request_hash: str,
        abuse_hash: str,
        idempotency_key: str,
        policy_version: str,
    ) -> WaitlistEntry:
        values = {
            "id": str(uuid4()),
            "email_ciphertext": email_ciphertext,
            "email_hash": email_hash,
            "use_case": use_case,
            "consent": True,
            "source": source,
            "request_hash": request_hash,
            "abuse_hash": abuse_hash,
            "idempotency_key": idempotency_key,
            "policy_version": policy_version,
            "created_at": utcnow(),
            "updated_at": utcnow(),
        }
        async with self.sessions.begin() as session:
            existing = await session.scalar(
                select(WaitlistEntry).where(WaitlistEntry.idempotency_key == idempotency_key)
            )
            if existing:
                if existing.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different request.",
                    )
                return existing

            dialect_name = session.bind.dialect.name if session.bind else ""
            if dialect_name == "postgresql":
                statement = postgresql_insert(WaitlistEntry).values(**values)
                await session.execute(statement.on_conflict_do_nothing())
            elif dialect_name == "sqlite":
                statement = sqlite_insert(WaitlistEntry).values(**values)
                await session.execute(statement.on_conflict_do_nothing())
            else:
                existing_email = await session.scalar(
                    select(WaitlistEntry).where(WaitlistEntry.email_hash == email_hash)
                )
                if not existing_email:
                    session.add(WaitlistEntry(**values))
                    await session.flush()

            entry = await session.scalar(
                select(WaitlistEntry).where(WaitlistEntry.idempotency_key == idempotency_key)
            )
            if entry:
                if entry.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different request.",
                    )
                return entry

            entry = await session.scalar(
                select(WaitlistEntry).where(WaitlistEntry.email_hash == email_hash)
            )
            if entry:
                return entry
            raise RepositoryError(
                "WAITLIST_WRITE_FAILED", "The waitlist request could not be stored."
            )

    async def create_showcase_entry(
        self, owner_id: str, report_id: str, payload: dict[str, Any], idempotency_key: str
    ) -> ShowcaseEntry:
        async with self.sessions.begin() as session:
            request_hash = canonical_json_hash({"reportId": report_id, "payload": payload})
            idempotency = await session.scalar(
                select(IdempotencyRecord).where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == "create_showcase",
                    IdempotencyRecord.key == idempotency_key,
                )
            )
            if idempotency:
                if idempotency.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different request.",
                    )
                existing_entry = await session.get(
                    ShowcaseEntry, idempotency.response["showcaseId"]
                )
                if existing_entry:
                    return existing_entry
                raise RepositoryError(
                    "SHOWCASE_NOT_FOUND", "The original showcase entry is no longer available."
                )
            report = await session.scalar(
                select(ReportArtifact).where(
                    ReportArtifact.id == report_id, ReportArtifact.owner_id == owner_id
                )
            )
            if not report:
                raise RepositoryError("REPORT_NOT_FOUND", "Report not found.")
            entry = ShowcaseEntry(
                id=str(uuid4()),
                owner_id=owner_id,
                report_id=report_id,
                slug=payload["slug"],
                content=payload["content"],
            )
            session.add(entry)
            session.add(
                IdempotencyRecord(
                    id=str(uuid4()),
                    owner_id=owner_id,
                    endpoint="create_showcase",
                    key=idempotency_key,
                    request_hash=request_hash,
                    status_code=201,
                    response={"showcaseId": entry.id},
                )
            )
            return entry

    async def list_showcase_entries(self, owner_id: str) -> list[dict[str, Any]]:
        async with self.sessions() as session:
            entries = list(
                (
                    await session.scalars(
                        select(ShowcaseEntry)
                        .where(ShowcaseEntry.owner_id == owner_id)
                        .order_by(ShowcaseEntry.updated_at.desc())
                    )
                ).all()
            )
            return [self.showcase_projection(entry) for entry in entries]

    async def moderate_showcase_entry(
        self, entry_id: str, decision: str, reason: str
    ) -> ShowcaseEntry:
        async with self.sessions.begin() as session:
            entry = await session.get(ShowcaseEntry, entry_id, with_for_update=True)
            if not entry:
                raise RepositoryError("SHOWCASE_NOT_FOUND", "Showcase entry not found.")
            entry.moderation_status = decision
            entry.rejection_reason = reason if decision == "rejected" else None
            if decision == "rejected":
                entry.publication_status = "draft"
            entry.updated_at = utcnow()
            return entry

    async def publish_showcase_entry(self, owner_id: str, entry_id: str) -> ShowcaseEntry:
        async with self.sessions.begin() as session:
            entry = await session.scalar(
                select(ShowcaseEntry)
                .where(ShowcaseEntry.id == entry_id, ShowcaseEntry.owner_id == owner_id)
                .with_for_update()
            )
            if not entry:
                raise RepositoryError("SHOWCASE_NOT_FOUND", "Showcase entry not found.")
            if entry.moderation_status != "approved":
                raise RepositoryError(
                    "MODERATION_REQUIRED", "An approved moderation decision is required to publish."
                )
            entry.publication_status = "published"
            entry.published_at = utcnow()
            entry.updated_at = utcnow()
            return entry

    async def list_public_showcase(self, limit: int) -> list[dict[str, Any]]:
        async with self.sessions() as session:
            entries = list(
                (
                    await session.scalars(
                        select(ShowcaseEntry)
                        .where(ShowcaseEntry.publication_status == "published")
                        .order_by(ShowcaseEntry.published_at.desc())
                        .limit(limit)
                    )
                ).all()
            )
            return [self.public_showcase_projection(entry) for entry in entries]

    async def get_public_showcase(self, slug: str) -> dict[str, Any]:
        async with self.sessions() as session:
            entry = await session.scalar(
                select(ShowcaseEntry).where(
                    ShowcaseEntry.slug == slug, ShowcaseEntry.publication_status == "published"
                )
            )
            if not entry:
                raise RepositoryError("SHOWCASE_NOT_FOUND", "Public showcase entry not found.")
            return self.public_showcase_projection(entry)

    async def create_export(
        self, owner_id: str, report_id: str, export_format: str, idempotency_key: str
    ) -> ExportJob:
        async with self.sessions.begin() as session:
            request_hash = canonical_json_hash({"reportId": report_id, "format": export_format})
            idempotency = await session.scalar(
                select(IdempotencyRecord).where(
                    IdempotencyRecord.owner_id == owner_id,
                    IdempotencyRecord.endpoint == "create_export",
                    IdempotencyRecord.key == idempotency_key,
                )
            )
            if idempotency:
                if idempotency.request_hash != request_hash:
                    raise RepositoryError(
                        "IDEMPOTENCY_KEY_REUSED",
                        "The idempotency key was used with a different request.",
                    )
                existing_job = await session.get(ExportJob, idempotency.response["exportId"])
                if existing_job:
                    return existing_job
                raise RepositoryError(
                    "EXPORT_NOT_FOUND", "The original export is no longer available."
                )
            report = await session.scalar(
                select(ReportArtifact).where(
                    ReportArtifact.id == report_id, ReportArtifact.owner_id == owner_id
                )
            )
            if not report:
                raise RepositoryError("REPORT_NOT_FOUND", "Report not found.")
            existing = await session.scalar(
                select(ExportJob).where(
                    ExportJob.report_id == report_id,
                    ExportJob.format == export_format,
                    ExportJob.schema_version == "1",
                )
            )
            if existing:
                existing_expiry = existing.expires_at
                if existing_expiry and existing_expiry.tzinfo is None:
                    existing_expiry = existing_expiry.replace(tzinfo=UTC)
                if existing.owner_id != owner_id:
                    raise RepositoryError("EXPORT_NOT_FOUND", "Export not found.")
                if existing.status in {"failed", "expired"} or (
                    existing.status == "ready"
                    and existing_expiry is not None
                    and existing_expiry <= utcnow()
                ):
                    existing.status = "queued"
                    existing.storage_path = None
                    existing.expires_at = None
                    existing.error_code = None
                    existing.lease_token = None
                    existing.heartbeat_at = None
                    existing.updated_at = utcnow()
                session.add(
                    IdempotencyRecord(
                        id=str(uuid4()),
                        owner_id=owner_id,
                        endpoint="create_export",
                        key=idempotency_key,
                        request_hash=request_hash,
                        status_code=202,
                        response={"exportId": existing.id},
                    )
                )
                return existing
            job = ExportJob(
                id=str(uuid4()), owner_id=owner_id, report_id=report_id, format=export_format
            )
            session.add(job)
            session.add(
                IdempotencyRecord(
                    id=str(uuid4()),
                    owner_id=owner_id,
                    endpoint="create_export",
                    key=idempotency_key,
                    request_hash=request_hash,
                    status_code=202,
                    response={"exportId": job.id},
                )
            )
            return job

    async def list_exports(self, owner_id: str) -> list[dict[str, Any]]:
        async with self.sessions() as session:
            jobs = list(
                (
                    await session.scalars(
                        select(ExportJob)
                        .where(ExportJob.owner_id == owner_id)
                        .order_by(ExportJob.created_at.desc())
                    )
                ).all()
            )
            return [self.export_projection(job) for job in jobs]

    async def get_export(self, owner_id: str, export_id: str) -> dict[str, Any]:
        async with self.sessions() as session:
            job = await session.scalar(
                select(ExportJob).where(ExportJob.id == export_id, ExportJob.owner_id == owner_id)
            )
            if not job:
                raise RepositoryError("EXPORT_NOT_FOUND", "Export not found.")
            return self.export_projection(job)

    async def export_download(self, owner_id: str, export_id: str) -> ExportJob:
        async with self.sessions() as session:
            job = await session.scalar(
                select(ExportJob).where(ExportJob.id == export_id, ExportJob.owner_id == owner_id)
            )
            if not job:
                raise RepositoryError("EXPORT_NOT_FOUND", "Export not found.")
            if job.status != "ready" or not job.storage_path:
                raise RepositoryError("EXPORT_NOT_READY", "Export is not ready for download.")
            expires_at = job.expires_at
            if expires_at and expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=UTC)
            if not expires_at or expires_at <= utcnow():
                raise RepositoryError("EXPORT_EXPIRED", "Export has expired.")
            return job

    async def claim_next_export(self) -> tuple[ExportJob, ReportArtifact] | None:
        async with self.sessions.begin() as session:
            now = utcnow()
            stale_before = now - timedelta(seconds=settings.WORKER_LEASE_SECONDS)
            job = await session.scalar(
                select(ExportJob)
                .where(
                    or_(
                        ExportJob.status == "queued",
                        and_(
                            ExportJob.status == "processing",
                            or_(
                                ExportJob.heartbeat_at.is_(None),
                                ExportJob.heartbeat_at < stale_before,
                            ),
                        ),
                    )
                )
                .order_by(ExportJob.created_at)
                .with_for_update(skip_locked=True)
                .limit(1)
            )
            if not job:
                return None
            if job.status == "processing" and job.attempt >= settings.WORKER_MAX_ATTEMPTS:
                job.status = "failed"
                job.storage_path = None
                job.expires_at = None
                job.error_code = "WORKER_LEASE_EXPIRED"
                job.lease_token = None
                job.heartbeat_at = now
                job.updated_at = now
                return None
            report = await session.get(ReportArtifact, job.report_id)
            if not report:
                job.status = "failed"
                job.error_code = "REPORT_NOT_FOUND"
                job.lease_token = None
                job.heartbeat_at = now
                job.updated_at = now
                return None
            if report.owner_id != job.owner_id:
                job.status = "failed"
                job.error_code = "REPORT_OWNER_MISMATCH"
                job.lease_token = None
                job.heartbeat_at = now
                job.updated_at = now
                return None
            job.status = "processing"
            job.attempt += 1
            job.lease_token = str(uuid4())
            job.heartbeat_at = now
            job.updated_at = now
            return job, report

    async def heartbeat_export(self, export_id: str, lease_token: str) -> bool:
        async with self.sessions.begin() as session:
            job = await session.get(ExportJob, export_id, with_for_update=True)
            if not job or job.status != "processing" or job.lease_token != lease_token:
                return False
            job.heartbeat_at = utcnow()
            job.updated_at = utcnow()
            return True

    async def complete_export(
        self,
        export_id: str,
        lease_token: str,
        status: str,
        storage_path: str | None,
        expires_at: datetime | None,
        error_code: str | None,
    ) -> ExportJob:
        async with self.sessions.begin() as session:
            job = await session.get(ExportJob, export_id, with_for_update=True)
            if not job:
                raise RepositoryError("EXPORT_NOT_FOUND", "Export not found.")
            if job.status != "processing" or job.lease_token != lease_token:
                raise RepositoryError(
                    "EXPORT_CLAIM_LOST", "The export job lease is no longer active."
                )
            job.status = status
            job.storage_path = storage_path
            job.expires_at = expires_at
            job.error_code = error_code
            job.lease_token = None
            job.heartbeat_at = utcnow()
            job.updated_at = utcnow()
            return job

    async def _upsert(
        self,
        session: AsyncSession,
        model: Any,
        values: dict[str, Any],
        *,
        conflict_columns: list[str],
        update_columns: list[str] | None = None,
    ) -> None:
        """Insert a row, or refresh the existing row for the same natural key.

        Derived tables carry natural-key constraints as well as primary keys, so
        deriving a stable id is not enough on its own: replaying a run would trip
        the constraint before the id was ever compared. Every write therefore
        upserts on the natural key.
        """
        columns = update_columns or [name for name in values if name not in conflict_columns]
        assignments = {name: getattr(model, name) for name in columns}
        dialect_name = session.bind.dialect.name if session.bind else ""
        if dialect_name == "postgresql":
            statement = postgresql_insert(model).values(**values)
            statement = statement.on_conflict_do_update(
                index_elements=conflict_columns, set_=assignments
            )
            await session.execute(statement)
        elif dialect_name == "sqlite":
            statement = sqlite_insert(model).values(**values)
            statement = statement.on_conflict_do_update(
                index_elements=conflict_columns, set_=assignments
            )
            await session.execute(statement)
        else:
            existing = await session.scalar(
                select(model).where(
                    *[getattr(model, name) == values[name] for name in conflict_columns]
                )
            )
            if existing:
                for name in columns:
                    setattr(existing, name, values[name])
            else:
                session.add(model(**values))

    async def sync_source_registry(self, records: list[dict[str, Any]]) -> int:
        """Ensure every source present in a corpus has a registry row.

        Evidence rows carry a foreign key to the registry, so ingestion has to
        register sources before writing the corpus. Unknown sources are marked
        inactive rather than trusted.
        """
        if not records:
            return 0
        written = 0
        async with self.sessions.begin() as session:
            for record in records:
                source = record.get("source")
                if not source:
                    continue
                existing = await session.get(SourceRegistry, source)
                if existing:
                    continue
                session.add(
                    SourceRegistry(
                        source=source,
                        display_name=record.get("display_name") or source,
                        source_type=record.get("source_type") or "research",
                        homepage_url=record.get("homepage_url"),
                        is_active=bool(record.get("is_active", True)),
                        attributes=record.get("attributes") or {},
                    )
                )
                written += 1
        return written

    async def persist_intelligence_outcome(self, owner_id: str, outcome: Any) -> dict[str, int]:
        """Write one pipeline result to every derived table.

        The write is idempotent: evidence, clusters, competitors, verdicts, and
        snapshots all use deterministic ids or natural-key upserts, so replaying
        a run updates rows instead of duplicating them. Market figures are
        replaced per cluster because a resized figure supersedes the old one.
        """
        case_id = outcome.case_id
        run_id = outcome.run_id
        async with self.sessions.begin() as session:
            await self._owner_run(session, owner_id, run_id)
            counts = {
                "evidence": 0,
                "clusters": 0,
                "competitors": 0,
                "competitor_snapshots": 0,
                "market_stats": 0,
                "verdict_runs": 0,
                "activation_gates": 0,
                "cost_entries": 0,
                "snapshots": 0,
            }

            for record in outcome.evidence:
                await self._upsert(
                    session,
                    EvidenceCorpus,
                    {
                        "id": evidence_row_id(record.item_key),
                        "source": record.source,
                        "external_id": record.external_id,
                        "canonical_url": record.canonical_url,
                        "content_hash": record.content_hash or digest_text(record.excerpt),
                        "title": record.title[:500],
                        "excerpt": record.excerpt,
                        "language": record.language,
                        "published_at": record.published_at,
                        "attributes": {
                            "item_key": record.item_key,
                            "domain": record.domain,
                            "kind": record.kind,
                            "authors": list(record.authors),
                            "license": record.license,
                            "attribution_notice": record.attribution_notice,
                            "dedup_key": record.dedup_key,
                            "quality": record.quality,
                            "independence_key": record.independence_key,
                            "metadata": record.metadata,
                        },
                    },
                    conflict_columns=["source", "external_id"],
                )
                counts["evidence"] += 1

            cluster_ids: dict[str, str] = {}
            for cluster in outcome.clusters.clusters:
                row_id = pain_cluster_row_id(run_id, cluster.cluster_key)
                cluster_ids[cluster.cluster_key] = row_id
                await self._upsert(
                    session,
                    PainCluster,
                    {
                        "id": row_id,
                        "owner_id": owner_id,
                        "case_id": case_id,
                        "research_run_id": run_id,
                        "anchor_evidence_id": (
                            evidence_row_id(cluster.anchor_key) if cluster.anchor_key else None
                        ),
                        "cluster_key": cluster.cluster_key,
                        "title": cluster.label[:300],
                        "summary": cluster.label,
                        "status": "identified",
                        "signal": {
                            **dict(cluster.signal),
                            "member_keys": list(cluster.member_keys),
                            "evidence_count": cluster.evidence_count,
                        },
                    },
                    conflict_columns=["research_run_id", "cluster_key"],
                )
                counts["clusters"] += 1

            competitor_ids: dict[str, str] = {}
            for competitor in outcome.competitors.competitors:
                row_id = str(
                    uuid5(EVIDENCE_ID_NAMESPACE, f"competitor:{run_id}:{competitor.domain}")
                )
                competitor_ids[competitor.domain] = row_id
                await self._upsert(
                    session,
                    Competitor,
                    {
                        "id": row_id,
                        "owner_id": owner_id,
                        "case_id": case_id,
                        "research_run_id": run_id,
                        "name": competitor.name[:256],
                        "canonical_domain": competitor.domain[:253],
                        "homepage_url": f"https://{competitor.domain}",
                        "category": competitor.category,
                        "status": "identified",
                        "attributes": {
                            "mentions": competitor.mentions,
                            "evidence_keys": list(competitor.evidence_keys),
                            "source_domains": list(competitor.source_domains),
                            "pricing": dict(competitor.pricing) if competitor.pricing else None,
                            "price_known": competitor.price_known,
                            "excluded_hosts": list(outcome.competitors.excluded_hosts),
                        },
                    },
                    conflict_columns=["research_run_id", "canonical_domain"],
                )
                counts["competitors"] += 1
                pricing = competitor.pricing or {}
                content_hash = digest_text(
                    {"domain": competitor.domain, "pricing": pricing, "run": run_id}
                )
                await self._upsert(
                    session,
                    CompetitorSnapshot,
                    {
                        "id": str(
                            uuid5(
                                EVIDENCE_ID_NAMESPACE,
                                f"competitor-snapshot:{row_id}:{content_hash}",
                            )
                        ),
                        "competitor_id": row_id,
                        "evidence_id": (
                            evidence_row_id(competitor.evidence_keys[0])
                            if competitor.evidence_keys
                            else None
                        ),
                        "source": record_source(outcome, competitor.evidence_keys),
                        "content_hash": content_hash,
                        "price_amount": (
                            Decimal(str(pricing["amount"]))
                            if pricing.get("amount") is not None
                            else None
                        ),
                        "price_currency": pricing.get("currency"),
                        "snapshot": {
                            "pricing": dict(pricing),
                            "price_known": competitor.price_known,
                            "mentions": competitor.mentions,
                            "evidence_keys": list(competitor.evidence_keys),
                        },
                    },
                    conflict_columns=["competitor_id", "content_hash"],
                )
                counts["competitor_snapshots"] += 1

            for sizing in outcome.sizings:
                cluster_id = cluster_ids.get(sizing.cluster_key)
                if not cluster_id:
                    continue
                # A resize supersedes the previous figures for this cluster.
                await session.execute(
                    delete(MarketStat).where(
                        MarketStat.research_run_id == run_id,
                        MarketStat.pain_cluster_id == cluster_id,
                    )
                )
                for metric in sizing.metrics:
                    # A figure the pipeline marks unknown may still carry
                    # illustrative arithmetic in the report, but writing it to a
                    # NOT NULL numeric column would present it as a measurement.
                    # Unknown codes travel in `unknown_codes` on the known rows.
                    if not metric.known or metric.value is None:
                        continue
                    session.add(
                        MarketStat(
                            id=str(
                                uuid5(
                                    EVIDENCE_ID_NAMESPACE,
                                    f"market:{cluster_id}:{metric.code}",
                                )
                            ),
                            owner_id=owner_id,
                            case_id=case_id,
                            research_run_id=run_id,
                            pain_cluster_id=cluster_id,
                            evidence_id=(
                                evidence_row_id(metric.evidence_keys[0])
                                if metric.evidence_keys
                                else None
                            ),
                            metric_code=metric.code,
                            value=Decimal(str(metric.value)),
                            unit=metric.unit,
                            recorded_at=utcnow(),
                            attributes={
                                "known": metric.known,
                                "confidence": round(metric.confidence, 4),
                                "basis": metric.basis,
                                "formula": metric.formula,
                                "evidence_keys": list(metric.evidence_keys),
                                "unknown_codes": sizing.unknown_codes(),
                            },
                        )
                    )
                    counts["market_stats"] += 1

            verdict_ids: dict[str, str] = {}
            for index, verdict in enumerate(outcome.verdicts):
                row_id = str(
                    uuid5(EVIDENCE_ID_NAMESPACE, f"verdict:{run_id}:{verdict.cluster_key}")
                )
                verdict_ids[verdict.cluster_key] = row_id
                await self._upsert(
                    session,
                    VerdictRun,
                    {
                        "id": row_id,
                        "owner_id": owner_id,
                        "case_id": case_id,
                        "research_run_id": run_id,
                        "pain_cluster_id": cluster_ids.get(verdict.cluster_key),
                        "status": "completed",
                        "methodology_version": verdict.snapshot.methodology_version
                        if verdict.snapshot
                        else "unknown",
                        "evaluator": outcome.manifest.policy.evaluator
                        if hasattr(outcome.manifest.policy, "evaluator")
                        else None,
                        "input_manifest": {
                            "manifest_id": outcome.manifest.manifest_id,
                            "policy_signature": outcome.manifest.policy.signature,
                            "snapshot_id": verdict.snapshot.snapshot_id
                            if verdict.snapshot
                            else None,
                        },
                        "verdict": {
                            "verdict": verdict.verdict,
                            "activation": verdict.activation,
                            "rationale": list(verdict.rationale),
                        },
                        "score": round(verdict.score, 4),
                        "completed_at": utcnow(),
                    },
                    conflict_columns=["id"],
                )
                counts["verdict_runs"] += 1
                for gate in verdict.gates:
                    await self._upsert(
                        session,
                        ActivationGate,
                        {
                            "id": str(
                                uuid5(
                                    EVIDENCE_ID_NAMESPACE,
                                    f"gate:{row_id}:{gate.code}",
                                )
                            ),
                            "owner_id": owner_id,
                            "verdict_run_id": row_id,
                            "gate_code": gate.code,
                            "status": gate.status,
                            "required": gate.required,
                            "threshold": dict(gate.threshold),
                            "observed": dict(gate.observed),
                            "rationale": gate.rationale,
                            "evaluated_at": gate.evaluated_at,
                        },
                        conflict_columns=["verdict_run_id", "gate_code"],
                    )
                    counts["activation_gates"] += 1

            cost_entries = outcome.cost_ledger.entries()
            for position, entry in enumerate(cost_entries):
                # Deterministic ids keep a replayed run from double-billing.
                entry_id = str(
                    uuid5(
                        EVIDENCE_ID_NAMESPACE,
                        f"cost:{run_id}:{position}:{entry.provider}:{entry.cost_type}",
                    )
                )
                await self._upsert(
                    session,
                    CostLedgerEntry,
                    {
                        "id": entry_id,
                        "owner_id": owner_id,
                        "research_run_id": entry.research_run_id or run_id,
                        "verdict_run_id": entry.verdict_run_id,
                        "provider": entry.provider,
                        "cost_type": entry.cost_type,
                        "usage_unit": entry.unit,
                        "quantity": Decimal(str(entry.quantity)),
                        "amount": entry.amount,
                        "currency": entry.currency,
                        "occurred_at": entry.occurred_at,
                        "attributes": dict(entry.attributes),
                    },
                    conflict_columns=["id"],
                )
                counts["cost_entries"] += 1

            for snapshot in outcome.manifest.snapshots:
                if snapshot.kind not in PERSISTED_SNAPSHOT_KINDS:
                    continue
                row_id = str(
                    uuid5(
                        EVIDENCE_ID_NAMESPACE,
                        f"snapshot:{owner_id}:{snapshot.kind}:{snapshot.snapshot_id}",
                    )
                )
                await self._upsert(
                    session,
                    ResearchSnapshot,
                    {
                        "id": row_id,
                        "owner_id": owner_id,
                        "case_id": case_id,
                        "research_run_id": run_id,
                        "snapshot_kind": snapshot.kind,
                        "snapshot_id": snapshot.snapshot_id,
                        "input_digest": snapshot.input_digest,
                        "methodology_version": snapshot.methodology_version,
                        "seed": snapshot.seed,
                        "policy_signature": snapshot.policy.signature,
                        "item_count": snapshot.item_count,
                        "manifest": dict(snapshot.manifest),
                        "policy_manifest": snapshot.policy.as_dict(),
                        "captured_at": snapshot.captured_at,
                    },
                    conflict_columns=["owner_id", "snapshot_kind", "snapshot_id"],
                )
                counts["snapshots"] += 1

            await self._append_audit(
                session,
                event_type="intelligence.persisted",
                actor_id=owner_id,
                subject_id=case_id,
                subject_type="case",
                owner_id=owner_id,
                payload={
                    "run_id": run_id,
                    "manifest_id": outcome.manifest.manifest_id,
                    "counts": counts,
                    "audit_passed": outcome.audit_passed,
                },
            )
        return counts

    async def _owner_case(self, session: AsyncSession, owner_id: str, case_id: str) -> Case:
        case = await session.scalar(
            select(Case).where(Case.id == case_id, Case.owner_id == owner_id)
        )
        if not case:
            raise RepositoryError("CASE_NOT_FOUND", "Case not found.")
        return case

    async def _owner_run(self, session: AsyncSession, owner_id: str, run_id: str) -> ResearchRun:
        run = await session.scalar(
            select(ResearchRun).where(ResearchRun.id == run_id, ResearchRun.owner_id == owner_id)
        )
        if not run:
            raise RepositoryError("RUN_NOT_FOUND", "Run not found.")
        return run

    async def _owner_campaign(
        self, session: AsyncSession, owner_id: str, campaign_id: str
    ) -> ValidationCampaign:
        campaign = await session.scalar(
            select(ValidationCampaign).where(
                ValidationCampaign.id == campaign_id, ValidationCampaign.owner_id == owner_id
            )
        )
        if not campaign:
            raise RepositoryError("CAMPAIGN_NOT_FOUND", "Campaign not found.")
        return campaign

    async def _append_audit(
        self,
        session: AsyncSession,
        *,
        event_type: str,
        actor_id: str,
        subject_id: str,
        payload: dict[str, Any],
        subject_type: str = "validation_campaign",
        owner_id: str | None = None,
    ) -> AuditEvent | None:
        """Append one entry to the hash-chained audit ledger.

        The chain is per subject so an owner's campaigns stay independently
        verifiable. If the ledger is disabled this is a no-op and returns None
        rather than failing the caller's own transaction.
        """
        if not settings.AUDIT_CHAIN_PERSIST:
            return None
        previous = await session.scalar(
            select(AuditEvent)
            .where(
                AuditEvent.subject_type == subject_type,
                AuditEvent.subject_id == subject_id,
            )
            .order_by(AuditEvent.chain_sequence.desc())
            .limit(1)
        )
        chain_sequence = (previous.chain_sequence + 1) if previous else 1
        previous_hash = previous.entry_hash if previous else ""
        recorded_at = utcnow()
        entry_hash = audit_entry_hash(
            actor_id=actor_id,
            chain_sequence=chain_sequence,
            event_type=event_type,
            payload=payload,
            previous_hash=previous_hash,
            recorded_at=recorded_at,
            subject_id=subject_id,
            subject_type=subject_type,
        )
        event = AuditEvent(
            id=str(uuid4()),
            owner_id=owner_id,
            actor_id=actor_id,
            event_type=event_type,
            subject_type=subject_type,
            subject_id=subject_id,
            payload=payload,
            chain_sequence=chain_sequence,
            previous_hash=previous_hash,
            entry_hash=entry_hash,
            recorded_at=recorded_at,
        )
        session.add(event)
        return event

    async def _audit_events(
        self, session: AsyncSession, subject_id: str, *, limit: int = 200
    ) -> list[dict[str, Any]]:
        rows = (
            (
                await session.execute(
                    select(AuditEvent)
                    .where(
                        AuditEvent.subject_type == "validation_campaign",
                        AuditEvent.subject_id == subject_id,
                    )
                    .order_by(AuditEvent.chain_sequence.asc())
                    .limit(limit)
                )
            )
            .scalars()
            .all()
        )
        return [self.audit_event_projection(event) for event in rows]

    def audit_event_projection(self, event: AuditEvent) -> dict[str, Any]:
        return {
            "id": event.id,
            "actorId": event.actor_id,
            "eventType": event.event_type,
            "subjectType": event.subject_type,
            "subjectId": event.subject_id,
            "payload": event.payload,
            "sequence": event.chain_sequence,
            "previousHash": event.previous_hash,
            "hash": event.entry_hash,
            "recordedAt": event.recorded_at.isoformat(),
        }

    async def verify_audit_chain(
        self, owner_id: str, subject_id: str, *, subject_type: str = "validation_campaign"
    ) -> dict[str, Any]:
        """Recompute a stored chain to prove it has not been altered."""
        async with self.sessions() as session:
            campaign = await self._owner_campaign(session, owner_id, subject_id)
            rows = (
                (
                    await session.execute(
                        select(AuditEvent)
                        .where(
                            AuditEvent.subject_type == subject_type,
                            AuditEvent.subject_id == subject_id,
                        )
                        .order_by(AuditEvent.chain_sequence.asc())
                    )
                )
                .scalars()
                .all()
            )
        previous_hash = ""
        breaks: list[int] = []
        for event in rows:
            expected = audit_entry_hash(
                actor_id=event.actor_id,
                chain_sequence=event.chain_sequence,
                event_type=event.event_type,
                payload=event.payload,
                previous_hash=previous_hash,
                recorded_at=event.recorded_at,
                subject_id=event.subject_id,
                subject_type=event.subject_type,
            )
            if event.previous_hash != previous_hash or event.entry_hash != expected:
                breaks.append(event.chain_sequence)
            previous_hash = event.entry_hash
        return {
            "campaignId": campaign.id,
            "subjectType": subject_type,
            "subjectId": subject_id,
            "entryCount": len(rows),
            "headHash": previous_hash,
            "valid": not breaks,
            "brokenSequences": breaks,
        }

    async def _append_stage(
        self,
        session: AsyncSession,
        run: ResearchRun,
        stage_code: str,
        status: str,
        message: str,
        coverage: dict[str, Any] | None = None,
        error_code: str | None = None,
    ) -> None:
        sequence = (
            await session.scalar(
                select(func.max(RunStage.sequence)).where(RunStage.run_id == run.id)
            )
            or 0
        ) + 1
        previous = await session.scalar(
            select(RunStage)
            .where(RunStage.run_id == run.id, RunStage.status == "started")
            .order_by(RunStage.sequence.desc())
            .limit(1)
        )
        if previous:
            previous.status = "completed"
            previous.completed_at = utcnow()
        session.add(
            RunStage(
                id=str(uuid4()),
                run_id=run.id,
                sequence=sequence,
                stage_code=stage_code,
                status=status,
                public_message=message,
                coverage=coverage or {},
                error_code=error_code,
                completed_at=utcnow() if status in {"completed", "failed", "cancelled"} else None,
            )
        )

    async def _finish_run(
        self,
        session: AsyncSession,
        run: ResearchRun,
        state: str,
        error_code: str | None,
        message: str,
    ) -> None:
        if run.status in TERMINAL_RUN_STATES:
            return
        run.status = state
        run.error_code = error_code
        run.error_detail = message if error_code else None
        run.completed_at = utcnow()
        run.lease_token = None
        run.heartbeat_at = utcnow()
        run.updated_at = utcnow()
        await self._append_stage(session, run, state, state, message, error_code=error_code)
        if run.reservation_entry_id:
            entry = await session.get(QuotaEntry, run.reservation_entry_id)
            if entry:
                quota = await session.get(QuotaPeriod, entry.quota_period_id, with_for_update=True)
                if quota:
                    action = "consume" if state == "completed" else "release"
                    idempotency_key = f"run:{run.id}:{action}"
                    # Retried runs must not settle twice: the first finish
                    # already moved the quota. Skip when the entry exists.
                    settled = await session.scalar(
                        select(QuotaEntry.id).where(
                            QuotaEntry.user_id == run.owner_id,
                            QuotaEntry.idempotency_key == idempotency_key,
                        )
                    )
                    if settled is None:
                        quota.reserved = max(0, quota.reserved - entry.amount)
                        if state == "completed":
                            quota.consumed += entry.amount
                        else:
                            quota.released += entry.amount
                        session.add(
                            QuotaEntry(
                                id=str(uuid4()),
                                user_id=run.owner_id,
                                quota_period_id=quota.id,
                                run_id=run.id,
                                action=action,
                                amount=entry.amount,
                                reason=message,
                                idempotency_key=idempotency_key,
                            )
                        )

    def _normalized_input(self, payload: dict[str, Any]) -> dict[str, Any]:
        def normalize_text(value: Any) -> str:
            return " ".join(str(value or "").lower().split())

        def normalize_list(value: Any) -> list[str]:
            if not isinstance(value, list):
                return []
            return sorted({normalize_text(item) for item in value if normalize_text(item)})

        normalized = {
            "title": normalize_text(payload["title"]),
            "thesis": normalize_text(payload["thesis"]),
            "customerHint": normalize_text(payload.get("customerHint")),
            "geographies": normalize_list(payload.get("geographies")),
            "language": normalize_text(payload.get("language", "en")),
            "constraints": normalize_list(payload.get("constraints")),
            "excludedTerms": normalize_list(payload.get("excludedTerms")),
        }
        signals = payload.get("validationSignals")
        if isinstance(signals, list) and signals:
            parts = []
            for entry in signals:
                if not isinstance(entry, dict):
                    continue
                summary = entry.get("summary")
                summary = summary if isinstance(summary, dict) else {}
                parts.append(
                    f"{summary.get('responseCount', 0)} responses, "
                    f"top option {summary.get('topOption', '')}"
                )
            if parts:
                normalized["validationSignals"] = normalize_text(" | ".join(parts))
        return normalized

    def compatibility_key(
        self, payload: dict[str, Any], source_plan: list[dict[str, Any]] | None = None
    ) -> str:
        return self._compatibility_key(payload, source_plan)

    def _compatibility_key(
        self, payload: dict[str, Any], source_plan: list[dict[str, Any]] | None = None
    ) -> str:
        sources = (
            sorted(
                {
                    (str(row["source"]), str(row.get("policyVersion", "")))
                    for row in source_plan or []
                    if isinstance(row, dict)
                    and row.get("status") == "enabled"
                    and row.get("source")
                }
            )
            if source_plan is not None
            else sorted((str(source), "") for source in payload.get("requestedSources", []))
        )
        return canonical_json_hash(
            {
                "input": self._normalized_input(payload),
                "depth": payload.get("depth"),
                "sources": sources,
                "methodology": settings.METHODOLOGY_VERSION,
            }
        )

    def _public_fingerprint(self, report: dict[str, Any]) -> str:
        return canonical_json_hash({"niche": report.get("niche"), "top5": report.get("top5", [])})

    def _report_summary(self, report: dict[str, Any]) -> dict[str, Any]:
        top = (report.get("top5") or [{}])[0]
        score = float(top.get("final_score", 0))
        confidence = float((top.get("jev") or {}).get("confidence", 0))
        return {
            "verdict": "test" if score >= 5 else "watch",
            "opportunity": round(score * 10),
            "confidence": round(confidence * 100),
            "evidenceCount": len((top.get("evidence") or {}).get("facts", [])),
        }

    def case_projection(self, case: Case, artifact: ReportArtifact | None) -> dict[str, Any]:
        return {
            "id": case.id,
            "title": case.title,
            "latestReport": self.report_summary(artifact) if artifact else None,
            "cacheMode": case.cache_mode,
            "updatedAt": case.updated_at.isoformat(),
            "createdAt": case.created_at.isoformat(),
        }

    def run_projection(self, run: ResearchRun, stages: list[RunStage]) -> dict[str, Any]:
        return {
            "id": run.id,
            "caseId": run.case_id,
            "status": run.status,
            "coverageStatus": run.coverage_status,
            "depth": run.depth,
            "sourcePlan": run.source_plan,
            "artifactId": run.artifact_id,
            "error": {"code": run.error_code, "message": run.error_detail}
            if run.error_code
            else None,
            "createdAt": run.created_at.isoformat(),
            "updatedAt": run.updated_at.isoformat(),
            "stages": [
                {
                    "sequence": stage.sequence,
                    "stage": stage.stage_code,
                    "status": stage.status,
                    "message": stage.public_message,
                    "coverage": stage.coverage,
                    "errorCode": stage.error_code,
                    "startedAt": stage.started_at.isoformat(),
                    "completedAt": stage.completed_at.isoformat() if stage.completed_at else None,
                }
                for stage in stages
            ],
        }

    def report_summary(self, report: ReportArtifact) -> dict[str, Any]:
        return {
            "id": report.id,
            "version": report.version,
            "summary": report.summary,
            "freshUntil": report.fresh_until.isoformat(),
            "createdAt": report.created_at.isoformat(),
            "citationAuditBps": report.citation_audit_bps,
        }

    def report_projection(self, report: ReportArtifact) -> dict[str, Any]:
        return {
            **self.report_summary(report),
            "caseId": report.case_id,
            "report": report.report,
            "sourceManifest": report.source_manifest,
            "modelManifest": report.model_manifest,
            "methodologyVersion": report.methodology_version,
        }

    def campaign_projection(self, campaign: ValidationCampaign) -> dict[str, Any]:
        return {
            "id": campaign.id,
            "caseId": campaign.case_id,
            "reportId": campaign.report_id,
            "slug": campaign.slug,
            "status": campaign.status,
            "revision": campaign.revision,
            "content": campaign.content,
            "consentConfig": campaign.consent_config,
            "analyticsConfig": campaign.analytics_config,
            "publishedAt": campaign.published_at.isoformat() if campaign.published_at else None,
            "shareStatus": campaign.share_status,
            "shareUrl": campaign.share_url,
            "sharedAt": campaign.shared_at.isoformat() if campaign.shared_at else None,
            "revokedAt": campaign.revoked_at.isoformat() if campaign.revoked_at else None,
            "closedAt": campaign.closed_at.isoformat() if campaign.closed_at else None,
            "expiresAt": campaign.expires_at.isoformat() if campaign.expires_at else None,
            "updatedAt": campaign.updated_at.isoformat(),
        }

    def public_campaign_projection(self, campaign: ValidationCampaign) -> dict[str, Any]:
        content = campaign.content
        return {
            "slug": campaign.slug,
            "revision": campaign.revision,
            "problemStatement": content["problemStatement"],
            "proposedOutcome": content["proposedOutcome"],
            "qualificationQuestion": content["qualificationQuestion"],
            "responseOptions": content["responseOptions"],
            "allowFeedback": bool(campaign.consent_config.get("allowFeedback", False)),
            "allowEmail": bool(campaign.consent_config.get("allowEmail", False)),
            "allowExplicitCountry": bool(
                campaign.analytics_config.get("allowExplicitCountry", False)
            ),
            "privacyUrl": content["privacyUrl"],
        }

    def showcase_projection(self, entry: ShowcaseEntry) -> dict[str, Any]:
        return {
            "id": entry.id,
            "reportId": entry.report_id,
            "slug": entry.slug,
            "content": entry.content,
            "moderationStatus": entry.moderation_status,
            "publicationStatus": entry.publication_status,
            "rejectionReason": entry.rejection_reason,
            "publishedAt": entry.published_at.isoformat() if entry.published_at else None,
            "updatedAt": entry.updated_at.isoformat(),
        }

    def public_showcase_projection(self, entry: ShowcaseEntry) -> dict[str, Any]:
        return {
            "slug": entry.slug,
            "content": entry.content,
            "publishedAt": entry.published_at.isoformat() if entry.published_at else None,
        }

    def export_projection(self, job: ExportJob) -> dict[str, Any]:
        return {
            "id": job.id,
            "reportId": job.report_id,
            "format": job.format,
            "status": job.status,
            "expiresAt": job.expires_at.isoformat() if job.expires_at else None,
            "errorCode": job.error_code,
            "createdAt": job.created_at.isoformat(),
            "updatedAt": job.updated_at.isoformat(),
        }
