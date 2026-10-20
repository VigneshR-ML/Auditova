"""Build a compact, deterministic evidence graph for research reports.

The graph is intentionally derived from the same evidence validator used by
the worth gate. This keeps the report's support labels and coverage score
consistent with the source policy that produced them.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from .evidence_validator import label_evidence, validate_evidence
from .models import PainCandidate


def generate_informative_graph(
    pains: Sequence[PainCandidate],
    niche: str = "",
    topic: str = "",
) -> dict[str, Any]:
    """Return evidence nodes and aggregate support coverage for the pains."""

    nodes: list[dict[str, Any]] = []
    verified_count = 0
    evidence_link_count = 0
    required_link_count = 0

    for pain in pains:
        validation = validate_evidence(pain)
        label = label_evidence(pain)
        if validation["passed"]:
            verified_count += 1
        evidence_link_count += int(validation["evidence_links"])
        required_link_count += int(validation["required_links"])
        nodes.append(
            {
                "id": pain.pain_id,
                "label": pain.title,
                "description": pain.description,
                "support_level": "verified" if validation["passed"] else label["kind"],
                "confidence": label["confidence"],
                "evidence": validation,
            }
        )

    total = len(nodes)
    verified_ratio = round((verified_count / total) * 100, 1) if total else 0.0
    evidence_coverage = (
        round(min(1.0, evidence_link_count / required_link_count) * 100, 1)
        if required_link_count
        else 0.0
    )
    return {
        "niche": niche,
        "topic": topic,
        "nodes": nodes,
        "score": {
            "verified_ratio": verified_ratio,
            "evidence_coverage": evidence_coverage,
        },
    }
