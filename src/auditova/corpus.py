"""Canonical evidence corpus ingestion.

Governed adapters produce provider-neutral `RawItem` records. This module turns
them into the canonical, deduplicated, policy-checked evidence rows that every
downstream intelligence stage consumes.

Two invariants matter more than features here:

1. Nothing is stored that the source policy forbids. Records that violate a
   storage rule are rejected with a reason instead of being silently truncated.
2. Identity is content-derived. `content_hash` and the item key are stable for
   identical input, so re-ingesting the same run is idempotent and a cluster or
   market figure can always be traced to the exact records behind it.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from .logging_utils import get_logger
from .observability import tracer
from .reproducibility import PolicySnapshot, SnapshotRecord, digest_of
from .sources.types import RawItem

log = get_logger(__name__)

_WHITESPACE = re.compile(r"\s+")
_TRACKING_PARAMS = frozenset(
    {
        "utm_source",
        "utm_medium",
        "utm_campaign",
        "utm_term",
        "utm_content",
        "gclid",
        "fbclid",
        "mc_cid",
        "mc_eid",
        "ref_src",
        "ref_url",
        "igshid",
        "yclid",
    }
)
_DOI = re.compile(r"\b10\.\d{4,9}/[-._;()/:a-z0-9]+\b", re.IGNORECASE)


def normalize_text(value: str) -> str:
    """Collapse whitespace without altering the words themselves."""
    return _WHITESPACE.sub(" ", value or "").strip()


def normalize_url(url: str) -> str:
    """Canonicalise a URL for identity comparisons (not for fetching)."""
    raw = (url or "").strip()
    if not raw:
        return ""
    parsed = urlsplit(raw)
    if not parsed.scheme or not parsed.hostname:
        return raw
    scheme = "https" if parsed.scheme in {"http", "https"} else parsed.scheme.lower()
    host = parsed.hostname.lower().removeprefix("www.")
    port = f":{parsed.port}" if parsed.port and parsed.port not in {80, 443} else ""
    query_pairs = [
        (key, value)
        for key, value in _parse_query(parsed.query)
        if not key.lower().startswith("utm_") and key.lower() not in _TRACKING_PARAMS
    ]
    query = "&".join(f"{key}={value}" for key, value in sorted(query_pairs))
    path = parsed.path.rstrip("/") or "/"
    return urlunsplit((scheme, f"{host}{port}", path, query, ""))


def _parse_query(query: str) -> list[tuple[str, str]]:
    from urllib.parse import parse_qsl

    return parse_qsl(query, keep_blank_values=True)


def canonical_domain(url: str) -> str:
    host = urlsplit(url).hostname or ""
    host = host.lower().removeprefix("www.")
    return host


def content_hash(title: str, text: str, *, source: str, external_id: str) -> str:
    """Stable digest over normalised content plus its source identity."""
    normalized = f"{source}\n{external_id.strip()}\n{normalize_text(title).lower()}\n{normalize_text(text).lower()}"
    return digest_of(normalized)


def dedup_key(title: str, text: str) -> str:
    """Source-agnostic digest used to collapse the same work seen twice.

    Two providers routinely return the same article (one DOI surfaced by both
    OpenAlex and Crossref). Deduplicating on source identity alone would count
    that single work as two pieces of evidence, so this key ignores provenance
    and matches on normalised content only.
    """
    normalized = f"{normalize_text(title).lower()}\n{normalize_text(text).lower()}"
    return digest_of(normalized)


def detect_kind(item: RawItem) -> str:
    """Classify a record from its own metadata and URL, never by guesswork."""
    metadata = dict(item.metadata or {})
    explicit = metadata.get("kind") or metadata.get("document_type")
    if isinstance(explicit, str) and explicit.strip():
        return explicit.strip().lower()
    host = canonical_domain(item.attribution.canonical_url)
    if _DOI.search(item.text) or metadata.get("doi"):
        return "preprint_or_article"
    if "arxiv.org" in host:
        return "preprint"
    if metadata.get("cftype") or metadata.get("type") == "journal-article":
        return "journal_article"
    if "forum" in host or "stackexchange" in host or "stack overflow" in host.lower():
        return "community_thread"
    if item.published_at is None:
        return "undated_reference"
    return "reference"


@dataclass(frozen=True)
class StorageRule:
    """A single retention/storage constraint from source policy."""

    code: str
    description: str
    excerpt_max_chars: int | None = None
    allow_raw_snapshot: bool = False
    require_attribution: bool = True


@dataclass(frozen=True)
class CorpusPolicy:
    """Aggregate policy applied to every ingested record."""

    policy_version: str
    rules: tuple[StorageRule, ...] = ()
    snapshot: PolicySnapshot = field(
        default_factory=lambda: PolicySnapshot(policy_version="corpus-v1")
    )

    def rule(self, code: str) -> StorageRule | None:
        return next((item for item in self.rules if item.code == code), None)

    @classmethod
    def from_snapshot(cls, snapshot: PolicySnapshot) -> CorpusPolicy:
        return cls(
            policy_version=snapshot.policy_version,
            rules=default_storage_rules(),
            snapshot=snapshot,
        )


def default_storage_rules() -> tuple[StorageRule, ...]:
    """Baseline rules: excerpts only, never full raw snapshots."""
    return (
        StorageRule(
            code="no_raw_snapshot",
            description="Full raw payloads are never persisted; excerpts only.",
            excerpt_max_chars=2_000,
            allow_raw_snapshot=False,
        ),
        StorageRule(
            code="attribution_required",
            description="Every record must retain a canonical URL and source label.",
            require_attribution=True,
        ),
        StorageRule(
            code="bounded_excerpt",
            description="Excerpts are truncated to a fixed character budget.",
            excerpt_max_chars=2_000,
        ),
    )


@dataclass
class CanonicalEvidence:
    """One deduplicated evidence record ready for persistence."""

    source: str
    external_id: str
    title: str
    excerpt: str
    canonical_url: str
    domain: str
    published_at: datetime | None
    language: str | None
    kind: str
    authors: tuple[str, ...] = ()
    license: str | None = None
    attribution_notice: str | None = None
    content_hash: str = ""
    dedup_key: str = ""
    quality: float = 0.0
    metadata: dict[str, Any] = field(default_factory=dict)

    @property
    def item_key(self) -> str:
        return f"{self.source}:{self.external_id}"

    @property
    def independence_key(self) -> str:
        """Identity used to judge corroboration.

        A DOI resolver such as doi.org fronts many unrelated publishers, so the
        host alone would collapse distinct works into one voice. Pairing the
        retrieval provider with the host keeps two providers that surfaced the
        same page countable as two independent retrieval paths.
        """
        return f"{self.source}|{self.domain or 'unknown'}"

    def as_dict(self) -> dict[str, Any]:
        return {
            "item_key": self.item_key,
            "source": self.source,
            "external_id": self.external_id,
            "title": self.title,
            "excerpt": self.excerpt,
            "canonical_url": self.canonical_url,
            "domain": self.domain,
            "published_at": self.published_at.isoformat() if self.published_at else None,
            "language": self.language,
            "kind": self.kind,
            "authors": list(self.authors),
            "license": self.license,
            "attribution_notice": self.attribution_notice,
            "content_hash": self.content_hash,
            "dedup_key": self.dedup_key,
            "independence_key": self.independence_key,
            "quality": round(self.quality, 4),
            "metadata": self.metadata,
        }


@dataclass(frozen=True)
class Rejection:
    item_key: str
    code: str
    reason: str

    def as_dict(self) -> dict[str, Any]:
        return {"item_key": self.item_key, "code": self.code, "reason": self.reason}


@dataclass
class IngestResult:
    accepted: list[CanonicalEvidence] = field(default_factory=list)
    rejected: list[Rejection] = field(default_factory=list)
    duplicates: int = 0
    snapshot: SnapshotRecord | None = None

    @property
    def rejected_count(self) -> int:
        return len(self.rejected)

    def as_dict(self) -> dict[str, Any]:
        return {
            "accepted": len(self.accepted),
            "rejected": [item.as_dict() for item in self.rejected],
            "rejected_count": self.rejected_count,
            "duplicates": self.duplicates,
            "snapshot": self.snapshot.as_dict() if self.snapshot else None,
        }


def score_quality(record: CanonicalEvidence) -> float:
    """Score evidence quality from observable properties only.

    We deliberately do not weight popularity signals such as upvotes: the corpus
    is cross-source (scholarly metadata, community threads), so a comparable,
    source-neutral rubric is required for the score to mean anything.
    """
    score = 0.0
    if record.title:
        score += 0.2
    if len(record.excerpt) >= 200:
        score += 0.25
    elif len(record.excerpt) >= 80:
        score += 0.12
    if record.canonical_url:
        score += 0.2
    if record.published_at:
        score += 0.1
    if record.authors:
        score += 0.1
    if record.domain:
        score += 0.05
    if record.license:
        score += 0.0
    if record.kind in {"journal_article", "preprint", "preprint_or_article"}:
        score += 0.1
    return round(min(score, 1.0), 4)


class CorpusIngestor:
    """Normalises, policy-checks, and deduplicates raw source records."""

    def __init__(self, policy: CorpusPolicy | None = None) -> None:
        self.policy = policy or CorpusPolicy.from_snapshot(
            PolicySnapshot(policy_version="corpus-v1")
        )

    def plan(self, items: Iterable[RawItem]) -> IngestResult:
        with tracer.span("corpus.plan", item_count=0):
            return self.ingest(items)

    def ingest(self, items: Iterable[RawItem]) -> IngestResult:
        result = IngestResult()
        seen_hashes: dict[str, str] = {}
        by_content: dict[str, CanonicalEvidence] = {}
        with tracer.span("corpus.ingest") as span:
            for item in items:
                key = f"{item.source}:{item.external_id}"
                record, rejection = self._canonicalize(item)
                if rejection is not None:
                    result.rejected.append(rejection)
                    log.warning("corpus_rejected", item_key=key, code=rejection.code)
                    continue
                assert record is not None
                if record.content_hash in seen_hashes:
                    result.duplicates += 1
                    continue
                seen_hashes[record.content_hash] = record.item_key
                # The same work often arrives from two providers. Keep the
                # lexicographically lowest key rather than the first arrival so
                # the retained copy does not depend on adapter ordering.
                incumbent = by_content.get(record.dedup_key)
                if incumbent is None or record.item_key < incumbent.item_key:
                    by_content[record.dedup_key] = record

            result.accepted = sorted(by_content.values(), key=lambda item: item.item_key)
            result.duplicates += len(seen_hashes) - len(result.accepted)

            # Manifests are sorted so the snapshot id depends on corpus content,
            # not on the order in which adapters happened to return records.
            result.snapshot = SnapshotRecord.build(
                "corpus",
                seed_parts=sorted(record.content_hash for record in result.accepted),
                item_count=len(result.accepted),
                policy=self.policy.snapshot,
                manifest={
                    "accepted": sorted(record.item_key for record in result.accepted),
                    "rejected": sorted(item.item_key for item in result.rejected),
                    "content_hashes": sorted(
                        [record.item_key, record.content_hash, record.dedup_key]
                        for record in result.accepted
                    ),
                    "rules": sorted(rule.code for rule in self.policy.rules),
                },
            )
            span.attributes.update(
                {
                    "accepted": len(result.accepted),
                    "rejected": result.rejected_count,
                    "duplicates": result.duplicates,
                    "snapshot_id": result.snapshot.snapshot_id,
                }
            )
        return result

    def _canonicalize(self, item: RawItem) -> tuple[CanonicalEvidence | None, Rejection | None]:
        key = f"{item.source}:{item.external_id}"
        title = normalize_text(item.title)
        text = normalize_text(item.text)
        if not title and not text:
            return None, Rejection(key, "empty_record", "record had no title or text")

        if not item.attribution.canonical_url:
            return None, Rejection(key, "missing_canonical_url", "no canonical URL recorded")
        if not item.attribution.source:
            return None, Rejection(key, "missing_attribution", "no source attribution recorded")

        rule = self.policy.rule("no_raw_snapshot")
        budget = rule.excerpt_max_chars if rule else 2_000
        if rule and not rule.allow_raw_snapshot and len(text) > (budget or 0):
            # Truncation is allowed and expected; the record keeps the head of the
            # text plus an explicit marker so consumers never read it as complete.
            text = f"{text[: budget or 0]}…"

        excerpt_rule = self.policy.rule("bounded_excerpt")
        excerpt_budget = excerpt_rule.excerpt_max_chars if excerpt_rule else 2_000
        excerpt = text[: excerpt_budget or 2_000]

        canonical_url = normalize_url(item.attribution.canonical_url)
        record = CanonicalEvidence(
            source=item.source,
            external_id=item.external_id.strip(),
            title=title[:500],
            excerpt=excerpt,
            canonical_url=canonical_url,
            domain=canonical_domain(canonical_url),
            published_at=item.published_at,
            language=item.language,
            kind=detect_kind(item),
            authors=_split_authors(item.attribution.author),
            license=item.attribution.license,
            attribution_notice=item.attribution.required_notice,
            content_hash=content_hash(
                title, text, source=item.source, external_id=item.external_id
            ),
            dedup_key=dedup_key(title, text),
            metadata=_clean_metadata(item.metadata),
        )
        record.quality = score_quality(record)
        if not record.title:
            # A text-only record still needs a stable display label.
            record.title = record.excerpt[:120] or record.item_key
        return record, None


def _split_authors(value: str | None) -> tuple[str, ...]:
    if not value:
        return ()
    parts = [part.strip() for part in re.split(r"[,;]| and ", value) if part.strip()]
    return tuple(dict.fromkeys(parts))[:20]


def _clean_metadata(metadata: Mapping[str, Any] | None) -> dict[str, Any]:
    """Keep only JSON-serialisable, bounded metadata."""
    cleaned: dict[str, Any] = {}
    for key, value in list((metadata or {}).items())[:40]:
        if isinstance(value, (str, int, float, bool)) or value is None:
            text = str(value)
            if len(text) > 500:
                continue
            cleaned[str(key)[:64]] = text if isinstance(value, str) else value
        elif isinstance(value, (list, tuple)):
            cleaned[str(key)[:64]] = [str(entry)[:200] for entry in list(value)[:20]]
    return cleaned


def merge_items(items: Sequence[RawItem], *others: Sequence[RawItem]) -> list[RawItem]:
    """Combine adapter batches while preserving order and dropping repeats."""
    seen: set[str] = set()
    merged: list[RawItem] = []
    for batch in (items, *others):
        for item in batch:
            key = f"{item.source}:{item.external_id}"
            if key in seen:
                continue
            seen.add(key)
            merged.append(item)
    return merged


def now_utc() -> datetime:
    return datetime.now(UTC)
