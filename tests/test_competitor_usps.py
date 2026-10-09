"""Tests for the seven integrated competitor USPs (one section per row)."""

from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace

import pytest
from starlette.requests import Request

from auditova.api import main as api_main
from auditova.api.contracts import CampaignContent
from auditova.courtroom.debate import DebateArg
from auditova.courtroom.judge import judge_one
from auditova.courtroom.researcher import gather_evidence
from auditova.decision import BUILD, PASS, TEST, WATCH, assess_demand, decide
from auditova.dedup import dedup_and_aggregate
from auditova.learning import diff_verdicts, summarize_campaign_signals
from auditova.models import EvidencePack, GateVerdict, PainCandidate
from auditova.normalize import (
    evidence_date,
    extract_switching_friction,
    extract_voice_phrases,
)
from auditova.scout import _scope_context
from auditova.security import Principal
from auditova.store.orm import Subscription
from auditova.store.repository import Database
from auditova.validation_design import design_validation, draft_campaign_content


def _pain(**overrides) -> PainCandidate:
    values = {
        "title": "Manual invoice follow-up wastes hours every week",
        "description": "Manual follow-up is painful and I hate chasing clients.",
        "niche": "invoice follow-up",
        "subreddit": "freelance",
        "post_url": "https://example.test/p/1",
        "post_ids": ["reddit:1"],
        "evidence_urls": ["https://example.test/p/1"],
        "post_count": 1,
        "unique_authors": 1,
        "willingness_to_pay_signal": "none",
        "run_id": "run-1",
    }
    values.update(overrides)
    return PainCandidate(**values)


def _gate(**overrides) -> GateVerdict:
    values = {
        "pain_id": "p1",
        "choice": "worth_solving",
        "p": 0.7,
        "confidence": 0.7,
        "reasons": ["frequency=0.70"],
        "constraint_scores": {
            "frequency": 0.7,
            "severity": 0.7,
            "willingness_to_pay": 0.65,
            "addressability": 0.7,
            "market_breadth": 0.7,
            "competition_saturation": 0.7,
            "evergreen": 0.7,
            "acquisition_clarity": 0.7,
            "monetizability": 0.7,
            "technical_feasibility": 0.75,
        },
    }
    values.update(overrides)
    return GateVerdict(**values)


# Row 1: fast idea decision -------------------------------------------------


def test_decide_maps_gate_and_demand_to_build_test_watch_pass() -> None:
    validated = _pain(demand_level="validated", independent_sources=3)
    assert decide(validated, _gate(), 8.0)[0] == BUILD
    assert decide(validated, _gate(), 6.0)[0] == TEST
    assert decide(_pain(), _gate(choice="need_more_evidence"), 6.0)[0] == TEST
    assert decide(_pain(), _gate(choice="need_more_evidence"), 4.0)[0] == WATCH
    assert decide(_pain(), _gate(choice="not_worth"), 2.0)[0] == PASS
    assert decide(_pain(), None, 4.0)[0] == WATCH


def test_decide_always_names_overturn_conditions() -> None:
    verdict, overturn = decide(_pain(), _gate(), 8.0)
    assert verdict == TEST  # demand is unproven, so no Build
    assert overturn
    assert any("demand is unproven" in condition for condition in overturn)


# Row 2: live pain discovery -------------------------------------------------


def test_dedup_marks_cross_source_repeated_wtp_pain_as_validated() -> None:
    first = _pain(
        post_ids=["github:1"],
        evidence_urls=["https://github.com/acme/invoicer"],
        subreddit="web/github",
        post_count=2,
        unique_authors=2,
        willingness_to_pay_signal="explicit",
    )
    second = _pain(
        title="Manual invoice follow-up wastes hours each week",
        post_ids=["openalex:w123"],
        evidence_urls=["https://api.openalex.org/works/w123"],
        subreddit="scholarly/openalex",
        post_count=1,
        unique_authors=1,
        willingness_to_pay_signal="explicit",
    )
    out = dedup_and_aggregate([first, second], threshold=0.5)

    assert len(out) == 1
    assert out[0].demand_level == "validated"
    assert out[0].independent_sources >= 2


def test_single_source_pain_without_wtp_stays_unproven() -> None:
    out = dedup_and_aggregate([_pain()], threshold=0.5)

    assert out[0].demand_level == "unproven"
    assert assess_demand(_pain())[0] == "unproven"


