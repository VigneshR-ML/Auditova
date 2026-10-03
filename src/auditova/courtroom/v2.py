"""Evidence-bounded courtroom services for the v2 methodology.

This module is intentionally independent of the graph pipeline and persistence layer.  A
caller supplies canonical evidence records, and every downstream citation is an ID from the
resulting packet rather than a model-provided URL.
"""

from __future__ import annotations

import inspect
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from statistics import median
from typing import Any, Literal

MAX_EVIDENCE_EXCERPT_CHARS = 1_000
DEFAULT_DIMENSIONS = (
    "pain_intensity",
    "frequency",
    "willingness_to_pay",
    "competition",
    "feasibility",
    "evidence_quality",
)

ArgumentGenerator = Callable[
    [str, dict[str, Any], Mapping[str, Any], Mapping[str, Any]],
    Mapping[str, Any] | Awaitable[Mapping[str, Any]],
]
JuryGenerator = Callable[
    ["JuryStrategy", dict[str, Any], Mapping[str, Any]],
    Mapping[str, Any] | Awaitable[Mapping[str, Any]],
]


class EvidencePacketError(ValueError):
    """Raised when a packet cannot be built from canonical evidence."""


def _mapping(value: Any) -> Mapping[str, Any]:
    if isinstance(value, Mapping):
        return value
    if value is None:
        return {}
    return {
        key: getattr(value, key)
        for key in (
            "id",
            "source",
            "canonical_url",
            "title",
            "excerpt",
            "content_text",
            "attributes",
        )
        if hasattr(value, key)
    }


def _text(value: Any) -> str:
    return value.strip() if isinstance(value, str) else ""


def _bounded_score(value: Any, default: float = 0.5) -> float:
    try:
        score = float(value)
    except (TypeError, ValueError):
        score = default
    if score > 1:
        score /= 10
    return max(0.0, min(1.0, score))


def _policy_valid(record: Mapping[str, Any], policy: Mapping[str, Any] | None) -> bool:
    attributes = _mapping(record.get("attributes"))
    explicit = record.get("policy_valid", attributes.get("policy_valid"))
    if explicit is False:
        return False
    if str(record.get("policy_status", attributes.get("policy_status", ""))).lower() in {
        "invalid",
        "blocked",
        "disabled",
    }:
        return False
    if not policy:
        return True
    if policy.get("valid") is False or policy.get("allowed") is False:
        return False
    if policy.get("production_enabled") is False:
        return False
    return str(policy.get("status", "")).lower() not in {"invalid", "blocked", "disabled"}


@dataclass(frozen=True)
class CanonicalEvidence:
    """The bounded, attributable representation available to courtroom agents."""

    evidence_id: str
    source: str
    canonical_url: str
    excerpt: str
    title: str = ""
    quality: float = 0.5
    independence_key: str = ""
    policy_valid: bool = True
    stance: Literal["supporting", "contrary", "neutral"] = "neutral"
    metadata: Mapping[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "evidence_id": self.evidence_id,
            "source": self.source,
            "canonical_url": self.canonical_url,
            "excerpt": self.excerpt,
            "title": self.title,
            "quality": self.quality,
            "independence_key": self.independence_key,
            "policy_valid": self.policy_valid,
            "stance": self.stance,
            "attribution": {"source": self.source, "url": self.canonical_url},
        }


@dataclass(frozen=True)
class EvidencePacket:
    evidence: tuple[CanonicalEvidence, ...]
    metadata: Mapping[str, Any] = field(default_factory=dict)

    @property
    def evidence_ids(self) -> tuple[str, ...]:
        return tuple(item.evidence_id for item in self.evidence)

    @property
    def allowed_citation_ids(self) -> frozenset[str]:
        return frozenset(self.evidence_ids)

    def without(self, evidence_id: str) -> EvidencePacket:
        if evidence_id not in self.allowed_citation_ids:
            raise EvidencePacketError(f"Evidence ID {evidence_id!r} is not in this packet.")
        return EvidencePacket(
            evidence=tuple(item for item in self.evidence if item.evidence_id != evidence_id),
            metadata=self.metadata,
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "evidence_ids": list(self.evidence_ids),
            "evidence": [item.as_dict() for item in self.evidence],
            "metadata": dict(self.metadata),
        }


