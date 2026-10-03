from __future__ import annotations

from auditova.citation_audit import (
    FOREIGN_EVIDENCE,
    OVERSIZED_EVIDENCE,
    POLICY_INVALID_EVIDENCE,
    UNATTRIBUTED_EVIDENCE,
    UNKNOWN_EVIDENCE,
    UNSOURCED_MARKET_FIGURE,
    UNSUPPORTED_CLAIM,
    UNVERIFIED_COMPETITOR_PRICE,
    audit_citations_v2,
)
from auditova.worker import citation_audit


def _evidence(evidence_id: str, **overrides: object) -> dict[str, object]:
    evidence = {
        "evidence_id": evidence_id,
        "source": "openalex",
        "canonical_url": f"https://evidence.test/{evidence_id}",
        "excerpt": "Bounded source excerpt.",
        "policy_valid": True,
    }
    evidence.update(overrides)
    return evidence


def test_citation_audit_v2_reports_required_failure_categories() -> None:
    report = {
        "canonical_evidence": [
            _evidence("good"),
            _evidence("foreign"),
            _evidence("blocked", policy_valid=False),
            _evidence("unattributed", source="", canonical_url=""),
            _evidence("oversized", excerpt="x" * 1_001),
        ],
        "top5": [
            {
                "evidence_packet": {
                    "evidence_ids": ["good", "blocked", "unattributed", "oversized"]
                },
                "prosecution": {
                    "claims": [
                        {"text": "Supported claim", "citations": ["good"]},
                        {"text": "Foreign claim", "citations": ["foreign"]},
                        {"text": "Unknown claim", "citations": ["missing"]},
                        {"text": "Explicitly unknown", "unknown": True},
                    ]
                },
                "competitors": [{"name": "Incumbent", "price": "$49"}],
                "market_figures": [{"metric_code": "tam", "value": 1000000}],
            }
        ],
    }

    result = audit_citations_v2(report)
    codes = {failure.code for failure in result.failures}

    assert result.coverage_bps == 3_333
    assert FOREIGN_EVIDENCE in codes
    assert UNKNOWN_EVIDENCE in codes
    assert POLICY_INVALID_EVIDENCE in codes
    assert UNATTRIBUTED_EVIDENCE in codes
    assert OVERSIZED_EVIDENCE in codes
    assert UNVERIFIED_COMPETITOR_PRICE in codes
    assert UNSOURCED_MARKET_FIGURE in codes
    assert UNSUPPORTED_CLAIM in codes
    assert citation_audit(report) == result.coverage_bps


def test_citation_audit_v2_accepts_verified_packet_references() -> None:
    report = {
        "top5": [
            {
                "evidence_packet": {"evidence": [_evidence("good")]},
                "prosecution": {"claim": "Sourced", "citations": ["good"]},
                "defense": {"claim": "Counter case", "citations": ["good"]},
                "competitors": [
                    {
                        "name": "Incumbent",
                        "price_amount": 49,
                        "price_verified": True,
                        "price_evidence_id": "good",
                    }
                ],
                "market_stats": [{"metric_code": "tam", "value": 10, "evidence_id": "good"}],
            }
        ]
    }

    result = audit_citations_v2(report)

    assert result.passed
    assert result.coverage_bps == 10_000
