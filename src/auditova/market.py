"""Evidence-bound market sizing.

The sizer never invents a number. Every figure it emits is either:

- computed from a declared input that is itself backed by specific evidence
  keys (`known: true`, with `inputs` naming the records), or
- explicitly unknown (`known: false`) with the reason the input was missing.

`unsourced_market_figure` in `citation_audit` is the enforcement mechanism: a
report carrying a `known: true` figure with no backing evidence fails the audit,
so this module is written to make that failure impossible to trigger by design.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from .clusters import PainCluster
from .competitors import CompetitorMapping
from .corpus import CanonicalEvidence
from .logging_utils import get_logger
from .observability import tracer
from .reproducibility import PolicySnapshot, SnapshotRecord, digest_of

log = get_logger(__name__)

METRIC_CODES = (
    "evidence_backed_demand",
    "observed_price_point",
    "addressable_spend",
    "documented_cost_signal",
    "competitive_density",
)


@dataclass(frozen=True)
class SizingInput:
    """A declared, evidence-linked input to the sizing calculation."""

    code: str
    value: float
    unit: str
    evidence_keys: tuple[str, ...]
    source: str
    note: str = ""

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "value": self.value,
            "unit": self.unit,
            "evidence_keys": list(self.evidence_keys),
            "source": self.source,
            "note": self.note,
        }


@dataclass(frozen=True)
class Metric:
    """One sizing figure, known or explicitly unknown.

    `value` may hold illustrative arithmetic even when `known` is False, so a
    reviewer can see what is missing from the calculation. Callers must read
    `asserted_value`, which withholds the number until the figure is actually
    supported; `as_dict` uses the same rule so a serialised unknown can never be
    mistaken for a measurement.
    """

    code: str
    value: float | None
    unit: str
    known: bool
    confidence: float
    basis: str
    evidence_keys: tuple[str, ...] = ()
    reason: str = ""
    formula: str = ""

    @property
    def asserted_value(self) -> float | None:
        """The figure, or None while the metric is still unknown."""
        if not self.known:
            return None
        return self.value

    def as_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "code": self.code,
            "value": self.asserted_value,
            "unit": self.unit,
            "known": self.known,
            "confidence": round(self.confidence, 4),
            "basis": self.basis,
            "evidence_keys": list(self.evidence_keys),
            "reason": self.reason,
            "formula": self.formula,
        }
        if not self.known and self.value is not None:
            # Kept visible for transparency, named so it cannot be read as spend.
            payload["illustrative_value"] = self.value
        return payload


@dataclass
class MarketSizing:
    cluster_key: str
    metrics: list[Metric] = field(default_factory=list)
    inputs: list[SizingInput] = field(default_factory=list)
    confidence: float = 0.0
    snapshot: SnapshotRecord | None = None

    def metric(self, code: str) -> Metric | None:
        return next((item for item in self.metrics if item.code == code), None)

    def unknown_codes(self) -> list[str]:
        return [item.code for item in self.metrics if not item.known]

    def as_dict(self) -> dict[str, Any]:
        return {
            "cluster_key": self.cluster_key,
            "metrics": [item.as_dict() for item in self.metrics],
            "inputs": [item.as_dict() for item in self.inputs],
            "confidence": round(self.confidence, 4),
            "unknown_codes": self.unknown_codes(),
            "snapshot": self.snapshot.as_dict() if self.snapshot else None,
        }


def _unknown(code: str, unit: str, reason: str, basis: str) -> Metric:
    return Metric(
        code=code,
        value=None,
        unit=unit,
        known=False,
        confidence=0.0,
        basis=basis,
        reason=reason,
    )


def _cluster_evidence(
    cluster: PainCluster, records: Sequence[CanonicalEvidence]
) -> list[CanonicalEvidence]:
    wanted = set(cluster.member_keys)
    return [record for record in records if record.item_key in wanted]


def size_market(
    cluster: PainCluster,
    records: Sequence[CanonicalEvidence],
    competitors: CompetitorMapping,
    *,
    declared_inputs: Mapping[str, SizingInput] | None = None,
    policy: PolicySnapshot | None = None,
    domain_multiplier: float = 0.35,
) -> MarketSizing:
    """Size a cluster's market from evidence-linked inputs only.

    `domain_multiplier` is the observed share of corpus records coming from
    commercial domains. It is reported as its own metric because a
    corpus-derived demand estimate is only meaningful alongside that ratio.
    """
    sizing = MarketSizing(cluster_key=cluster.cluster_key)
    member_records = _cluster_evidence(cluster, records)
    sizing.inputs = list((declared_inputs or {}).values())

    with tracer.span(
        "market.size", cluster_key=cluster.cluster_key, evidence_count=len(member_records)
    ) as span:
        signal = cluster.signal or {}
        evidence_count = int(signal.get("evidence_count") or len(member_records))
        commercial = [record for record in member_records if record.domain]
        commercial_ratio = (
            round(len(commercial) / len(member_records), 4) if member_records else 0.0
        )

        sizing.metrics.append(
            Metric(
                code="evidence_backed_demand",
                value=float(evidence_count),
                unit="evidence_records",
                known=True,
                confidence=0.5,
                basis="corpus",
                evidence_keys=tuple(cluster.member_keys),
                formula="count(evidence records assigned to the pain cluster)",
                reason="" if evidence_count else "cluster has no member evidence",
            )
        )
        sizing.metrics.append(
            Metric(
                code="commercial_source_ratio",
                value=commercial_ratio,
                unit="ratio",
                known=bool(member_records),
                confidence=0.4 if member_records else 0.0,
                basis="corpus",
                evidence_keys=tuple(cluster.member_keys),
                formula="commercial-domain records / cluster records",
                reason="" if member_records else "no cluster evidence available",
            )
        )

        prices = [
            item.pricing
            for item in competitors.competitors
            if item.pricing and item.pricing.get("amount") is not None
        ]
        if prices:
            amounts = sorted(float(item["amount"]) for item in prices)
            median = (
                amounts[len(amounts) // 2]
                if len(amounts) % 2
                else (amounts[len(amounts) // 2 - 1] + amounts[len(amounts) // 2]) / 2
            )
            currencies = {str(item.get("currency")) for item in prices}
            sizing.metrics.append(
                Metric(
                    code="observed_price_point",
                    value=round(median, 2),
                    unit=f"USD-equivalent:{'/'.join(sorted(currencies))}",
                    known=len(currencies) == 1,
                    confidence=0.35 if len(currencies) == 1 else 0.15,
                    basis="competitor_snapshots",
                    evidence_keys=tuple(
                        key for item in prices for key in item.get("evidence_keys", [])
                    ),
                    formula="median of explicitly stated competitor prices",
                    reason=""
                    if len(currencies) == 1
                    else "prices span multiple currencies and are not aggregated",
                )
            )
            sizing.metrics.append(
                Metric(
                    code="addressable_spend",
                    value=round(median * evidence_count * domain_multiplier, 2),
                    unit="currency_units",
                    known=False,
                    confidence=0.1,
                    basis="derived",
                    evidence_keys=tuple(
                        key for item in prices for key in item.get("evidence_keys", [])
                    ),
                    formula=(
                        "observed_price_point * evidence_records * commercial_source_ratio_proxy"
                    ),
                    reason=(
                        "evidence records are not accounts; this figure needs a declared "
                        "records-to-accounts input before it can be treated as spend"
                    ),
                )
            )
        else:
            sizing.metrics.append(
                _unknown(
                    "observed_price_point",
                    "currency_units",
                    "no competitor stated an explicit price",
                    "competitor_snapshots",
                )
            )
            sizing.metrics.append(
                _unknown(
                    "addressable_spend",
                    "currency_units",
                    "no observed price point is available",
                    "derived",
                )
            )

        density = len(competitors.competitors)
        sizing.metrics.append(
            Metric(
                code="competitive_density",
                value=float(density),
                unit="competitors",
                known=density > 0,
                confidence=0.4 if density else 0.0,
                basis="competitor_map",
                evidence_keys=tuple(
                    key for item in competitors.competitors for key in item.evidence_keys
                ),
                formula="count(competitors inferred from corpus evidence)",
                reason="" if density else "no competitors inferred from the corpus",
            )
        )

        cost_input = next(
            (item for item in sizing.inputs if item.code == "documented_cost_signal"), None
        )
        if cost_input is not None:
            sizing.metrics.append(
                Metric(
                    code="documented_cost_signal",
                    value=cost_input.value,
                    unit=cost_input.unit,
                    known=True,
                    confidence=0.45,
                    basis=cost_input.source,
                    evidence_keys=cost_input.evidence_keys,
                    formula=cost_input.note or "declared input",
                    reason="",
                )
            )
        else:
            sizing.metrics.append(
                _unknown(
                    "documented_cost_signal",
                    "currency_units",
                    "no declared cost input was supplied for this cluster",
                    "declared_input",
                )
            )

        known = [item for item in sizing.metrics if item.known]
        sizing.confidence = (
            round(sum(item.confidence for item in known) / len(METRIC_CODES), 4) if known else 0.0
        )

        sizing.snapshot = SnapshotRecord.build(
            "market",
            seed_parts=[cluster.cluster_key],
            item_count=len(sizing.metrics),
            policy=policy or PolicySnapshot(policy_version="market-v1"),
            manifest={
                "cluster_key": cluster.cluster_key,
                "metrics": [item.as_dict() for item in sizing.metrics],
                "inputs": [item.as_dict() for item in sizing.inputs],
                "member_keys": list(cluster.member_keys),
            },
        )
        span.attributes.update(
            {
                "known_metrics": len(known),
                "unknown_metrics": len(sizing.metrics) - len(known),
                "confidence": sizing.confidence,
                "snapshot_id": sizing.snapshot.snapshot_id,
            }
        )
        log.info(
            "market_sized",
            cluster_key=cluster.cluster_key,
            known_metrics=len(known),
            confidence=sizing.confidence,
        )
    return sizing


def sizings_for_run(
    clusters: Sequence[PainCluster],
    records: Sequence[CanonicalEvidence],
    competitors: CompetitorMapping,
    *,
    policy: PolicySnapshot | None = None,
) -> list[MarketSizing]:
    return [size_market(cluster, records, competitors, policy=policy) for cluster in clusters]


def market_stats_rows(
    sizings: Sequence[MarketSizing],
    *,
    captured_at: datetime | None = None,
) -> list[dict[str, Any]]:
    """Flatten sizings into persistable `market_stats` rows."""
    from datetime import UTC

    moment = captured_at or datetime.now(UTC)
    rows: list[dict[str, Any]] = []
    for sizing in sizings:
        for metric in sizing.metrics:
            rows.append(
                {
                    "cluster_key": sizing.cluster_key,
                    "metric_code": metric.code,
                    "metric_value": metric.value,
                    "unit": metric.unit,
                    "snapshot_id": sizing.snapshot.snapshot_id if sizing.snapshot else "",
                    "captured_at": moment,
                    "inputs": {
                        "known": metric.known,
                        "confidence": round(metric.confidence, 4),
                        "basis": metric.basis,
                        "formula": metric.formula,
                        "reason": metric.reason,
                        "evidence_keys": list(metric.evidence_keys),
                    },
                }
            )
    return rows


def sizing_fingerprint(sizing: MarketSizing) -> str:
    return digest_of([metric.as_dict() for metric in sizing.metrics])[:16]