class EvidencePacketBuilder:
    """Build an evidence packet by selecting only canonical evidence IDs."""

    def __init__(self, max_excerpt_chars: int = MAX_EVIDENCE_EXCERPT_CHARS):
        if max_excerpt_chars < 1:
            raise ValueError("max_excerpt_chars must be positive.")
        self.max_excerpt_chars = max_excerpt_chars

    def build(
        self,
        evidence_ids: Sequence[str],
        evidence_records: Mapping[str, Any] | Sequence[Any],
        *,
        source_policies: Mapping[str, Any] | None = None,
        metadata: Mapping[str, Any] | None = None,
    ) -> EvidencePacket:
        catalog = self._catalog(evidence_records)
        selected: list[CanonicalEvidence] = []
        seen: set[str] = set()
        for raw_id in evidence_ids:
            evidence_id = _text(raw_id)
            if not evidence_id:
                raise EvidencePacketError("Evidence packet IDs must be non-empty strings.")
            if evidence_id in seen:
                continue
            seen.add(evidence_id)
            record = catalog.get(evidence_id)
            if record is None:
                raise EvidencePacketError(f"Unknown canonical evidence ID: {evidence_id}")
            selected.append(self._canonicalize(evidence_id, record, source_policies or {}))
        if not selected:
            raise EvidencePacketError(
                "An evidence packet requires at least one canonical evidence ID."
            )
        return EvidencePacket(evidence=tuple(selected), metadata=dict(metadata or {}))

    def _catalog(self, records: Mapping[str, Any] | Sequence[Any]) -> dict[str, Mapping[str, Any]]:
        if isinstance(records, Mapping):
            return {str(key): _mapping(value) for key, value in records.items()}
        catalog: dict[str, Mapping[str, Any]] = {}
        for value in records:
            record = _mapping(value)
            evidence_id = _text(record.get("evidence_id") or record.get("id"))
            if evidence_id:
                catalog[evidence_id] = record
        return catalog

    def _canonicalize(
        self,
        evidence_id: str,
        record: Mapping[str, Any],
        source_policies: Mapping[str, Any],
    ) -> CanonicalEvidence:
        source = _text(record.get("source"))
        canonical_url = _text(record.get("canonical_url") or record.get("url"))
        excerpt = _text(
            record.get("excerpt") or record.get("snippet") or record.get("content_text")
        )
        if not source or not canonical_url:
            raise EvidencePacketError(f"Evidence {evidence_id} is missing source attribution.")
        if not canonical_url.startswith(("https://", "http://")):
            raise EvidencePacketError(f"Evidence {evidence_id} has no canonical HTTP URL.")
        if len(excerpt) > self.max_excerpt_chars:
            raise EvidencePacketError(
                f"Evidence {evidence_id} exceeds the {self.max_excerpt_chars}-character packet limit."
            )
        attributes = _mapping(record.get("attributes"))
        raw_stance = str(record.get("stance", attributes.get("stance", "neutral"))).lower()
        stance: Literal["supporting", "contrary", "neutral"]
        if raw_stance == "supporting":
            stance = "supporting"
        elif raw_stance == "contrary":
            stance = "contrary"
        else:
            stance = "neutral"
        policy = _mapping(source_policies.get(source)) if source in source_policies else None
        return CanonicalEvidence(
            evidence_id=evidence_id,
            source=source,
            canonical_url=canonical_url,
            excerpt=excerpt,
            title=_text(record.get("title")),
            quality=_bounded_score(record.get("quality", attributes.get("quality", 0.5))),
            independence_key=_text(
                record.get("independence_key", attributes.get("independence_key", source))
            )
            or source,
            policy_valid=_policy_valid(record, policy),
            stance=stance,
            metadata=dict(attributes),
        )


@dataclass(frozen=True)
class CourtClaim:
    text: str
    citations: tuple[str, ...] = ()
    unknown: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {"text": self.text, "citations": list(self.citations), "unknown": self.unknown}


