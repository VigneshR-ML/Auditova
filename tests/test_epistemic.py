from __future__ import annotations

from auditova.config import settings
from auditova.epistemic import (
    build_knowledge_ledger,
    detect_conflicts,
    falsification_criteria,
    threshold_snapshot,
)
from auditova.models import ConflictReading, FinalReport, RankedPain


def ranked(
    pain_id="p1",
    *,
    wtp="none",
    choice="need_more_evidence",
    scores=None,
    urls=None,
    decision="Watch",
    pro=7.0,
    con=5.0,
    independent=0,
):
    return {
        "pain": {
            "pain_id": pain_id,
            "title": f"Pain {pain_id}",
            "willingness_to_pay_signal": wtp,
            "evidence_urls": urls or [],
            "independent_sources": independent,
        },
        "jev": {
            "choice": choice,
            "constraint_scores": scores
            if scores is not None
            else {"willingness_to_pay": 0.25, "frequency": 0.4},
        },
        "prosecutor": {"score_1_10": pro},
        "defense": {"score_1_10": con},
        "decision": decision,
    }


def test_threshold_snapshot_records_settings_before_evaluation():
    snapshot = threshold_snapshot("run-1")
    assert snapshot["run_id"] == "run-1"
    assert snapshot["worth_threshold"] == settings.GATE_WORTH_THRESHOLD
    assert snapshot["evidence_threshold"] == settings.GATE_EVIDENCE_THRESHOLD
    assert snapshot["recorded_at"]


def test_falsification_names_weakest_evidence_backed_constraint():
    criteria = falsification_criteria(
        ranked(scores={"willingness_to_pay": 0.25, "frequency": 0.8, "evergreen": 0.1})
    )
    assert any("willingness to pay" in item for item in criteria)
    # Constants scored without evidence never generate criteria.
    assert not any("evergreen" in item for item in criteria)
    assert all(len(item) <= 200 for item in criteria)
    assert len(criteria) <= 4
    assert criteria == falsification_criteria(
        ranked(scores={"willingness_to_pay": 0.25, "frequency": 0.8, "evergreen": 0.1})
    )


def test_falsification_flags_thin_sourcing():
    criteria = falsification_criteria(ranked(urls=[], independent=0))
    assert any("second independent source" in item for item in criteria)


def test_no_conflict_without_shared_evidence():
    left = ranked("a", wtp="explicit", urls=["https://x.example/1"])
    right = ranked("b", wtp="none", urls=["https://y.example/2"])
    assert detect_conflicts([left, right]) == []


def test_wtp_split_triggered_on_shared_evidence():
    shared = ["https://x.example/1"]
    left = ranked("a", wtp="explicit", urls=shared)
    right = ranked("b", wtp="none", urls=shared)
    conflicts = detect_conflicts([left, right])
    assert [item["kind"] for item in conflicts] == ["wtp_split"]
    assert conflicts[0]["status"] == "open"
    assert conflicts[0]["evidence_urls"] == shared


def test_verdict_split_triggered_on_shared_evidence():
    shared = ["https://x.example/1"]
    left = ranked("a", choice="worth_solving", wtp="implicit", urls=shared)
    right = ranked("b", choice="not_worth", wtp="implicit", urls=shared)
    kinds = [item["kind"] for item in detect_conflicts([left, right])]
    assert "verdict_split" in kinds


def test_advocate_inversion_only_on_positive_decisions():
    assert (
        detect_conflicts([ranked("a", decision="Build", pro=4.0, con=7.0)])[0]["kind"]
        == "advocate_inversion"
    )
    assert detect_conflicts([ranked("a", decision="Pass", pro=4.0, con=7.0)]) == []


def test_conflict_ids_are_stable_and_capped():
    shared = ["https://x.example/1"]
    group = [ranked(f"p{i}", wtp="explicit" if i % 2 else "none", urls=shared) for i in range(6)]
    first = detect_conflicts(group)
    second = detect_conflicts(list(reversed(group)))
    assert sorted(item["id"] for item in first) == sorted(item["id"] for item in second)
    assert len(first) <= 10


def test_ledger_links_superseded_pains_across_versions():
    previous = {"version": 1, "top5": [ranked("old-1")]}
    current = {"version": 2, "top5": [ranked("old-1")]}
    ledger = build_knowledge_ledger(previous, current)
    kinds = [edge["kind"] for edge in ledger["edges"]]
    assert "superseded_by" in kinds
    assert ledger["version"] == 2
    assert ledger["previous_version"] == 1


def test_ledger_without_previous_version_has_no_supersede_edges():
    ledger = build_knowledge_ledger(None, {"top5": [ranked("a")]})
    assert ledger["previous_version"] is None
    assert all(edge["kind"] != "superseded_by" for edge in ledger["edges"])
    assert len(ledger["nodes"]) <= 24
    assert len(ledger["edges"]) <= 30


def test_final_report_accepts_epistemic_fields_and_old_payloads():
    pain = RankedPain(
        rank=1,
        pain={
            "pain_id": "p1",
            "title": "Pain",
            "willingness_to_pay_signal": "none",
        },
    )
    report = FinalReport(
        run_id="r1",
        niche="devtools",
        top5=[pain],
        conflicts=[ConflictReading(id="c1", kind="wtp_split", title="t", pain_ids=["p1"])],
        epistemic={"worth_threshold": 0.62},
        knowledge_graph={"nodes": [], "edges": []},
    )
    assert report.conflicts[0].status == "open"
    assert report.epistemic["worth_threshold"] == 0.62
    legacy = FinalReport(run_id="r0", niche="devtools")
    assert legacy.conflicts == [] and legacy.epistemic == {} and legacy.knowledge_graph == {}
