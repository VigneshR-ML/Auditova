"""Reproducibility primitives shared by every intelligence stage.

Every derived artefact in the research pipeline (evidence corpus, pain clusters,
competitor map, market sizing, verdict) must be traceable back to the exact
inputs and policies that produced it. This module owns the deterministic
digests, seeds, and methodology versions used to make that possible.

Nothing here fabricates provenance: a snapshot digest is computed from the real
input payload, and a seed is derived from that digest so a rerun with identical
inputs reproduces identical outputs.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

# Bumped whenever an algorithm changes in a way that alters outputs.
CORPUS_METHODOLOGY_VERSION = "corpus-v1"
CLUSTERING_METHODOLOGY_VERSION = "pain-cluster-v1"
COMPETITOR_METHODOLOGY_VERSION = "competitor-map-v1"
MARKET_METHODOLOGY_VERSION = "market-sizing-v1"
VERDICT_METHODOLOGY_VERSION = "verdict-v1"
EVAL_METHODOLOGY_VERSION = "eval-v1"

_METHODOLOGY_VERSIONS = {
    "corpus": CORPUS_METHODOLOGY_VERSION,
    "clustering": CLUSTERING_METHODOLOGY_VERSION,
    "competitors": COMPETITOR_METHODOLOGY_VERSION,
    "market": MARKET_METHODOLOGY_VERSION,
    "verdict": VERDICT_METHODOLOGY_VERSION,
    "eval": EVAL_METHODOLOGY_VERSION,
}

# Stable namespace so digests from different subsystems cannot collide.
_NAMESPACE = "auditova/reproducibility/v1"


def canonical_json(value: Any) -> str:
    """Serialise a payload deterministically so digests are stable."""
    return json.dumps(value, sort_keys=True, separators=(",", ":"), default=_fallback)


def _fallback(value: Any) -> str:
    if isinstance(value, datetime):
        moment = value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)
        return moment.isoformat()
    if isinstance(value, (set, frozenset)):
        return ",".join(sorted(str(item) for item in value))
    if isinstance(value, bytes):
        return value.hex()
    return str(value)


def digest_of(value: Any) -> str:
    """Return a stable sha256 hex digest for any JSON-like payload."""
    payload = f"{_NAMESPACE}\n{canonical_json(value)}".encode()
    return hashlib.sha256(payload).hexdigest()


def snapshot_id(kind: str, components: Mapping[str, Any]) -> str:
    """Build a stable, human-readable snapshot id for an artefact set.

    The `kind` prefix makes snapshot ids self-describing in logs and API
    responses, while the digest keeps them content-addressed.
    """
    safe_kind = "".join(char if char.isalnum() or char in "-_" else "-" for char in kind)
    return f"snap_{safe_kind}_{digest_of(components)[:24]}"


def seed_from(*parts: Any) -> int:
    """Derive a 32-bit seed from arbitrary inputs (stable across processes)."""
    digest = digest_of(list(parts))
    return int(digest[:8], 16)


def methodology_versions() -> dict[str, str]:
    return dict(_METHODOLOGY_VERSIONS)


@dataclass(frozen=True)
class PolicySnapshot:
    """The immutable policy context a run was executed under."""

    policy_version: str
    source_approvals: tuple[str, ...] = ()
    feature_flags: tuple[str, ...] = ()
    legal_acknowledgements: tuple[str, ...] = ()
    fixture_mode: bool = False

    def as_dict(self) -> dict[str, Any]:
        return {
            "policy_version": self.policy_version,
            "source_approvals": list(self.source_approvals),
            "feature_flags": list(self.feature_flags),
            "legal_acknowledgements": list(self.legal_acknowledgements),
            "fixture_mode": self.fixture_mode,
        }

    @property
    def signature(self) -> str:
        return digest_of(self.as_dict())[:24]


@dataclass(frozen=True)
class SnapshotRecord:
    """A content-addressed description of one derived artefact."""

    kind: str
    snapshot_id: str
    seed: int
    methodology_version: str
    input_digest: str
    item_count: int
    policy: PolicySnapshot
    captured_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    manifest: Mapping[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "kind": self.kind,
            "snapshot_id": self.snapshot_id,
            "seed": self.seed,
            "methodology_version": self.methodology_version,
            "input_digest": self.input_digest,
            "item_count": self.item_count,
            "policy": self.policy.as_dict(),
            "policy_signature": self.policy.signature,
            "captured_at": self.captured_at.isoformat(),
            "manifest": dict(self.manifest),
        }

    @classmethod
    def build(
        cls,
        kind: str,
        *,
        seed_parts: Iterable[Any],
        manifest: Mapping[str, Any] | None = None,
        item_count: int = 0,
        policy: PolicySnapshot,
    ) -> SnapshotRecord:
        manifest_payload = dict(manifest or {})
        input_digest = digest_of(manifest_payload)
        return cls(
            kind=kind,
            snapshot_id=snapshot_id(kind, manifest_payload),
            seed=seed_from(kind, *seed_parts, input_digest),
            methodology_version=_METHODOLOGY_VERSIONS.get(kind, "unknown"),
            input_digest=input_digest,
            item_count=item_count,
            policy=policy,
            manifest=manifest_payload,
        )


@dataclass
class RunManifest:
    """Aggregated provenance for a single intelligence run."""

    case_id: str
    run_id: str
    policy: PolicySnapshot
    snapshots: list[SnapshotRecord] = field(default_factory=list)

    def record(self, snapshot: SnapshotRecord) -> SnapshotRecord:
        self.snapshots.append(snapshot)
        return snapshot

    @property
    def manifest_id(self) -> str:
        return snapshot_id(
            "run",
            {
                "case_id": self.case_id,
                "run_id": self.run_id,
                "policy": self.policy.signature,
                "snapshots": [item.snapshot_id for item in self.snapshots],
            },
        )

    def as_dict(self) -> dict[str, Any]:
        return {
            "manifest_id": self.manifest_id,
            "case_id": self.case_id,
            "run_id": self.run_id,
            "policy": self.policy.as_dict(),
            "policy_signature": self.policy.signature,
            "methodology_versions": methodology_versions(),
            "snapshots": [item.as_dict() for item in self.snapshots],
        }