@dataclass(frozen=True)
class CourtArgument:
    side: Literal["prosecution", "defense"]
    claims: tuple[CourtClaim, ...]
    score: float
    model_metadata: Mapping[str, Any] = field(default_factory=dict)
    rejected_citations: tuple[str, ...] = ()

    @property
    def claim(self) -> str:
        return self.claims[0].text if self.claims else ""

    @property
    def citations(self) -> tuple[str, ...]:
        return tuple(
            dict.fromkeys(citation for claim in self.claims for citation in claim.citations)
        )

    def for_packet(self, packet: EvidencePacket) -> CourtArgument:
        allowed = packet.allowed_citation_ids
        return CourtArgument(
            side=self.side,
            claims=tuple(
                CourtClaim(
                    text=claim.text,
                    citations=tuple(
                        citation for citation in claim.citations if citation in allowed
                    ),
                    unknown=claim.unknown,
                )
                for claim in self.claims
            ),
            score=self.score,
            model_metadata=self.model_metadata,
            rejected_citations=self.rejected_citations,
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "side": self.side,
            "claims": [claim.as_dict() for claim in self.claims],
            "score": self.score,
            "model_metadata": dict(self.model_metadata),
            "rejected_citations": list(self.rejected_citations),
        }


@dataclass(frozen=True)
class JuryStrategy:
    """A deterministic scoring lens, with optional metadata for an LLM implementation."""

    name: str
    version: str = "1"
    biases: Mapping[str, float] = field(default_factory=dict)
    model_metadata: Mapping[str, Any] = field(default_factory=dict)


DEFAULT_JURY_STRATEGIES = (
    JuryStrategy(name="evidence_led"),
    JuryStrategy(
        name="skeptical",
        biases={"willingness_to_pay": -0.6, "competition": -0.6, "evidence_quality": -0.25},
    ),
    JuryStrategy(name="execution_led", biases={"feasibility": 0.5, "frequency": 0.25}),
)


@dataclass(frozen=True)
class JuryVote:
    strategy: str
    dimensions: Mapping[str, float]
    model_metadata: Mapping[str, Any]

    def as_dict(self) -> dict[str, Any]:
        return {
            "strategy": self.strategy,
            "dimensions": dict(self.dimensions),
            "model_metadata": dict(self.model_metadata),
        }


@dataclass(frozen=True)
class JuryDeliberation:
    votes: tuple[JuryVote, ...]
    medians: Mapping[str, float]
    dissent: Mapping[str, float]
    convergence: Mapping[str, float]
    overall_convergence: float

    def as_dict(self) -> dict[str, Any]:
        return {
            "votes": [vote.as_dict() for vote in self.votes],
            "medians": dict(self.medians),
            "dissent": dict(self.dissent),
            "convergence": dict(self.convergence),
            "overall_convergence": self.overall_convergence,
        }


def _score_1_10(value: Any, default: float = 5.0) -> float:
    try:
        score = float(value)
    except (TypeError, ValueError):
        score = default
    return max(0.0, min(10.0, score))


