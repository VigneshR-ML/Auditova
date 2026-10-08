"""Epistemic loop artefacts: pre-registered thresholds, falsification criteria,
conflict readings, and the cross-run knowledge ledger.

Every function here is deterministic: no model calls, no network, no wall-clock
dependence except an explicit recorded timestamp. The artefacts exist so a
report can answer, from its own recorded measurements, "what would prove this
wrong, what disagrees, and what changed since last time".
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from hashlib import sha256
from typing import Any

from .config import settings
from .reproducibility import VERDICT_METHODOLOGY_VERSION

EPISTEMIC_VERSION = "epistemic-v1"
MAX_FALSIFICATION_CRITERIA = 4
MAX_CONFLICTS = 10
MAX_LEDGER_NODES = 24
MAX_LEDGER_EDGES = 30

# Constraints the gate scores from a constant rather than from evidence. They
# carry no measurement, so they never generate falsification criteria.
_NON_EVIDENCE_CONSTRAINTS = frozenset({"evergreen", "technical_feasibility"})

# Human reading of each evidence-backed gate constraint: what kind of new
# evidence would move it.
_CONSTRAINT_FALSIFIERS = {
    "willingness_to_pay": (
        "explicit willingness to pay (a stated price, a paid workaround, "
        "or a pricing page) appearing in the evidence"
    ),
    "frequency": "the same pain recurring across independent sources",
    "severity": "evidence that the pain blocks work rather than irritates",
    "addressability": "evidence of a shippable scope other builders address",
    "market_breadth": "evidence of a wider audience beyond one community",
    "competition_saturation": "evidence that the space is already well served",
    "acquisition_clarity": "evidence of a reachable audience and channel",
    "monetizability": "evidence of money already changing hands nearby",
}


def _clean_text(value: Any, limit: int = 200) -> str:
    text = " ".join(str(value or "").split())
    return text[:limit]


def _as_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _top_list(report: Mapping[str, Any] | None) -> list[Any]:
    if not isinstance(report, Mapping):
        return []
    top = report.get("top5")
    return list(top) if isinstance(top, list) else []


def threshold_snapshot(run_id: str) -> dict[str, Any]:
    """Pre-registered gate thresholds: recorded before evidence is evaluated."""
    return {
        "run_id": run_id,
        "worth_threshold": settings.GATE_WORTH_THRESHOLD,
        "evidence_threshold": settings.GATE_EVIDENCE_THRESHOLD,
        "methodology_version": VERDICT_METHODOLOGY_VERSION,
        "epistemic_version": EPISTEMIC_VERSION,
        "recorded_at": datetime.now(UTC).isoformat(),
    }


def falsification_criteria(ranked: Mapping[str, Any]) -> list[str]:
    """What would prove this ranked pain wrong, derived from its measurements.

    Reads the weakest evidence-backed gate constraints plus evidence sparsity.
    Deterministic and cost-free: no model is consulted.
    """
    pain = ranked.get("pain") if isinstance(ranked.get("pain"), Mapping) else {}
    jev = ranked.get("jev") if isinstance(ranked.get("jev"), Mapping) else {}
    scores = jev.get("constraint_scores") if isinstance(jev, Mapping) else {}
    if not isinstance(scores, Mapping):
        scores = {}
    criteria: list[str] = []
    scored: list[tuple[str, float]] = []
    for name, value in scores.items():
        if name in _CONSTRAINT_FALSIFIERS and isinstance(value, (int, float)):
            scored.append((name, float(value)))
    scored.sort(key=lambda item: item[1])
    for name, score in scored[:2]:
        criteria.append(
            _clean_text(
                f"Would be refuted by {_CONSTRAINT_FALSIFIERS[name]} "
                f"(currently scores {score:.2f})."
            )
        )
    evidence_urls = pain.get("evidence_urls") if isinstance(pain, Mapping) else []
    if not isinstance(evidence_urls, list):
        evidence_urls = []
    independent = pain.get("independent_sources") if isinstance(pain, Mapping) else 0
    if not isinstance(independent, int):
        independent = 0
    if independent < 2 or len(evidence_urls) < 2:
        criteria.append(
            "Would be refuted if a second independent source fails to "
            "replicate this pain (currently thinly sourced)."
        )
    if isinstance(pain, Mapping) and pain.get("willingness_to_pay_signal") == "none":
        criteria.append(
            "Would be refuted as a no-market reading the moment explicit "
            "willingness to pay appears; its absence sustains the current verdict."
        )
    seen: set[str] = set()
    unique: list[str] = []
    for item in criteria:
        if item not in seen:
            seen.add(item)
            unique.append(item)
    return unique[:MAX_FALSIFICATION_CRITERIA]


def _evidence_set(ranked: Mapping[str, Any]) -> set[str]:
    pain = ranked.get("pain") if isinstance(ranked.get("pain"), Mapping) else {}
    urls: set[str] = set()
    if isinstance(pain, Mapping):
        for key in ("evidence_urls", "post_ids"):
            values = pain.get(key)
            if isinstance(values, list):
                urls.update(str(value) for value in values if value)
        post_url = pain.get("post_url")
        if post_url:
            urls.add(str(post_url))
    return urls


def _pain_id(ranked: Mapping[str, Any], index: int) -> str:
    pain = ranked.get("pain") if isinstance(ranked.get("pain"), Mapping) else {}
    raw = pain.get("pain_id") if isinstance(pain, Mapping) else None
    return str(raw or f"rank-{index}")


def _conflict_id(kind: str, pain_ids: list[str]) -> str:
    digest = sha256("|".join([kind, *sorted(pain_ids)]).encode()).hexdigest()
    return f"{kind}-{digest[:8]}"


def detect_conflicts(top5: list[Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Surface contradictory readings across ranked pains sharing evidence.

    Rules are deliberately narrow: same evidence, opposite measurements.
    Returns open readings for a human to retract or keep; the system never
    auto-resolves a conflict.
    """
    conflicts: list[dict[str, Any]] = []
    evidence = [_evidence_set(ranked) for ranked in top5]

    def shared(first: int, second: int) -> list[str]:
        return sorted(evidence[first] & evidence[second])[:3]

    for first in range(len(top5)):
        for second in range(first + 1, len(top5)):
            urls = shared(first, second)
            if not urls:
                continue
            left, right = top5[first], top5[second]
            left_pain = left.get("pain") if isinstance(left.get("pain"), Mapping) else {}
            right_pain = right.get("pain") if isinstance(right.get("pain"), Mapping) else {}
            left_jev = left.get("jev") if isinstance(left.get("jev"), Mapping) else {}
            right_jev = right.get("jev") if isinstance(right.get("jev"), Mapping) else {}
            pair = [_pain_id(left, first), _pain_id(right, second)]

            left_wtp = left_pain.get("willingness_to_pay_signal") if left_pain else None
            right_wtp = right_pain.get("willingness_to_pay_signal") if right_pain else None
            if {left_wtp, right_wtp} == {"explicit", "none"}:
                conflicts.append(
                    {
                        "id": _conflict_id("wtp_split", pair),
                        "kind": "wtp_split",
                        "title": "Same evidence, opposite willingness to pay",
                        "summary": (
                            "One reading finds explicit willingness to pay while the "
                            "other finds none, on shared evidence. Both cannot be "
                            "right about the same buyers."
                        ),
                        "pain_ids": pair,
                        "evidence_urls": urls,
                        "status": "open",
                    }
                )

            left_choice = left_jev.get("choice") if left_jev else None
            right_choice = right_jev.get("choice") if right_jev else None
            if {left_choice, right_choice} == {"worth_solving", "not_worth"}:
                conflicts.append(
                    {
                        "id": _conflict_id("verdict_split", pair),
                        "kind": "verdict_split",
                        "title": "Same evidence, opposite verdicts",
                        "summary": (
                            "One reading says worth solving while the other says not "
                            "worth it, on shared evidence. The disagreement is in "
                            "the judgement, not the data."
                        ),
                        "pain_ids": pair,
                        "evidence_urls": urls,
                        "status": "open",
                    }
                )

    for index, ranked in enumerate(top5):
        prosecutor = _as_mapping(ranked.get("prosecutor"))
        defense = _as_mapping(ranked.get("defense"))
        try:
            pro_score = float(prosecutor.get("score_1_10", 5.0))
            con_score = float(defense.get("score_1_10", 5.0))
        except (TypeError, ValueError):
            continue
        decision = str(ranked.get("decision") or "")
        if decision in ("Build", "Test") and con_score > pro_score:
            pair = [_pain_id(ranked, index)]
            conflicts.append(
                {
                    "id": _conflict_id("advocate_inversion", pair),
                    "kind": "advocate_inversion",
                    "title": "Defense outscores prosecution on a positive decision",
                    "summary": (
                        f"The case against scores {con_score:.1f} against the case "
                        f"for at {pro_score:.1f}, yet the decision is {decision}. "
                        "Treat the decision as contested."
                    ),
                    "pain_ids": pair,
                    "evidence_urls": sorted(evidence[index])[:3],
                    "status": "open",
                }
            )

    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for conflict in conflicts:
        if conflict["id"] not in seen:
            seen.add(conflict["id"])
            unique.append(conflict)
    return unique[:MAX_CONFLICTS]


