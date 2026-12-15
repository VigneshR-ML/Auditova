from __future__ import annotations

from .. import llm
from ..config import settings
from ..logging_utils import get_logger
from ..models import SWOT, DebateArg, EvidencePack, PainCandidate

log = get_logger(__name__)

_SCHOLARLY_LABELS = {
    "openalex": "OpenAlex",
    "arxiv": "arXiv",
    "europe_pmc": "Europe PMC",
    "crossref": "Crossref",
}


def _source_description(pain: PainCandidate) -> tuple[str, str]:
    """Returns (source noun, strength detail) without assuming Reddit provenance."""
    subreddit = pain.subreddit or ""
    if subreddit.startswith("scholarly/"):
        key = subreddit.removeprefix("scholarly/")
        label = _SCHOLARLY_LABELS.get(key, key or "scholarly record")
        return "source", f"Scholarly record from {label}"
    if subreddit:
        return "source", f"Concrete complaint from r/{subreddit}"
    return "source", "Sourced complaint under review"


def _parse_arg(data: dict, pain_id: str, side: str, allowed_urls: set[str]) -> DebateArg:
    sw = (data.get("swot") or {}) if isinstance(data, dict) else {}
    citations = [
        citation
        for citation in list(data.get("citations", []) or [])[:8]
        if isinstance(citation, str) and citation in allowed_urls
    ]
    if not citations:
        citations = sorted(allowed_urls)[:3]
    return DebateArg(
        pain_id=pain_id,
        side=side,  # type: ignore[arg-type]
        claim=str(data.get("claim", ""))[:1200],
        citations=citations,
        swot=SWOT(
            strengths=list(sw.get("strengths", []) or [])[:5],
            weaknesses=list(sw.get("weaknesses", []) or [])[:5],
            opportunities=list(sw.get("opportunities", []) or [])[:5],
            threats=list(sw.get("threats", []) or [])[:5],
        ),
        score_1_10=float(data.get("score_1_10", 5.0)),
    )


def _fallback_prosecutor(pain: PainCandidate) -> DebateArg:
    wtp = pain.willingness_to_pay_signal
    noun, strength = _source_description(pain)
    score = min(
        10.0,
        4.0
        + pain.post_count * 0.45
        + (2.0 if wtp == "explicit" else 1.0 if wtp == "implicit" else 0.0),
    )
    return DebateArg(
        pain_id=pain.pain_id,
        side="prosecutor",
        claim=(
            f'"{pain.title}" is supported by {pain.post_count} unique {noun}'
            f"{'s' if pain.post_count != 1 else ''}. The willingness-to-pay signal is {wtp}; "
            "the fastest validation is a narrow paid workflow test with affected users."
        ),
        citations=list(dict.fromkeys(pain.evidence_urls))[:8],
        swot=SWOT(
            strengths=[strength],
            weaknesses=["Public RSS does not expose vote totals"]
            if not pain.upvotes and not pain.subreddit.startswith("scholarly/")
            else [],
            opportunities=["Validate the repeated workaround with user interviews"],
            threats=["A complaint may not translate into budget"],
        ),
        score_1_10=score,
    )


def _fallback_defense(pain: PainCandidate, evidence: EvidencePack) -> DebateArg:
    source_count = len(set(pain.evidence_urls))
    score = min(10.0, 7.5 - min(3.0, source_count * 0.6) + (1.0 if not evidence.facts else 0.0))
    return DebateArg(
        pain_id=pain.pain_id,
        side="defense",
        claim=(
            f"The case currently has {source_count} unique source"
            f"{'s' if source_count != 1 else ''} and {len(evidence.facts)} independent sources. "
            "Do not infer a large market until recurrence, buyer authority, and existing alternatives are verified."
        ),
        citations=list(dict.fromkeys(pain.evidence_urls))[:8],
        swot=SWOT(
            strengths=[],
            weaknesses=["Market size and buyer authority are unverified"],
            opportunities=[],
            threats=["Existing products or manual habits may be good enough"],
        ),
        score_1_10=score,
    )


async def prosecutor(pain: PainCandidate, evidence: EvidencePack) -> DebateArg:
    if not llm.llm_configured():
        return _fallback_prosecutor(pain)
    urls = {fact["url"] for fact in evidence.facts if isinstance(fact.get("url"), str)}
    sys = 'You are the PROSECUTOR: argue this pain is WORTH SOLVING as a startup. Cite only URLs supplied in the evidence packet. Return JSON {"claim","citations":[],"swot":{"strengths":[],"weaknesses":[],"opportunities":[],"threats":[]},"score_1_10":0}.'
    user = f"Pain: {pain.title}\nDesc: {pain.description}\nUpvotes={pain.upvotes} comments={pain.num_comments} posts={pain.post_count} WTP={pain.willingness_to_pay_signal}\nEvidence: {[f['claim'] + ' ' + f['url'] for f in evidence.facts[:5]]}"
    try:
        data = await llm.chat_json(sys, user, model=settings.OPENAI_MODEL)
    except Exception as exc:  # noqa: BLE001 - deterministic scoring keeps the run publishable
        log.warning("prosecutor_llm_failed_fallback", error=str(exc))
        return _fallback_prosecutor(pain)
    return _parse_arg(data if isinstance(data, dict) else {}, pain.pain_id, "prosecutor", urls)


async def defense(pain: PainCandidate, evidence: EvidencePack) -> DebateArg:
    if not llm.llm_configured():
        return _fallback_defense(pain, evidence)
    urls = {fact["url"] for fact in evidence.facts if isinstance(fact.get("url"), str)}
    sys = 'You are the DEFENSE: argue this pain is NOT worth solving (crowded, low WTP, fad, hard distribution). Cite only URLs supplied in the evidence packet. Return JSON {"claim","citations":[],"swot":{"strengths":[],"weaknesses":[],"opportunities":[],"threats":[]},"score_1_10":0} where score = how strong the counter-case is.'
    user = f"Pain: {pain.title}\nDesc: {pain.description}\nIncumbents: {pain.current_solutions_mentioned}\nEvidence: {[f['claim'] + ' ' + f['url'] for f in evidence.facts[:5]]}"
    try:
        data = await llm.chat_json(sys, user, model=settings.OPENAI_MODEL)
    except Exception as exc:  # noqa: BLE001 - deterministic scoring keeps the run publishable
        log.warning("defense_llm_failed_fallback", error=str(exc))
        return _fallback_defense(pain, evidence)
    return _parse_arg(data if isinstance(data, dict) else {}, pain.pain_id, "defense", urls)
