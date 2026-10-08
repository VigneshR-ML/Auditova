import pytest

from auditova import normalize
from auditova.config import settings
from auditova.dedup import dedup_and_aggregate, text_similarity
from auditova.models import PainCandidate, RawPost
from auditova.normalize import _is_pain_post, normalize_posts
from auditova.tools.reddit import _parse_reddit_rss


def _p(title, up=10):
    return PainCandidate(title=title, description=title, niche="t", upvotes=up, num_comments=2)


def test_dedup_merges():
    pains = [
        _p("Manual copy paste eating hours every week"),
        _p("Manual copy-paste eating hours each week", up=5),
        _p("Totally different gardening tip"),
    ]
    out = dedup_and_aggregate(pains, threshold=0.5)
    assert len(out) == 2
    assert out[0].post_count >= 1


def test_dedup_does_not_double_count_same_source():
    first = _p("Manual copy paste eating hours every week", up=100)
    first.post_ids = ["post-1"]
    first.evidence_urls = ["https://reddit.com/r/test/post-1"]
    duplicate = first.model_copy(deep=True)

    out = dedup_and_aggregate([first, duplicate], threshold=0.5)

    assert len(out) == 1
    assert out[0].upvotes == 100
    assert out[0].post_count == 1
    assert out[0].evidence_urls == ["https://reddit.com/r/test/post-1"]


def test_dedup_uses_url_when_scraper_ids_change():
    first = _p("Manual copy paste eating hours every week", up=100)
    first.post_ids = ["first-id"]
    first.evidence_urls = ["https://reddit.com/r/test/canonical"]
    duplicate = first.model_copy(deep=True)
    duplicate.post_ids = ["changed-id"]

    out = dedup_and_aggregate([first, duplicate], threshold=0.5)

    assert len(out) == 1
    assert out[0].upvotes == 100
    assert out[0].post_count == 1


def test_similarity_groups_different_wording_for_same_pain():
    first = "Handling clients with late invoices"
    second = "How do you deal with late-paying customers and unpaid invoice payments?"

    assert text_similarity(first, second) > 0.55


def test_gate_heuristic():
    from auditova.worth_gate import heuristic_score

    p = _p("Would pay for one-click fix, waste 6hrs weekly")
    p.willingness_to_pay_signal = "explicit"
    p.num_comments = 60
    v = heuristic_score(p)
    assert v.choice in ("worth_solving", "need_more_evidence", "not_worth")
    assert 0 <= v.p <= 1


def test_gate_old_import_still_works():
    from auditova.jev_client import jev_classify_batch

    assert callable(jev_classify_batch)


def test_keyless_reddit_rss_parser_keeps_real_posts_only():
    payload = """<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry><id>t5_group</id><title>A community</title><link href="https://www.reddit.com/r/group/" /></entry>
      <entry>
        <id>t3_abc123</id>
        <title>Invoices take all day</title>
        <author><name>/u/operator</name></author>
        <updated>2026-09-01T10:00:00+00:00</updated>
        <content type="html">&lt;div&gt;&lt;p&gt;Manual follow-up is painful.&lt;/p&gt;&lt;/div&gt; submitted by /u/operator</content>
        <link href="https://www.reddit.com/r/freelance/comments/abc123/invoices_take_all_day/" />
      </entry>
    </feed>"""

    posts = _parse_reddit_rss(payload, "freelance invoicing", 10)

    assert len(posts) == 1
    assert posts[0].post_id == "abc123"
    assert posts[0].subreddit == "freelance"
    assert posts[0].body == "Manual follow-up is painful."


def test_local_pain_filter_rejects_promotions():
    promotion = RawPost(title="Built a free invoicing tool - feedback needed")
    complaint = RawPost(title="Manual invoice follow-up wastes hours every week")

    assert not _is_pain_post(promotion)
    assert _is_pain_post(complaint)


@pytest.mark.asyncio
async def test_llm_normalization_still_filters_promotions_and_excluded_terms(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "test-key")

    async def fake_extract(posts, niche):
        return [{"source_index": 0, "title": "Manual invoice follow-up wastes hours"}]

    monkeypatch.setattr(normalize, "_llm_extract_batch", fake_extract)
    posts = [
        RawPost(title="Built a free invoicing tool - feedback needed"),
        RawPost(title="Manual invoice follow-up wastes hours every week"),
    ]

    assert await normalize_posts(posts, "invoice follow-up", "run-1")
    assert await normalize_posts(posts, "invoice follow-up", "run-1", ["invoice"]) == []


def test_llm_configured_accepts_either_provider(monkeypatch: pytest.MonkeyPatch):
    from auditova.llm import llm_configured

    monkeypatch.setattr(settings, "GROQ_API_KEY", "")
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "")
    assert not llm_configured()
    monkeypatch.setattr(settings, "GROQ_API_KEY", "groq-key")
    assert llm_configured()


@pytest.mark.asyncio
async def test_normalize_posts_drops_llm_skipped_off_niche(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "test-key")

    async def fake_extract(posts, niche):
        return [{"source_index": 1, "skip": True}]

    monkeypatch.setattr(normalize, "_llm_extract_batch", fake_extract)
    posts = [
        RawPost(title="Manual invoice follow-up wastes hours every week"),
        RawPost(
            title="Anyone else invoice followers for GTA tournaments?",
            body="Manual tracking is painful.",
        ),
    ]

    out = await normalize_posts(posts, "invoice follow-up", "run-1")
    assert [pain.title for pain in out] == ["Manual invoice follow-up wastes hours every week"]


def test_relevance_guard_caps_off_niche_worth():
    from auditova.worth_gate import heuristic_score

    strong = _p("Would pay for one-click fix, waste 6hrs weekly")
    strong.willingness_to_pay_signal = "explicit"
    strong.num_comments = 100
    strong.relevance_score = 0.2
    capped = heuristic_score(strong)
    assert capped.choice == "need_more_evidence"
    assert any("floor" in reason for reason in capped.reasons)
    strong.relevance_score = 0.9
    assert heuristic_score(strong).choice == "worth_solving"


def test_wtp_implicit_requires_effort_not_emotion():
    from auditova.normalize import _local_extract

    emotional = RawPost(title="I hate this, so frustrating", body="annoying every day")
    assert _local_extract(emotional, "niche", "run-1").willingness_to_pay_signal == "none"
    effort = RawPost(
        title="Manual copy paste wastes hours",
        body="looking for workaround, tried spreadsheets",
    )
    assert _local_extract(effort, "niche", "run-1").willingness_to_pay_signal == "implicit"


def test_gate_system_rejects_off_niche():
    from auditova.worth_gate import GATE_SYSTEM

    assert "unrelated" in GATE_SYSTEM and "not_worth" in GATE_SYSTEM
