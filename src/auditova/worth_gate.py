from __future__ import annotations

from . import llm
from .config import settings
from .logging_utils import get_logger
from .models import GateVerdict, PainCandidate

log = get_logger(__name__)

# 10 production constraints scored 0..1 by the LLM gate.
CONSTRAINTS = [
    "frequency",
    "severity",
    "willingness_to_pay",
    "addressability",
    "market_breadth",
    "competition_saturation",
    "evergreen",
    "acquisition_clarity",
    "monetizability",
    "technical_feasibility",
]


def pain_to_gate_state(pain: PainCandidate) -> dict:
    return {
        "pain_id": pain.pain_id,
        "title": pain.title,
        "description": pain.description,
        "niche": pain.niche,
        "relevance_score": pain.relevance_score,
        "upvotes": pain.upvotes,
        "num_comments": pain.num_comments,
        "post_count": pain.post_count,
        "unique_authors": pain.unique_authors,
        "velocity_per_week": pain.velocity_per_week,
        "wtp": pain.willingness_to_pay_signal,
        "emotion": pain.emotion,
        "signal_strength": pain.signal_strength,
        "solutions_mentioned": pain.current_solutions_mentioned,
    }


def heuristic_score(pain: PainCandidate) -> GateVerdict:
    """Deterministic offline fallback. Used when no LLM provider is configured."""
    scores: dict[str, float] = {}
    scores["frequency"] = min(
        1.0, (pain.post_count / 5 + pain.num_comments / 50 + pain.velocity_per_week / 5) / 3 + 0.3
    )
    scores["severity"] = min(
        1.0,
        0.35 + pain.signal_strength * 0.5 + (0.1 if pain.emotion == "angry" else 0.0),
    )
    scores["willingness_to_pay"] = {"explicit": 0.95, "implicit": 0.65, "none": 0.25}[
        pain.willingness_to_pay_signal
    ]
    scores["addressability"] = min(
        0.9,
        0.3 + pain.signal_strength * 0.35 + (0.2 if pain.solution_approaches_inferred else 0.0),
    )
    scores["market_breadth"] = min(1.0, 0.3 + pain.unique_authors / 20)
    scores["competition_saturation"] = 0.4 if len(pain.current_solutions_mentioned) > 3 else 0.7
    scores["evergreen"] = 0.7
    scores["acquisition_clarity"] = min(
        0.9,
        (0.55 if pain.subreddit else 0.35) + pain.relevance_score * 0.25,
    )
    scores["monetizability"] = scores["willingness_to_pay"]
    scores["technical_feasibility"] = 0.75
    avg = sum(scores.values()) / len(scores)
    if avg >= settings.GATE_WORTH_THRESHOLD:
        choice = "worth_solving"
    elif avg >= settings.GATE_EVIDENCE_THRESHOLD:
        choice = "need_more_evidence"
    else:
        choice = "not_worth"
    reasons = [f"{k}={v:.2f}" for k, v in scores.items()]
    guarded = relevance_guard(pain, choice)
    if guarded != choice:
        reasons.append(
            f"relevance {pain.relevance_score:.2f} below the niche floor; capped at {guarded}"
        )
    return GateVerdict(
        pain_id=pain.pain_id,
        choice=guarded,  # type: ignore[arg-type]
        p=round(avg, 3),
        confidence=round(min(0.95, 0.5 + abs(avg - 0.5)), 3),
        reasons=reasons,
        constraint_scores={k: round(v, 3) for k, v in scores.items()},
    )


GATE_SYSTEM = (
    "You are a startup opportunity filter. Score a Reddit pain on 10 constraints "
    "(frequency, severity, willingness_to_pay, addressability, market_breadth, "
    "competition_saturation, evergreen, acquisition_clarity, monetizability, technical_feasibility). "
    'Return JSON only: {"constraint_scores": {name: 0..1}, "reasons": ["..."], '
    '"choice": "worth_solving|not_worth|need_more_evidence"}. '
    "worth_solving = strong recurring pain with WTP and shippable scope. "
    "need_more_evidence = promising but thin signals. not_worth = fad, solved, or no WTP. "
    "If the pain is unrelated to the stated niche, choose not_worth and say so in reasons."
)

