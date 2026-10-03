from __future__ import annotations

from datetime import UTC, datetime

from auditova.clusters import PainCluster
from auditova.competitors import Competitor, CompetitorMapping
from auditova.market import MarketSizing, Metric, SizingInput
from auditova.verdicts import GATE_SPECS, GateSpec, decide_verdict, evaluate_gate


def sizing(*metrics: Metric) -> MarketSizing:
    return MarketSizing(
        cluster_key="clu_1",
        metrics=list(metrics),
        inputs=[
            SizingInput(
                code="observed_price_point",
                value=29.0,
                unit="currency_units",
                evidence_keys=("openalex:1",),
                source="openalex",
            )
        ],
        confidence=0.4,
    )


def known(code: str, value: float) -> Metric:
    return Metric(
        code=code,
        value=value,
        unit="currency_units",
        known=True,
        confidence=0.7,
        basis="reported",
        evidence_keys=("openalex:1",),
    )


def unknown(code: str) -> Metric:
    return Metric(
        code=code,
        value=None,
        unit="currency_units",
        known=False,
        confidence=0.0,
        basis="unavailable",
        reason="no declared input in this run",
    )


def cluster() -> PainCluster:
    return PainCluster(
        cluster_key="clu_1",
        label="Rota fatigue",
        member_keys=["openalex:1", "arxiv:2"],
        anchor_key="openalex:1",
        signal={"evidence_count": 2, "independence": 2, "mean_quality": 0.8},
    )


def spec(code: str) -> GateSpec:
    return next(item for item in GATE_SPECS if item.code == code)


def test_market_spend_gate_counts_asserted_spend_figures() -> None:
    """The gate must fail when a spend number is asserted, not when it is absent."""
    gate = spec("market_spend_backed")

    assert gate.observation == "market.asserted_spend_figure_count"
    assert gate.threshold["max"] == 0

    # Nothing asserted: the required gate passes.
    outcome = evaluate_gate(gate, {"market.asserted_spend_figure_count": 0.0})
    assert outcome.status == "passed"
    assert outcome.required is True

    # A spend figure asserted without support must fail, not pass.
    failed = evaluate_gate(gate, {"market.asserted_spend_figure_count": 1.0})
    assert failed.status == "failed"


def test_pricing_gate_fails_when_price_point_is_unknown() -> None:
    gate = spec("pricing_observed")

    assert gate.threshold["must_be_known"] is True
    assert evaluate_gate(gate, {"market.observed_price_point": None}).status == "failed"
    assert evaluate_gate(gate, {"market.observed_price_point": 29.0}).status == "passed"


def test_absent_observation_never_satisfies_a_gate() -> None:
    for gate in GATE_SPECS:
        outcome = evaluate_gate(gate, {})
        assert outcome.status == "failed", gate.code
        assert outcome.rationale, gate.code
        assert outcome.observed == {}, gate.code


def test_verdict_holds_when_a_required_gate_fails() -> None:
    competitors = CompetitorMapping(
        competitors=[Competitor(domain="example.com", name="Example", mentions=1)],
    )
    result = decide_verdict(
        cluster(),
        competitors,
        sizing(known("evidence_backed_demand", 120.0), unknown("addressable_spend")),
        unsourced_claim_count=0,
    )

    assert result.verdict == "WATCH"
    assert result.activation == "hold"
    assert result.gate("market_spend_backed").status == "passed"


def test_verdict_reports_stopping_when_support_collapses() -> None:
    empty = CompetitorMapping(competitors=[])
    result = decide_verdict(
        PainCluster(
            cluster_key="clu_1",
            label="Thin signal",
            member_keys=["openalex:1"],
            anchor_key="openalex:1",
            signal={"evidence_count": 1, "independence": 1, "mean_quality": 0.2},
        ),
        empty,
        sizing(unknown("evidence_backed_demand")),
        unsourced_claim_count=2,
    )

    assert result.activation == "stop"
    assert result.verdict == "WATCH"
    failed = {gate.code for gate in result.gates if gate.status == "failed"}
    assert "evidence_independence" in failed
    assert "citation_integrity" in failed


def test_verdict_is_deterministic_for_identical_inputs() -> None:
    competitors = CompetitorMapping(
        competitors=[Competitor(domain="example.com", name="Example", mentions=1)],
    )
    args = (
        cluster(),
        competitors,
        sizing(known("evidence_backed_demand", 120.0), known("observed_price_point", 29.0)),
    )

    first = decide_verdict(*args, unsourced_claim_count=0)
    second = decide_verdict(*args, unsourced_claim_count=0)

    assert first.verdict == second.verdict
    assert first.score == second.score
    assert [gate.status for gate in first.gates] == [gate.status for gate in second.gates]


def test_gate_evaluated_at_is_timezone_aware() -> None:
    outcome = evaluate_gate(
        spec("market_spend_backed"), {"market.asserted_spend_figure_count": 0.0}
    )

    assert outcome.evaluated_at.tzinfo is not None
    assert outcome.evaluated_at.utcoffset() == UTC.utcoffset(None)
    assert datetime.fromisoformat(outcome.as_dict()["evaluated_at"]) is not None
