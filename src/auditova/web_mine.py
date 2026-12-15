"""Mining pipeline for the five approved public-web research sources."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any
from uuid import uuid4

import httpx
from pydantic import ValidationError

from .config import settings
from .dedup import dedup_and_aggregate
from .logging_utils import get_logger
from .models import PainCandidate
from .normalize import (
    WTP_EXPLICIT,
    WTP_IMPLICIT,
    _matches_excluded_term,
    _relevance_score,
    _signal_strength,
    extract_switching_friction,
    extract_voice_phrases,
)
from .scout import _compact_niche, generate_seed_queries
from .sources import (
    DEFAULT_CATALOG,
    WEB_SOURCE_SET,
    WEB_SOURCES,
    AdapterActivationError,
    AdapterContext,
    AdapterUnavailable,
    QuotaDenied,
    QuotaGovernor,
    RawItem,
    ResultCache,
    SourceQuery,
)

log = get_logger(__name__)

WEB_SOURCE_LABELS: dict[str, str] = {
    "hacker_news": "Hacker News",
    "stack_exchange": "Stack Overflow",
    "github": "GitHub",
    "sec_edgar": "SEC EDGAR",
    "cordis": "CORDIS",
}


def selected_web_sources(explicit: Sequence[str] | None = None) -> list[str]:
    if explicit:
        return [str(s) for s in dict.fromkeys(explicit) if s in WEB_SOURCE_SET]
    return list(WEB_SOURCES)


def _meta_int(meta: Mapping[str, Any], *keys: str) -> int:
    """First non-negative integer under keys; provider values are untrusted."""
    for key in keys:
        value = meta.get(key)
        if isinstance(value, bool):
            continue
        try:
            parsed = int(float(str(value)))
        except (TypeError, ValueError):
            continue
        if parsed >= 0:
            return parsed
    return 0


def web_item_to_pain(item: RawItem, niche: str, run_id: str, query: str) -> PainCandidate | None:
    del query
    title = item.title.strip()
    url = item.attribution.canonical_url.strip()
    if not title or not url:
        return None
    text = f"{title} {item.text}".strip()
    if WTP_EXPLICIT.search(text):
        wtp: str = "explicit"
    elif WTP_IMPLICIT.search(text):
        wtp = "implicit"
    else:
        wtp = "none"
    meta = item.metadata
    upvotes = _meta_int(meta, "points", "score", "stargazers")
    num_comments = _meta_int(meta, "num_comments", "answer_count")
    author = (item.attribution.author or "").strip()
    description = (item.text[:600] or title)[:900]
    collected = item.published_at.isoformat() if item.published_at else None
    return PainCandidate(
        pain_id=str(uuid4()),
        title=title[:220],
        description=description,
        niche=niche,
        subreddit=f"web/{item.source}",
        post_url=url,
        post_ids=[f"{item.source}:{item.external_id}"[:128]],
        author_ids=[author[:128]] if author else [],
        upvotes=max(0, upvotes),
        num_comments=max(0, num_comments),
        post_count=1,
        unique_authors=1,
        affected_signals={},
        current_solutions_mentioned=[],
        solution_approaches_inferred=[],
        emotion="frustrated",
        willingness_to_pay_signal=wtp,  # type: ignore[arg-type]
        relevance_score=round(_relevance_score(text, niche), 3),
        signal_strength=round(_signal_strength(text, wtp), 3),
        evidence_urls=[url],
        run_id=run_id,
        voice_of_customer=extract_voice_phrases(title, item.text),
        switching_friction=extract_switching_friction(text),
        evidence_dates={url: collected} if collected else {},
    )


async def mine_web(
    niche: str,
    run_id: str = "",
    sources: Sequence[str] | None = None,
    max_queries: int | None = None,
    max_results_per_source: int | None = None,
    case_input: dict[str, Any] | None = None,
) -> tuple[list[PainCandidate], dict]:
    run_id = run_id or str(uuid4())[:8]
    selected = selected_web_sources(sources)
    if not selected:
        return [], {
            "data_mode": "web",
            "sources_contacted": [],
            "queries_run": 0,
            "total_results": 0,
            "unique_pains": 0,
            "run_id": run_id,
            "source_note": "No approved public-web source was available for this run.",
        }
    per_source = max_results_per_source or settings.SCHOLARLY_MAX_RESULTS_PER_SOURCE
    per_source = max(1, min(per_source, 25))
    query_budget = max_queries or 4
    query_budget = max(1, min(query_budget, 12))
    excluded = [str(t) for t in (case_input or {}).get("excludedTerms", [])]
    seeds = await generate_seed_queries(niche, scope=case_input)
    seed_queries = [q.strip()[:500] for q in seeds[:query_budget] if q.strip()]
    # Seed templates are tuned for Reddit-style complaint queries and recall
    # nothing on keyword indexes (HN, CORDIS). Lead with the compact niche.
    compact = _compact_niche(niche)[:500]
    queries = [q for q in dict.fromkeys([compact, *seed_queries]) if q]
    context = AdapterContext.from_settings(
        governor=QuotaGovernor.from_settings(), cache=ResultCache()
    )
    contacted: list[str] = []
    failures: list[str] = []
    total_results = 0
    pains: list[PainCandidate] = []
    for source in selected:
        for query in queries:
            try:
                query_spec = SourceQuery(query, limit=per_source)
                items = await DEFAULT_CATALOG.collect(source, query_spec, context)
            except (
                AdapterActivationError,
                AdapterUnavailable,
                QuotaDenied,
                httpx.HTTPError,
                ValueError,
            ) as exc:
                log.warning("web_source_failed", source=source, query=query, error=str(exc))
                if source not in failures:
                    failures.append(source)
                continue
            if source not in contacted:
                contacted.append(source)
            total_results += len(items)
            for item in items:
                try:
                    pain = web_item_to_pain(item, niche, run_id, query)
                except (ValidationError, ValueError, TypeError) as exc:
                    log.warning("web_item_skipped", source=source, query=query, error=str(exc))
                    continue
                if pain and not _matches_excluded_term(
                    f"{pain.title}\n{pain.description}", excluded
                ):
                    pains.append(pain)
    pains = dedup_and_aggregate(pains)
    if contacted:
        note = (
            "Approved public-web sources from "
            + ", ".join(WEB_SOURCE_LABELS.get(s, s) for s in contacted)
            + "."
        )
    else:
        note = "No approved public-web source responded for this run."
    if failures:
        note += " Unavailable: " + ", ".join(failures) + "."
    stats = {
        "data_mode": "web",
        "sources_contacted": contacted,
        "queries_run": len(queries),
        "total_results": total_results,
        "total_posts": total_results,
        "unique_pains": len(pains),
        "run_id": run_id,
        "source_note": note,
    }
    log.info(
        "web_mine_done",
        sources=contacted,
        queries=len(queries),
        results=total_results,
        pains=len(pains),
    )
    return pains, stats
