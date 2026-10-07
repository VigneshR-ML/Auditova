"""Derive test-ready validation plans from ranked pains (Maze/Great Question USP).

Each ranked pain becomes a hypothesis plus the riskiest unknown, the audience
to test, the method, a numeric success threshold, and a response window. The
same design prefills validation-campaign content, so the plan in the report
and the campaign in the product can never drift apart. Deterministic: no LLM.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from .models import GateVerdict, PainCandidate, ValidationDesign

RISKY_QUESTIONS = {
    "frequency": "whether the problem recurs often enough to matter",
    "severity": "whether the pain is severe enough to act on",
    "willingness_to_pay": "whether buyers will pay for relief",
    "addressability": "whether the sufferers can actually be reached",
    "market_breadth": "whether enough buyers share this problem",
    "competition_saturation": "whether incumbents already own the answer",
    "evergreen": "whether the problem persists over time",
    "acquisition_clarity": "whether a distribution channel is obvious",
    "monetizability": "whether the relief can be priced and sold",
    "technical_feasibility": "whether relief can be shipped with a small scope",
}

RESPONSE_WINDOW_DAYS = {"validated": 14, "promising": 21, "unproven": 30}

DEFAULT_RESPONSE_OPTIONS = ["I'd pay for a fix", "I have this problem", "Not a problem for me"]


def _text(value: Any, default: str = "") -> str:
    return value if isinstance(value, str) and value.strip() else default


def _pain_field(pain: PainCandidate | Mapping[str, Any], name: str, default: Any = "") -> Any:
    if isinstance(pain, Mapping):
        return pain.get(name, default)
    return getattr(pain, name, default)


def _scores(gate: GateVerdict | Mapping[str, Any] | None) -> dict[str, float]:
    raw: Mapping[str, Any] = {}
    if isinstance(gate, GateVerdict):
        raw = gate.constraint_scores
    elif isinstance(gate, Mapping):
        candidate = gate.get("constraint_scores") or {}
        raw = candidate if isinstance(candidate, Mapping) else {}
    scores: dict[str, float] = {}
    for name, value in raw.items():
        try:
            scores[str(name)] = float(value)
        except (TypeError, ValueError):
            continue
    return scores


def _audience(pain: PainCandidate | Mapping[str, Any], niche: str) -> str:
    subreddit = _text(_pain_field(pain, "subreddit")).strip()
    scope = niche or "the target workflow"
    if subreddit.startswith("web/"):
        return f"{subreddit.split('/', 1)[1].replace('_', ' ')} users searching {scope}"
    if subreddit.startswith("scholarly/"):
        return f"researchers publishing on {scope}"
    if subreddit:
        return f"r/{subreddit} members working in {scope}"
    return f"{scope} practitioners"


def design_validation(
    pain: PainCandidate | Mapping[str, Any],
    gate: GateVerdict | Mapping[str, Any] | None = None,
) -> ValidationDesign:
    """Build the test plan for one pain: hypothesis, unknown, audience, method,
    numeric threshold, and response window."""
    scores = _scores(gate)
    ordered = list(RISKY_QUESTIONS)
    riskiest = (
        min(ordered, key=lambda name: (scores.get(name, 0.5), ordered.index(name)))
        if scores
        else "willingness_to_pay"
    )
    niche = _text(_pain_field(pain, "niche"))
    wtp = _text(_pain_field(pain, "willingness_to_pay_signal"), "none")
    feasibility = scores.get("technical_feasibility", 0.75)
    if wtp == "explicit":
        method = "paid pilot"
    elif feasibility < 0.5:
        method = "concierge MVP"
    else:
        method = "paid concierge test"
    try:
        authors = int(_pain_field(pain, "unique_authors", 1) or 1)
    except (TypeError, ValueError):
        authors = 1
    target = max(3, min(10, authors))
    demand = _text(_pain_field(pain, "demand_level"), "unproven")
    window = RESPONSE_WINDOW_DAYS.get(demand, 30)
    audience = _audience(pain, niche)
    threshold = f"At least {target} target users pay for or commit to the test"
    hypothesis = (
        f"If we run a {method} for {audience}, then {threshold.lower()} within "
        f"{window} days, answering {RISKY_QUESTIONS[riskiest]}."
    )
    pain_id = _text(_pain_field(pain, "pain_id"))
    return ValidationDesign(
        hypothesis=hypothesis,
        riskiest_unknown=riskiest,
        audience=audience,
        method=method,
        success_threshold=f"{threshold} within {window} days",
        response_window_days=window,
        target_count=target,
        derived_from_pain_id=pain_id,
    )


def draft_campaign_content(
    report: Mapping[str, Any], pain_id: str, privacy_url: str = ""
) -> dict[str, Any]:
    """Prefill validation-campaign content from a report's validation design.

    Returns a CampaignContent-shaped dict. privacy_url is caller-supplied
    because it belongs to the founder's site, not the research.
    """
    top = report.get("top5") or []
    match: Mapping[str, Any] | None = None
    for item in top:
        if not isinstance(item, Mapping):
            continue
        pain = item.get("pain")
        candidate_id = ""
        if isinstance(pain, Mapping):
            candidate_id = _text(pain.get("pain_id"))
        if candidate_id == pain_id:
            match = item
            break
    if match is None:
        raise ValueError(f"report has no ranked pain {pain_id}")
    pain = match.get("pain") if isinstance(match.get("pain"), Mapping) else {}
    design_raw = match.get("validation")
    if isinstance(design_raw, Mapping):
        design = ValidationDesign(
            **{k: v for k, v in design_raw.items() if k in ValidationDesign.model_fields}
        )
    else:
        design = design_validation(pain if isinstance(pain, Mapping) else {}, None)
    title = (
        _text(pain.get("title"), "this problem") if isinstance(pain, Mapping) else "this problem"
    )
    description = _text(pain.get("description")) if isinstance(pain, Mapping) else ""
    mvp = _text(match.get("mvp_idea"))
    problem = f"{title.rstrip('.')} — {(description[:400] or title)[:400]}".strip()[:2000]
    outcome = f"{mvp} Success means {design.success_threshold}.".strip()[:2000]
    return {
        "problemStatement": problem if len(problem) >= 10 else f"{title} needs validation.",
        "proposedOutcome": outcome if len(outcome) >= 10 else f"Test demand: {design.method}.",
        "qualificationQuestion": f"Do you struggle with {title[:300]}?",
        "responseOptions": list(DEFAULT_RESPONSE_OPTIONS),
        "privacyUrl": privacy_url,
        "primaryUnknown": design.riskiest_unknown.replace("_", " "),
        "successCondition": design.success_threshold,
        "killCondition": (
            f"Fewer than {design.target_count} commit within "
            f"{design.response_window_days} days — pass."
        ),
    }
