from __future__ import annotations

from .. import llm
from ..config import settings
from ..decision import decide
from ..logging_utils import get_logger
from ..models import DebateArg, EvidencePack, GateVerdict, PainCandidate, RankedPain
from ..validation_design import design_validation

log = get_logger(__name__)


def _evidence_quality(pain: PainCandidate, evidence: EvidencePack) -> float:
    community_urls = {
        url
        for url in pain.evidence_urls
        if url and "/mock/" not in url and "example.com" not in url
    }
    market_urls = {
        str(fact.get("url", ""))
        for fact in evidence.facts
        if fact.get("url") and "example.com" not in str(fact.get("url"))
    }
    return min(10.0, len(community_urls) * 1.25 + len(market_urls) * 1.5)


async def judge_one(
    pain: PainCandidate,
    gate: GateVerdict | None,
    pro: DebateArg,
    con: DebateArg,
    evidence: EvidencePack,
) -> RankedPain:
    sys = 'You are the SUPREME JUDGE. Weigh prosecutor vs defense + worth-gate + evidence. Score every breakdown field from 0 to 10. Return JSON {"breakdown":{"pain_intensity":0,"frequency":0,"wtp":0,"low_competition":0,"feasibility":0,"evergreen":0},"mvp_idea":"","icp":"","why_now":"","why_you":""}. why_you names the missing reason a buyer would pick a new solution over named incumbents.'
    user = (
        f"Pain: {pain.title} | {pain.description}\n"
        f"Meta: upvotes={pain.upvotes} comments={pain.num_comments} posts={pain.post_count} authors={pain.unique_authors} WTP={pain.willingness_to_pay_signal}\n"
        f"Gate: {gate.choice if gate else None} p={gate.p if gate else 0}\n"
        f"PRO({pro.score_1_10}): {pro.claim} SWOT-O={pro.swot.opportunities}\n"
        f"CON({con.score_1_10}): {con.claim} SWOT-T={con.swot.threats}\n"
        f"Facts: {[f['url'] for f in evidence.facts[:4]]}"
    )
    data: dict | list = {}
    if llm.llm_configured():
        try:
            data = await llm.chat_json(sys, user, model=settings.JUDGE_MODEL)
        except Exception as exc:  # noqa: BLE001 - deterministic scores keep the run publishable
            log.warning("judge_llm_failed_fallback", error=str(exc))
    if not isinstance(data, dict):
        data = {}
    bd = data.get("breakdown", {}) or {}
    gate_scores = gate.constraint_scores if gate else {}
    defaults = {
        "pain_intensity": gate_scores.get("severity", 0.5) * 10,
        "frequency": gate_scores.get("frequency", 0.5) * 10,
        "wtp": gate_scores.get("willingness_to_pay", 0.5) * 10,
        "low_competition": gate_scores.get("competition_saturation", 0.5) * 10,
        "feasibility": gate_scores.get("technical_feasibility", 0.5) * 10,
        "evergreen": gate_scores.get("evergreen", 0.5) * 10,
        "evidence_quality": _evidence_quality(pain, evidence),
    }
    breakdown = {
        key: round(max(0.0, min(10.0, float(bd.get(key, default)))), 2)
        for key, default in defaults.items()
    }
    weights = {
        "pain_intensity": 0.2,
        "frequency": 0.17,
        "wtp": 0.18,
        "low_competition": 0.13,
        "feasibility": 0.1,
        "evergreen": 0.08,
        "evidence_quality": 0.14,
    }
    score = round(sum(breakdown[key] * weight for key, weight in weights.items()), 2)
    pain_summary = pain.title.rstrip(".?")[:100]
    default_mvp = f"Run a paid concierge test that solves: {pain_summary}."
    default_icp = f"People working in {pain.niche} who participate in r/{pain.subreddit or 'relevant communities'}"
    default_why_now = (
        f"The issue appears across {pain.post_count} unique source"
        f"{'s' if pain.post_count != 1 else ''} with {pain.willingness_to_pay_signal} payment intent."
    )
    incumbents = ", ".join(pain.current_solutions_mentioned[:3]) or "manual workarounds"
    friction = "; ".join(pain.switching_friction[:2])
    approach = (
        pain.solution_approaches_inferred[0]
        if pain.solution_approaches_inferred
        else "a purpose-built workflow"
    )
    default_why_you = (
        f"Win with {approach} where {incumbents} force users through {friction}."
        if friction
        else f"Win with {approach} where {incumbents} leave the core job unsolved."
    )
    decision, overturn = decide(pain, gate, score)
    return RankedPain(
        rank=0,
        pain=pain,
        jev=gate,
        prosecutor=pro,
        defense=con,
        evidence=evidence,
        final_score=score,
        score_breakdown=breakdown,
        mvp_idea=str(data.get("mvp_idea") or default_mvp),
        icp=str(data.get("icp") or default_icp),
        why_now=str(data.get("why_now") or default_why_now),
        decision=decision,
        overturn_conditions=overturn,
        validation=design_validation(pain, gate),
        why_you=str(data.get("why_you") or default_why_you),
    )


async def judge_top5(ranked: list[RankedPain]) -> list[RankedPain]:
    ranked = sorted(ranked, key=lambda r: r.final_score, reverse=True)[: settings.TOP_RESULTS]
    for i, r in enumerate(ranked, 1):
        r.rank = i
    return ranked
