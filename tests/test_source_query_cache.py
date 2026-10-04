from __future__ import annotations

from datetime import timedelta
from pathlib import Path

import pytest
from sqlalchemy import func, select

from auditova import scholarly_mine
from auditova.config import settings
from auditova.source_query_cache import (
    CachedSourceQuery,
    SourceQueryScope,
    cache_expiry,
    checked_documents,
    normalize_source_query,
    source_query_key,
)
from auditova.store.orm import ResearchEvidenceCache, utcnow
from auditova.store.repository import Database, RepositoryError


def scope(query: str = "  Clinician   ROTa\tFatigue? ") -> SourceQueryScope:
    return SourceQueryScope(
        source_kind="scholarly",
        query=query,
        sources=("openalex", "arxiv"),
        max_results_per_source=5,
        policy_signature="policy-1",
        methodology_version="1.5",
        environment="test",
        shareable=True,
        case_compatibility_key="case-1",
    )


def test_source_query_normalization_is_exact_but_whitespace_insensitive() -> None:
    assert normalize_source_query(scope().query) == "clinician rota fatigue?"
    assert source_query_key(scope()) == source_query_key(scope("Clinician rota fatigue?"))
    assert source_query_key(scope()) != source_query_key(
        SourceQueryScope(
            source_kind="scholarly",
            query="Clinician rota fatigue",
            sources=("openalex", "arxiv"),
            max_results_per_source=5,
            policy_signature="policy-1",
            methodology_version="1.5",
            environment="test",
            shareable=True,
            case_compatibility_key="case-1",
        )
    )


def test_source_query_key_changes_with_scope() -> None:
    baseline = source_query_key(scope())
    assert baseline != source_query_key(
        SourceQueryScope(
            source_kind="scholarly",
            query=scope().query,
            sources=("openalex",),
            max_results_per_source=5,
            policy_signature="policy-1",
            methodology_version="1.5",
            environment="test",
            shareable=True,
            case_compatibility_key="case-1",
        )
    )
    assert baseline != source_query_key(
        SourceQueryScope(
            source_kind="scholarly",
            query=scope().query,
            sources=("openalex", "arxiv"),
            max_results_per_source=5,
            policy_signature="policy-2",
            methodology_version="1.5",
            environment="test",
            shareable=True,
            case_compatibility_key="case-1",
        )
    )


@pytest.fixture
async def database(tmp_path: Path):
    store = Database(f"sqlite+aiosqlite:///{tmp_path / 'auditova.db'}")
    await store.initialize()
    yield store
    await store.dispose()


async def store_example(database: Database, key: str | None = None):
    target = scope()
    key = key or source_query_key(target)
    documents = [
        {
            "source": "openalex",
            "title": "Rota fatigue",
            "url": "https://example.com/rota",
            "snippet": "abstract",
            "abstract": "abstract",
            "authors": ["A. Author"],
            "published_date": "2026",
            "doi": "",
            "open_access_url": "",
        }
    ]
    cleaned, payload_bytes = checked_documents(documents)
    await database.store_source_query(
        query_key=key,
        scope=target,
        documents=cleaned,
        payload_bytes=payload_bytes,
        expires_at=cache_expiry(ttl_days=30),
    )
    return key, cleaned


async def test_shared_cache_round_trip_records_hits(database: Database) -> None:
    key, cleaned = await store_example(database)

    cached = await database.get_source_query(query_key=key)

    assert cached is not None
    assert [dict(document) for document in cached.documents] == cleaned
    assert cached.policy_signature == "policy-1"
    assert cached.methodology_version == "1.5"

    async with database.sessions() as session:
        row = await session.scalar(
            select(ResearchEvidenceCache).where(ResearchEvidenceCache.query_key == key)
        )
        assert row is not None
        assert row.hit_count == 1
        assert row.last_used_at is not None
        assert row.normalized_query == "clinician rota fatigue?"


async def test_private_inputs_are_rejected(database: Database) -> None:
    target = scope()
    private = SourceQueryScope(
        source_kind=target.source_kind,
        query=target.query,
        sources=target.sources,
        max_results_per_source=target.max_results_per_source,
        policy_signature=target.policy_signature,
        methodology_version=target.methodology_version,
        environment=target.environment,
        shareable=False,
        case_compatibility_key=target.case_compatibility_key,
    )
    with pytest.raises(RepositoryError, match="Private research"):
        await database.store_source_query(
            query_key=source_query_key(private),
            scope=private,
            documents=[],
            payload_bytes=2,
            expires_at=cache_expiry(ttl_days=30),
        )


async def test_expired_cache_is_removed(database: Database) -> None:
    key, _ = await store_example(database)
    async with database.sessions.begin() as session:
        row = await session.scalar(
            select(ResearchEvidenceCache).where(ResearchEvidenceCache.query_key == key)
        )
        assert row is not None
        row.expires_at = utcnow() - timedelta(seconds=1)

    assert await database.get_source_query(query_key=key) is None
    async with database.sessions() as session:
        remaining = await session.scalar(
            select(func.count())
            .select_from(ResearchEvidenceCache)
            .where(ResearchEvidenceCache.query_key == key)
        )
        assert remaining == 0


async def test_cache_enforces_configured_capacity(
    database: Database, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "EVIDENCE_CACHE_MAX_ROWS", 1)
    first_key, _ = await store_example(database, key="key-one")
    await store_example(database, key="key-two")

    assert await database.get_source_query(query_key=first_key) is None
    assert await database.get_source_query(query_key="key-two") is not None


async def test_scholarly_miner_reuses_cached_documents_without_live_search(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = {"live": 0}

    async def live_search(*args, **kwargs):
        calls["live"] += 1
        return [
            {
                "source": "openalex",
                "title": "Rota fatigue",
                "url": "https://example.com/rota",
                "snippet": "abstract",
                "abstract": "abstract",
                "authors": [],
                "published_date": "2026",
                "doi": "",
                "open_access_url": "",
            }
        ]

    stored: dict[str, dict] = {}

    class MemoryCache:
        async def get_source_query(self, *, query_key: str):
            return stored.get(query_key)

        async def store_source_query(
            self, *, query_key, scope, documents, payload_bytes, expires_at
        ):
            stored[query_key] = CachedSourceQuery(
                documents=tuple(documents),
                policy_signature=scope.policy_signature,
                methodology_version=scope.methodology_version,
            )

    monkeypatch.setattr(scholarly_mine, "search_scholarly", live_search)
    request = scholarly_mine.ScholarlyCacheRequest(
        cache=MemoryCache(),
        policy_signature="policy-1",
        methodology_version="1.5",
        shareable=True,
        case_compatibility_key="case-1",
    )
    first_pains, first_stats = await scholarly_mine.mine_scholarly(
        "Rota fatigue",
        run_id="run-one",
        sources=["openalex"],
        max_results_per_source=1,
        max_queries=1,
        case_input={"depth": "brief"},
        query_cache=request,
    )
    second_pains, second_stats = await scholarly_mine.mine_scholarly(
        "Rota fatigue",
        run_id="run-two",
        sources=["openalex"],
        max_results_per_source=1,
        max_queries=1,
        case_input={"depth": "brief"},
        query_cache=request,
    )

    assert calls["live"] == 1
    assert first_stats["cache_hits"] == 0
    assert second_stats["cache_hits"] == 1
    assert [pain.title for pain in first_pains] == [pain.title for pain in second_pains]
    assert first_pains[0].run_id == "run-one"
    assert second_pains[0].run_id == "run-two"
    assert first_pains[0].pain_id != second_pains[0].pain_id
