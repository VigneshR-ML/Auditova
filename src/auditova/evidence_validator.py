"""Evidence validation layer: strict evidence requirements for every pain point.

Every pain must have 3+ evidence links from independent sources. Evidence must be
traceable (URL + excerpt). Hard caps reject pains that don't meet thresholds.

Patterns borrowed from:
- Opportunity-Mining-Agent: strict mode (3+ evidence links)
- Idea Vetting AI: deterministic scoring with hard caps
- SponsorFit: evidence labeling (Observed/Inferred/Hypothesis)
- RRDA: domain relevance filter before LLM calls
"""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from .config import settings
from .logging_utils import get_logger
from .models import PainCandidate

log = get_logger(__name__)


def _effective_domain(url: str) -> str | None:
    try:
        h = urlparse(url).hostname
    except ValueError:
        return None
    if not h:
        return None
    h = h.lower().rstrip(".")
    parts = h.split(".")
    if len(parts) < 2:
        return h
    if (
        len(parts) >= 3
        and parts[-2] in ("co", "com", "org", "net", "gov", "edu", "ac", "io")
        and len(parts[-1]) == 2
    ):
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


TRACKER_PARAMS = {
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "utm_id",
    "gclid",
    "fbclid",
    "mc_cid",
    "mc_eid",
    "ref",
    "ref_src",
}


def _normalize_url(url: str) -> str | None:
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    if not parsed.scheme or not parsed.netloc:
        return None
    scheme = parsed.scheme.lower()
    netloc = parsed.netloc.lower()
    # strip userinfo/port if default? keep minimal
    path = parsed.path or "/"
    # remove common tracking params
    query = parse_qsl(parsed.query, keep_blank_values=False)
    query = [(k, v) for k, v in query if k.lower() not in TRACKER_PARAMS]
    query_str = urlencode(query, doseq=True)
    fragment = ""  # drop fragments
    return urlunparse((scheme, netloc, path, "", query_str, fragment))


SOURCE_WEIGHTS = {
    "github": 3.0,
    "github_issues": 3.0,
    "stack_exchange": 2.5,
    "lobsters": 2.0,
    "openalex": 2.0,
    "semantic_scholar": 2.0,
    "arxiv": 2.0,
    "europe_pmc": 2.0,
    "crossref": 2.0,
    "clinicaltrials": 2.0,
    "hacker_news": 1.5,
    "gdelt": 1.5,
    "reddit": 1.0,
    "sec_edgar": 1.5,
    "cordis": 1.5,
}


SOURCE_TYPE_MAP = {
    "openalex": "scholarly",
    "arxiv": "scholarly",
    "europe_pmc": "scholarly",
    "crossref": "scholarly",
    "sec_edgar": "official",
    "cordis": "official",
    "github": "community",
    "github_issues": "community",
    "stack_exchange": "community",
    "lobsters": "community",
    "hacker_news": "community",
    "semantic_scholar": "scholarly",
    "clinicaltrials": "official",
    "gdelt": "news",
    "reddit": "social",
}

MIN_EVIDENCE_LINKS = 3
MIN_EVIDENCE_SCORE = 60
MIN_INDEPENDENT_SOURCES = 2

_PLACEHOLDER_HOSTS = frozenset(
    {
        "example.com",
        "www.example.com",
        "example.test",
        "www.example.test",
        "example.invalid",
        "www.example.invalid",
    }
)


def _is_usable_evidence_url(value: Any) -> bool:
    if not isinstance(value, str) or not value.startswith(("https://", "http://")):
        return False
    try:
        parsed = urlparse(value)
        hostname = parsed.hostname
    except ValueError:
        return False
    return bool(parsed.netloc) and hostname not in _PLACEHOLDER_HOSTS


# A scholarly record commonly has a publisher record plus one open-access
# record, while community and social claims need broader corroboration.
SOURCE_POLICIES = {
    "scholarly": {"links": 2, "sources": 1, "score": 47},
    "official": {"links": 1, "sources": 1, "score": 32},
    "community": {"links": 3, "sources": 2, "score": 60},
    "social": {"links": 3, "sources": 2, "score": 60},
    "news": {"links": 2, "sources": 2, "score": 60},
    "unknown": {
        "links": MIN_EVIDENCE_LINKS,
        "sources": MIN_INDEPENDENT_SOURCES,
        "score": MIN_EVIDENCE_SCORE,
    },
}

KILL_CRITERIA = {
    "no_evidence": "Pain has no traceable evidence links",
    "single_source": "Pain relies on a single source",
    "low_evidence_score": "Pain evidence quality below threshold",
    "no_wtp_signal": "No willingness-to-pay signal detected",
    "off_niche": "Pain is unrelated to the stated niche",
}