# Row 3: cited market brief --------------------------------------------------


@pytest.mark.asyncio
async def test_evidence_facts_carry_collection_dates() -> None:
    pain = _pain(
        evidence_dates={"https://example.test/p/1": "2026-10-01T00:00:00+00:00"},
        current_solutions_mentioned=["Acme"],
    )
    pack = await gather_evidence(pain)

    assert pack.facts[0]["collected_at"] == "2026-10-01T00:00:00+00:00"
    assert pack.competitors[0]["name"] == "Acme"
    assert pack.competitors[0]["proof"]
    assert pack.competitors[0]["url"] == pain.post_url


@pytest.mark.asyncio
async def test_evidence_facts_omit_dates_when_unknown() -> None:
    pack = await gather_evidence(_pain())

    assert "collected_at" not in pack.facts[0]


def test_evidence_date_normalizes_provider_formats() -> None:
    assert evidence_date("2025-11-24") == "2025-11-24T00:00:00+00:00"
    assert evidence_date("2026-02-18 16:58:36") == "2026-02-18T16:58:36+00:00"
    assert evidence_date(1710000000) == "2024-03-09T16:00:00+00:00"
    assert evidence_date("1710000000") == "2024-03-09T16:00:00+00:00"
    assert evidence_date("") is None
    assert evidence_date("not a date") is None
    assert evidence_date(None) is None


# Row 4: audience language ----------------------------------------------------


def test_voice_phrases_keep_customer_words_verbatim() -> None:
    phrases = extract_voice_phrases(
        "Invoices take all day",
        'I hate chasing clients every Friday. "Never again," I said.',
        ["We still copy paste into sheets."],
    )

    assert "Never again," in phrases
    assert any("I hate chasing clients" in phrase for phrase in phrases)
    assert any("copy paste" in phrase for phrase in phrases)


def test_voice_phrases_empty_without_customer_voice() -> None:
    assert extract_voice_phrases("Market overview", "A neutral description.") == []


@pytest.mark.asyncio
async def test_normalize_posts_populates_voice_of_customer() -> None:
    from auditova.models import RawPost
    from auditova.normalize import normalize_posts

    posts = [
        RawPost(
            title="Manual invoice follow-up wastes hours every week",
            body='I hate chasing clients. "Nobody pays on time."',
            subreddit="freelance",
            author="op",
            url="https://example.test/p/9",
        )
    ]
    pains = await normalize_posts(posts, "invoice follow-up", "run-1")

    assert pains and pains[0].voice_of_customer
    assert pains[0].willingness_to_pay_signal in ("none", "implicit", "explicit")


# Row 5: primary validation ----------------------------------------------------


def test_design_validation_names_riskiest_unknown_and_window() -> None:
    pain = _pain(demand_level="validated", unique_authors=6)
    gate = _gate(constraint_scores={**_gate().constraint_scores, "willingness_to_pay": 0.2})
    design = design_validation(pain, gate)

    assert design.riskiest_unknown == "willingness_to_pay"
    assert design.response_window_days == 14
    assert design.target_count == 6
    assert "willingness_to_pay" not in design.hypothesis
    assert "whether buyers will pay" in design.hypothesis
    assert design.method == "paid concierge test"
    assert design.derived_from_pain_id == pain.pain_id


def test_design_validation_window_grows_with_weaker_demand() -> None:
    assert design_validation(_pain(demand_level="promising"), _gate()).response_window_days == 21
    assert design_validation(_pain(), _gate()).response_window_days == 30


def test_draft_campaign_content_is_submittable() -> None:
    pain = _pain()
    design = design_validation(pain, _gate())
    report = {
        "top5": [
            {
                "pain": pain.model_dump(mode="json"),
                "mvp_idea": "Run a paid concierge test.",
                "validation": design.model_dump(mode="json"),
            }
        ]
    }
    content = draft_campaign_content(report, pain.pain_id)

    assert content["responseOptions"] == [
        "I'd pay for a fix",
        "I have this problem",
        "Not a problem for me",
    ]
    validated = CampaignContent(**{**content, "privacyUrl": "https://example.test/privacy"})
    assert validated.primaryUnknown == "willingness to pay"
    assert str(validated.privacyUrl) == "https://example.test/privacy"


