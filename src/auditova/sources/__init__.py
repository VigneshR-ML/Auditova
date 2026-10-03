"""Governed source-adapter foundation."""

from .adapters import (
    AdapterUnavailable,
    ClientSkeletonAdapter,
    RecordedFixtureAdapter,
    ScholarlyMetadataAdapter,
)
from .catalog import (
    DEFAULT_CATALOG,
    Activation,
    AdapterActivationError,
    AdapterCatalog,
    SourceEntry,
    roadmap_entries,
)
from .governor import (
    InMemoryStateStore,
    PostgresFallbackStore,
    QuotaDenied,
    QuotaGovernor,
    ResultCache,
    SourceLimit,
    parse_retry_after,
)
from .types import (
    AdapterContext,
    Attribution,
    Health,
    HealthStatus,
    RawItem,
    SourceAdapter,
    SourceCapability,
    SourceQuery,
    SourceState,
)

__all__ = [
    "DEFAULT_CATALOG",
    "Activation",
    "AdapterActivationError",
    "AdapterCatalog",
    "AdapterContext",
    "AdapterUnavailable",
    "Attribution",
    "ClientSkeletonAdapter",
    "Health",
    "HealthStatus",
    "InMemoryStateStore",
    "PostgresFallbackStore",
    "QuotaDenied",
    "QuotaGovernor",
    "RawItem",
    "RecordedFixtureAdapter",
    "ResultCache",
    "ScholarlyMetadataAdapter",
    "SourceAdapter",
    "SourceCapability",
    "SourceEntry",
    "SourceLimit",
    "SourceQuery",
    "SourceState",
    "parse_retry_after",
    "roadmap_entries",
]
