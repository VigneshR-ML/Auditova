from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.dialects.postgresql import UUID as PostgreSQLUUID
from sqlalchemy.engine.interfaces import Dialect
from sqlalchemy.ext.asyncio import AsyncAttrs
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.types import TypeDecorator, TypeEngine, UserDefinedType

UUID_STRING = String(36).with_variant(PostgreSQLUUID(as_uuid=False), "postgresql")
EMBEDDING_DIMENSIONS = 1536


class PostgreSQLVector(UserDefinedType):
    cache_ok = True

    def __init__(self, dimensions: int):
        self.dimensions = dimensions

    def get_col_spec(self, **_kwargs: Any) -> str:
        return f"vector({self.dimensions})"


class EmbeddingVector(TypeDecorator):
    """Store embedding lists as pgvector in PostgreSQL and JSON in local SQLite."""

    impl = JSON
    cache_ok = True

    def __init__(self, dimensions: int = EMBEDDING_DIMENSIONS):
        super().__init__()
        self.dimensions = dimensions

    def load_dialect_impl(self, dialect: Dialect) -> TypeEngine[Any]:
        if dialect.name == "postgresql":
            return dialect.type_descriptor(PostgreSQLVector(self.dimensions))
        return dialect.type_descriptor(JSON())

    def process_bind_param(
        self, value: list[float] | None, dialect: Dialect
    ) -> list[float] | str | None:
        if value is None:
            return None
        if len(value) != self.dimensions:
            raise ValueError(f"Expected an embedding with {self.dimensions} dimensions.")
        normalized = [float(item) for item in value]
        if dialect.name == "postgresql":
            return "[" + ",".join(str(item) for item in normalized) + "]"
        return normalized

    def process_result_value(
        self, value: list[float] | str | None, _dialect: Dialect
    ) -> list[float] | None:
        if value is None:
            return None
        if isinstance(value, str):
            return [float(item) for item in value.strip("[]").split(",") if item]
        return [float(item) for item in value]


def utcnow() -> datetime:
    return datetime.now(UTC)


class Base(AsyncAttrs, DeclarativeBase):
    pass


class Profile(Base):
    __tablename__ = "profiles"

    user_id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    display_name: Mapped[str | None] = mapped_column(String(120))
    timezone: Mapped[str] = mapped_column(String(64), default="UTC")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class Subscription(Base):
    __tablename__ = "subscriptions"

    user_id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    provider: Mapped[str] = mapped_column(String(32), default="paddle")
    provider_customer_id: Mapped[str | None] = mapped_column(String(128), unique=True)
    provider_subscription_id: Mapped[str | None] = mapped_column(String(128), unique=True)
    plan_code: Mapped[str] = mapped_column(String(16), default="free")
    status: Mapped[str] = mapped_column(String(32), default="free")
    current_period_start: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    current_period_end: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancel_at_period_end: Mapped[bool] = mapped_column(Boolean, default=False)
    last_event_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class BillingEvent(Base):
    __tablename__ = "billing_events"

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    provider_event_id: Mapped[str] = mapped_column(String(128), unique=True, index=True)
    event_type: Mapped[str] = mapped_column(String(128))
    body_sha256: Mapped[str] = mapped_column(String(64))
    signature_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(String(64))
    replay_count: Mapped[int] = mapped_column(Integer, default=0)


