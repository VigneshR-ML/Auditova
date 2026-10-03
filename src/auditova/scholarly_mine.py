from __future__ import annotations

from collections.abc import Sequence
from typing import Any
from uuid import uuid4

from .config import settings
from .dedup import dedup_and_aggregate
from .logging_utils import get_logger
from .models import PainCandidate, RawPost
from .normalize import WTP_EXPLICIT, WTP_IMPLICIT, _relevance_score, _signal_strength
from .scout import generate_seed_queries
from .tools.scholarly import SOURCES as SCHOLARLY_SOURCES
from .tools.scholarly import ScholarlyResult, search_scholarly

log = get_logger(__name__)

SOURCE_LABELS: dict[str, str] = {
    "openalex": "OpenAlex",
    "arxiv": "arXiv",
    "europe_pmc": "Europe PMC",
    "crossref": "Crossref",
}


def scholarly_contact() -> tuple[str, str]:
    user_agent = settings.SCHOLARLY_USER_AGENT.strip() or settings.REDDIT_USER_AGENT
    contact_email = settings.SCHOLARLY_CONTACT_EMAIL.strip() or "support@auditova.app"
    return user_agent, contact_email


def selected_scholarly_sources(explicit: Sequence[str] | None = None) -> list[str]:
    if explicit:
        return [str(s) for s in dict.fromkeys(explicit) if s in SCHOLARLY_SOURCES]
    configured = [
        part.strip().lower() for part in settings.SCHOLARLY_SOURCES.split(",") if part.strip()
    ]
    selected = [str(s) for s in dict.fromkeys(configured) if s in SCHOLARLY_SOURCES]
    return selected or [str(s) for s in SCHOLARLY_SOURCES]


def result_to_raw_post(result: ScholarlyResult, query: str) -> RawPost:
    authors = result.get("authors") or []
    return RawPost(
        post_id=f"{result['source']}:{result.get('doi') or result['url']}"[:128],
        title=result["title"][:500],
        body=(result.get("abstract") or result.get("snippet") or "")[:6000],
        subreddit=f"scholarly/{result['source']}",
        author=authors[0] if authors else "",
        url=result["url"],
        created_utc=result.get("published_date") or "",
        query=query,
    )


def result_to_pain(
    result: ScholarlyResult, niche: str, run_id: str, query: str
) -> PainCandidate | None:
    title = (result.get("title") or "").strip()
    url = (result.get("url") or "").strip()
    if not title or not url:
        return None
    abstract = result.get("abstract") or result.get("snippet") or ""
    text = f"{title} {abstract}"
    if WTP_EXPLICIT.search(text):
        wtp: str = "explicit"
    elif WTP_IMPLICIT.search(text):
        wtp = "implicit"
    else:
        wtp = "none"
    authors = result.get("authors") or []
    description = (
        f"{abstract[:600]} | open access: {(result.get('open_access_url') or 'not listed')[:300]}"
    )[:900]
    evidence_urls = [url]
    open_access_url = result.get("open_access_url") or ""
    if open_access_url and open_access_url != url:
        evidence_urls.append(open_access_url)
    return PainCandidate(
        pain_id=str(uuid4()),
        title=title[:220],
        description=description,
        niche=niche,
        subreddit=f"scholarly/{result['source']}",
        post_url=url,
        post_ids=[f"{result['source']}:{result.get('doi') or url}"[:128]],
        author_ids=authors[:5],
        upvotes=0,
        num_comments=0,
        post_count=1,
        unique_authors=max(1, len(authors)),
        affected_signals={},
        current_solutions_mentioned=[],
        solution_approaches_inferred=[],
        emotion="frustrated",
        willingness_to_pay_signal=wtp,  # type: ignore[arg-type]
        relevance_score=round(_relevance_score(text, niche), 3),
        signal_strength=round(_signal_strength(text, wtp), 3),
        evidence_urls=evidence_urls,
        run_id=run_id,
    )


async def mine_scholarly(
    niche: str,
    run_id: str = "",
    sources: Sequence[str] | None = None,
    max_results_per_source: int | None = None,
    max_queries: int | None = None,
    case_input: dict[str, Any] | None = None,
) -> tuple[list[PainCandidate], dict]:
    run_id = run_id or str(uuid4())[:8]
    selected = selected_scholarly_sources(sources)
    if not selected:
        return [], {
            "data_mode": "scholarly",
            "sources_contacted": [],
            "queries_run": 0,
            "total_results": 0,
            "unique_pains": 0,
            "run_id": run_id,
            "source_note": "No approved scholarly source was available for this run.",
        }
    per_source = max_results_per_source or settings.SCHOLARLY_MAX_RESULTS_PER_SOURCE
    per_source = max(1, min(per_source, 25))
    query_budget = max_queries or settings.SCHOLARLY_MAX_QUERIES
    query_budget = max(1, min(query_budget, 12))
    user_agent, contact_email = scholarly_contact()
    seeds = await generate_seed_queries(niche, scope=case_input)
    queries = seeds[:query_budget]
    all_pains: list[PainCandidate] = []
    total_results = 0
    for query in queries:
        try:
            results = await search_scholarly(query, selected, per_source, user_agent, contact_email)
        except ValueError as exc:
            log.warning("scholarly_query_rejected", query=query, error=str(exc))
            continue
        total_results += len(results)
        for result in results:
            pain = result_to_pain(result, niche, run_id, query)
            if pain:
                all_pains.append(pain)
    all_pains = dedup_and_aggregate(all_pains)
    stats = {
        "data_mode": "scholarly",
        "sources_contacted": selected,
        "queries_run": len(queries),
        "total_results": total_results,
        "total_posts": total_results,
        "unique_pains": len(all_pains),
        "run_id": run_id,
        "source_note": (
            "Free scholarly metadata from "
            + ", ".join(SOURCE_LABELS.get(s, s) for s in selected)
            + ". Abstracts only; no full-text scraping."
        ),
    }
    log.info(
        "scholarly_mine_done",
        sources=selected,
        queries=len(queries),
        results=total_results,
        pains=len(all_pains),
    )
    return all_pains, stats