class JuryPanel:
    """Run exactly three independently configured jury lenses and aggregate their medians."""

    def __init__(
        self,
        strategies: Sequence[JuryStrategy] = DEFAULT_JURY_STRATEGIES,
        *,
        dimensions: Sequence[str] = DEFAULT_DIMENSIONS,
        generator: JuryGenerator | None = None,
        model_metadata: Mapping[str, Any] | None = None,
    ):
        if len(strategies) != 3:
            raise ValueError("Courtroom v2 requires exactly three jury strategies.")
        if not dimensions:
            raise ValueError("At least one jury dimension is required.")
        self.strategies = tuple(strategies)
        self.dimensions = tuple(dimensions)
        self.generator = generator
        self.model_metadata = dict(
            model_metadata or {"provider": "deterministic", "temperature": 0}
        )

    async def deliberate(
        self,
        packet: EvidencePacket,
        prosecution: CourtArgument,
        defense: CourtArgument,
        *,
        context: Mapping[str, Any] | None = None,
    ) -> JuryDeliberation:
        votes: list[JuryVote] = []
        for strategy in self.strategies:
            dimensions = await self._vote(strategy, packet, prosecution, defense, context or {})
            metadata = {**self.model_metadata, **strategy.model_metadata, "strategy": strategy.name}
            votes.append(
                JuryVote(strategy=strategy.name, dimensions=dimensions, model_metadata=metadata)
            )
        medians: dict[str, float] = {}
        dissent: dict[str, float] = {}
        convergence: dict[str, float] = {}
        for dimension in self.dimensions:
            values = [vote.dimensions[dimension] for vote in votes]
            disagreement = max(values) - min(values)
            medians[dimension] = round(float(median(values)), 3)
            dissent[dimension] = round(disagreement, 3)
            convergence[dimension] = round(max(0.0, 1 - disagreement / 10), 4)
        overall = round(sum(convergence.values()) / len(convergence), 4)
        return JuryDeliberation(
            votes=tuple(votes),
            medians=medians,
            dissent=dissent,
            convergence=convergence,
            overall_convergence=overall,
        )

    async def _vote(
        self,
        strategy: JuryStrategy,
        packet: EvidencePacket,
        prosecution: CourtArgument,
        defense: CourtArgument,
        context: Mapping[str, Any],
    ) -> dict[str, float]:
        if self.generator:
            generated = self.generator(
                strategy,
                {
                    "packet": packet.as_dict(),
                    "prosecution": prosecution.as_dict(),
                    "defense": defense.as_dict(),
                    "dimensions": list(self.dimensions),
                },
                context,
            )
            data = await generated if inspect.isawaitable(generated) else generated
            raw_scores = _mapping(data).get("dimensions", _mapping(data).get("scores", {}))
            if isinstance(raw_scores, Mapping):
                return {
                    dimension: _score_1_10(raw_scores.get(dimension))
                    for dimension in self.dimensions
                }
        return self._deterministic_scores(strategy, packet, prosecution, defense)

    def _deterministic_scores(
        self,
        strategy: JuryStrategy,
        packet: EvidencePacket,
        prosecution: CourtArgument,
        defense: CourtArgument,
    ) -> dict[str, float]:
        evidence_count = len(packet.evidence)
        quality = (sum(item.quality for item in packet.evidence) / evidence_count) * 10
        independent = len({item.independence_key for item in packet.evidence}) / evidence_count
        evidence_support = min(10.0, 3.0 + evidence_count * 1.4 + independent * 2)
        pro_score = _score_1_10(prosecution.score)
        defense_score = _score_1_10(defense.score)
        base = {
            "pain_intensity": 3.5 + evidence_support * 0.3 + pro_score * 0.4 - defense_score * 0.1,
            "frequency": 2.5 + evidence_count * 1.2 + pro_score * 0.25,
            "willingness_to_pay": 3.0 + pro_score * 0.45 - defense_score * 0.15,
            "competition": 5.0 + pro_score * 0.15 - defense_score * 0.35,
            "feasibility": 5.0 + pro_score * 0.25 - defense_score * 0.1,
            "evidence_quality": quality,
        }
        return {
            dimension: round(
                _score_1_10(base.get(dimension, quality) + strategy.biases.get(dimension, 0)), 3
            )
            for dimension in self.dimensions
        }


@dataclass(frozen=True)
class ConfidenceScore:
    confidence: float
    coverage: float
    independence: float
    quality: float
    convergence: float
    unresolved_contrary_weight: float

    def as_dict(self) -> dict[str, float]:
        return {
            "confidence": self.confidence,
            "coverage": self.coverage,
            "independence": self.independence,
            "quality": self.quality,
            "convergence": self.convergence,
            "unresolved_contrary_weight": self.unresolved_contrary_weight,
        }


