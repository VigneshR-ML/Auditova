from auditova.evidence_validator import label_evidence, validate_evidence
from auditova.informative_graph import generate_informative_graph
from auditova.models import PainCandidate


def _pain(*, source: str, urls: list[str]) -> PainCandidate:
    return PainCandidate(
        title="Diagnostic model misses rare disease signals",
        description="Clinicians need a more reliable diagnostic workflow.",
        niche="Machine learning for healthcare diagnostics",
        subreddit=f"scholarly/{source}" if source != "reddit" else "healthcare",
        post_ids=[f"{source}:record-1"],
        evidence_urls=urls,
        relevance_score=0.9,
        signal_strength=0.8,
    )


def test_scholarly_two_links_from_one_provider_are_verified() -> None:
    pain = _pain(
        source="openalex",
        urls=[
            "https://doi.org/10.1234/example",
            "https://example.edu/paper.pdf",
        ],
    )

    result = validate_evidence(pain)

    assert result["passed"] is True
    assert result["source_type"] == "scholarly"
    assert result["required_links"] == 2
    assert result["required_sources"] == 1
    assert label_evidence(pain)["kind"] == "observed"


def test_single_scholarly_link_is_not_verified() -> None:
    pain = _pain(source="arxiv", urls=["https://arxiv.org/abs/1234.5678"])

    result = validate_evidence(pain)

    assert result["passed"] is False
    assert result["source_type"] == "scholarly"
    assert label_evidence(pain)["kind"] == "inferred"


def test_new_source_types_use_their_declared_evidence_policies() -> None:
    semantic = _pain(
        source="semantic_scholar",
        urls=[
            "https://www.semanticscholar.org/paper/paper-1",
            "https://doi.org/10.1234/paper-1",
        ],
    )
    clinical = _pain(
        source="clinicaltrials",
        urls=["https://clinicaltrials.gov/study/NCT00000001"],
    )
    news = _pain(
        source="gdelt",
        urls=["https://publisher-one.example/story", "https://publisher-two.example/story"],
    )
    news.willingness_to_pay_signal = "implicit"

    assert validate_evidence(semantic)["source_type"] == "scholarly"
    assert validate_evidence(semantic)["passed"] is True
    assert validate_evidence(clinical)["source_type"] == "official"
    assert validate_evidence(clinical)["passed"] is True
    assert validate_evidence(news)["source_type"] == "news"
    assert validate_evidence(news)["passed"] is True
    assert validate_evidence(news)["independent_sources"] == 2


def test_placeholder_evidence_urls_do_not_count_as_evidence() -> None:
    pain = _pain(
        source="openalex",
        urls=[
            "https://example.com/paper",
            "https://doi.org/10.1234/real-paper",
        ],
    )

    result = validate_evidence(pain)

    assert result["evidence_links"] == 1
    assert result["passed"] is False


def test_graph_uses_source_policy_for_verified_ratio() -> None:
    pain = _pain(
        source="europe_pmc",
        urls=[
            "https://europepmc.org/article/MED/123456",
            "https://www.ebi.ac.uk/research/paper.pdf",
        ],
    )

    graph = generate_informative_graph([pain], pain.niche, "Healthcare diagnostics")

    assert graph["nodes"][0]["support_level"] == "verified"
    assert graph["score"]["verified_ratio"] == 100.0
    assert graph["score"]["evidence_coverage"] == 100.0


def test_gdelt_two_urls_same_publisher_not_verified() -> None:
    pain = PainCandidate(
        title="Diagnostic model misses rare disease signals",
        description="Clinicians need a more reliable diagnostic workflow.",
        niche="Machine learning for healthcare diagnostics",
        subreddit="web/gdelt",
        post_ids=["gdelt:record-1"],
        evidence_urls=[
            "https://publisher-one.example/story",
            "https://publisher-one.example/related",
        ],
        relevance_score=0.9,
        signal_strength=0.8,
        willingness_to_pay_signal="implicit",
    )

    result = validate_evidence(pain)

    assert result["source_type"] == "news"
    assert result["independent_sources"] == 1
    assert result["evidence_links"] == 2
    assert result["passed"] is False
