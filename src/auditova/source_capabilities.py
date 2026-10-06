from .sources.types import SourceCapability

# Sources absent from this registry are free from source-specific entitlements.
SOURCE_CAPABILITIES = {
    "reddit": SourceCapability(source="reddit", required_capability="source.reddit"),
}

# An omitted source list means approved research sources: four scholarly APIs
# plus the five reviewed public-web collectors. Reddit stays opt-in (paid capability).
DEFAULT_SOURCES = (
    "openalex",
    "arxiv",
    "europe_pmc",
    "crossref",
    "hacker_news",
    "stack_exchange",
    "github",
    "sec_edgar",
    "cordis",
)


def required_capability_for_source(source: str) -> str | None:
    definition = SOURCE_CAPABILITIES.get(source)
    return definition.required_capability if definition else None