def _normalize_title(value: Any) -> str:
    return " ".join(str(value or "").lower().split())


def build_knowledge_ledger(
    previous: Mapping[str, Any] | None, current: Mapping[str, Any]
) -> dict[str, Any]:
    """Accumulate a browsable ledger across report versions of one case.

    Nodes are pains (per version) plus shared evidence; edges record what the
    evidence supports, what contradicts, and what a newer run supersedes.
    Bounded so the payload stays small.
    """
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, Any]] = []

    def add_pain_nodes(report: Mapping[str, Any], version: int) -> list[dict[str, Any]]:
        added: list[dict[str, Any]] = []
        for position, ranked in enumerate(_top_list(report)[:5]):
            if not isinstance(ranked, Mapping):
                continue
            pain = ranked.get("pain") if isinstance(ranked.get("pain"), Mapping) else {}
            jev = ranked.get("jev") if isinstance(ranked.get("jev"), Mapping) else {}
            node_id = f"v{version}-rank-{position}"
            if isinstance(pain, Mapping) and pain.get("pain_id"):
                node_id = str(pain.get("pain_id"))
            node = {
                "id": node_id,
                "kind": "pain",
                "label": _clean_text(
                    pain.get("title") if isinstance(pain, Mapping) else f"rank {position + 1}",
                    80,
                ),
                "verdict": str(
                    ranked.get("decision") or (jev.get("choice") if jev else "") or "unknown"
                ),
                "score": ranked.get("final_score"),
                "version": version,
            }
            nodes.append(node)
            added.append(node)
        return added

    prev_version = 0
    prev_nodes: list[dict[str, Any]] = []
    if isinstance(previous, dict):
        prev_version = int(previous.get("version", 0) or 0)
        prev_nodes = add_pain_nodes(previous, prev_version)
    curr_version = int(current.get("version", prev_version + 1) or prev_version + 1)
    curr_nodes = add_pain_nodes(current, curr_version)

    evidence_nodes: dict[str, dict[str, Any]] = {}
    node_evidence: dict[str, set[str]] = {}
    prev_top = _top_list(previous if isinstance(previous, dict) else None)
    curr_top = _top_list(current)
    pairs = list(zip(prev_nodes, prev_top)) + list(zip(curr_nodes, curr_top))
    for node, ranked in pairs:
        urls = _evidence_set(ranked) if isinstance(ranked, Mapping) else set()
        node_evidence[node["id"]] = urls
        for url in sorted(urls)[:4]:
            if url not in evidence_nodes and len(evidence_nodes) < MAX_LEDGER_NODES:
                evidence_nodes[url] = {
                    "id": f"ev-{sha256(url.encode()).hexdigest()[:8]}",
                    "kind": "evidence",
                    "label": _clean_text(url, 60),
                    "version": None,
                }
    nodes.extend(evidence_nodes.values())
    for node_id, urls in node_evidence.items():
        for url in sorted(urls)[:4]:
            if url in evidence_nodes and len(edges) < MAX_LEDGER_EDGES:
                edges.append(
                    {"from": node_id, "to": evidence_nodes[url]["id"], "kind": "supported_by"}
                )

    curr_by_title = {_normalize_title(node["label"]): node for node in curr_nodes}
    for prev in prev_nodes:
        match = curr_by_title.get(_normalize_title(prev["label"]))
        if match is None:
            prev_urls = node_evidence.get(prev["id"], set())
            for curr in curr_nodes:
                if prev_urls & node_evidence.get(curr["id"], set()):
                    match = curr
                    break
        if match is not None and len(edges) < MAX_LEDGER_EDGES:
            edges.append({"from": prev["id"], "to": match["id"], "kind": "superseded_by"})

    pair_seen: set[str] = set()
    all_pains = prev_nodes + curr_nodes
    for first in range(len(all_pains)):
        for second in range(first + 1, len(all_pains)):
            first_id, second_id = all_pains[first]["id"], all_pains[second]["id"]
            key = "|".join(sorted([first_id, second_id]))
            if key in pair_seen:
                continue
            pair_seen.add(key)
            shared = node_evidence.get(first_id, set()) & node_evidence.get(second_id, set())
            if shared and len(edges) < MAX_LEDGER_EDGES:
                edges.append(
                    {
                        "from": first_id,
                        "to": second_id,
                        "kind": "shares_evidence",
                        "count": len(shared),
                    }
                )

    return {
        "version": curr_version,
        "previous_version": prev_version or None,
        "nodes": nodes[:MAX_LEDGER_NODES],
        "edges": edges[:MAX_LEDGER_EDGES],
    }