def test_draft_campaign_content_rejects_unknown_pain() -> None:
    with pytest.raises(ValueError, match="no ranked pain"):
        draft_campaign_content({"top5": []}, "missing")


# Row 6: continuous learning ----------------------------------------------------


def test_summarize_campaign_signals_counts_options_and_feedback() -> None:
    summary = summarize_campaign_signals(
        [
            {"response_value": "Interested", "feedback": "Ship it please", "contact_consent": True},
            {"response_value": "Interested", "feedback": "", "contact_consent": False},
            {"response_value": "Not interested", "feedback": None, "contact_consent": False},
        ]
    )

    assert summary["responseCount"] == 3
    assert summary["optionCounts"] == {"Interested": 2, "Not interested": 1}
    assert summary["topOption"] == "Interested"
    assert summary["topFeedback"] == ["Ship it please"]
    assert summary["consentedContacts"] == 1


def test_diff_verdicts_shows_what_moved() -> None:
    old = {
        "top5": [
            {
                "pain": {
                    "title": "Manual follow-up wastes hours",
                    "evidence_urls": ["https://a.test/1"],
                },
                "decision": "Test",
                "final_score": 6.0,
                "jev": {"choice": "need_more_evidence"},
            },
            {
                "pain": {"title": "Gone stale", "evidence_urls": ["https://a.test/old"]},
                "decision": "Watch",
                "final_score": 3.0,
            },
        ]
    }
    new = {
        "top5": [
            {
                "pain": {
                    "title": "Manual follow-up wastes hours weekly",
                    "evidence_urls": ["https://a.test/1"],
                },
                "decision": "Build",
                "final_score": 8.0,
            },
            {
                "pain": {"title": "Fresh pain emerges", "evidence_urls": ["https://a.test/2"]},
                "decision": "Test",
                "final_score": 5.5,
            },
        ]
    }
    changes = diff_verdicts(old, new)
    by_title = {change["title"]: change for change in changes}

    moved = by_title["Manual follow-up wastes hours weekly"]
    assert moved["oldDecision"] == "Test" and moved["newDecision"] == "Build"
    assert moved["changed"] is True and moved["isNew"] is False
    assert by_title["Fresh pain emerges"]["isNew"] is True
    dropped = by_title["Gone stale"]
    assert dropped.get("dropped") is True and dropped["newDecision"] == ""


def test_diff_verdicts_empty_without_two_reports() -> None:
    assert diff_verdicts(None, {"top5": []}) == []
    assert diff_verdicts({"top5": []}, {"top5": []}) == []


def test_scope_context_surfaces_validation_signals() -> None:
    context = _scope_context(
        {
            "customerHint": "Agencies",
            "validationSignals": [
                {
                    "campaignId": "c1",
                    "summary": {
                        "responseCount": 10,
                        "optionCounts": {"Interested": 7, "No": 3},
                        "topOption": "Interested",
                    },
                }
            ],
        }
    )

    assert "Validation signals: 10 responses across 1 campaigns" in context
    assert "Interested" in context


# Row 7: competitive alternatives -------------------------------------------------


def test_friction_extractor_names_switching_costs() -> None:
    friction = extract_switching_friction(
        "We are stuck with spreadsheets because migration is too risky. "
        "The renewal came up and we cannot leave our vendor."
    )

    assert any("stuck with spreadsheets" in item for item in friction)
    assert any("cannot leave" in item for item in friction)


def test_friction_extractor_empty_without_lock_in() -> None:
    assert extract_switching_friction("A calm market overview.") == []


@pytest.mark.asyncio
async def test_judge_sets_decision_validation_and_why_you() -> None:
    pain = _pain(
        demand_level="promising",
        post_count=3,
        current_solutions_mentioned=["Acme Sheets"],
        solution_approaches_inferred=["one-click follow-up import"],
        switching_friction=["We are stuck with spreadsheets."],
        willingness_to_pay_signal="implicit",
    )
    pro = DebateArg(pain_id=pain.pain_id, side="prosecutor", claim="Worth it")
    con = DebateArg(pain_id=pain.pain_id, side="defense", claim="Risky")
    ranked = await judge_one(pain, _gate(), pro, con, EvidencePack(pain_id=pain.pain_id))

    assert ranked.decision in ("Build", "Test", "Watch", "Pass")
    assert ranked.validation is not None
    assert ranked.validation.hypothesis
    assert "Acme Sheets" in ranked.why_you or "one-click follow-up import" in ranked.why_you
    assert ranked.overturn_conditions