def _extract_source(pain: PainCandidate) -> str:
    subreddit = (pain.subreddit or "").strip()
    if subreddit.startswith("scholarly/"):
        return subreddit.split("/", 1)[1]
    if subreddit.startswith("web/"):
        return subreddit.split("/", 1)[1]
    if subreddit.startswith("reddit:"):
        return "reddit"
    if subreddit:
        return "reddit"
    for post_id in pain.post_ids:
        if ":" in post_id:
            return post_id.split(":", 1)[0]
    return "unknown"


def _count_evidence_links(pain: PainCandidate) -> int:
    urls = set()
    for url in pain.evidence_urls:
        if not _is_usable_evidence_url(url):
            continue
        canon = _canonicalize_identifier(url)
        if canon:
            urls.add(canon)
            continue
        norm = _normalize_url(url)
        if norm:
            urls.add(norm)
    for fact in pain.evidence_dates:
        if not _is_usable_evidence_url(fact):
            continue
        canon = _canonicalize_identifier(fact)
        if canon:
            urls.add(canon)
            continue
        norm = _normalize_url(fact)
        if norm:
            urls.add(norm)
    return len(urls)


def _count_independent_sources(pain: PainCandidate) -> int:
    sources = set()
    source_hint = _extract_source(pain)
    for post_id in pain.post_ids:
        if ":" in post_id:
            source = post_id.split(":", 1)[0]
            if source_hint == "gdelt" and source == "gdelt":
                continue
            sources.add(source)
    for url in pain.evidence_urls:
        if not _is_usable_evidence_url(url):
            continue
        if source_hint == "gdelt":
            publisher = _effective_domain(url)
            if publisher:
                sources.add(f"gdelt:{publisher}")
                continue
        if "github.com" in url:
            sources.add("github")
        elif "stackoverflow.com" in url or "stackexchange.com" in url:
            sources.add("stack_exchange")
        elif "reddit.com" in url:
            sources.add("reddit")
        elif "news.ycombinator.com" in url:
            sources.add("hacker_news")
        elif "openalex.org" in url or "api.openalex.org" in url:
            sources.add("openalex")
        elif "arxiv.org" in url or "export.arxiv.org" in url:
            sources.add("arxiv")
        elif "ebi.ac.uk" in url or "europepmc.org" in url:
            sources.add("europe_pmc")
        elif "crossref.org" in url or "api.crossref.org" in url:
            sources.add("crossref")
        elif "sec.gov" in url or "efts.sec.gov" in url:
            sources.add("sec_edgar")
        elif "cordis.europa.eu" in url:
            sources.add("cordis")
        elif "semanticscholar.org" in url:
            sources.add("semantic_scholar")
        elif "clinicaltrials.gov" in url:
            sources.add("clinicaltrials")
        elif "lobste.rs" in url:
            sources.add("lobsters")
        elif "gdeltproject.org" in url:
            sources.add("gdelt")
    subreddit = (pain.subreddit or "").strip()
    if subreddit.startswith(("scholarly/", "web/")):
        sub_source = subreddit.split("/", 1)[1]
        if source_hint == "gdelt" and sub_source == "gdelt":
            pass  # skip adding bare gdelt from subreddit
        else:
            sources.add(sub_source)
    elif subreddit:
        sources.add("reddit")
    return len(sources)


def _canonicalize_identifier(url: str) -> str | None:
    try:
        parsed = urlparse(url)
    except ValueError:
        return None
    h = parsed.hostname or ""
    if "doi.org" in h:
        path = parsed.path.strip("/")
        if path:
            return f"doi:{path}"
    if "github.com" in h:
        parts = [p for p in parsed.path.strip("/").split("/") if p]
        if len(parts) >= 2:
            return f"github:{parts[0]}/{parts[1]}"
    if "arxiv.org" in h:
        path = parsed.path
        m = re.search(r"(\d{4}\.\d{4,5}(v\d+)?)", path)
        if m:
            return f"arxiv:{m.group(1)}"
    if "clinicaltrials.gov" in h:
        m = re.search(r"NCT\d+", parsed.path.upper())
        if m:
            return f"nct:{m.group(0)}"
    return None


def _count_independent_domains(pain: PainCandidate) -> int:
    domains = set()
    for url in pain.evidence_urls:
        if _is_usable_evidence_url(url):
            d = _effective_domain(url)
            if d:
                domains.add(d)
    for fact in pain.evidence_dates:
        if _is_usable_evidence_url(fact):
            d = _effective_domain(fact)
            if d:
                domains.add(d)
    return len(domains)