class ConfidenceScorer:
    """Score confidence from observable evidence properties, not model self-confidence."""

    def __init__(self, *, required_evidence: int = 3, weights: Mapping[str, float] | None = None):
        if required_evidence < 1:
            raise ValueError("required_evidence must be positive.")
        self.required_evidence = required_evidence
        self.weights = dict(
            weights
            or {
                "coverage": 0.25,
                "independence": 0.2,
                "quality": 0.2,
                "convergence": 0.2,
                "contrary": 0.15,
            }
        )
        if set(self.weights) != {"coverage", "independence", "quality", "convergence", "contrary"}:
            raise ValueError(
                "Confidence weights must cover coverage, independence, quality, convergence, contrary."
            )
        if abs(sum(self.weights.values()) - 1) > 0.0001:
            raise ValueError("Confidence weights must sum to 1.")

    def score(
        self,
        packet: EvidencePacket,
        prosecution: CourtArgument,
        defense: CourtArgument,
        jury: JuryDeliberation,
        *,
        unresolved_contrary_weight: float | None = None,
    ) -> ConfidenceScore:
        claims = [
            claim
            for argument in (prosecution, defense)
            for claim in argument.claims
            if claim.text and not claim.unknown
        ]
        supported_claims = sum(
            bool(set(claim.citations) & packet.allowed_citation_ids) for claim in claims
        )
        citation_coverage = supported_claims / len(claims) if claims else 1.0
        evidence_coverage = min(1.0, len(packet.evidence) / self.required_evidence)
        coverage = (citation_coverage + evidence_coverage) / 2
        independence = (
            len({item.independence_key for item in packet.evidence}) / len(packet.evidence)
            if packet.evidence
            else 0.0
        )
        quality = (
            sum(item.quality for item in packet.evidence) / len(packet.evidence)
            if packet.evidence
            else 0.0
        )
        if unresolved_contrary_weight is None:
            contrary_quality = sum(
                item.quality for item in packet.evidence if item.stance == "contrary"
            )
            total_quality = sum(item.quality for item in packet.evidence)
            evidence_contrary = contrary_quality / total_quality if total_quality else 0.0
            defense_claims = [claim for claim in defense.claims if claim.text and not claim.unknown]
            defense_supported = sum(
                bool(set(claim.citations) & packet.allowed_citation_ids) for claim in defense_claims
            )
            unsupported_defense = (
                1 - defense_supported / len(defense_claims) if defense_claims else 0.0
            )
            contrary = max(
                evidence_contrary, (_score_1_10(defense.score) / 10) * unsupported_defense
            )
        else:
            contrary = unresolved_contrary_weight
        contrary = max(0.0, min(1.0, contrary))
        confidence = (
            coverage * self.weights["coverage"]
            + independence * self.weights["independence"]
            + quality * self.weights["quality"]
            + jury.overall_convergence * self.weights["convergence"]
            + (1 - contrary) * self.weights["contrary"]
        )
        return ConfidenceScore(
            confidence=round(confidence, 4),
            coverage=round(coverage, 4),
            independence=round(independence, 4),
            quality=round(quality, 4),
            convergence=round(jury.overall_convergence, 4),
            unresolved_contrary_weight=round(contrary, 4),
        )


@dataclass(frozen=True)
class PivotCounterfactual:
    evidence_id: str
    action: Literal["remove"]
    baseline_confidence: float
    counterfactual_confidence: float
    delta_confidence: float
    pivot_strength: float

    def as_dict(self) -> dict[str, float | str]:
        return {
            "evidence_id": self.evidence_id,
            "action": self.action,
            "baseline_confidence": self.baseline_confidence,
            "counterfactual_confidence": self.counterfactual_confidence,
            "delta_confidence": self.delta_confidence,
            "pivot_strength": self.pivot_strength,
        }


class PivotCounterfactualScorer:
    """Measure how much the confidence score changes if one packet item is removed."""

    def __init__(self, confidence_scorer: ConfidenceScorer | None = None):
        self.confidence_scorer = confidence_scorer or ConfidenceScorer()

    def score(
        self,
        packet: EvidencePacket,
        prosecution: CourtArgument,
        defense: CourtArgument,
        jury: JuryDeliberation,
        evidence_id: str,
    ) -> PivotCounterfactual:
        baseline = self.confidence_scorer.score(packet, prosecution, defense, jury)
        counterfactual_packet = packet.without(evidence_id)
        counterfactual = self.confidence_scorer.score(
            counterfactual_packet,
            prosecution.for_packet(counterfactual_packet),
            defense.for_packet(counterfactual_packet),
            jury,
        )
        delta = round(counterfactual.confidence - baseline.confidence, 4)
        return PivotCounterfactual(
            evidence_id=evidence_id,
            action="remove",
            baseline_confidence=baseline.confidence,
            counterfactual_confidence=counterfactual.confidence,
            delta_confidence=delta,
            pivot_strength=round(abs(delta), 4),
        )


@dataclass(frozen=True)
class CourtroomV2Result:
    packet: EvidencePacket
    prosecution: CourtArgument
    defense: CourtArgument
    jury: JuryDeliberation
    confidence: ConfidenceScore

    def as_dict(self) -> dict[str, Any]:
        return {
            "methodology_version": "courtroom-v2",
            "evidence_packet": self.packet.as_dict(),
            "prosecution": self.prosecution.as_dict(),
            "defense": self.defense.as_dict(),
            "jury": self.jury.as_dict(),
            "confidence": self.confidence.as_dict(),
        }


