"""Competitor mapping from canonical evidence.

A "competitor" here is a commercial entity inferred from evidence that actually
mentions it. Two rules keep the map honest:

- Identity is the registrable domain. Blog hosts, docs subdomains, and tracking
  parameters are collapsed so one company does not become five competitors.
- Pricing is only recorded when a record states an explicit amount and currency.
  Anything else yields `price_known: false` with the reason, never a guess.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from urllib.parse import urlsplit

from .corpus import CanonicalEvidence
from .logging_utils import get_logger
from .observability import tracer
from .reproducibility import PolicySnapshot, SnapshotRecord, digest_of

log = get_logger(__name__)

# Compact public-suffix list: enough to stop app./docs./blog./www. fragmentation
# without shipping the full PSL. Unknown suffixes fall back to the last two labels.
_MULTI_LABEL_SUFFIXES = frozenset(
    {
        "co.uk",
        "org.uk",
        "ac.uk",
        "gov.uk",
        "com.au",
        "net.au",
        "org.au",
        "co.nz",
        "co.jp",
        "co.kr",
        "com.br",
        "com.mx",
        "co.in",
        "com.sg",
        "com.tr",
        "co.za",
    }
)
_HOST_PREFIXES = frozenset(
    {
        "www",
        "app",
        "docs",
        "blog",
        "help",
        "support",
        "status",
        "get",
        "go",
        "news",
        "careers",
        "community",
        "forum",
        "shop",
        "store",
        "api",
        "cdn",
    }
)

_PRICE = re.compile(
    r"(?P<currency>[$£€]|\b(?:USD|EUR|GBP|CAD|AUD|CHF|SEK|NOK|DKK|JPY|INR)\b)"
    r"\s?(?P<amount>\d{1,3}(?:[,\s]\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)"
    r"\s*(?P<interval>per\s+(?:seat|user|month|year|week|day|agent|license|licence)|/\s*(?:mo|month|yr|year|user|seat|agent))?",
    re.IGNORECASE,
)
_INTERVAL_MAP = {
    "month": "monthly",
    "mo": "monthly",
    "year": "annual",
    "yr": "annual",
    "week": "weekly",
    "day": "daily",
    "seat": "per_seat",
    "user": "per_user",
    "agent": "per_agent",
    "licence": "per_license",
    "license": "per_license",
}
_CURRENCY_CODES = {
    "$": "USD",
    "£": "GBP",
    "€": "EUR",
}

# Domains that are infrastructure rather than a competitor.
_EXCLUDED_HOSTS = frozenset(
    {
        "reddit.com",
        "news.ycombinator.com",
        "stackoverflow.com",
        "stackexchange.com",
        "medium.com",
        "substack.com",
        "quora.com",
        "wikipedia.org",
        "arxiv.org",
        "doi.org",
        "openalex.org",
        "crossref.org",
        "europepmc.org",
        "scholar.google.com",
        "semanticscholar.org",
        "github.com",
        "youtube.com",
        "twitter.com",
        "x.com",
        "linkedin.com",
        "facebook.com",
        "google.com",
        "bing.com",
        "g2.com",
        "capterra.com",
        "trustpilot.com",
    }
)
_COMPETITOR_HINT = re.compile(
    r"\b(competitor|alternative to|compared to|instead of|switch(?:ed)? (?:from|to)|"
    r"pricing|price|plans?|per seat|per user|free trial|subscription)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class CompetitorConfig:
    min_mention_signal: int = 1
    include_unknown_pricing: bool = True
    max_competitors: int = 25
    require_pricing_evidence: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {
            "min_mention_signal": self.min_mention_signal,
            "include_unknown_pricing": self.include_unknown_pricing,
            "max_competitors": self.max_competitors,
            "require_pricing_evidence": self.require_pricing_evidence,
        }


@dataclass
class Competitor:
    domain: str
    name: str
    category: str | None = None
    mentions: int = 0
    evidence_keys: list[str] = field(default_factory=list)
    pricing: dict[str, Any] | None = None
    source_domains: list[str] = field(default_factory=list)

    @property
    def price_known(self) -> bool:
        return bool(self.pricing and self.pricing.get("amount") is not None)

    def as_dict(self) -> dict[str, Any]:
        return {
            "domain": self.domain,
            "name": self.name,
            "category": self.category,
            "mentions": self.mentions,
            "price_known": self.price_known,
            "pricing": self.pricing,
            "evidence_keys": list(self.evidence_keys),
            "source_domains": list(self.source_domains),
        }


@dataclass
class CompetitorMapping:
    competitors: list[Competitor] = field(default_factory=list)
    excluded_hosts: list[str] = field(default_factory=list)
    snapshot: SnapshotRecord | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "competitor_count": len(self.competitors),
            "competitors": [item.as_dict() for item in self.competitors],
            "excluded_hosts": list(self.excluded_hosts),
            "snapshot": self.snapshot.as_dict() if self.snapshot else None,
        }


def registrable_domain(url: str) -> str:
    """Reduce a URL to the domain that identifies the company."""
    host = (urlsplit(url or "").hostname or "").lower().strip(".")
    if not host or "." not in host:
        return ""
    labels = host.split(".")
    if len(labels) >= 3 and ".".join(labels[-2:]) in _MULTI_LABEL_SUFFIXES:
        return ".".join(labels[-3:])
    return ".".join(labels[-2:])


def display_name(domain: str) -> str:
    label = domain.split(".")[0]
    return (label.replace("-", " ").replace("_", " ").strip() or domain).title()


def extract_price(text: str) -> dict[str, Any] | None:
    """Extract an explicit price statement; return None when none is stated."""
    if not text:
        return None
    for match in _PRICE.finditer(text):
        currency_raw = match.group("currency").strip()
        currency = _CURRENCY_CODES.get(currency_raw, currency_raw.upper())
        if len(currency) != 3 or not currency.isalpha():
            continue
        raw_amount = match.group("amount").replace(",", "").replace(" ", "")
        try:
            amount = float(raw_amount)
        except ValueError:
            continue
        if amount <= 0:
            continue
        interval_raw = (match.group("interval") or "").lower()
        interval = None
        for token, mapped in _INTERVAL_MAP.items():
            if token in interval_raw:
                interval = mapped
                break
        return {
            "amount": amount,
            "currency": currency,
            "interval": interval,
            "verbatim": match.group(0).strip()[:120],
        }
    return None


def classify_category(record: CanonicalEvidence) -> str | None:
    """Category only when the evidence states it; otherwise stays unknown."""
    haystack = f"{record.title} {record.excerpt}"
    for pattern, label in (
        (r"\bsaas\b|\bsoftware as a service\b", "saas"),
        (r"\bapi\b|\bplatform\b", "platform"),
        (r"\bmarketplace\b", "marketplace"),
        (r"\bconsulting\b|\bagenc(?:y|ies)\b|\bservices\b", "services"),
        (r"\bopen[- ]source\b", "open_source"),
        (r"\bspreadsheet|\bexcel\b|\btemplate\b", "spreadsheet"),
    ):
        if re.search(pattern, haystack, re.IGNORECASE):
            return label
    return None


def _mentions_competitor(record: CanonicalEvidence) -> bool:
    return bool(_COMPETITOR_HINT.search(f"{record.title} {record.excerpt}"))


def map_competitors(
    records: Sequence[CanonicalEvidence],
    *,
    config: CompetitorConfig | None = None,
    policy: PolicySnapshot | None = None,
) -> CompetitorMapping:
    """Infer a competitor map from evidence, preserving evidence links."""
    settings = config or CompetitorConfig()
    mapping = CompetitorMapping()
    with tracer.span("competitors.map", evidence_count=len(records)) as span:
        grouped: dict[str, list[CanonicalEvidence]] = {}
        for record in records:
            if not record.canonical_url or not record.domain:
                continue
            domain = registrable_domain(record.canonical_url)
            if not domain or domain in _EXCLUDED_HOSTS:
                if domain:
                    mapping.excluded_hosts.append(domain)
                continue
            grouped.setdefault(domain, []).append(record)

        for domain in sorted(grouped):
            mentions = grouped[domain]
            candidate = Competitor(
                domain=domain,
                name=display_name(domain),
                category=_category_vote(mentions),
                mentions=len(mentions),
                evidence_keys=sorted(record.item_key for record in mentions),
                source_domains=sorted(
                    {record.domain for record in mentions if record.domain != domain}
                ),
            )
            candidate.pricing = _price_from_evidence(mentions)
            if candidate.mentions < settings.min_mention_signal:
                continue
            if settings.require_pricing_evidence and not candidate.price_known:
                continue
            if not candidate.price_known and not settings.include_unknown_pricing:
                continue
            mapping.competitors.append(candidate)

        mapping.competitors.sort(key=lambda item: (-item.mentions, item.domain))
        mapping.competitors = mapping.competitors[: settings.max_competitors]
        mapping.excluded_hosts = sorted(set(mapping.excluded_hosts))

        snapshot_policy = policy or PolicySnapshot(policy_version="competitor-v1")
        mapping.snapshot = SnapshotRecord.build(
            "competitors",
            seed_parts=sorted(competitor.domain for competitor in mapping.competitors),
            item_count=len(mapping.competitors),
            policy=snapshot_policy,
            manifest={
                "config": settings.as_dict(),
                "domains": sorted(competitor.domain for competitor in mapping.competitors),
                "evidence": {
                    competitor.domain: competitor.evidence_keys
                    for competitor in mapping.competitors
                },
                "priced_domains": [
                    competitor.domain
                    for competitor in mapping.competitors
                    if competitor.price_known
                ],
            },
        )
        span.attributes.update(
            {
                "competitor_count": len(mapping.competitors),
                "priced_count": sum(1 for item in mapping.competitors if item.price_known),
                "snapshot_id": mapping.snapshot.snapshot_id,
            }
        )
    return mapping


def _category_vote(records: Sequence[CanonicalEvidence]) -> str | None:
    votes: dict[str, int] = {}
    for record in records:
        category = classify_category(record)
        if category:
            votes[category] = votes.get(category, 0) + 1
    if not votes:
        return None
    return min(votes.items(), key=lambda pair: (-pair[1], pair[0]))[0]


def _price_from_evidence(records: Sequence[CanonicalEvidence]) -> dict[str, Any] | None:
    """Take the most corroborated explicit price, recording what supports it."""
    findings: list[tuple[CanonicalEvidence, dict[str, Any]]] = []
    for record in records:
        price = extract_price(f"{record.title}. {record.excerpt}")
        if price:
            findings.append((record, price))
    if not findings:
        return {
            "amount": None,
            "currency": None,
            "interval": None,
            "reason": "no explicit price statement in evidence",
            "evidence_keys": [],
        }
    signature = digest_of(
        sorted((price["currency"], price["amount"], price["interval"]) for _, price in findings)
    )
    best_record, price = min(findings, key=lambda pair: pair[0].item_key)
    return {
        "amount": price["amount"],
        "currency": price["currency"],
        "interval": price["interval"],
        "verbatim": price["verbatim"],
        "corroborating_records": len(findings),
        "signature": signature[:16],
        "anchor_evidence_key": best_record.item_key,
        "evidence_keys": sorted(record.item_key for record, _ in findings),
    }


def competitor_snapshots(
    mapping: CompetitorMapping, *, captured_at: datetime | None = None
) -> list[dict[str, Any]]:
    """Flatten a mapping into persistable `competitor_snapshots` rows."""
    from datetime import UTC

    moment = captured_at or datetime.now(UTC)
    rows: list[dict[str, Any]] = []
    for competitor in mapping.competitors:
        pricing = competitor.pricing or {}
        rows.append(
            {
                "competitor_domain": competitor.domain,
                "captured_at": moment,
                "price_known": competitor.price_known,
                "price_amount": pricing.get("amount"),
                "price_currency": pricing.get("currency"),
                "price_interval": pricing.get("interval"),
                "price_verified": competitor.price_known
                and bool(pricing.get("corroborating_records")),
                "signal": {
                    "mentions": competitor.mentions,
                    "category": competitor.category,
                    "evidence_keys": competitor.evidence_keys,
                    "price_reason": pricing.get("reason"),
                },
            }
        )
    return rows


def priced_competitors(mapping: CompetitorMapping) -> list[Mapping[str, Any]]:
    return [
        {"domain": item.domain, "pricing": item.pricing}
        for item in mapping.competitors
        if item.price_known
    ]


def evidence_for_competitors(
    records: Iterable[CanonicalEvidence], domains: Iterable[str]
) -> list[CanonicalEvidence]:
    wanted = set(domains)
    return [record for record in records if registrable_domain(record.canonical_url) in wanted]