@pytest.mark.asyncio
async def test_judge_uses_deterministic_scores_when_llm_fails(monkeypatch) -> None:
    pain = _pain(post_count=3, willingness_to_pay_signal="implicit")
    pro = DebateArg(pain_id=pain.pain_id, side="prosecutor", claim="Worth it")
    con = DebateArg(pain_id=pain.pain_id, side="defense", claim="Risky")
    monkeypatch.setattr("auditova.courtroom.judge.llm.llm_configured", lambda: True)

    async def fail(*args, **kwargs):
        raise RuntimeError("provider unavailable")

    monkeypatch.setattr("auditova.courtroom.judge.llm.chat_json", fail)
    ranked = await judge_one(pain, _gate(), pro, con, EvidencePack(pain_id=pain.pain_id))

    assert ranked.score_breakdown["pain_intensity"] == _gate().constraint_scores["severity"] * 10
    assert ranked.mvp_idea.startswith("Run a paid concierge test")


# Row 6 with a real database -----------------------------------------------------


@pytest.fixture
async def database(tmp_path: Path):
    store = Database(f"sqlite+aiosqlite:///{tmp_path / 'usps.db'}")
    await store.initialize()
    await store.ensure_principal("user-a", "a@example.com", "User A")
    yield store
    await store.dispose()


def _case_payload() -> dict:
    return {
        "title": "Invoice follow-up assistant",
        "thesis": "A relationship-aware assistant helps agencies follow up on unpaid invoices.",
        "customerHint": "Small agencies",
        "geographies": ["US"],
        "language": "en",
        "constraints": [],
        "excludedTerms": [],
        "requestedSources": ["github"],
        "depth": "brief",
        "cacheMode": "private",
    }