class CourtroomV2:
    """Run prosecution, defense, three jurors, and confidence scoring over one packet."""

    def __init__(
        self,
        *,
        argument_generator: ArgumentGenerator | None = None,
        jury_panel: JuryPanel | None = None,
        confidence_scorer: ConfidenceScorer | None = None,
        model_metadata: Mapping[str, Any] | None = None,
    ):
        self.argument_generator = argument_generator
        self.jury_panel = jury_panel or JuryPanel(model_metadata=model_metadata)
        self.confidence_scorer = confidence_scorer or ConfidenceScorer()
        self.model_metadata = dict(
            model_metadata or {"provider": "deterministic", "temperature": 0}
        )

    async def prosecute(
        self, packet: EvidencePacket, *, context: Mapping[str, Any] | None = None
    ) -> CourtArgument:
        return await self._argument("prosecution", packet, context or {})

    async def defend(
        self, packet: EvidencePacket, *, context: Mapping[str, Any] | None = None
    ) -> CourtArgument:
        return await self._argument("defense", packet, context or {})

    async def run(
        self, packet: EvidencePacket, *, context: Mapping[str, Any] | None = None
    ) -> CourtroomV2Result:
        run_context = context or {}
        prosecution, defense = (
            await self.prosecute(packet, context=run_context),
            await self.defend(packet, context=run_context),
        )
        jury = await self.jury_panel.deliberate(packet, prosecution, defense, context=run_context)
        confidence = self.confidence_scorer.score(packet, prosecution, defense, jury)
        return CourtroomV2Result(
            packet=packet,
            prosecution=prosecution,
            defense=defense,
            jury=jury,
            confidence=confidence,
        )

    async def _argument(
        self,
        side: Literal["prosecution", "defense"],
        packet: EvidencePacket,
        context: Mapping[str, Any],
    ) -> CourtArgument:
        if self.argument_generator:
            generated = self.argument_generator(
                side, packet.as_dict(), context, self.model_metadata
            )
            data = await generated if inspect.isawaitable(generated) else generated
        else:
            data = self._deterministic_argument(side, packet)
        return self._parse_argument(side, _mapping(data), packet)

    def _deterministic_argument(
        self, side: Literal["prosecution", "defense"], packet: EvidencePacket
    ) -> dict[str, Any]:
        citations = list(packet.evidence_ids[:3])
        if side == "prosecution":
            return {
                "claim": "The packet contains attributable evidence that warrants validation.",
                "citations": citations,
                "score": min(10.0, 4 + len(citations) * 1.2),
            }
        return {
            "claim": "The packet does not establish market size, buyer authority, or displacement risk.",
            "citations": citations[:1],
            "score": max(1.0, 7 - len(citations) * 0.5),
        }

    def _parse_argument(
        self,
        side: Literal["prosecution", "defense"],
        data: Mapping[str, Any],
        packet: EvidencePacket,
    ) -> CourtArgument:
        raw_claims = data.get("claims")
        if not isinstance(raw_claims, list):
            raw_claims = [
                {
                    "text": data.get("claim", ""),
                    "citations": data.get("citations", []),
                    "unknown": data.get("unknown", False),
                }
            ]
        claims: list[CourtClaim] = []
        rejected: list[str] = []
        for raw in raw_claims[:8]:
            claim = _mapping(raw)
            text = _text(claim.get("text") or claim.get("claim"))[:1_200]
            if not text:
                continue
            raw_citations = claim.get("citations", data.get("citations", []))
            if not isinstance(raw_citations, list):
                raw_citations = [raw_citations]
            citations: list[str] = []
            for citation in raw_citations[:8]:
                citation_id = _text(citation)
                if citation_id in packet.allowed_citation_ids:
                    if citation_id not in citations:
                        citations.append(citation_id)
                elif citation_id:
                    rejected.append(citation_id)
            claims.append(
                CourtClaim(
                    text=text,
                    citations=tuple(citations),
                    unknown=bool(claim.get("unknown", data.get("unknown", False))),
                )
            )
        if not claims:
            claims = [CourtClaim(text="Evidence assessment is explicitly unknown.", unknown=True)]
        return CourtArgument(
            side=side,
            claims=tuple(claims),
            score=_score_1_10(data.get("score", data.get("score_1_10"))),
            model_metadata=self.model_metadata,
            rejected_citations=tuple(dict.fromkeys(rejected)),
        )
