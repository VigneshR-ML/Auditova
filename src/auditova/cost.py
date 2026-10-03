"""Cost ledger: priced, attributable accounting for research spend.

Every external call the pipeline makes that costs money is recorded here with
its provider, cost type, usage, and the run it belongs to. Rates live in one
place so a cost can be recomputed for a historical run and compared against what
was actually charged.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from .logging_utils import get_logger
from .observability import metrics, tracer

log = get_logger(__name__)

# USD per unit. These are internal planning rates, not vendor invoices; they make
# run cost comparable and are recorded alongside every entry.
DEFAULT_RATES: dict[tuple[str, str], Decimal] = {
    ("openalex", "request"): Decimal("0.0001"),
    ("crossref", "request"): Decimal("0.0001"),
    ("arxiv", "request"): Decimal("0.0001"),
    ("europe_pmc", "request"): Decimal("0.0001"),
    ("reddit", "request"): Decimal("0.0003"),
    ("openai", "input_token"): Decimal("0.0000002"),
    ("openai", "output_token"): Decimal("0.0000008"),
    ("tavily", "request"): Decimal("0.005"),
}

_CENTS = Decimal("0.000001")


def to_money(value: Decimal | float) -> Decimal:
    return Decimal(str(value)).quantize(_CENTS, rounding=ROUND_HALF_UP)


@dataclass(frozen=True)
class CostEntry:
    """One priced unit of spend."""

    provider: str
    cost_type: str
    quantity: float
    unit: str
    amount: Decimal
    currency: str = "USD"
    occurred_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    attributes: Mapping[str, Any] = field(default_factory=dict)
    research_run_id: str | None = None
    verdict_run_id: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "cost_type": self.cost_type,
            "quantity": self.quantity,
            "usage_unit": self.unit,
            "amount": float(self.amount),
            "currency": self.currency,
            "occurred_at": self.occurred_at.isoformat(),
            "research_run_id": self.research_run_id,
            "verdict_run_id": self.verdict_run_id,
            "attributes": dict(self.attributes),
        }


class CostLedger:
    """In-memory ledger with deterministic rate-based pricing."""

    def __init__(
        self,
        rates: Mapping[tuple[str, str], Decimal | float] | None = None,
    ) -> None:
        merged = dict(DEFAULT_RATES)
        merged.update({key: Decimal(str(value)) for key, value in (rates or {}).items()})
        self.rates = merged
        self._entries: list[CostEntry] = []

    def price(
        self,
        provider: str,
        cost_type: str,
        quantity: float,
        *,
        research_run_id: str | None = None,
        verdict_run_id: str | None = None,
        attributes: Mapping[str, Any] | None = None,
        occurred_at: datetime | None = None,
    ) -> CostEntry | None:
        """Record a priced entry, or return None when the rate is unknown.

        Returning None instead of guessing a zero cost is deliberate: an unpriced
        provider is a gap to fix, not a free operation.
        """
        rate = self.rates.get((provider, cost_type))
        if rate is None:
            log.warning("cost_rate_missing", provider=provider, cost_type=cost_type)
            return None
        amount = to_money(Decimal(str(rate)) * Decimal(str(max(0.0, quantity))))
        entry = CostEntry(
            provider=provider,
            cost_type=cost_type,
            quantity=float(quantity),
            unit=cost_type,
            amount=amount,
            occurred_at=occurred_at or datetime.now(UTC),
            attributes=dict(attributes or {}),
            research_run_id=research_run_id,
            verdict_run_id=verdict_run_id,
        )
        self._entries.append(entry)
        metrics.increment("cost_usd_total", float(amount), provider=provider, cost_type=cost_type)
        return entry

    def record(self, entry: CostEntry) -> CostEntry:
        """Record a pre-priced entry (used when the provider reports real cost)."""
        self._entries.append(entry)
        metrics.increment(
            "cost_usd_total",
            float(entry.amount),
            provider=entry.provider,
            cost_type=entry.cost_type,
        )
        return entry

    def entries(self, *, research_run_id: str | None = None) -> list[CostEntry]:
        if research_run_id is None:
            return list(self._entries)
        return [entry for entry in self._entries if entry.research_run_id == research_run_id]

    def total(self, *, research_run_id: str | None = None) -> Decimal:
        return sum(
            (entry.amount for entry in self.entries(research_run_id=research_run_id)),
            start=Decimal(0),
        )

    def breakdown(self, *, research_run_id: str | None = None) -> list[dict[str, Any]]:
        buckets: dict[tuple[str, str], dict[str, Any]] = {}
        for entry in self.entries(research_run_id=research_run_id):
            key = (entry.provider, entry.cost_type)
            bucket = buckets.setdefault(
                key,
                {
                    "provider": entry.provider,
                    "cost_type": entry.cost_type,
                    "quantity": 0.0,
                    "amount": 0.0,
                    "entries": 0,
                },
            )
            bucket["quantity"] += entry.quantity
            bucket["amount"] = float(Decimal(str(bucket["amount"])) + entry.amount)
            bucket["entries"] += 1
        return [
            {**bucket, "amount": float(to_money(Decimal(str(bucket["amount"]))))}
            for bucket in sorted(buckets.values(), key=lambda item: -float(item["amount"]))
        ]

    def daily(self, *, days: int = 30, now: datetime | None = None) -> list[dict[str, Any]]:
        moment = now or datetime.now(UTC)
        start = moment - timedelta(days=max(1, days))
        totals: dict[str, Decimal] = {}
        for entry in self._entries:
            if entry.occurred_at < start:
                continue
            day = entry.occurred_at.astimezone(UTC).date().isoformat()
            totals[day] = totals.get(day, Decimal(0)) + entry.amount
        return [
            {"day": day, "amount": float(to_money(amount))}
            for day, amount in sorted(totals.items())
        ]

    def rows(self) -> list[dict[str, Any]]:
        """Flatten entries into persistable `cost_ledger` rows."""
        return [entry.as_dict() for entry in self._entries]

    def reset(self) -> None:
        self._entries.clear()


def estimate_run_cost(
    *,
    scholarly_requests: int,
    community_requests: int,
    model_input_tokens: int,
    model_output_tokens: int,
    rates: Mapping[tuple[str, str], Decimal | float] | None = None,
) -> dict[str, Any]:
    """Estimate a run's cost from usage counts, without recording entries."""
    ledger = CostLedger(rates)
    plan = (
        ("openalex", scholarly_requests),
        ("crossref", scholarly_requests),
        ("arxiv", scholarly_requests),
        ("europe_pmc", scholarly_requests),
        ("reddit", community_requests),
        ("openai", model_input_tokens),
        ("openai", model_output_tokens),
    )
    for provider, quantity in plan:
        cost_type = (
            "input_token"
            if provider == "openai" and quantity == model_input_tokens
            else ("output_token" if provider == "openai" else "request")
        )
        ledger.price(provider, cost_type, quantity)
    return {
        "total_usd": float(ledger.total()),
        "breakdown": ledger.breakdown(),
        "unpriced": [
            {"provider": provider, "cost_type": cost_type}
            for provider, cost_type in plan
            if (provider, "request") not in ledger.rates
            and (provider, "input_token") not in ledger.rates
            and (provider, "output_token") not in ledger.rates
        ],
    }


async def collect_source_cost(
    ledger: CostLedger,
    provider: str,
    *,
    research_run_id: str | None = None,
    **attributes: Any,
) -> None:
    """Price one governed source request, inside a span for traceability."""
    with tracer.span("cost.price_source", provider=provider):
        ledger.price(provider, "request", 1, research_run_id=research_run_id, attributes=attributes)


def merge_ledgers(ledgers: Iterable[CostLedger]) -> CostLedger:
    merged = CostLedger()
    for ledger in ledgers:
        for entry in ledger.entries():
            merged.record(entry)
    return merged


def rows_from_entries(entries: Sequence[CostEntry]) -> list[dict[str, Any]]:
    return [entry.as_dict() for entry in entries]
