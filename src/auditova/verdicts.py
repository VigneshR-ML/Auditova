"""Verdict engine and activation gates.

The verdict answers "should this pain be built?" from the artefacts produced by
the other intelligence stages. It does not call a model: the decision is a
declared function of recorded measurements so it can be replayed and explained.

Gates are the enforcement layer. Each one names the observation it needs, whether
it is required, and how to compare the observation to its threshold. A verdict
that clears every required gate is `go`; a missing observation fails its gate
rather than defaulting to pass.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from .clusters import PainCluster
from .competitors import CompetitorMapping
from .logging_utils import get_logger
from .market import MarketSizing
from .observability import tracer
from .reproducibility import VERDICT_METHODOLOGY_VERSION, PolicySnapshot, SnapshotRecord

log = get_logger(__name__)

VERDICT_LABELS = ("BUILD", "TEST", "WATCH", "PASS")
ACTIVATION_DECISIONS = ("go", "hold", "stop")

GATE_STATUSES = ("passed", "failed", "waived", "pending")


@dataclass(frozen=True)
class GateSpec:
    """A single activation gate definition."""

    code: str
    description: str
    required: bool
    observation: str
    threshold: Mapping[str, Any] = field(default_factory=dict)
    comparator: Callable[[float, float], bool] | None = None

    def threshold_dict(self) -> dict[str, Any]:
        return dict(self.threshold)


def _gte(observed: float, threshold: float) -> bool:
    return observed >= threshold


def _lte(observed: float, threshold: float) -> bool:
    return observed <= threshold


def _gt(observed: float, threshold: float) -> bool:
    return observed > threshold


def _eq(observed: float, threshold: float) -> bool:
    return observed == threshold


# Every gate below reads only from artefacts that were recorded in this run.
GATE_SPECS: tuple[GateSpec, ...] = (
    GateSpec(
        code="evidence_independence",
        description="The pain is supported by more than one independent domain or source.",
        required=True,
        observation="cluster.independence",
        threshold={"min": 2},
        comparator=_gte,
    ),
    GateSpec(
        code="evidence_support",
        description="The cluster has enough supporting records to justify a build decision.",
        required=True,
        observation="cluster.evidence_count",
        threshold={"min": 2},
        comparator=_gte,
    ),
    GateSpec(
        code="evidence_quality",
        description="Mean corpus quality for the cluster clears the quality floor.",
        required=True,
        observation="cluster.mean_quality",
        threshold={"min": 0.3},
        comparator=_gte,
    ),
    GateSpec(
        code="citation_integrity",
        description="The courtroom v2 evidence audit reported no unsourced claims.",
        required=True,
        observation="audit.unsourced_claim_count",
        threshold={"max": 0},
        comparator=_eq,
    ),
    GateSpec(
        code="market_evidence",
        description="At least one market metric could be computed from evidence.",
        required=True,
        observation="market.known_metric_count",
        threshold={"min": 1},
        comparator=_gte,
    ),
    GateSpec(
        code="market_spend_backed",
        description="A spend figure is only asserted when it is evidence-backed.",
        required=True,
        # Counts asserted spend figures. Zero means the run declined to state a
        # spend number it could not support.
        observation="market.asserted_spend_figure_count",
        threshold={"max": 0},
        comparator=_lte,
    ),
    GateSpec(
        code="competitive_context",
        description="At least one competitor was mapped, so the market is contextualised.",
        required=False,
        observation="competitors.count",
        threshold={"min": 1},
        comparator=_gte,
    ),
    GateSpec(
        code="pricing_observed",
        description="An observed price point exists, informing willingness to pay.",
        required=False,
        observation="market.observed_price_point",
        threshold={"must_be_known": True},
        comparator=None,
    ),
    GateSpec(
        code="market_confidence",
        description="Aggregate sizing confidence clears the review floor.",
        required=False,
        observation="market.confidence",
        threshold={"min": 0.2},
        comparator=_gte,
    ),
)


@dataclass
class GateOutcome:
    code: str
    status: str
    required: bool
    description: str
    threshold: dict[str, Any]
    observed: dict[str, Any]
    rationale: str = ""
    evaluated_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    def as_dict(self) -> dict[str, Any]:
        return {
            "code": self.code,
            "status": self.status,
            "required": self.required,
            "description": self.description,
            "threshold": dict(self.threshold),
            "observed": dict(self.observed),
            "rationale": self.rationale,
            "evaluated_at": self.evaluated_at.isoformat(),
        }

    @property
    def blocks_activation(self) -> bool:
        return self.required and self.status == "failed"


@dataclass
class VerdictResult:
    cluster_key: str
    verdict: str
    score: float
    activation: str
    gates: list[GateOutcome] = field(default_factory=list)
    rationale: list[str] = field(default_factory=list)
    snapshot: SnapshotRecord | None = None

    def gate(self, code: str) -> GateOutcome | None:
        return next((item for item in self.gates if item.code == code), None)

    def as_dict(self) -> dict[str, Any]:
        return {
            "cluster_key": self.cluster_key,
            "verdict": self.verdict,
            "score": round(self.score, 4),
            "activation": self.activation,
            "rationale": list(self.rationale),
            "gates": [gate.as_dict() for gate in self.gates],
            "snapshot": self.snapshot.as_dict() if self.snapshot else None,
        }


class ObservationMissing(Exception):
    """Raised when a gate needs a measurement the run never produced."""


def build_observations(
    cluster: PainCluster,
    competitors: CompetitorMapping,
    sizing: MarketSizing | None,
    *,
    unsourced_claim_count: int | None = None,
) -> dict[str, Any]:
    """Collect the raw measurements the gates read."""
    signal = cluster.signal or {}
    price_metric = sizing.metric("observed_price_point") if sizing else None
    return {
        "cluster.evidence_count": float(signal.get("evidence_count") or 0),
        "cluster.independence": float(signal.get("independence") or 0),
        "cluster.mean_quality": float(signal.get("mean_quality") or 0.0),
        "cluster.intensity": float(signal.get("intensity") or 0.0),
        "competitors.count": float(len(competitors.competitors)),
        "competitors.priced": float(sum(1 for item in competitors.competitors if item.price_known)),
        "market.known_metric_count": float(
            sum(1 for item in sizing.metrics if item.known) if sizing else 0.0
        ),
        "market.confidence": float(sizing.confidence if sizing else 0.0),
        "market.observed_price_point": (
            float(price_metric.value)
            if price_metric is not None and price_metric.known and price_metric.value is not None
            else None
        ),
        "market.asserted_spend_figure_count": (
            float(
                sum(1 for item in sizing.metrics if item.known and item.code == "addressable_spend")
            )
            if sizing
            else 0.0
        ),
        "audit.unsourced_claim_count": (
            float(unsourced_claim_count) if unsourced_claim_count is not None else None
        ),
    }


def evaluate_gate(spec: GateSpec, observations: Mapping[str, Any]) -> GateOutcome:
    """Compare one observation to its threshold; absence always fails."""
    threshold = spec.threshold_dict()
    if spec.observation not in observations:
        return GateOutcome(
            code=spec.code,
            status="failed",
            required=spec.required,
            description=spec.description,
            threshold=threshold,
            observed={},
            rationale=f"no observation recorded for {spec.observation}",
        )
    raw = observations[spec.observation]
    observed = {"value": raw}

    if raw is None:
        return GateOutcome(
            code=spec.code,
            status="failed",
            required=spec.required,
            description=spec.description,
            threshold=threshold,
            observed={},
            rationale=f"observation {spec.observation} is unknown; it cannot satisfy a gate",
        )

    if threshold.get("must_be_known") is True:
        satisfied = bool(raw)
        return GateOutcome(
            code=spec.code,
            status="passed" if satisfied else "failed",
            required=spec.required,
            description=spec.description,
            threshold=threshold,
            observed=observed,
            rationale=(
                f"{spec.observation} is known" if satisfied else f"{spec.observation} is unknown"
            ),
        )

    if spec.observation == "audit.unsourced_claim_count" and "max" in threshold:
        satisfied = float(raw) <= float(threshold["max"])
        rationale = f"{int(raw)} unsourced claims (max {int(threshold['max'])})"
    elif "min" in threshold and spec.comparator is not None:
        satisfied = spec.comparator(float(raw), float(threshold["min"]))
        rationale = f"{spec.observation}={raw} vs min {threshold['min']}"
    elif "max" in threshold and spec.comparator is not None:
        satisfied = spec.comparator(float(raw), float(threshold["max"]))
        rationale = f"{spec.observation}={raw} vs max {threshold['max']}"
    else:
        return GateOutcome(
            code=spec.code,
            status="failed",
            required=spec.required,
            description=spec.description,
            threshold=threshold,
            observed=observed,
            rationale="gate definition has no usable threshold",
        )

    return GateOutcome(
        code=spec.code,
        status="passed" if satisfied else "failed",
        required=spec.required,
        description=spec.description,
        threshold=threshold,
        observed=observed,
        rationale=rationale,
    )


def _score(gates: Sequence[GateOutcome], observations: Mapping[str, Any]) -> float:
    """Weighted pass rate over required gates, nudged by cluster intensity."""
    required = [gate for gate in gates if gate.required]
    if required:
        pass_rate = sum(1 for gate in required if gate.status == "passed") / len(required)
    else:
        pass_rate = 0.0
    intensity = float(observations.get("cluster.intensity") or 0.0)
    return round(min(1.0, 0.85 * pass_rate + 0.15 * intensity), 4)


def _label(score: float, activation: str, gates: Sequence[GateOutcome]) -> str:
    if activation == "stop":
        # A stop means a required gate failed, e.g. citation integrity broke.
        # Labelling that PASS would read as approval for the exact case where
        # the run found a problem, so it stays under active review.
        return "WATCH"
    required_failures = [gate.code for gate in gates if gate.required and gate.status == "failed"]
    if activation == "go":
        return "BUILD" if score >= 0.75 else "TEST"
    if any(code == "evidence_support" for code in required_failures):
        return "WATCH"
    return "WATCH" if score >= 0.4 else "PASS"


def decide_verdict(
    cluster: PainCluster,
    competitors: CompetitorMapping,
    sizing: MarketSizing | None,
    *,
    unsourced_claim_count: int | None = None,
    policy: PolicySnapshot | None = None,
    specs: Sequence[GateSpec] = GATE_SPECS,
) -> VerdictResult:
    """Run every gate and derive a verdict plus activation decision."""
    observations = build_observations(
        cluster,
        competitors,
        sizing,
        unsourced_claim_count=unsourced_claim_count,
    )
    with tracer.span("verdict.decide", cluster_key=cluster.cluster_key) as span:
        outcomes = [evaluate_gate(spec, observations) for spec in specs]
        blocking = [gate.code for gate in outcomes if gate.blocks_activation]
        if blocking:
            activation = "stop" if "citation_integrity" in blocking else "hold"
        elif any(gate.status == "failed" for gate in outcomes):
            activation = "hold"
        else:
            activation = "go"
        score = _score(outcomes, observations)
        rationale = [gate.rationale for gate in outcomes if gate.rationale]
        if activation != "go":
            rationale.insert(
                0, f"activation {activation}: {', '.join(blocking) or 'advisory gates failed'}"
            )
        result = VerdictResult(
            cluster_key=cluster.cluster_key,
            verdict=_label(score, activation, outcomes),
            score=score,
            activation=activation,
            gates=outcomes,
            rationale=rationale,
        )
        result.snapshot = SnapshotRecord.build(
            "verdict",
            seed_parts=[cluster.cluster_key],
            item_count=len(outcomes),
            policy=policy or PolicySnapshot(policy_version="verdict-v1"),
            manifest={
                "verdict": result.verdict,
                "score": result.score,
                "activation": result.activation,
                "gates": [gate.as_dict() for gate in outcomes],
                "observations": {key: value for key, value in sorted(observations.items())},
                "methodology_version": VERDICT_METHODOLOGY_VERSION,
            },
        )
        span.attributes.update(
            {
                "verdict": result.verdict,
                "activation": result.activation,
                "score": result.score,
                "blocking_gates": blocking,
                "snapshot_id": result.snapshot.snapshot_id,
            }
        )
        log.info(
            "verdict_decided",
            cluster_key=cluster.cluster_key,
            verdict=result.verdict,
            activation=result.activation,
            score=result.score,
        )
    return result


def gate_rows(result: VerdictResult) -> list[dict[str, Any]]:
    """Flatten gate outcomes into persistable `activation_gates` rows."""
    rows: list[dict[str, Any]] = []
    for gate in result.gates:
        rows.append(
            {
                "gate_code": gate.code,
                "status": gate.status,
                "required": gate.required,
                "threshold": dict(gate.threshold),
                "observed": dict(gate.observed),
                "rationale": gate.rationale[:2_000],
                "evaluated_at": gate.evaluated_at,
            }
        )
    return rows


def summarise_gates(results: Sequence[VerdictResult]) -> dict[str, Any]:
    """Aggregate gate pass rates across clusters for the observability surface."""
    counts: dict[str, dict[str, int]] = {}
    for result in results:
        for gate in result.gates:
            bucket = counts.setdefault(gate.code, {"passed": 0, "failed": 0, "waived": 0})
            if gate.status in bucket:
                bucket[gate.status] += 1
    summary: dict[str, dict[str, Any]] = {}
    for code, bucket in counts.items():
        evaluated = sum(bucket.values())
        summary[code] = {
            **bucket,
            "pass_rate": round(bucket["passed"] / evaluated, 4) if evaluated else 0.0,
        }
    return {
        "clusters": len(results),
        "activation": {
            decision: sum(1 for item in results if item.activation == decision)
            for decision in ACTIVATION_DECISIONS
        },
        "verdicts": {
            label: sum(1 for item in results if item.verdict == label) for label in VERDICT_LABELS
        },
        "gates": summary,
    }
