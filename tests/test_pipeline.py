import asyncio

from auditova.config import settings
from auditova.graph import run_pipeline
from auditova.recursive import recursive_mine


def test_pipeline_offline(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "demo")
    monkeypatch.setattr(settings, "DATA_DIR", str(tmp_path))
    report = asyncio.run(run_pipeline("AI note-taking for founders", run_id="test123"))
    assert report.niche.startswith("AI")
    assert len(report.top5) == 10
    assert len({item.pain.title for item in report.top5}) == 10
    assert all(r.final_score >= 0 for r in report.top5)
    assert all("evidence_quality" in r.score_breakdown for r in report.top5)


def test_mining_respects_post_budget(monkeypatch):
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "demo")
    _, stats = asyncio.run(
        recursive_mine("AI note-taking for founders", run_id="budget", max_depth=3, max_posts=2)
    )

    assert stats["total_posts"] <= 2
    assert stats["data_mode"] == "demo"
