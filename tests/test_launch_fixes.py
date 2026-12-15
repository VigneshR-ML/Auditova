from auditova.api.contracts import WaitlistInput
from auditova.models import PainCandidate
from auditova.worth_gate import pain_to_gate_state


def test_waitlist_use_case_optional() -> None:
    for extra in ({}, {"useCase": ""}, {"useCase": "  "}):
        item = WaitlistInput(email="a@b.co", consent=True, source="landing", **extra)
        assert item.useCase == "Not provided"


def test_gate_state_has_pain_id() -> None:
    pain = PainCandidate(
        pain_id="p1", title="t", description="d", niche="n", subreddit="x", evidence_urls=[]
    )
    assert pain_to_gate_state(pain)["pain_id"] == "p1"
