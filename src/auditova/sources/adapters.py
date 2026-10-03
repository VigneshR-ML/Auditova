"""Safe adapter implementations shared by the source catalog."""

from __future__ import annotations

import hashlib
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, datetime

from ..logging_utils import get_logger
from ..tools import scholarly
from .types import (
    AdapterContext,
    Attribution,
    Health,
    HealthStatus,
    RawItem,
    SourceCapability,
    SourceQuery,
)

log = get_logger(__name__)


class AdapterUnavailable(RuntimeError):
    """Raised when a catalogued source intentionally has no approved collector."""


class RecordedFixtureAdapter:
    """Returns injected, recorded results and can never make a network request."""

    def __init__(
        self, capability: SourceCapability, fixtures: Mapping[str, Sequence[RawItem]] | None = None
    ):
        self.capability = capability
        self._fixtures = {key: tuple(value) for key, value in (fixtures or {}).items()}

    async def collect(self, query: SourceQuery, context: AdapterContext) -> Sequence[RawItem]:
        if not context.fixture_mode:
            raise AdapterUnavailable(f"{self.capability.source} recorded fixtures are disabled")
        items = self._fixtures.get(query.text, ())[: min(query.limit, self.capability.max_items)]
        log.info(
            "source_fixture_collected",
            source=self.capability.source,
            query_length=len(query.text),
            item_count=len(items),
        )
        return items

    async def health(self, context: AdapterContext) -> Health:
        return Health(
            source=self.capability.source,
            status=HealthStatus.HEALTHY if context.fixture_mode else HealthStatus.DISABLED,
            message="recorded fixture adapter",
        )


class ClientSkeletonAdapter:
    """A catalog placeholder that cannot accidentally become a web scraper."""

    def __init__(self, capability: SourceCapability):
        self.capability = capability

    async def collect(self, query: SourceQuery, context: AdapterContext) -> Sequence[RawItem]:
        del query, context
        log.info("source_client_skeleton_blocked", source=self.capability.source)
        raise AdapterUnavailable(
            f"{self.capability.source} has no approved network client; collection is disabled"
        )

    async def health(self, context: AdapterContext) -> Health:
        del context
        return Health(
            source=self.capability.source,
            status=HealthStatus.DISABLED,
            message="network client has not been approved or implemented",
        )


_ScholarlySearch = Callable[..., object]
_SCHOLARLY_SEARCHERS: dict[str, _ScholarlySearch] = {
    "openalex": scholarly.search_openalex,
    "arxiv": scholarly.search_arxiv,
    "europe_pmc": scholarly.search_europe_pmc,
    "crossref": scholarly.search_crossref,
}
_SCHOLARLY_HOSTS = {
    "openalex": "api.openalex.org",
    "arxiv": "export.arxiv.org",
    "europe_pmc": "www.ebi.ac.uk",
    "crossref": "api.crossref.org",
}


class ScholarlyMetadataAdapter:
    """Governed wrapper around the four approved scholarly metadata clients."""

    def __init__(self, capability: SourceCapability):
        if capability.source not in _SCHOLARLY_SEARCHERS:
            raise ValueError(f"unsupported scholarly adapter: {capability.source}")
        self.capability = capability

    async def collect(self, query: SourceQuery, context: AdapterContext) -> Sequence[RawItem]:
        if len(query.text) > self.capability.max_query_length:
            raise ValueError(f"{self.capability.source} query exceeds its configured limit")
        limit = min(query.limit, self.capability.max_items)
        cached = await context.cache.get(self.capability.source, query)
        if cached is not None:
            return cached

        searcher = _SCHOLARLY_SEARCHERS[self.capability.source]
        host = _SCHOLARLY_HOSTS[self.capability.source]

        async def search() -> tuple[RawItem, ...]:
            async with context.client() as client:
                # The existing functions retain source-specific parsers and strict
                # response checks; the context adds bounded pools and no redirects.
                results = await searcher(  # type: ignore[misc]
                    query.text,
                    limit,
                    scholarly_user_agent(),
                    scholarly_contact_email(),
                    client=client,
                )
            return tuple(_raw_item(result) for result in results)

        items = await context.governor.run(self.capability.source, host, search)
        await context.cache.put(self.capability.source, query, items)
        log.info(
            "scholarly_adapter_collected",
            source=self.capability.source,
            query_length=len(query.text),
            item_count=len(items),
        )
        return items

    async def health(self, context: AdapterContext) -> Health:
        del context
        return Health(
            source=self.capability.source,
            status=HealthStatus.HEALTHY,
            message="approved scholarly metadata adapter",
        )


def scholarly_user_agent() -> str:
    from ..config import settings

    return settings.SCHOLARLY_USER_AGENT.strip() or settings.REDDIT_USER_AGENT


def scholarly_contact_email() -> str:
    from ..config import settings

    return settings.SCHOLARLY_CONTACT_EMAIL.strip() or "support@auditova.app"


def _raw_item(result: scholarly.ScholarlyResult) -> RawItem:
    external_id = result.get("doi") or hashlib.sha256(result["url"].encode()).hexdigest()[:24]
    published_at = _parse_date(result.get("published_date", ""))
    return RawItem(
        source=result["source"],
        external_id=external_id,
        title=result["title"],
        text=result.get("abstract") or result.get("snippet") or "",
        published_at=published_at,
        attribution=Attribution(
            source=result["source"],
            canonical_url=result["url"],
            author=", ".join(result.get("authors") or [])[:1_000] or None,
            required_notice="Scholarly metadata; link attribution required.",
        ),
        metadata={
            "doi": result.get("doi", ""),
            "open_access_url": result.get("open_access_url", ""),
        },
    )


def _parse_date(value: str) -> datetime | None:
    if not value or len(value) < 4:
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        try:
            return datetime(int(value[:4]), 1, 1, tzinfo=UTC)
        except (TypeError, ValueError):
            return None
