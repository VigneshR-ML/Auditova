from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal
from uuid import uuid4

from pydantic import BaseModel, Field


class RawPost(BaseModel):
    post_id: str = ""
    title: str = ""
    body: str = ""
    subreddit: str = ""
    author: str = ""
    url: str = ""
    score: int = 0
    num_comments: int = 0
    upvote_ratio: float = 0.0
    created_utc: str = ""
    comments: list[str] = Field(default_factory=list)
    query: str = ""


class PainCandidate(BaseModel):
    pain_id: str = Field(default_factory=lambda: str(uuid4()))
    title: str
    description: str = ""
    niche: str = ""
    subreddit: str = ""
    post_url: str = ""
    post_ids: list[str] = Field(default_factory=list)
    author_ids: list[str] = Field(default_factory=list)
    upvotes: int = 0
    num_comments: int = 0
    post_count: int = 1
    unique_authors: int = 1
    velocity_per_week: float = 0.0
    affected_signals: dict = Field(default_factory=dict)
    current_solutions_mentioned: list[str] = Field(default_factory=list)
    solution_approaches_inferred: list[str] = Field(default_factory=list)
    emotion: str = "frustrated"
    willingness_to_pay_signal: Literal["none", "implicit", "explicit"] = "none"
    relevance_score: float = 0.0
    signal_strength: float = 0.0
    evidence_urls: list[str] = Field(default_factory=list)
    run_id: str = ""
    # Competitor-USP integrations (all defaulted so stored reports stay valid).
    demand_level: str = "unproven"  # validated | promising | unproven
    independent_sources: int = 0
    voice_of_customer: list[str] = Field(default_factory=list)
    switching_friction: list[str] = Field(default_factory=list)
    evidence_dates: dict[str, str] = Field(default_factory=dict)  # url -> ISO date


class GateVerdict(BaseModel):
    """LLM worth-gate verdict (replaces the former Jev fast-decision model)."""

    pain_id: str
    choice: Literal["worth_solving", "not_worth", "need_more_evidence"]
    p: float = 0.0
    confidence: float = 0.0
    reasons: list[str] = Field(default_factory=list)
    constraint_scores: dict[str, float] = Field(default_factory=dict)


# Backwards compat: old reports/code use JevVerdict + RankedPain.jev
JevVerdict = GateVerdict


class EvidencePack(BaseModel):
    pain_id: str
    competitors: list[dict] = Field(default_factory=list)
    pricing: list[dict] = Field(default_factory=list)
    facts: list[dict] = Field(default_factory=list)  # {claim, url, snippet}


class SWOT(BaseModel):
    strengths: list[str] = Field(default_factory=list)
    weaknesses: list[str] = Field(default_factory=list)
    opportunities: list[str] = Field(default_factory=list)
    threats: list[str] = Field(default_factory=list)


class DebateArg(BaseModel):
    pain_id: str
    side: Literal["prosecutor", "defense"]
    claim: str
    citations: list[str] = Field(default_factory=list)
    swot: SWOT = Field(default_factory=SWOT)
    score_1_10: float = 5.0


class ValidationDesign(BaseModel):
    """Test-ready validation plan derived from a ranked pain (Maze/Great Question USP)."""

    hypothesis: str = ""
    riskiest_unknown: str = ""
    audience: str = ""
    method: str = ""
    success_threshold: str = ""
    response_window_days: int = 14
    target_count: int = 3
    derived_from_pain_id: str = ""


class RankedPain(BaseModel):
    rank: int
    pain: PainCandidate
    jev: JevVerdict | None = None
    prosecutor: DebateArg | None = None
    defense: DebateArg | None = None
    evidence: EvidencePack | None = None
    final_score: float = 0.0
    score_breakdown: dict[str, float] = Field(default_factory=dict)
    mvp_idea: str = ""
    icp: str = ""
    why_now: str = ""
    decision: str = ""  # Build | Test | Watch | Pass
    overturn_conditions: list[str] = Field(default_factory=list)
    # Epistemic loop: what would prove this ranked pain wrong, derived from
    # its own measurements (no model call). Defaults keep old reports valid.
    falsification_criteria: list[str] = Field(default_factory=list)
    validation: ValidationDesign | None = None
    why_you: str = ""


class ConflictReading(BaseModel):
    """Two readings that cannot both be right. Reported open for a human."""

    id: str = ""
    kind: str = "wtp_split"  # wtp_split | verdict_split | advocate_inversion
    title: str = ""
    summary: str = ""
    pain_ids: list[str] = Field(default_factory=list)
    evidence_urls: list[str] = Field(default_factory=list)
    status: str = "open"


class FinalReport(BaseModel):
    run_id: str
    niche: str
    created_at: str = Field(default_factory=lambda: datetime.now(UTC).isoformat())
    top5: list[RankedPain] = Field(default_factory=list)
    dropped: list[dict] = Field(default_factory=list)
    stats: dict = Field(default_factory=dict)
    # Epistemic loop artefacts (all defaulted so stored reports stay valid).
    conflicts: list[ConflictReading] = Field(default_factory=list)
    epistemic: dict = Field(default_factory=dict)
    knowledge_graph: dict = Field(default_factory=dict)