class QuotaPeriod(Base):
    __tablename__ = "quota_periods"
    __table_args__ = (UniqueConstraint("user_id", "period_start", "quota_type"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    user_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    quota_type: Mapped[str] = mapped_column(String(32), default="fresh_report")
    plan_code: Mapped[str] = mapped_column(String(16))
    period_start: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    period_end: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    allowance: Mapped[int] = mapped_column(Integer)
    reserved: Mapped[int] = mapped_column(Integer, default=0)
    consumed: Mapped[int] = mapped_column(Integer, default=0)
    released: Mapped[int] = mapped_column(Integer, default=0)
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class QuotaEntry(Base):
    __tablename__ = "quota_entries"
    __table_args__ = (UniqueConstraint("user_id", "idempotency_key"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    user_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    quota_period_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("quota_periods.id"), index=True
    )
    run_id: Mapped[str | None] = mapped_column(UUID_STRING, index=True)
    action: Mapped[str] = mapped_column(String(16))
    amount: Mapped[int] = mapped_column(Integer, default=1)
    reason: Mapped[str] = mapped_column(String(160))
    idempotency_key: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class IdempotencyRecord(Base):
    __tablename__ = "idempotency_records"
    __table_args__ = (UniqueConstraint("owner_id", "endpoint", "key"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    endpoint: Mapped[str] = mapped_column(String(96))
    key: Mapped[str] = mapped_column(String(128))
    request_hash: Mapped[str] = mapped_column(String(64))
    status_code: Mapped[int] = mapped_column(Integer)
    response: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class Case(Base):
    __tablename__ = "cases"

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    title: Mapped[str] = mapped_column(String(180))
    case_input: Mapped[dict[str, Any]] = mapped_column(JSON)
    normalized_input: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    cache_mode: Mapped[str] = mapped_column(String(16), default="allow")
    latest_report_id: Mapped[str | None] = mapped_column(UUID_STRING, index=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, index=True
    )


class ResearchRun(Base):
    __tablename__ = "research_runs"

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    run_kind: Mapped[str] = mapped_column(String(16), default="initial")
    parent_run_id: Mapped[str | None] = mapped_column(UUID_STRING)
    status: Mapped[str] = mapped_column(String(24), default="queued", index=True)
    coverage_status: Mapped[str] = mapped_column(String(24), default="pending")
    depth: Mapped[str] = mapped_column(String(16))
    source_plan: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    attempt: Mapped[int] = mapped_column(Integer, default=1)
    reservation_entry_id: Mapped[str | None] = mapped_column(UUID_STRING)
    artifact_id: Mapped[str | None] = mapped_column(UUID_STRING, index=True)
    worker_release: Mapped[str | None] = mapped_column(String(128))
    lease_token: Mapped[str | None] = mapped_column(UUID_STRING)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancellation_requested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(String(64))
    error_detail: Mapped[str | None] = mapped_column(String(500))
    # Epistemic loop: gate thresholds pre-registered for this run (nullable so
    # older rows stay valid; populated at publish time).
    threshold_snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSON, default=None)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class RunStage(Base):
    __tablename__ = "run_stages"
    __table_args__ = (UniqueConstraint("run_id", "sequence"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    run_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("research_runs.id"), index=True)
    sequence: Mapped[int] = mapped_column(Integer)
    stage_code: Mapped[str] = mapped_column(String(32))
    status: Mapped[str] = mapped_column(String(24))
    public_message: Mapped[str] = mapped_column(String(300))
    coverage: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    cost: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error_code: Mapped[str | None] = mapped_column(String(64))
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class DispatchAttempt(Base):
    __tablename__ = "dispatch_attempts"
    __table_args__ = (UniqueConstraint("run_id", "attempt"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    run_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("research_runs.id"), index=True)
    attempt: Mapped[int] = mapped_column(Integer)
    nonce_hash: Mapped[str] = mapped_column(String(64), unique=True)
    request_hash: Mapped[str] = mapped_column(String(64))
    target_release: Mapped[str] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(String(24), default="created")
    response_code: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class SourcePolicy(Base):
    __tablename__ = "source_policies"

    source: Mapped[str] = mapped_column(String(64), primary_key=True)
    policy_version: Mapped[str] = mapped_column(String(32))
    access_class: Mapped[str] = mapped_column(String(32))
    commercial_status: Mapped[str] = mapped_column(String(32))
    production_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    allowed_environments: Mapped[list[str]] = mapped_column(JSON, default=list)
    credential_ref: Mapped[str | None] = mapped_column(String(128))
    attribution_rule: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    storage_rule: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    rate_rule: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    contract_ref: Mapped[str | None] = mapped_column(String(128))
    reviewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    review_due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ReportArtifact(Base):
    __tablename__ = "report_artifacts"
    __table_args__ = (UniqueConstraint("case_id", "version"), UniqueConstraint("run_id"))

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    run_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("research_runs.id"))
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    public_fingerprint: Mapped[str | None] = mapped_column(String(64), index=True)
    compatibility_key: Mapped[str | None] = mapped_column(String(64), index=True)
    version: Mapped[int] = mapped_column(Integer)
    report: Mapped[dict[str, Any]] = mapped_column(JSON)
    summary: Mapped[dict[str, Any]] = mapped_column(JSON)
    methodology_version: Mapped[str] = mapped_column(String(32))
    source_manifest: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    model_manifest: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    fresh_until: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    citation_audit_bps: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    invalidated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ValidationCampaign(Base):
    __tablename__ = "validation_campaigns"

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    report_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("report_artifacts.id"), index=True
    )
    slug: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    status: Mapped[str] = mapped_column(String(16), default="draft")
    revision: Mapped[int] = mapped_column(Integer, default=1)
    content: Mapped[dict[str, Any]] = mapped_column(JSON)
    consent_config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    analytics_config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    share_status: Mapped[str] = mapped_column(String(16), default="unshared")
    share_url: Mapped[str | None] = mapped_column(Text)
    shared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class ValidationResponse(Base):
    __tablename__ = "validation_responses"
    __table_args__ = (UniqueConstraint("campaign_id", "idempotency_key"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    campaign_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("validation_campaigns.id"), index=True
    )
    response_value: Mapped[str] = mapped_column(String(100))
    feedback: Mapped[str | None] = mapped_column(Text)
    email_ciphertext: Mapped[str | None] = mapped_column(Text)
    email_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    explicit_country: Mapped[str | None] = mapped_column(String(2))
    contact_consent: Mapped[bool] = mapped_column(Boolean, default=False)
    consent_policy_version: Mapped[str] = mapped_column(String(32))
    abuse_hash: Mapped[str] = mapped_column(String(64), index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ConsentEvent(Base):
    __tablename__ = "consent_events"

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    response_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("validation_responses.id"), index=True
    )
    campaign_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("validation_campaigns.id"), index=True
    )
    event: Mapped[str] = mapped_column(String(32))
    policy_version: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ShowcaseEntry(Base):
    __tablename__ = "showcase_entries"

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    report_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("report_artifacts.id"), unique=True
    )
    slug: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    content: Mapped[dict[str, Any]] = mapped_column(JSON)
    moderation_status: Mapped[str] = mapped_column(String(16), default="draft")
    publication_status: Mapped[str] = mapped_column(String(16), default="draft")
    rejection_reason: Mapped[str | None] = mapped_column(String(500))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class ExportJob(Base):
    __tablename__ = "export_jobs"
    __table_args__ = (UniqueConstraint("report_id", "format", "schema_version"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    report_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("report_artifacts.id"), index=True
    )
    format: Mapped[str] = mapped_column(String(8))
    schema_version: Mapped[str] = mapped_column(String(16), default="1")
    status: Mapped[str] = mapped_column(String(16), default="queued")
    attempt: Mapped[int] = mapped_column(Integer, default=0)
    lease_token: Mapped[str | None] = mapped_column(UUID_STRING)
    heartbeat_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    storage_path: Mapped[str | None] = mapped_column(String(256))
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class WaitlistEntry(Base):
    __tablename__ = "waitlist_entries"
    __table_args__ = (UniqueConstraint("email_hash", name="waitlist_entries_email_hash_key"),)

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    email_ciphertext: Mapped[str] = mapped_column(Text)
    email_hash: Mapped[str] = mapped_column(String(64))
    use_case: Mapped[str] = mapped_column(Text)
    consent: Mapped[bool] = mapped_column(Boolean)
    source: Mapped[str] = mapped_column(String(64))
    request_hash: Mapped[str] = mapped_column(String(64))
    abuse_hash: Mapped[str] = mapped_column(String(64), index=True)
    idempotency_key: Mapped[str] = mapped_column(String(128), unique=True)
    policy_version: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class SourceRegistry(Base):
    __tablename__ = "source_registry"
    __table_args__ = (Index("source_registry_active_idx", "is_active"),)

    source: Mapped[str] = mapped_column(String(64), primary_key=True)
    display_name: Mapped[str] = mapped_column(String(128))
    source_type: Mapped[str] = mapped_column(String(32), default="research")
    homepage_url: Mapped[str | None] = mapped_column(Text)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class EvidenceCorpus(Base):
    __tablename__ = "evidence_corpus"
    __table_args__ = (
        UniqueConstraint("source", "external_id", name="evidence_corpus_source_external_id_key"),
        Index("evidence_corpus_source_published_idx", "source", "published_at"),
        Index("evidence_corpus_content_hash_idx", "content_hash"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    source: Mapped[str] = mapped_column(
        String(64), ForeignKey("source_registry.source"), index=True
    )
    external_id: Mapped[str] = mapped_column(String(256))
    canonical_url: Mapped[str] = mapped_column(Text)
    content_hash: Mapped[str] = mapped_column(String(64))
    title: Mapped[str | None] = mapped_column(String(500))
    excerpt: Mapped[str | None] = mapped_column(Text)
    content_text: Mapped[str | None] = mapped_column(Text)
    language: Mapped[str | None] = mapped_column(String(16))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    collected_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    embedding_model: Mapped[str | None] = mapped_column(String(128))
    embedding: Mapped[list[float] | None] = mapped_column(EmbeddingVector())
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ResearchEvidenceCache(Base):
    __tablename__ = "research_evidence_cache"
    __table_args__ = (
        UniqueConstraint("query_key", name="research_evidence_cache_query_key"),
        Index("research_evidence_cache_expires_idx", "expires_at"),
        Index("research_evidence_cache_used_idx", "last_used_at", "created_at"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    query_key: Mapped[str] = mapped_column(String(64), index=True)
    normalized_query: Mapped[str] = mapped_column(Text)
    source_kind: Mapped[str] = mapped_column(String(32), default="scholarly")
    sources: Mapped[list[str]] = mapped_column(JSON, default=list)
    policy_signature: Mapped[str] = mapped_column(String(64))
    methodology_version: Mapped[str] = mapped_column(String(32))
    shareable: Mapped[bool] = mapped_column(Boolean, default=True)
    source_documents: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    document_count: Mapped[int] = mapped_column(Integer, default=0)
    payload_bytes: Mapped[int] = mapped_column(Integer, default=0)
    hit_count: Mapped[int] = mapped_column(Integer, default=0)
    case_compatibility_key: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class PainCluster(Base):
    __tablename__ = "pain_clusters"
    __table_args__ = (
        UniqueConstraint("research_run_id", "cluster_key", name="pain_clusters_run_key"),
        Index("pain_clusters_owner_updated_idx", "owner_id", "updated_at"),
        Index("pain_clusters_case_status_idx", "case_id", "status"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    research_run_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("research_runs.id"), index=True
    )
    anchor_evidence_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("evidence_corpus.id"), index=True
    )
    cluster_key: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(300))
    summary: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(24), default="identified")
    signal: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    embedding_model: Mapped[str | None] = mapped_column(String(128))
    embedding: Mapped[list[float] | None] = mapped_column(EmbeddingVector())
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class Competitor(Base):
    __tablename__ = "competitors"
    __table_args__ = (
        UniqueConstraint("research_run_id", "canonical_domain", name="competitors_run_domain_key"),
        Index("competitors_owner_updated_idx", "owner_id", "updated_at"),
        Index("competitors_case_category_idx", "case_id", "category"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    research_run_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("research_runs.id"), index=True
    )
    name: Mapped[str] = mapped_column(String(256))
    canonical_domain: Mapped[str] = mapped_column(String(253))
    homepage_url: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str | None] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(String(24), default="identified")
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class CompetitorSnapshot(Base):
    __tablename__ = "competitor_snapshots"
    __table_args__ = (
        UniqueConstraint(
            "competitor_id", "content_hash", name="competitor_snapshots_competitor_hash_key"
        ),
        Index("competitor_snapshots_competitor_observed_idx", "competitor_id", "observed_at"),
        Index("competitor_snapshots_evidence_idx", "evidence_id"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    competitor_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("competitors.id"), index=True
    )
    evidence_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("evidence_corpus.id"), index=True
    )
    source: Mapped[str | None] = mapped_column(String(64), ForeignKey("source_registry.source"))
    content_hash: Mapped[str] = mapped_column(String(64))
    observed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    price_amount: Mapped[Decimal | None] = mapped_column(Numeric(20, 4))
    price_currency: Mapped[str | None] = mapped_column(String(3))
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class MarketStat(Base):
    __tablename__ = "market_stats"
    __table_args__ = (
        Index("market_stats_owner_metric_recorded_idx", "owner_id", "metric_code", "recorded_at"),
        Index("market_stats_cluster_idx", "pain_cluster_id"),
        Index("market_stats_evidence_idx", "evidence_id"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    research_run_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("research_runs.id"), index=True
    )
    pain_cluster_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("pain_clusters.id"), index=True
    )
    evidence_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("evidence_corpus.id"), index=True
    )
    metric_code: Mapped[str] = mapped_column(String(128))
    value: Mapped[Decimal] = mapped_column(Numeric(20, 4))
    unit: Mapped[str] = mapped_column(String(64))
    geography: Mapped[str | None] = mapped_column(String(64))
    period_start: Mapped[date | None] = mapped_column(Date)
    period_end: Mapped[date | None] = mapped_column(Date)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class VerdictRun(Base):
    __tablename__ = "verdict_runs"
    __table_args__ = (
        Index("verdict_runs_owner_created_idx", "owner_id", "created_at"),
        Index("verdict_runs_cluster_status_idx", "pain_cluster_id", "status"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    research_run_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("research_runs.id"), index=True
    )
    pain_cluster_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("pain_clusters.id"), index=True
    )
    status: Mapped[str] = mapped_column(String(24), default="queued")
    methodology_version: Mapped[str] = mapped_column(String(32))
    evaluator: Mapped[str | None] = mapped_column(String(128))
    input_manifest: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    verdict: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    score: Mapped[float | None] = mapped_column(Float)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_code: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ActivationGate(Base):
    __tablename__ = "activation_gates"
    __table_args__ = (
        UniqueConstraint("verdict_run_id", "gate_code", name="activation_gates_verdict_gate_key"),
        Index("activation_gates_owner_status_idx", "owner_id", "status"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    verdict_run_id: Mapped[str] = mapped_column(
        UUID_STRING, ForeignKey("verdict_runs.id"), index=True
    )
    gate_code: Mapped[str] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(String(24), default="pending")
    required: Mapped[bool] = mapped_column(Boolean, default=True)
    threshold: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    observed: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    rationale: Mapped[str | None] = mapped_column(Text)
    evaluated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow
    )


class CostLedgerEntry(Base):
    __tablename__ = "cost_ledger"
    __table_args__ = (
        Index("cost_ledger_run_occurred_idx", "research_run_id", "occurred_at"),
        Index("cost_ledger_owner_occurred_idx", "owner_id", "occurred_at"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str | None] = mapped_column(UUID_STRING, index=True)
    research_run_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("research_runs.id"), index=True
    )
    verdict_run_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("verdict_runs.id"), index=True
    )
    provider: Mapped[str] = mapped_column(String(128))
    cost_type: Mapped[str] = mapped_column(String(64))
    usage_unit: Mapped[str | None] = mapped_column(String(64))
    quantity: Mapped[Decimal | None] = mapped_column(Numeric(20, 4))
    amount: Mapped[Decimal] = mapped_column(Numeric(20, 6))
    currency: Mapped[str] = mapped_column(String(3), default="USD")
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    attributes: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class EvalRun(Base):
    __tablename__ = "eval_runs"
    __table_args__ = (
        Index("eval_runs_suite_created_idx", "suite", "created_at"),
        Index("eval_runs_status_created_idx", "status", "created_at"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    suite: Mapped[str] = mapped_column(String(128))
    target: Mapped[str] = mapped_column(String(128))
    status: Mapped[str] = mapped_column(String(24), default="queued")
    evaluator_version: Mapped[str] = mapped_column(String(64))
    input_manifest: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    metrics: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error_detail: Mapped[str | None] = mapped_column(Text)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class ResearchSnapshot(Base):
    """Content-addressed provenance for one derived intelligence artefact.

    Snapshot ids are digests of the inputs that produced the artefact, so a
    rerun can be compared against the stored manifest instead of trusted.
    """

    __tablename__ = "research_snapshots"
    __table_args__ = (
        UniqueConstraint(
            "owner_id", "snapshot_kind", "snapshot_id", name="research_snapshots_owner_kind_key"
        ),
        Index("research_snapshots_case_created_idx", "case_id", "created_at"),
        Index("research_snapshots_run_kind_idx", "research_run_id", "snapshot_kind"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str] = mapped_column(UUID_STRING, index=True)
    case_id: Mapped[str] = mapped_column(UUID_STRING, ForeignKey("cases.id"), index=True)
    research_run_id: Mapped[str | None] = mapped_column(
        UUID_STRING, ForeignKey("research_runs.id"), index=True
    )
    snapshot_kind: Mapped[str] = mapped_column(String(32))
    snapshot_id: Mapped[str] = mapped_column(String(80))
    input_digest: Mapped[str] = mapped_column(String(64))
    methodology_version: Mapped[str] = mapped_column(String(64))
    seed: Mapped[int] = mapped_column(BigInteger, default=0)
    policy_signature: Mapped[str] = mapped_column(String(32), default="")
    item_count: Mapped[int] = mapped_column(Integer, default=0)
    manifest: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    policy_manifest: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    captured_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class AuditEvent(Base):
    """Durable mirror of the in-process hash-chained audit ledger."""

    __tablename__ = "audit_events"
    __table_args__ = (
        Index("audit_events_subject_recorded_idx", "subject_type", "subject_id", "recorded_at"),
        Index("audit_events_owner_recorded_idx", "owner_id", "recorded_at"),
    )

    id: Mapped[str] = mapped_column(UUID_STRING, primary_key=True)
    owner_id: Mapped[str | None] = mapped_column(UUID_STRING, index=True)
    actor_id: Mapped[str] = mapped_column(String(128))
    event_type: Mapped[str] = mapped_column(String(64), index=True)
    subject_type: Mapped[str] = mapped_column(String(64))
    subject_id: Mapped[str] = mapped_column(String(64), index=True)
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    chain_sequence: Mapped[int] = mapped_column(BigInteger, default=0)
    previous_hash: Mapped[str] = mapped_column(String(64), default="")
    entry_hash: Mapped[str] = mapped_column(String(64), index=True)
    recorded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
