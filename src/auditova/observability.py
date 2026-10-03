"""Metrics, tracing, and tamper-evident audit for the research pipeline.

These three concerns share one module because they must agree on identity: a
metric increment, a span, and an audit event all carry the same case/run id so an
operator can pivot from a symptom to the exact spans and audit records that
produced it.
"""

from __future__ import annotations

import os
import threading
import time
import uuid
from collections import deque
from collections.abc import Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from .logging_utils import get_logger
from .reproducibility import digest_of

log = get_logger(__name__)

_MAX_SERIES = 5_000
_MAX_SPANS = 2_000
_MAX_AUDIT = 5_000


def _now() -> datetime:
    return datetime.now(UTC)


def _new_trace_id() -> str:
    return uuid.uuid4().hex[:32]


def _new_span_id() -> str:
    return uuid.uuid4().hex[:16]


@dataclass
class Span:
    name: str
    trace_id: str
    span_id: str
    parent_id: str | None
    started_at: datetime
    attributes: dict[str, Any] = field(default_factory=dict)
    status: str = "ok"
    error: str = ""
    ended_at: datetime | None = None
    duration_ms: float = 0.0

    def as_dict(self) -> dict[str, Any]:
        return {
            "name": self.name,
            "trace_id": self.trace_id,
            "span_id": self.span_id,
            "parent_id": self.parent_id,
            "started_at": self.started_at.isoformat(),
            "ended_at": self.ended_at.isoformat() if self.ended_at else None,
            "duration_ms": round(self.duration_ms, 3),
            "status": self.status,
            "error": self.error,
            "attributes": self.attributes,
        }


class MetricsRegistry:
    """Thread-safe counters, gauges, and simple duration histograms."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._counters: dict[tuple[str, tuple[tuple[str, str], ...]], float] = {}
        self._gauges: dict[tuple[str, tuple[tuple[str, str], ...]], float] = {}
        self._durations: dict[tuple[str, tuple[tuple[str, str], ...]], list[float]] = {}

    @staticmethod
    def _series_key(
        name: str, labels: Mapping[str, Any] | None
    ) -> tuple[str, tuple[tuple[str, str], ...]]:
        pairs = tuple(
            sorted(
                (str(key), str(value)) for key, value in (labels or {}).items() if value is not None
            )
        )
        return name, pairs

    def increment(self, name: str, value: float = 1.0, **labels: Any) -> None:
        key = self._series_key(name, labels)
        with self._lock:
            if len(self._counters) >= _MAX_SERIES and key not in self._counters:
                return
            self._counters[key] = self._counters.get(key, 0.0) + value

    def gauge(self, name: str, value: float, **labels: Any) -> None:
        key = self._series_key(name, labels)
        with self._lock:
            if len(self._gauges) >= _MAX_SERIES and key not in self._gauges:
                return
            self._gauges[key] = float(value)

    def observe(self, name: str, seconds: float, **labels: Any) -> None:
        key = self._series_key(name, labels)
        with self._lock:
            bucket = self._durations.get(key)
            if bucket is None:
                if len(self._durations) >= _MAX_SERIES:
                    return
                bucket = []
                self._durations[key] = bucket
            bucket.append(max(0.0, float(seconds)))
            if len(bucket) > 1_000:
                del bucket[: len(bucket) - 1_000]

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            counters = [
                self._series(name, labels, value, "counter")
                for (name, labels), value in sorted(self._counters.items())
            ]
            gauges = [
                self._series(name, labels, value, "gauge")
                for (name, labels), value in sorted(self._gauges.items())
            ]
            summaries = [
                self._summary(name, labels, values)
                for (name, labels), values in sorted(self._durations.items())
            ]
        return {
            "collected_at": _now().isoformat(),
            "process": str(os.getpid()),
            "counters": counters,
            "gauges": gauges,
            "timers": summaries,
        }

    @staticmethod
    def _series(
        name: str, labels: tuple[tuple[str, str], ...], value: float, kind: str
    ) -> dict[str, Any]:
        return {"name": name, "type": kind, "labels": dict(labels), "value": round(value, 6)}

    @staticmethod
    def _summary(
        name: str, labels: tuple[tuple[str, str], ...], values: list[float]
    ) -> dict[str, Any]:
        ordered = sorted(values)
        count = len(ordered)

        def percentile(fraction: float) -> float:
            if count == 0:
                return 0.0
            index = min(count - 1, max(0, round(fraction * (count - 1))))
            return ordered[index]

        return {
            "name": name,
            "type": "timer",
            "labels": dict(labels),
            "count": count,
            "total_ms": round(sum(ordered) * 1000, 3),
            "avg_ms": round(sum(ordered) * 1000 / count, 3) if count else 0.0,
            "p50_ms": round(percentile(0.5) * 1000, 3),
            "p95_ms": round(percentile(0.95) * 1000, 3),
            "max_ms": round(ordered[-1] * 1000, 3) if count else 0.0,
        }

    def reset(self) -> None:
        with self._lock:
            self._counters.clear()
            self._gauges.clear()
            self._durations.clear()


class Tracer:
    """In-process span exporter with deterministic parent/child linking."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._spans: deque[Span] = deque(maxlen=_MAX_SPANS)
        self._stack: list[str] = []
        self._trace_id = _new_trace_id()

    def new_trace(self) -> str:
        with self._lock:
            self._trace_id = _new_trace_id()
            self._stack.clear()
            return self._trace_id

    @property
    def trace_id(self) -> str:
        with self._lock:
            return self._trace_id

    @contextmanager
    def span(self, name: str, **attributes: Any):
        span = Span(
            name=name,
            trace_id=self.trace_id,
            span_id=_new_span_id(),
            parent_id=self._stack[-1] if self._stack else None,
            started_at=_now(),
            attributes=dict(attributes),
        )
        with self._lock:
            self._stack.append(span.span_id)
        started = time.perf_counter()
        try:
            yield span
        except Exception as exc:
            span.status = "error"
            span.error = f"{type(exc).__name__}: {exc}"[:500]
            log.warning("span_failed", span=name, error=span.error)
            raise
        else:
            span.status = "ok"
        finally:
            span.ended_at = _now()
            span.duration_ms = (time.perf_counter() - started) * 1000
            with self._lock:
                if self._stack and self._stack[-1] == span.span_id:
                    self._stack.pop()
                self._spans.append(span)

    def spans(self, *, limit: int = 200, trace_id: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._spans)
        if trace_id:
            items = [item for item in items if item.trace_id == trace_id]
        return [item.as_dict() for item in items[-max(1, limit) :]]

    def reset(self) -> None:
        with self._lock:
            self._spans.clear()
            self._stack.clear()


