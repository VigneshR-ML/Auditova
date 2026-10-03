from __future__ import annotations

import asyncio
from datetime import UTC, datetime

from auditova.intelligence import IntelligencePipeline
from auditova.sources.types import Attribution, RawItem


def item(source: str, ext: str, title: str, text: str, url: str, **kw) -> RawItem:
    return RawItem(
        source=source,
        external_id=ext,
        title=title,
        text=text,
        attribution=Attribution(source=source, canonical_url=url, author="A. Author"),
        published_at=kw.get("published_at", datetime(2026, 1, 1, tzinfo=UTC)),
        metadata=kw.get("metadata", {}),
    )


def main() -> None:
    items = [
        item(
            "openalex",
            "doi:10.1/a",
            "Clinician burnout is documented at scale",
            "A systematic review of clinician burnout reports 43% prevalence across "
            "emergency departments. Compared to current scheduling tools, teams report "
            "shift fatigue and turnover. Pricing for existing tools starts at $29 per "
            "user per month.",
            "https://doi.org/10.1/a",
        ),
        item(
            "crossref",
            "doi:10.1/b",
            "Burnout in emergency medicine: a longitudinal review",
            "Independent longitudinal work confirms clinician burnout and shift fatigue. "
            "Existing scheduling alternatives cost $49 per seat monthly.",
            "https://doi.org/10.1/b",
        ),
        item(
            "arxiv",
            "2401.0001",
            "Rota fatigue and clinical error rates",
            "We examine rota fatigue. Documentation burden and staffing gaps drive error "
            "rates. Alternatives are priced at $19 per user per month.",
            "https://arxiv.org/abs/2401.0001",
        ),
        item(
            "europe_pmc",
            "PMC123",
            "Retention costs in emergency nursing",
            "Retention costs are estimated from survey data; docs compare 3 tools.",
            "https://europepmc.org/article/PMC/PMC123",
        ),
        item(
            "producthunt",
            "ph-1",
            "Rota fatigue tracker",
            "A new rota fatigue tracker launched today.",
            "https://producthunt.com/posts/rota-fatigue-tracker",
        ),
    ]
    pipeline = IntelligencePipeline()
    outcome = asyncio.run(pipeline.run(items, case_id="case-1", run_id="run-1"))
    payload = outcome.as_dict()
    print("corpus accepted:", len(outcome.evidence), "rejected:", outcome.ingest.rejected_count)
    print("clusters:", len(outcome.clusters.clusters), "skipped:", outcome.clusters.skipped_low_support)
    print("competitors:", [(c.domain, c.price_known) for c in outcome.competitors.competitors])
    print("audit passed:", outcome.audit_passed, "coverage_bps:", outcome.audit.coverage_bps)
    for failure in outcome.audit.failures:
        print("  FAIL", failure.code, failure.path, failure.detail)
    for verdict in outcome.verdicts:
        print("verdict:", verdict.cluster_key, verdict.verdict, verdict.activation, verdict.score)
        for gate in verdict.gates:
            print("   ", gate.code, gate.status, "|", gate.rationale)
    print("cost:", float(outcome.cost_ledger.total()), outcome.cost_ledger.breakdown())
    print("manifest:", outcome.manifest.manifest_id)
    assert payload["manifest"]["policy_signature"]


if __name__ == "__main__":
    main()