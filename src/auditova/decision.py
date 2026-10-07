"""Founder-facing decisions: demand readiness plus Build/Test/Watch/Pass verdicts.

Row 2 (live pain discovery) is enforced here: a pain is only called demand
when repetition, source independence, and paid workarounds are all present.
Row 1 (fast idea decision) maps the worth-gate plus demand evidence onto an
actionable Build/Test/Watch/Pass verdict with the uncertainties that could
overturn it. Everything is deterministic so reports stay reproducible.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any
from urllib.parse import urlsplit

from .models import GateVerdict, PainCandidate

BUILD = "Build"
TEST = "Test"
WATCH = "Watch"
PASS = "Pass"

VALIDATED = "validated"
PROMISING = "promising"
UNPROVEN = "unproven"

# Evidence hosts that map back to a governed source slug.
HOST_TO_SOURCE = {
    "github.com": "github",
    "stackoverflow.com": "stack_exchange",
    "news.ycombinator.com": "hacker_news",
    "sec.gov": "sec_edgar",
    "www.sec.gov": "sec_edgar",
    "efts.sec.gov": "sec_edgar",
    "cordis.europa.eu": "cordis",
    "api.openalex.org": "openalex",
    "openalex.org": "openalex",
    "export.arxiv.org": "arxiv",
    "arxiv.org": "arxiv",
    "ebi.ac.uk": "europe_pmc",
    "www.ebi.ac.uk": "europe_pmc",
    "api.crossref.org": "crossref",
}


def independent_source_count(pain: PainCandidate) -> int:
    """Distinct evidence origins: source slugs, mapped hosts, community voices."""
    sources: set[str] = set()
    for post_id in pain.post_ids:
        if ":" in post_id:
            sources.add(post_id.split(":", 1)[0])
    for url in pain.evidence_urls:
        try:
            host = (urlsplit(url).hostname or "").lower()
        except ValueError:
            continue
        if host:
            sources.add(HOST_TO_SOURCE.get(host, host))
    subreddit = (pain.subreddit or "").strip()
    if subreddit.startswith(("web/", "scholarly/")):
        sources.add(subreddit.split("/", 1)[1])
    elif subreddit:
        sources.add(f"reddit:{subreddit}")
    sources.discard("")
    return len(sources)


def assess_demand(pain: PainCandidate) -> tuple[str, int]:
    """Test repetition, source independence, and paid workarounds before demand."""
    independent = independent_source_count(pain)
    recurrence = pain.post_count >= 3 or pain.unique_authors >= 3
    paid_workaround = pain.willingness_to_pay_signal in ("explicit", "implicit")
    if independent >= 2 and recurrence and paid_workaround:
        return VALIDATED, independent
    if (independent >= 2 or pain.post_count >= 2) and paid_workaround:
        return PROMISING, independent
    return UNPROVEN, independent


def _constraint_items(gate: GateVerdict | Mapping[str, Any] | None) -> list[tuple[str, float]]:
    if gate is None:
        return []
    scores = (
        gate.constraint_scores
        if isinstance(gate, GateVerdict)
        else gate.get("constraint_scores") or {}
    )
    items: list[tuple[str, float]] = []
    for name, value in scores.items():
        try:
            items.append((str(name), float(value)))
        except (TypeError, ValueError):
            continue
    return items


def _gate_choice(gate: GateVerdict | Mapping[str, Any] | None) -> str:
    if gate is None:
        return ""
    choice = gate.choice if isinstance(gate, GateVerdict) else gate.get("choice", "")
    return str(choice or "")


def decide(
    pain: PainCandidate,
    gate: GateVerdict | Mapping[str, Any] | None,
    final_score: float,
) -> tuple[str, list[str]]:
    """Map gate + demand evidence onto Build/Test/Watch/Pass plus overturn conditions."""
    choice = _gate_choice(gate)
    demand = pain.demand_level or UNPROVEN
    try:
        score = float(final_score)
    except (TypeError, ValueError):
        score = 0.0
    if choice == "worth_solving" and score >= 7.0 and demand == VALIDATED:
        verdict = BUILD
    elif choice == "worth_solving" or (choice == "need_more_evidence" and score >= 5.0):
        verdict = TEST
    elif choice == "need_more_evidence" or choice == "":
        verdict = WATCH
    else:
        verdict = PASS
    overturn: list[str] = []
    weakest = sorted(_constraint_items(gate), key=lambda item: item[1])[:2]
    for name, value in weakest:
        if value < 0.6:
            overturn.append(
                f"If {name.replace('_', ' ')} ({value:.2f}) proves stronger on retest, "
                f"this {verdict} verdict may flip."
            )
    if demand != VALIDATED:
        overturn.append(
            "If recurrence and willingness to pay fail to repeat across independent "
            f"sources (demand is {demand}), downgrade this verdict."
        )
    if not overturn:
        overturn.append(
            "If a verified incumbent or a cheaper workaround surfaces, re-run this decision."
        )
    return verdict, overturn[:3]