GATE_BATCH_SYSTEM = (
    "You are a startup opportunity filter reviewing a batch of candidate pains. "
    "For every candidate, score frequency, severity, willingness_to_pay, addressability, "
    "market_breadth, competition_saturation, evergreen, acquisition_clarity, monetizability, "
    "and technical_feasibility from 0 to 1. Return JSON only in the form "
    '{"verdicts":[{"pain_id":"...","constraint_scores":{},"reasons":[],"choice":"worth_solving|not_worth|need_more_evidence","confidence":0}]}.'
    "Do not merge candidates. If a pain is unrelated to its stated niche, choose not_worth."
)


def relevance_guard(pain: PainCandidate, choice: str) -> str:
    """Cap off-niche pains below worth_solving regardless of their average."""
    if pain.relevance_score < 0.3 and choice == "worth_solving":
        return "need_more_evidence"
    return choice


def _gate_from_data(pain: PainCandidate, data: dict) -> GateVerdict:
    raw_scores = data.get("constraint_scores", {}) or {}
    scores = {k: max(0.0, min(1.0, float(raw_scores.get(k, 0.5)))) for k in CONSTRAINTS}
    avg = sum(scores.values()) / len(scores) if scores else 0.5
    choice = data.get("choice")
    if choice not in ("worth_solving", "not_worth", "need_more_evidence"):
        if avg >= settings.GATE_WORTH_THRESHOLD:
            choice = "worth_solving"
        elif avg >= settings.GATE_EVIDENCE_THRESHOLD:
            choice = "need_more_evidence"
        else:
            choice = "not_worth"
    reasons = list(data.get("reasons", []) or [])[:8]
    guarded = relevance_guard(pain, choice)
    if guarded != choice:
        reasons.append(
            f"relevance {pain.relevance_score:.2f} below the niche floor; capped at {guarded}"
        )
    return GateVerdict(
        pain_id=pain.pain_id,
        choice=guarded,
        p=round(avg, 3),
        confidence=round(float(data.get("confidence", min(0.95, 0.5 + abs(avg - 0.5)))), 3),
        reasons=reasons,
        constraint_scores={k: round(v, 3) for k, v in scores.items()},
    )


async def gate_classify(pain: PainCandidate) -> GateVerdict:
    if not llm.llm_configured():
        return heuristic_score(pain)
    state = pain_to_gate_state(pain)
    try:
        data = await llm.chat_json(
            GATE_SYSTEM,
            f"Score this pain as JSON:\n{state}",
            model=settings.GATE_MODEL,
            max_tokens=800,
        )
        if not isinstance(data, dict):
            raise TypeError("non-dict gate response")
        return _gate_from_data(pain, data)
    except Exception as e:  # noqa: BLE001 - external LLM failure uses deterministic scoring
        log.warning("gate_llm_failed_fallback", error=str(e))
        return heuristic_score(pain)


async def gate_classify_batch(pains: list[PainCandidate]) -> list[GateVerdict]:
    if not pains:
        return []
    if not llm.llm_configured():
        return [heuristic_score(pain) for pain in pains]
    try:
        data = await llm.chat_json(
            GATE_BATCH_SYSTEM,
            f"Candidates:\n{[pain_to_gate_state(pain) for pain in pains]}",
            model=settings.GATE_MODEL,
            max_tokens=min(2400, 420 + len(pains) * 120),
        )
        rows = data.get("verdicts", []) if isinstance(data, dict) else []
        by_id = {
            row.get("pain_id"): row
            for row in rows
            if isinstance(row, dict) and isinstance(row.get("pain_id"), str)
        }
        return [
            _gate_from_data(pain, by_id[pain.pain_id])
            if pain.pain_id in by_id
            else heuristic_score(pain)
            for pain in pains
        ]
    except Exception as exc:  # noqa: BLE001 - one failed batch should not strand a run
        log.warning("gate_batch_llm_failed_fallback", error=str(exc))
        return [heuristic_score(pain) for pain in pains]


# Backwards-compatible aliases (old Jev names)
pain_to_jev_state = pain_to_gate_state
jev_classify = gate_classify
jev_classify_batch = gate_classify_batch