@dataclass(frozen=True)
class AuditEvent:
    """Append-only audit record chained by digest so tampering is detectable."""

    sequence: int
    event_type: str
    actor_id: str
    subject_type: str
    subject_id: str
    payload: Mapping[str, Any]
    recorded_at: datetime
    previous_hash: str
    entry_hash: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "sequence": self.sequence,
            "event_type": self.event_type,
            "actor_id": self.actor_id,
            "subject_type": self.subject_type,
            "subject_id": self.subject_id,
            "payload": dict(self.payload),
            "recorded_at": self.recorded_at.isoformat(),
            "previous_hash": self.previous_hash,
            "entry_hash": self.entry_hash,
        }

    @property
    def body(self) -> dict[str, Any]:
        return {
            "sequence": self.sequence,
            "event_type": self.event_type,
            "actor_id": self.actor_id,
            "subject_type": self.subject_type,
            "subject_id": self.subject_id,
            "payload": dict(self.payload),
            "recorded_at": self.recorded_at.isoformat(),
            "previous_hash": self.previous_hash,
        }


class AuditChain:
    """Hash-chained in-memory audit ledger with an optional persistence sink.

    The chain keeps a digest of every entry so a downstream consumer can verify
    that no record was silently removed or edited. `record` also hands the entry
    to `sink` (used by the repository) so audit records survive process restarts.
    """

    GENESIS_HASH = "0" * 64

    def __init__(self, sink: Any = None) -> None:
        self._lock = threading.Lock()
        self._entries: deque[AuditEvent] = deque(maxlen=_MAX_AUDIT)
        self._sequence = 0
        self._tip = self.GENESIS_HASH
        self._sink = sink

    def record(
        self,
        event_type: str,
        *,
        actor_id: str,
        subject_type: str,
        subject_id: str,
        payload: Mapping[str, Any] | None = None,
    ) -> AuditEvent:
        with self._lock:
            self._sequence += 1
            sequence = self._sequence
            previous_hash = self._tip
            recorded_at = _now()
            body_payload = dict(payload or {})
            body: dict[str, Any] = {
                "sequence": sequence,
                "event_type": event_type,
                "actor_id": actor_id,
                "subject_type": subject_type,
                "subject_id": subject_id,
                "payload": body_payload,
                "recorded_at": recorded_at.isoformat(),
                "previous_hash": previous_hash,
            }
            entry_hash = digest_of(body)
            event = AuditEvent(
                sequence=sequence,
                event_type=event_type,
                actor_id=actor_id,
                subject_type=subject_type,
                subject_id=subject_id,
                payload=body_payload,
                recorded_at=recorded_at,
                previous_hash=previous_hash,
                entry_hash=entry_hash,
            )
            self._tip = entry_hash
            self._entries.append(event)
        if self._sink is not None:
            try:
                self._sink(event)
            except Exception:  # noqa: BLE001 - auditing must never break the caller
                log.warning("audit_sink_failed", event_type=event_type)
        log.info("audit_event", event_type=event_type, subject_id=subject_id)
        return event

    def entries(self, *, subject_id: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        with self._lock:
            items = list(self._entries)
        if subject_id:
            items = [item for item in items if item.subject_id == subject_id]
        return [item.as_dict() for item in items[-max(1, limit) :]]

    def verify(self) -> dict[str, Any]:
        """Recompute the chain to prove no record was altered out of order."""
        with self._lock:
            items = list(self._entries)
        previous = self.GENESIS_HASH
        for event in items:
            if event.previous_hash != previous:
                return {"valid": False, "checked": event.sequence, "reason": "chain_break"}
            expected = digest_of(event.body)
            if expected != event.entry_hash:
                return {
                    "valid": False,
                    "checked": event.sequence,
                    "reason": "entry_hash_mismatch",
                }
            previous = event.entry_hash
        return {
            "valid": True,
            "checked": len(items),
            "head": previous,
        }

    def reset(self) -> None:
        with self._lock:
            self._entries.clear()
            self._sequence = 0
            self._tip = self.GENESIS_HASH


metrics = MetricsRegistry()
tracer = Tracer()
audit = AuditChain()


def render_prometheus(snapshot: Mapping[str, Any] | None = None) -> str:
    """Render the registry in Prometheus text exposition format."""
    data = dict(snapshot or metrics.snapshot())
    lines: list[str] = []
    for series in [*data.get("counters", []), *data.get("gauges", [])]:
        name = series["name"]
        labels = ",".join(f'{key}="{_escape(value)}"' for key, value in series["labels"].items())
        suffix = f"{{{labels}}}" if labels else ""
        lines.append(f"auditova_{name}{suffix} {series['value']}")
    for timer in data.get("timers", []):
        labels = ",".join(f'{key}="{_escape(value)}"' for key, value in timer["labels"].items())
        suffix = f"{{{labels}}}" if labels else ""
        lines.append(f"auditova_{timer['name']}_count{suffix} {timer['count']}")
        lines.append(f"auditova_{timer['name']}_p95_ms{suffix} {timer['p95_ms']}")
    return "\n".join(lines)


def _escape(value: str) -> str:
    return str(value).replace("\\", "\\\\").replace('"', '\\"').replace("\n", " ")


def stage_metrics(stage: str, *, status: str, seconds: float, **labels: Any) -> None:
    """Standard helper so every pipeline stage reports the same metric names."""
    metrics.increment("pipeline_stage_total", stage=stage, status=status, **labels)
    metrics.observe(
        "pipeline_stage_duration_seconds", seconds, stage=stage, status=status, **labels
    )


def measure(stage: str, **labels: Any) -> Any:
    """Decorator recording a duration metric for an async pipeline stage."""

    def decorator(func):
        import functools
        import inspect

        if inspect.iscoroutinefunction(func):

            @functools.wraps(func)
            async def async_wrapper(*args, **kwargs):
                started = time.perf_counter()
                try:
                    result = await func(*args, **kwargs)
                except Exception:
                    stage_metrics(
                        stage, status="error", seconds=time.perf_counter() - started, **labels
                    )
                    raise
                stage_metrics(stage, status="ok", seconds=time.perf_counter() - started, **labels)
                return result

            return async_wrapper

        @functools.wraps(func)
        def wrapper(*args, **kwargs):
            started = time.perf_counter()
            try:
                result = func(*args, **kwargs)
            except Exception:
                stage_metrics(
                    stage, status="error", seconds=time.perf_counter() - started, **labels
                )
                raise
            stage_metrics(stage, status="ok", seconds=time.perf_counter() - started, **labels)
            return result

        return wrapper

    return decorator
