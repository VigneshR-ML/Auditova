"""End-to-end intelligence pipeline: ingestion → evidence → courtroom → audit.

This module is the integration layer. It owns the ordering of stages and the
report shape, but delegates every judgement to a specialised module:

    corpus      normalises and policy-checks governed source records
    clusters    groups evidence into pains
    competitors maps commercial entities and stated pricing
    market      sizes each cluster from evidence-linked inputs only
    courtroom v2  argues and deliberates over a bounded evidence packet
    citation_audit  proves every claim traces to in-packet evidence
    verdicts    turns measurements into gates, a verdict, and an activation call

The pipeline itself holds no database dependency: it returns plain data so the
worker, the API, and tests can all drive it.
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from .citation_audit import CitationAuditResult, audit_citations_v2
from .clusters import ClusterConfig, ClusterResult, cluster_evidence
from .competitors import CompetitorConfig, CompetitorMapping, map_competitors
from .corpus import CanonicalEvidence, CorpusIngestor, CorpusPolicy, IngestResult
from .cost import CostLedger
from .courtroom.v2 import (
    MAX_EVIDENCE_EXCERPT_CHARS,
    CourtroomV2,
    CourtroomV2Result,
    EvidencePacketBuilder,
)
from .logging_utils import get_logger
from .market import MarketSizing, size_market
from .observability import metrics, tracer
from .reproducibility import PolicySnapshot, RunManifest
from .sources.types import RawItem
from .verdicts import GateOutcome, VerdictResult, decide_verdict, summarise_gates

log = get_logger(__name__)

MAX_PACKET_EVIDENCE = 12


@dataclass
class ScopeOutcome:
    """Everything produced for one pain cluster."""

    cluster_key: str
    label: str
    cluster: Any
    packet: Any
    courtroom: CourtroomV2Result | None = None
    sizing: MarketSizing | None = None
    verdict: VerdictResult | None = None
    scope_report: dict[str, Any] = field(default_factory=dict)

    @property
    def evidence_ids(self) -> tuple[str, ...]:
        return tuple(record.item_key for record in self.cluster_evidence)

    @property
    def cluster_evidence(self) -> list[CanonicalEvidence]:
        return list(self.scope_report.get("_evidence_records", []))

    def as_dict(self) -> dict[str, Any]:
        return {
            "cluster_key": self.cluster_key,
            "label": self.label,
            "verdict": self.verdict.verdict if self.verdict else None,
            "activation": self.verdict.activation if self.verdict else None,
            "score": self.verdict.score if self.verdict else None,
            "gates": [gate.as_dict() for gate in (self.verdict.gates if self.verdict else [])],
            "evidence_ids": list(self.evidence_ids),
            "sizing": self.sizing.as_dict() if self.sizing else None,
        }


@dataclass
class IntelligenceOutcome:
    """The full result of one intelligence run."""

    case_id: str
    run_id: str
    ingest: IngestResult
    clusters: ClusterResult
    competitors: CompetitorMapping
    sizings: list[MarketSizing]
    scopes: list[ScopeOutcome]
    audit: CitationAuditResult
    verdicts: list[VerdictResult]
    report: dict[str, Any]
    cost_ledger: CostLedger
    manifest: RunManifest

    @property
    def evidence(self) -> list[CanonicalEvidence]:
        return self.ingest.accepted

    @property
    def audit_passed(self) -> bool:
        return not self.audit.failures

    def unsourced_market_figures(self) -> int:
        return sum(
            1 for failure in self.audit.failures if failure.code == "unsourced_market_figure"
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "case_id": self.case_id,
            "run_id": self.run_id,
            "ingest": self.ingest.as_dict(),
            "clustering": self.clusters.as_dict(),
            "competitors": self.competitors.as_dict(),
            "sizings": [sizing.as_dict() for sizing in self.sizings],
            "verdicts": [verdict.as_dict() for verdict in self.verdicts],
            "gates": summarise_gates(self.verdicts),
            "audit": {
                "coverage_bps": self.audit.coverage_bps,
                "claim_count": self.audit.claim_count,
                "supported_claim_count": self.audit.supported_claim_count,
                "evidence_count": self.audit.evidence_count,
                "failures": [failure.as_dict() for failure in self.audit.failures],
                "passed": self.audit_passed,
            },
            "manifest": self.manifest.as_dict(),
            "cost": {
                "total_usd": float(self.cost_ledger.total()),
                "breakdown": self.cost_ledger.breakdown(),
            },
            "scopes": [scope.as_dict() for scope in self.scopes],
        }


def _evidence_id(record: CanonicalEvidence) -> str:
    """Corpus item keys are already stable and source-qualified evidence IDs."""
    return record.item_key


def evidence_catalog(records: Sequence[CanonicalEvidence]) -> dict[str, dict[str, Any]]:
    """Build the `canonical_evidence` catalog consumed by the citation audit."""
    catalog: dict[str, dict[str, Any]] = {}
    for record in records:
        catalog[_evidence_id(record)] = {
            "evidence_id": _evidence_id(record),
            "source": record.source,
            "canonical_url": record.canonical_url,
            "title": record.title,
            "excerpt": record.excerpt[:MAX_EVIDENCE_EXCERPT_CHARS],
            "quality": record.quality,
            "independence_key": record.independence_key,
            "policy_valid": True,
            "stance": "neutral",
            "attributes": {
                "kind": record.kind,
                "language": record.language,
                "published_at": record.published_at.isoformat() if record.published_at else None,
                "attribution_notice": record.attribution_notice,
                "license": record.license,
                "authors": list(record.authors),
            },
        }
    return catalog


def _packet_input(record: CanonicalEvidence) -> dict[str, Any]:
    return {
        "evidence_id": _evidence_id(record),
        "source": record.source,
        "canonical_url": record.canonical_url,
        "title": record.title,
        "excerpt": record.excerpt[:MAX_EVIDENCE_EXCERPT_CHARS],
        "quality": record.quality,
        "independence_key": record.independence_key,
    }


def _competitor_scope_entries(
    competitor: Any,
    *,
    verified: bool,
) -> list[dict[str, Any]]:
    """Competitor rows for the audit: priced rows must cite in-packet evidence."""
    pricing = competitor.pricing or {}
    if not competitor.price_known:
        return [
            {
                "name": competitor.name,
                "domain": competitor.domain,
                "category": competitor.category,
                "mentions": competitor.mentions,
                "price_unknown": True,
                "price_reason": pricing.get("reason", "no explicit price in evidence"),
                "evidence_ids": list(competitor.evidence_keys),
            }
        ]
    entry: dict[str, Any] = {
        "name": competitor.name,
        "domain": competitor.domain,
        "category": competitor.category,
        "mentions": competitor.mentions,
        "price": pricing.get("amount"),
        "price_currency": pricing.get("currency"),
        "price_interval": pricing.get("interval"),
        "price_verified": bool(verified and pricing.get("anchor_evidence_key")),
        "evidence_ids": list(competitor.evidence_keys),
    }
    if entry["price_verified"]:
        entry["price_evidence_id"] = pricing.get("anchor_evidence_key")
    return [entry]


def _market_scope_figures(sizing: MarketSizing | None, in_packet: set[str]) -> list[dict[str, Any]]:
    """Market rows for the audit, splitting known figures from explicit unknowns."""
    if sizing is None:
        return []
    figures: list[dict[str, Any]] = []
    for metric in sizing.metrics:
        if not metric.known or metric.value is None:
            figures.append(
                {
                    "metric_code": metric.code,
                    "unknown": True,
                    "reason": metric.reason or "input unavailable in this run",
                    "unit": metric.unit,
                }
            )
            continue
        cited = next((key for key in metric.evidence_keys if key in in_packet), "")
        if not cited:
            figures.append(
                {
                    "metric_code": metric.code,
                    "unknown": True,
                    "reason": "value has no citation inside this cluster's evidence packet",
                    "unit": metric.unit,
                }
            )
            continue
        figures.append(
            {
                "metric_code": metric.code,
                "value": metric.value,
                "unit": metric.unit,
                "unknown": False,
                "evidence_id": cited,
                "confidence": round(metric.confidence, 4),
                "basis": metric.basis,
                "formula": metric.formula,
            }
        )
    return figures


class IntelligencePipeline:
    """Runs every intelligence stage and produces an auditable report."""

    def __init__(
        self,
        *,
        corpus_policy: CorpusPolicy | None = None,
        cluster_config: ClusterConfig | None = None,
        competitor_config: CompetitorConfig | None = None,
        courtroom: CourtroomV2 | None = None,
        ledger: CostLedger | None = None,
        policy: PolicySnapshot | None = None,
        source_policies: Mapping[str, Any] | None = None,
    ) -> None:
        self.ingestor = CorpusIngestor(corpus_policy)
        self.cluster_config = cluster_config or ClusterConfig()
        self.competitor_config = competitor_config or CompetitorConfig()
        self.courtroom = courtroom or CourtroomV2()
        self.ledger = ledger or CostLedger()
        self.policy = policy or PolicySnapshot(policy_version="intelligence-v1")
        self.source_policies = dict(source_policies or {})
        self._builder = EvidencePacketBuilder()

    async def run(
        self,
        items: Sequence[RawItem],
        *,
        case_id: str,
        run_id: str,
        context: Mapping[str, Any] | None = None,
    ) -> IntelligenceOutcome:
        """Execute the pipeline for one research run."""
        manifest = RunManifest(case_id=case_id, run_id=run_id, policy=self.policy)
        tracer.new_trace()

        with tracer.span("intelligence.run", case_id=case_id, run_id=run_id) as span:
            ingest = await asyncio.to_thread(self.ingestor.ingest, items)
            if ingest.snapshot is not None:
                manifest.record(ingest.snapshot)
            metrics.gauge("corpus_accepted", len(ingest.accepted))
            metrics.gauge("corpus_rejected", ingest.rejected_count)

            records = ingest.accepted
            if records:
                self._price_sources(items)

            clustering = await asyncio.to_thread(
                cluster_evidence,
                records,
                config=self.cluster_config,
                policy=self.policy,
                seed_parts=[run_id],
            )
            if clustering.snapshot is not None:
                manifest.record(clustering.snapshot)
            metrics.gauge("pain_cluster_count", len(clustering.clusters))

            competitors = await asyncio.to_thread(
                map_competitors,
                records,
                config=self.competitor_config,
                policy=self.policy,
            )
            if competitors.snapshot is not None:
                manifest.record(competitors.snapshot)

            scopes: list[ScopeOutcome] = []
            for cluster in clustering.clusters:
                scopes.append(
                    await self._build_scope(
                        cluster,
                        records,
                        competitors,
                        context=context,
                    )
                )

            sizings = [scope.sizing for scope in scopes if scope.sizing is not None]
            for sizing in sizings:
                if sizing.snapshot is not None:
                    manifest.record(sizing.snapshot)
            for scope in scopes:
                if scope.verdict is not None and scope.verdict.snapshot is not None:
                    manifest.record(scope.verdict.snapshot)

            report = self._assemble_report(
                records=records,
                scopes=scopes,
                competitors=competitors,
                manifest=manifest,
                ingest=ingest,
                clustering=clustering,
            )
            audit = await asyncio.to_thread(audit_citations_v2, report)

            # Verdicts depend on the audit outcome, so they run after it.
            unsourced = sum(
                1 for failure in audit.failures if failure.code == "unsourced_market_figure"
            )
            self._finalise_verdicts(scopes, competitors, unsourced)
            for scope in scopes:
                if scope.verdict is not None and scope.verdict.snapshot is not None:
                    manifest.record(scope.verdict.snapshot)
            report = self._refresh_verdicts(report, scopes)

            span.attributes.update(
                {
                    "evidence": len(records),
                    "clusters": len(scopes),
                    "audit_passed": not audit.failures,
                    "coverage_bps": audit.coverage_bps,
                    "manifest_id": manifest.manifest_id,
                    "cost_usd": float(self.ledger.total()),
                }
            )

        return IntelligenceOutcome(
            case_id=case_id,
            run_id=run_id,
            ingest=ingest,
            clusters=clustering,
            competitors=competitors,
            sizings=sizings,
            scopes=scopes,
            audit=audit,
            verdicts=[scope.verdict for scope in scopes if scope.verdict is not None],
            report=report,
            cost_ledger=self.ledger,
            manifest=manifest,
        )

    def _price_sources(self, items: Sequence[RawItem]) -> None:
        """Price the governed source requests this run made."""
        counts: dict[str, int] = {}
        for item in items:
            counts[item.source] = counts.get(item.source, 0) + 1
        for provider, quantity in sorted(counts.items()):
            entry = self.ledger.price(provider, "request", quantity)
            if entry is None:
                metrics.increment("cost_unpriced_provider_total", provider=provider)

    async def _build_scope(
        self,
        cluster: Any,
        records: Sequence[CanonicalEvidence],
        competitors: CompetitorMapping,
        *,
        context: Mapping[str, Any] | None,
    ) -> ScopeOutcome:
        members = [record for record in records if record.item_key in set(cluster.member_keys)]
        packet_ids = [_evidence_id(record) for record in members[:MAX_PACKET_EVIDENCE]]
        scope = ScopeOutcome(
            cluster_key=cluster.cluster_key,
            label=cluster.label,
            cluster=cluster,
            packet=None,
        )
        scope.scope_report["_evidence_records"] = members

        packet = self._builder.build(
            packet_ids,
            [_packet_input(record) for record in members],
            source_policies=self.source_policies,
            metadata={"cluster_key": cluster.cluster_key, "label": cluster.label},
        )
        scope.packet = packet
        courtroom_result = await self.courtroom.run(
            packet,
            context={
                "niche": cluster.label,
                "pain_cluster": cluster.as_dict(),
                "cluster_key": cluster.cluster_key,
                **(dict(context) if context else {}),
            },
        )
        scope.courtroom = courtroom_result
        scope.sizing = size_market(
            cluster,
            records,
            competitors,
            policy=self.policy,
        )
        scope.scope_report = self._scope_report(scope, competitors, set(packet.evidence_ids))
        return scope

    def _scope_report(
        self,
        scope: ScopeOutcome,
        competitors: CompetitorMapping,
        in_packet: set[str],
    ) -> dict[str, Any]:
        records = scope.scope_report.get("_evidence_records", [])
        cluster = scope.cluster
        packet_payload = scope.packet.as_dict() if scope.packet else {"evidence_ids": []}
        relevant_domains = {record.domain for record in records if record.domain}
        scoped_competitors = [
            item
            for item in competitors.competitors
            if not relevant_domains
            or item.domain in relevant_domains
            or set(item.evidence_keys) & {record.item_key for record in records}
        ]
        competitor_entries: list[dict[str, Any]] = []
        for competitor in scoped_competitors:
            anchor = (competitor.pricing or {}).get("anchor_evidence_key")
            competitor_entries.extend(
                _competitor_scope_entries(competitor, verified=bool(anchor and anchor in in_packet))
            )
        return {
            "_evidence_records": records,
            "scope": {
                "cluster_key": scope.cluster_key,
                "label": scope.label,
                "signal": cluster.signal,
                "evidence_ids": [record.item_key for record in records],
                "evidence_packet": packet_payload,
                "prosecution": scope.courtroom.prosecution.as_dict() if scope.courtroom else {},
                "defense": scope.courtroom.defense.as_dict() if scope.courtroom else {},
                "jury": scope.courtroom.jury.as_dict() if scope.courtroom else {},
                "confidence": scope.courtroom.confidence.as_dict() if scope.courtroom else {},
                "competitors": competitor_entries,
                "market_stats": _market_scope_figures(scope.sizing, in_packet),
            },
        }

    def _assemble_report(
        self,
        *,
        records: Sequence[CanonicalEvidence],
        scopes: Sequence[ScopeOutcome],
        competitors: CompetitorMapping,
        manifest: RunManifest,
        ingest: IngestResult,
        clustering: ClusterResult,
    ) -> dict[str, Any]:
        return {
            "run_id": manifest.run_id,
            "case_id": manifest.case_id,
            "methodology_version": "auditova-intelligence-v1",
            "generated_at": datetime.now(UTC).isoformat(),
            "canonical_evidence": evidence_catalog(records),
            "source_policies": dict(self.source_policies),
            "top5": [scope.scope_report["scope"] for scope in scopes],
            "competitor_map": competitors.as_dict(),
            "ingest": ingest.as_dict(),
            "clustering": clustering.as_dict(),
            "reproducibility": manifest.as_dict(),
        }

    def _finalise_verdicts(
        self,
        scopes: Sequence[ScopeOutcome],
        competitors: CompetitorMapping,
        unsourced_market_figures: int,
    ) -> None:
        for scope in scopes:
            scope.verdict = decide_verdict(
                scope.cluster,
                competitors,
                scope.sizing,
                unsourced_claim_count=unsourced_market_figures,
                policy=self.policy,
            )

    def _refresh_verdicts(
        self, report: dict[str, Any], scopes: Sequence[ScopeOutcome]
    ) -> dict[str, Any]:
        for scope_payload, scope in zip(report.get("top5", []), scopes, strict=False):
            if scope.verdict is None:
                continue
            scope_payload["verdict"] = scope.verdict.verdict
            scope_payload["activation"] = scope.verdict.activation
            scope_payload["score"] = scope.verdict.score
            scope_payload["activation_gates"] = [gate.as_dict() for gate in scope.verdict.gates]
        report["gates"] = summarise_gates(
            [scope.verdict for scope in scopes if scope.verdict is not None]
        )
        return report


async def run_intelligence(
    items: Sequence[RawItem],
    *,
    case_id: str,
    run_id: str,
    **kwargs: Any,
) -> IntelligenceOutcome:
    """Convenience entry point for callers that do not need a custom pipeline."""
    pipeline = IntelligencePipeline(**kwargs)
    return await pipeline.run(items, case_id=case_id, run_id=run_id)


def gate_status_counts(scopes: Sequence[ScopeOutcome]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for scope in scopes:
        for gate in scope.verdict.gates if scope.verdict else []:
            counts[gate.status] = counts.get(gate.status, 0) + 1
    return counts


def failing_required_gates(scope: ScopeOutcome) -> list[GateOutcome]:
    return [
        gate for gate in (scope.verdict.gates if scope.verdict else []) if gate.blocks_activation
    ]
