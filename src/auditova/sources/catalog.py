"""The source roadmap catalog and fail-closed activation checks."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from ..logging_utils import get_logger
from .adapters import (
    AdapterUnavailable,
    ClientSkeletonAdapter,
    RecordedFixtureAdapter,
    ScholarlyMetadataAdapter,
)
from .types import (
    AdapterContext,
    RawItem,
    SourceAdapter,
    SourceCapability,
    SourceQuery,
    SourceState,
)
from .web_adapters import WEB_SOURCE_SET, WebSearchAdapter

log = get_logger(__name__)


class AdapterActivationError(RuntimeError):
    def __init__(self, source: str, reasons: Sequence[str]):
        super().__init__(f"{source} adapter is not active: {'; '.join(reasons)}")
        self.source = source
        self.reasons = tuple(reasons)


@dataclass(frozen=True)
class SourceEntry:
    source: str
    display_name: str
    wave: int
    state: SourceState
    capability: SourceCapability


@dataclass(frozen=True)
class Activation:
    source: str
    allowed: bool
    reasons: tuple[str, ...]


# The roadmap uses stable slugs so source manifests never need schema changes.
# Only reviewed policies with approved live collectors are marked LIVE.
_LIVE_SCHOLARLY: tuple[tuple[str, str, str], ...] = (
    ("openalex", "OpenAlex", "api.openalex.org"),
    ("arxiv", "arXiv", "export.arxiv.org"),
    ("europe_pmc", "Europe PMC", "www.ebi.ac.uk"),
    ("crossref", "Crossref", "api.crossref.org"),
)

# The five approved public-web sources. Each hits one documented public JSON
# API via WebSearchAdapter; see web_adapters.py for hosts and parsers.
_LIVE_WEB: tuple[tuple[str, str, str], ...] = (
    ("hacker_news", "Hacker News", "hn.algolia.com"),
    ("stack_exchange", "Stack Exchange", "api.stackexchange.com"),
    ("github", "GitHub", "api.github.com"),
    ("sec_edgar", "SEC EDGAR", "efts.sec.gov"),
    ("cordis", "CORDIS", "cordis.europa.eu"),
)

# Shadow entries use recorded fixtures only. They remain non-networking even if
# a flag is accidentally enabled, making policy review and client approval explicit.
_SHADOW: tuple[str, ...] = (
    "reddit",
    "discourse",
    "g2",
    "capterra",
    "trustpilot",
)

_GATED: tuple[str, ...] = (
    "youtube",
    "product_hunt",
    "linkedin",
    "linkedin_jobs",
    "facebook",
    "facebook_groups",
    "instagram",
    "tiktok",
    "x",
    "discord",
    "slack",
    "crunchbase",
    "pitchbook",
    "dealroom",
    "app_store",
    "google_play",
    "chrome_web_store",
    "amazon",
    "walmart",
    "target",
    "best_buy",
    "shopify",
    "airbnb",
    "booking_com",
    "expedia",
    "doordash",
    "uber_eats",
    "indeed",
    "glassdoor",
    "ziprecruiter",
    "news_api",
    "nytimes",
    "guardian",
    "semantic_scholar",
    "dimensions",
    "lens",
    "patentsview",
    "uspto",
    "epo",
    "clinicaltrials",
    "nih_reporter",
    "fda",
)

_DORMANT: tuple[str, ...] = (
    "pubmed",
    "core",
    "doaj",
    "ssrn",
    "repec",
    "dblp",
    "zenodo",
    "figshare",
    "kaggle",
    "hugging_face",
    "dev_to",
    "hashnode",
    "medium",
    "substack",
    "mastodon",
    "bluesky",
    "quora",
    "indie_hackers",
    "betalist",
    "appsumo",
    "steam",
    "ebay",
    "etsy",
    "aliexpress",
    "temu",
    "wayfair",
    "chewy",
    "yelp",
    "tripadvisor",
    "google_maps",
    "kayak",
    "google_jobs",
    "greenhouse",
    "lever",
    "workable",
    "builtwith",
    "wappalyzer",
    "gdelt",
    "google_news",
    "bing_news",
    "rss",
    "wikipedia",
    "wikidata",
    "common_crawl",
    "internet_archive",
    "usaspending",
    "sam_gov",
    "census",
    "bls",
    "bea",
    "data_gov",
    "govinfo",
    "regulations_gov",
    "grants_gov",
    "eurostat",
    "uk_companies_house",
    "uk_contracts_finder",
    "canada_open_data",
    "world_bank",
    "oecd",
    "imf",
    "un_comtrade",
    "open_corporates",
    "eu_ted",
    "sec_filings",
    "google_patents",
)

_BLOCKED: tuple[str, ...] = (
    "weibo",
    "wechat",
    "nextdoor",
    "private_discord",
    "private_slack",
    "whatsapp",
    "telegram",
    "tinder",
    "grindr",
    "patient_forums_private",
)


def _display_name(source: str) -> str:
    special = {
        "gdelt": "GDELT",
        "sam_gov": "SAM.gov",
        "data_gov": "Data.gov",
        "eu_ted": "EU TED",
        "nih_reporter": "NIH RePORTER",
        "epo": "European Patent Office",
        "uspto": "USPTO",
        "oecd": "OECD",
        "imf": "IMF",
    }
    return special.get(source, source.replace("_", " ").title())


def _wave_for(source: str) -> int:
    if source in {"github", "hacker_news", "stack_exchange", "reddit", "discourse"}:
        return 1
    if source in {"cordis", "sec_edgar", "pubmed", "semantic_scholar", "patentsview"}:
        return 2
    return 3


def roadmap_entries() -> tuple[SourceEntry, ...]:
    entries: list[SourceEntry] = []
    for source, display_name, host in _LIVE_SCHOLARLY:
        entries.append(
            SourceEntry(
                source=source,
                display_name=display_name,
                wave=0,
                state=SourceState.LIVE,
                capability=SourceCapability(
                    source=source,
                    allowed_hosts=(host,),
                    feature_flag="sources.scholarly",
                    legal_acknowledgement="scholarly_metadata_v1",
                    policy_verified=True,
                ),
            )
        )
    for source, display_name, host in _LIVE_WEB:
        entries.append(
            SourceEntry(
                source=source,
                display_name=display_name,
                wave=_wave_for(source),
                state=SourceState.LIVE,
                capability=SourceCapability(
                    source=source,
                    allowed_hosts=(host,),
                    feature_flag="sources.web",
                    legal_acknowledgement="source_policy_v1",
                    policy_verified=True,
                ),
            )
        )
    for state, sources in (
        (SourceState.SHADOW, _SHADOW),
        (SourceState.GATED, _GATED),
        (SourceState.DORMANT, _DORMANT),
        (SourceState.BLOCKED, _BLOCKED),
    ):
        for source in sources:
            entries.append(
                SourceEntry(
                    source=source,
                    display_name=_display_name(source),
                    wave=_wave_for(source),
                    state=state,
                    capability=SourceCapability(
                        source=source,
                        feature_flag=f"sources.wave{_wave_for(source)}",
                        credential_name=f"{source.upper()}_API_KEY"
                        if state is SourceState.GATED
                        else None,
                        legal_acknowledgement="source_policy_v1",
                    ),
                )
            )
    if len({entry.source for entry in entries}) != len(entries):
        raise RuntimeError("source roadmap contains duplicate slugs")
    return tuple(entries)


class AdapterCatalog:
    def __init__(
        self,
        entries: Sequence[SourceEntry] | None = None,
        adapters: Mapping[str, SourceAdapter] | None = None,
    ) -> None:
        self.entries = {entry.source: entry for entry in (entries or roadmap_entries())}
        if len(self.entries) < 80:
            raise ValueError("source catalog must contain at least 80 roadmap sources")
        generated: dict[str, SourceAdapter] = {}
        for entry in self.entries.values():
            if entry.state is SourceState.LIVE:
                if entry.source in WEB_SOURCE_SET:
                    generated[entry.source] = WebSearchAdapter(entry.capability)
                else:
                    generated[entry.source] = ScholarlyMetadataAdapter(entry.capability)
            elif entry.state is SourceState.SHADOW:
                generated[entry.source] = RecordedFixtureAdapter(entry.capability)
            else:
                generated[entry.source] = ClientSkeletonAdapter(entry.capability)
        self.adapters = {**generated, **dict(adapters or {})}
        unknown = set(self.adapters).difference(self.entries)
        if unknown:
            raise ValueError(f"adapters registered for unknown sources: {sorted(unknown)}")

    def entry(self, source: str) -> SourceEntry:
        try:
            return self.entries[source]
        except KeyError as exc:
            raise KeyError(f"unknown source: {source}") from exc

    async def activation(self, source: str, context: AdapterContext) -> Activation:
        entry = self.entry(source)
        capability = entry.capability
        reasons: list[str] = []
        if entry.state is not SourceState.LIVE:
            reasons.append(f"catalog state is {entry.state.value}, not LIVE")
        if not capability.policy_verified or source not in context.policy_approvals:
            reasons.append("verified current source policy is required")
        if capability.feature_flag and capability.feature_flag not in context.feature_flags:
            reasons.append(f"feature flag {capability.feature_flag} is disabled")
        if not context.has_credential(capability):
            reasons.append(f"credential {capability.credential_name} is unavailable")
        if (
            capability.legal_acknowledgement
            and capability.legal_acknowledgement not in context.legal_acknowledgements
        ):
            reasons.append(f"legal acknowledgement {capability.legal_acknowledgement} is absent")
        host = capability.allowed_hosts[0] if capability.allowed_hosts else source
        budget_denial = await context.governor.check(source, host)
        if budget_denial:
            reasons.append(f"budget or circuit check failed: {budget_denial.code}")
        return Activation(source=source, allowed=not reasons, reasons=tuple(reasons))

    async def collect(
        self, source: str, query: SourceQuery, context: AdapterContext
    ) -> Sequence[RawItem]:
        activation = await self.activation(source, context)
        if not activation.allowed:
            log.warning("source_activation_blocked", source=source, reasons=activation.reasons)
            raise AdapterActivationError(source, activation.reasons)
        adapter = self.adapters[source]
        try:
            return await adapter.collect(query, context)
        except AdapterUnavailable:
            # Skeletons and fixtures cannot turn into accidental live collectors.
            log.warning("source_adapter_unavailable", source=source)
            raise


DEFAULT_CATALOG = AdapterCatalog()
