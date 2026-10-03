"""Deterministic pain clustering over canonical evidence.

The clusterer groups evidence records that describe the same underlying pain.
It is intentionally deterministic: identical inputs with the same seed produce
identical cluster keys and ordering, which is what makes a stored cluster
verifiable against a later rerun.

Implementation notes:
- TF-IDF + average-linkage agglomerative clustering is used when scikit-learn is
  available. It is deterministic for a fixed feature matrix, and the seed is
  recorded in the snapshot so a rerun can be compared directly.
- A dependency-free fallback (greedy token-overlap clustering) keeps the pipeline
  working in minimal/offline installs instead of failing the whole stage.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from .corpus import CanonicalEvidence
from .logging_utils import get_logger
from .observability import tracer
from .reproducibility import PolicySnapshot, SnapshotRecord, digest_of, seed_from

log = get_logger(__name__)

_TOKEN = re.compile(r"[a-z0-9]+")
_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "but",
        "by",
        "can",
        "could",
        "did",
        "do",
        "does",
        "for",
        "from",
        "had",
        "has",
        "have",
        "her",
        "him",
        "his",
        "how",
        "into",
        "its",
        "it",
        "may",
        "more",
        "most",
        "no",
        "nor",
        "not",
        "now",
        "of",
        "on",
        "or",
        "our",
        "over",
        "she",
        "should",
        "so",
        "some",
        "than",
        "that",
        "the",
        "their",
        "them",
        "then",
        "there",
        "these",
        "they",
        "this",
        "those",
        "to",
        "up",
        "was",
        "we",
        "were",
        "what",
        "when",
        "where",
        "which",
        "who",
        "why",
        "will",
        "with",
        "would",
        "you",
        "your",
    }
)


@dataclass(frozen=True)
class ClusterConfig:
    """Tunable, recorded knobs for the clustering stage."""

    min_evidence: int = 2
    similarity_threshold: float = 0.28
    max_clusters: int = 25
    min_quality: float = 0.0
    max_terms_per_cluster: int = 12

    def as_dict(self) -> dict[str, Any]:
        return {
            "min_evidence": self.min_evidence,
            "similarity_threshold": self.similarity_threshold,
            "max_clusters": self.max_clusters,
            "min_quality": self.min_quality,
            "max_terms_per_cluster": self.max_terms_per_cluster,
        }


@dataclass
class PainCluster:
    """One grouped pain with the evidence that supports it."""

    cluster_key: str
    label: str
    member_keys: list[str]
    anchor_key: str
    signal: dict[str, Any] = field(default_factory=dict)
    created_at: datetime | None = None

    @property
    def evidence_count(self) -> int:
        return len(self.member_keys)

    def as_dict(self) -> dict[str, Any]:
        return {
            "cluster_key": self.cluster_key,
            "label": self.label,
            "anchor_evidence_key": self.anchor_key,
            "member_keys": list(self.member_keys),
            "evidence_count": self.evidence_count,
            "signal": self.signal,
            "created_at": self.created_at.isoformat() if self.created_at else None,
        }


@dataclass
class ClusterResult:
    clusters: list[PainCluster] = field(default_factory=list)
    skipped_low_support: int = 0
    unclustered: list[str] = field(default_factory=list)
    snapshot: SnapshotRecord | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "cluster_count": len(self.clusters),
            "clusters": [cluster.as_dict() for cluster in self.clusters],
            "skipped_low_support": self.skipped_low_support,
            "unclustered": list(self.unclustered),
            "snapshot": self.snapshot.as_dict() if self.snapshot else None,
        }


def tokenize(text: str) -> list[str]:
    return [
        token
        for token in _TOKEN.findall((text or "").lower())
        if len(token) > 2 and token not in _STOPWORDS and not token.isdigit()
    ]


def _terms(document: Sequence[str], *, limit: int) -> list[str]:
    counts: dict[str, int] = {}
    for token in document:
        counts[token] = counts.get(token, 0) + 1
    ordered = sorted(counts.items(), key=lambda pair: (-pair[1], pair[0]))
    return [term for term, _ in ordered[:limit]]


def _label_for(members: Sequence[CanonicalEvidence], terms: Sequence[str]) -> str:
    """Prefer a representative record title over a synthesised label."""
    if members:
        ranked = sorted(
            members,
            key=lambda record: (-record.quality, -len(record.title), record.item_key),
        )
        best = ranked[0].title.strip()
        if best:
            return best[:200]
    if terms:
        return " / ".join(terms[:4])
    return "untitled pain cluster"


def _cosine(left: dict[str, float], right: dict[str, float]) -> float:
    if not left or not right:
        return 0.0
    shared = set(left) & set(right)
    if not shared:
        return 0.0
    numerator = sum(left[token] * right[token] for token in shared)
    left_norm = math.sqrt(sum(value * value for value in left.values()))
    right_norm = math.sqrt(sum(value * value for value in right.values()))
    if left_norm <= 0 or right_norm <= 0:
        return 0.0
    return numerator / (left_norm * right_norm)


def _greedy_group(
    vectors: Sequence[dict[str, float]],
    threshold: float,
) -> list[list[int]]:
    """Single-pass cosine grouping used when scikit-learn is unavailable.

    The centroid is the per-term maximum of its members, which keeps the grouping
    order-independent for a fixed input order and therefore reproducible.
    """
    groups: list[list[int]] = []
    centroids: list[dict[str, float]] = []
    for index, vector in enumerate(vectors):
        best_position = -1
        best_score = threshold
        for position, centroid in enumerate(centroids):
            score = _cosine(vector, centroid)
            if score >= best_score:
                best_score = score
                best_position = position
        if best_position == -1:
            groups.append([index])
            centroids.append(dict(vector))
        else:
            groups[best_position].append(index)
            centroid = centroids[best_position]
            for token, value in vector.items():
                centroid[token] = max(centroid.get(token, 0.0), value)
    return groups


def _agglomerative_group(
    records: Sequence[CanonicalEvidence],
    threshold: float,
) -> list[list[int]] | None:
    """Average-linkage cosine clustering; returns None when sklearn is absent."""
    try:
        from sklearn.cluster import AgglomerativeClustering  # type: ignore[import-untyped]
        from sklearn.feature_extraction.text import TfidfVectorizer  # type: ignore[import-untyped]
    except ImportError:
        return None

    documents = [
        " ".join(tokenize(f"{record.title} {record.title} {record.excerpt}")) or "untitled"
        for record in records
    ]
    try:
        matrix = TfidfVectorizer(min_df=1, sublinear_tf=True).fit_transform(documents)
    except ValueError:
        return None
    if matrix.shape[1] == 0:
        return None
    distance_threshold = max(0.0, min(1.0, 1.0 - threshold))
    model = AgglomerativeClustering(
        n_clusters=None,
        distance_threshold=distance_threshold,
        metric="cosine",
        linkage="average",
    )
    labels = model.fit_predict(matrix.toarray())
    grouped: dict[int, list[int]] = {}
    for index, label in enumerate(labels):
        grouped.setdefault(int(label), []).append(index)
    return [sorted(members) for _, members in sorted(grouped.items())]


def _signal_for(
    members: Sequence[CanonicalEvidence],
    terms: Sequence[str],
    *,
    threshold: float,
) -> dict[str, Any]:
    domains = sorted({record.domain for record in members if record.domain})
    sources = sorted({record.source for record in members})
    voices = sorted({record.independence_key for record in members})
    dates = sorted(record.published_at for record in members if record.published_at)
    qualities = [record.quality for record in members]
    first = dates[0].isoformat() if dates else None
    last = dates[-1].isoformat() if dates else None
    span_days = None
    if dates:
        span_days = round((dates[-1] - dates[0]).total_seconds() / 86_400, 3)
    return {
        "evidence_count": len(members),
        "source_count": len(sources),
        "domain_count": len(domains),
        "independence": min(len(voices), 5),
        "independence_keys": voices,
        "mean_quality": round(sum(qualities) / len(qualities), 4) if qualities else 0.0,
        "max_quality": round(max(qualities), 4) if qualities else 0.0,
        "first_published_at": first,
        "last_published_at": last,
        "span_days": span_days,
        "terms": list(terms),
        "similarity_threshold": threshold,
        "intensity": round(
            min(1.0, len(members) / 8) * (0.5 + 0.5 * min(1.0, len(domains) / 3)), 4
        ),
    }


def cluster_evidence(
    records: Sequence[CanonicalEvidence],
    *,
    config: ClusterConfig | None = None,
    policy: PolicySnapshot | None = None,
    seed_parts: Iterable[Any] = (),
) -> ClusterResult:
    """Group canonical evidence into stable, verifiable pain clusters."""
    settings = config or ClusterConfig()
    result = ClusterResult()
    eligible = [
        record for record in records if record.quality >= settings.min_quality and record.excerpt
    ]
    eligible.sort(key=lambda record: (-record.quality, record.item_key))

    with tracer.span("clusters.group", evidence_count=len(eligible)) as span:
        vectors = [_term_vector(record) for record in eligible]

        grouped: list[list[int]]
        if len(eligible) < 2:
            grouped = [[index] for index in range(len(eligible))]
        else:
            grouped = _agglomerative_group(
                eligible, settings.similarity_threshold
            ) or _greedy_group(vectors, settings.similarity_threshold)

        seed = seed_from(
            CLUSTER_SEED_PARTS,
            [record.content_hash for record in eligible],
            settings.as_dict(),
        )
        for members in grouped:
            member_records = [eligible[index] for index in members]
            member_keys = sorted(record.item_key for record in member_records)
            if len(member_keys) < settings.min_evidence:
                result.skipped_low_support += 1
                result.unclustered.extend(member_keys)
                continue
            terms = _terms(
                [token for record in member_records for token in tokenize(record.excerpt)],
                limit=settings.max_terms_per_cluster,
            )
            anchor = min(member_records, key=lambda record: (-record.quality, record.item_key))
            cluster_key = "clu_" + digest_of({"members": member_keys, "seed": seed})[:16]
            result.clusters.append(
                PainCluster(
                    cluster_key=cluster_key,
                    label=_label_for(member_records, terms),
                    member_keys=member_keys,
                    anchor_key=anchor.item_key,
                    signal=_signal_for(
                        member_records, terms, threshold=settings.similarity_threshold
                    ),
                    created_at=anchor.published_at,
                )
            )

        result.clusters.sort(
            key=lambda cluster: (-cluster.signal.get("intensity", 0.0), cluster.cluster_key)
        )
        dropped = result.clusters[settings.max_clusters :]
        result.clusters = result.clusters[: settings.max_clusters]
        for cluster in dropped:
            result.unclustered.extend(cluster.member_keys)

        snapshot_policy = policy or PolicySnapshot(policy_version="cluster-v1")
        result.snapshot = SnapshotRecord.build(
            "clustering",
            seed_parts=[*seed_parts, seed],
            item_count=len(result.clusters),
            policy=snapshot_policy,
            manifest={
                "config": settings.as_dict(),
                "cluster_keys": [cluster.cluster_key for cluster in result.clusters],
                "members": {
                    cluster.cluster_key: cluster.member_keys for cluster in result.clusters
                },
                "input_hashes": sorted(record.content_hash for record in eligible),
            },
        )
        span.attributes.update(
            {
                "cluster_count": len(result.clusters),
                "skipped_low_support": result.skipped_low_support,
                "snapshot_id": result.snapshot.snapshot_id,
                "seed": seed,
            }
        )
    return result


CLUSTER_SEED_PARTS = "pain-cluster-seed/v1"


def _term_vector(record: CanonicalEvidence) -> dict[str, float]:
    counts: dict[str, int] = {}
    for token in tokenize(f"{record.title} {record.title} {record.excerpt}"):
        counts[token] = counts.get(token, 0) + 1
    return {token: float(value) for token, value in counts.items()}