async def _published_case_with_report(
    database: Database, key: str, report: dict
) -> tuple[str, str]:
    _, created = await database.create_case_and_run(
        "user-a", _case_payload(), key, [{"source": "github", "status": "enabled"}]
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    for expected, next_status in (
        ("preflight", "collecting"),
        ("collecting", "normalizing"),
        ("normalizing", "deliberating"),
        ("deliberating", "judging"),
        ("judging", "publishing"),
    ):
        await database.transition_run(run.id, run.lease_token, expected, next_status, next_status)
    artifact = await database.publish_report(run.id, run.lease_token, report, 10_000, {}, {})
    return created["caseId"], artifact.id


@pytest.mark.asyncio
async def test_close_campaign_folds_signals_into_the_case(database: Database) -> None:
    case_id, report_id = await _published_case_with_report(
        database, "usp-close-0001", {"niche": "invoices", "top5": []}
    )
    campaign = await database.create_campaign(
        "user-a",
        report_id,
        {
            "slug": "usp-close-campaign",
            "content": {
                "problemStatement": "Invoice follow-up is manual.",
                "proposedOutcome": "Test an assistant for follow-up.",
                "qualificationQuestion": "Do you manage agency invoices?",
                "responseOptions": ["Interested", "Not interested"],
                "privacyUrl": "https://example.test/privacy",
            },
            "consentConfig": {"allowFeedback": True, "allowEmail": False},
            "analyticsConfig": {"allowExplicitCountry": False},
        },
        "usp-close-key",
    )
    await database.publish_campaign("user-a", campaign.id)
    await database.record_validation_response(
        campaign.slug, "Interested", "Ship it please", None, None, None, True, "abuse-1", "idem-1"
    )
    await database.record_validation_response(
        campaign.slug, "Not interested", None, None, None, None, False, "abuse-2", "idem-2"
    )

    closed = await database.close_campaign("user-a", campaign.id)
    assert closed.status == "closed"

    case = await database.get_case("user-a", case_id)
    signals = case["input"].get("validationSignals")
    assert signals and len(signals) == 1
    assert signals[0]["campaignId"] == campaign.id
    assert signals[0]["summary"]["responseCount"] == 2
    assert signals[0]["summary"]["optionCounts"] == {"Interested": 1, "Not interested": 1}


@pytest.mark.asyncio
async def test_refresh_report_carries_verdict_changes(database: Database) -> None:
    # Refreshes need quota headroom, so act as a paying user for this test.
    async with database.sessions.begin() as session:
        subscription = await session.get(Subscription, "user-a")
        assert subscription is not None
        subscription.plan_code = "pro"
        subscription.status = "active"
    pain_url = "https://example.test/p/usp"
    old_report = {
        "niche": "invoices",
        "top5": [
            {
                "pain": {
                    "pain_id": "p1",
                    "title": "Manual follow-up wastes hours",
                    "evidence_urls": [pain_url],
                },
                "decision": "Test",
                "final_score": 6.0,
                "jev": {"choice": "need_more_evidence"},
            }
        ],
    }
    case_id, _ = await _published_case_with_report(database, "usp-diff-0001", old_report)
    _, created = await database.create_case_and_run(
        "user-a",
        _case_payload(),
        "usp-diff-0002",
        [{"source": "github", "status": "enabled"}],
        refresh_case_id=case_id,
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    for expected, next_status in (
        ("preflight", "collecting"),
        ("collecting", "normalizing"),
        ("normalizing", "deliberating"),
        ("deliberating", "judging"),
        ("judging", "publishing"),
    ):
        await database.transition_run(run.id, run.lease_token, expected, next_status, next_status)
    new_report = {
        "niche": "invoices",
        "top5": [
            {
                "pain": {
                    "pain_id": "p1",
                    "title": "Manual follow-up wastes hours",
                    "evidence_urls": [pain_url],
                },
                "decision": "Build",
                "final_score": 8.0,
                "jev": {"choice": "worth_solving"},
            }
        ],
    }
    artifact = await database.publish_report(run.id, run.lease_token, new_report, 10_000, {}, {})

    changes = artifact.report["stats"]["verdictChanges"]
    assert len(changes) == 1
    assert changes[0]["oldDecision"] == "Test"
    assert changes[0]["newDecision"] == "Build"
    assert changes[0]["changed"] is True


@pytest.mark.asyncio
async def test_compatibility_key_changes_with_validation_signals(database: Database) -> None:
    plan = [{"source": "github", "status": "enabled"}]
    baseline = database._compatibility_key(_case_payload(), plan)
    with_signals = database._compatibility_key(
        {
            **_case_payload(),
            "validationSignals": [{"summary": {"responseCount": 5, "topOption": "Interested"}}],
        },
        plan,
    )
    assert baseline != with_signals


# API endpoints -------------------------------------------------------------------


def _api_request(path: str = "/") -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": path,
            "headers": [],
            "client": ("192.0.2.1", 1234),
            "server": ("testserver", 80),
            "scheme": "http",
            "query_string": b"",
        }
    )


@pytest.mark.asyncio
async def test_close_campaign_endpoint() -> None:
    class CloseDatabase:
        async def close_campaign(self, owner_id: str, campaign_id: str):
            assert (owner_id, campaign_id) == ("user-a", "camp-1")
            return SimpleNamespace(id="camp-1", status="closed")

        def campaign_projection(self, campaign) -> dict:
            return {"id": campaign.id, "status": campaign.status}

    principal = Principal(user_id="user-a", email=None, display_name=None)
    body = await api_main.close_campaign_endpoint(
        "camp-1",
        _api_request(),
        CloseDatabase(),
        principal,  # type: ignore[arg-type]
    )

    assert body["data"] == {"id": "camp-1", "status": "closed"}
    assert body["requestId"]


@pytest.mark.asyncio
async def test_validation_draft_endpoint() -> None:
    pain = _pain(pain_id="pain-123")
    design = design_validation(pain, _gate())

    class DraftDatabase:
        async def get_report(self, owner_id: str, report_id: str):
            assert (owner_id, report_id) == ("user-a", "rep-1")
            return {
                "report": {
                    "top5": [
                        {
                            "pain": pain.model_dump(mode="json"),
                            "mvp_idea": "Run a paid concierge test.",
                            "validation": design.model_dump(mode="json"),
                        }
                    ]
                }
            }

    principal = Principal(user_id="user-a", email=None, display_name=None)
    body = await api_main.validation_draft(
        "rep-1",
        _api_request(),
        "pain-123",
        DraftDatabase(),
        principal,  # type: ignore[arg-type]
    )
    assert body["data"]["reportId"] == "rep-1"
    assert "problemStatement" in body["data"]["content"]
