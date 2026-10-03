from __future__ import annotations

import pytest

from auditova.courtroom.v2 import (
    ConfidenceScorer,
    CourtroomV2,
    EvidencePacketBuilder,
    EvidencePacketError,
    JuryPanel,
    JuryStrategy,
    PivotCounterfactualScorer,
)


def evidence_records() -> dict[str, dict[str, object]]:
    return {
        "ev-1": {
            "id": "ev-1",
            "source": "research-a",
            "canonical_url": "https://evidence.test/one",
            "excerpt": "Operators report a recurring manual problem.",
            "quality": 0.9,
            "independence_key": "research-a",
            "stance": "supporting",
        },
        "ev-2": {
            "id": "ev-2",
            "source": "research-b",
            "canonical_url": "https://evidence.test/two",
            "excerpt": "A separate source confirms the workflow cost.",
            "quality": 0.8,
            "independence_key": "research-b",
            "stance": "contrary",
        },
        "ev-3": {
            "id": "ev-3",
            "source": "research-c",
            "canonical_url": "https://evidence.test/three",
            "excerpt": "A third source identifies an incumbent workaround.",
            "quality": 0.7,
            "independence_key": "research-c",
        },
    }


def test_packet_builder_requires_known_canonical_ids_and_bounds_excerpts() -> None:
    builder = EvidencePacketBuilder()
    packet = builder.build(["ev-1", "ev-2", "ev-1"], evidence_records())

    assert packet.evidence_ids == ("ev-1", "ev-2")
    assert packet.evidence[0].as_dict()["attribution"]["url"] == "https://evidence.test/one"
    with pytest.raises(EvidencePacketError, match="Unknown canonical"):
        builder.build(["missing"], evidence_records())


@pytest.mark.asyncio
async def test_courtroom_uses_packet_only_citations_and_three_jury_medians() -> None:
    packet = EvidencePacketBuilder().build(["ev-1", "ev-2", "ev-3"], evidence_records())

    async def arguments(side, _packet, _context, _metadata):
        return {
            "claim": f"{side} claim",
            "citations": ["ev-1", "https://foreign.test/not-allowed"],
            "score": 7 if side == "prosecution" else 4,
        }

    panel = JuryPanel(
        strategies=(
            JuryStrategy("one"),
            JuryStrategy("two", biases={"frequency": -1}),
            JuryStrategy("three", biases={"frequency": 1}),
        )
    )
    result = await CourtroomV2(argument_generator=arguments, jury_panel=panel).run(packet)

    assert result.prosecution.citations == ("ev-1",)
    assert result.prosecution.rejected_citations == ("https://foreign.test/not-allowed",)
    assert len(result.jury.votes) == 3
    assert result.jury.medians["frequency"] == pytest.approx(
        sorted(vote.dimensions["frequency"] for vote in result.jury.votes)[1]
    )
    assert result.jury.dissent["frequency"] == pytest.approx(2.0)
    assert result.jury.convergence["frequency"] == pytest.approx(0.8)
    assert result.confidence.unresolved_contrary_weight > 0


@pytest.mark.asyncio
async def test_pivot_counterfactual_measures_removing_a_packet_item() -> None:
    packet = EvidencePacketBuilder().build(["ev-1", "ev-2", "ev-3"], evidence_records())
    result = await CourtroomV2().run(packet)

    pivot = PivotCounterfactualScorer(ConfidenceScorer()).score(
        packet, result.prosecution, result.defense, result.jury, "ev-1"
    )

    assert pivot.action == "remove"
    assert pivot.pivot_strength == abs(pivot.delta_confidence)
    assert pivot.counterfactual_confidence < pivot.baseline_confidence