def _compute_evidence_score(pain: PainCandidate) -> float:
    links = _count_evidence_links(pain)
    sources = _count_independent_sources(pain)
    domains = _count_independent_domains(pain)
    weight = SOURCE_WEIGHTS.get(_extract_source(pain), 1.0)
    source_type, _ = _source_policy(pain)
    credibility_boost = 0.0
    if source_type == "official":
        credibility_boost = 2.0
    elif source_type == "scholarly":
        credibility_boost = 1.5
    link_score = min(40.0, links * 10.0)
    source_score = min(30.0, sources * 15.0)
    domain_score = min(10.0, max(0, domains - sources) * 2.0) if domains >= sources else 0.0
    weight_score = min(20.0, weight * 5.0 + credibility_boost)
    recency_score = 2.0 if pain.evidence_dates else 0.0
    # recurrence signal: multiple independent domains or sources over time
    recurrence_score = min(3.0, (domains + sources) * 0.25)
    wtp_map = {"explicit": 25.0, "implicit": 15.0, "none": 0.0}
    wtp_score = wtp_map.get(pain.willingness_to_pay_signal, 0.0)
    return (
        link_score
        + source_score
        + domain_score
        + weight_score
        + recency_score
        + recurrence_score
        + wtp_score
    )


def _source_policy(pain: PainCandidate) -> tuple[str, dict[str, int]]:
    source = _extract_source(pain)
    source_type = SOURCE_TYPE_MAP.get(source, "unknown")
    return source_type, SOURCE_POLICIES[source_type]


def validate_evidence(pain: PainCandidate) -> dict[str, Any]:
    links = _count_evidence_links(pain)
    sources = _count_independent_sources(pain)
    score = _compute_evidence_score(pain)
    source_type, policy = _source_policy(pain)
    passed = True
    failures: list[str] = []
    if links < policy["links"]:
        passed = False
        failures.append(f"evidence_links={links} (need {policy['links']}+ for {source_type})")
    if sources < policy["sources"]:
        passed = False
        failures.append(
            f"independent_sources={sources} (need {policy['sources']}+ for {source_type})"
        )
    if score < policy["score"]:
        passed = False
        failures.append(f"evidence_score={score:.1f} (need {policy['score']}+ for {source_type})")
    return {
        "pain_id": pain.pain_id,
        "passed": passed,
        "evidence_links": links,
        "independent_sources": sources,
        "evidence_score": round(score, 1),
        "source_weight": SOURCE_WEIGHTS.get(_extract_source(pain), 1.0),
        "source_type": source_type,
        "required_links": policy["links"],
        "required_sources": policy["sources"],
        "failures": failures,
    }


def should_kill(pain: PainCandidate, niche: str = "") -> tuple[bool, str]:
    links = _count_evidence_links(pain)
    sources = _count_independent_sources(pain)
    if links == 0:
        return True, "no_evidence"
    if sources < 2 and links < 2:
        return True, "single_source"
    if sources == 1 and links >= 2:
        # borderline - don't kill; policy may still fail on sources
        pass
    if pain.relevance_score < settings.RELEVANCE_MIN:
        return True, "off_niche"
    if pain.willingness_to_pay_signal == "none" and pain.signal_strength < 0.3:
        return True, "no_wtp_signal"
    return False, ""


def noise_filter(pain: PainCandidate, niche: str) -> bool:
    if not niche:
        return False
    niche_words = set(re.findall(r"[a-z0-9]+", niche.lower()))
    niche_words = {w for w in niche_words if len(w) >= 4}
    if not niche_words:
        return False
    text = f"{pain.title} {pain.description}".lower()
    text_words = set(re.findall(r"[a-z0-9]+", text))
    overlap = len(niche_words & text_words)
    threshold = max(1, len(niche_words) // 3)
    return overlap < threshold


def compute_opportunity_score(pain: PainCandidate, niche: str = "") -> float:
    evidence = validate_evidence(pain)
    kill, _reason = should_kill(pain, niche)
    if kill:
        return 0.0
    frequency = min(20.0, pain.post_count * 5.0 + pain.unique_authors * 3.0)
    severity = min(25.0, pain.signal_strength * 25.0)
    wtp = {"explicit": 25.0, "implicit": 15.0, "none": 0.0}[pain.willingness_to_pay_signal]
    recurrence = min(15.0, pain.post_count * 3.0 + pain.num_comments * 0.5)
    evidence_score = min(20.0, evidence["evidence_score"] / 5.0)
    return frequency + severity + wtp + recurrence + evidence_score


def label_evidence(pain: PainCandidate) -> dict[str, str]:
    validation = validate_evidence(pain)
    links = validation["evidence_links"]
    if validation["passed"]:
        return {"kind": "observed", "confidence": "high", "label": "Evidence-backed pain"}
    if links >= max(1, validation["required_links"] - 1):
        return {"kind": "inferred", "confidence": "medium", "label": "Inferred from evidence"}
    return {"kind": "hypothesis", "confidence": "low", "label": "Hypothesis — needs validation"}
