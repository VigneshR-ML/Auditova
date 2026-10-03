from __future__ import annotations

import asyncio
from typing import Any
from uuid import uuid4

from .config import settings
from .dedup import dedup_and_aggregate, novelty_ratio
from .logging_utils import get_logger
from .models import PainCandidate
from .normalize import normalize_posts
from .scout import expand_queries, generate_seed_queries
from .tools.reddit import reddit_source_mode, search_reddit
from .worth_gate import gate_classify_batch

log = get_logger(__name__)


async def recursive_mine(
    niche: str,
    run_id: str = "",
    max_depth: int | None = None,
    max_posts: int | None = None,
    case_input: dict[str, Any] | None = None,
) -> tuple[list[PainCandidate], dict]:
    max_depth = max_depth if max_depth is not None else settings.MAX_DEPTH
    max_posts = max_posts if max_posts is not None else settings.MAX_TOTAL_POSTS
    run_id = run_id or str(uuid4())[:8]
    seeds = await generate_seed_queries(niche, scope=case_input)
    excluded_terms = list((case_input or {}).get("excludedTerms", []))
    seen_queries: set[str] = set()
    all_pains: list[PainCandidate] = []
    total_posts = 0
    stats: dict = {"depths": [], "queries_run": 0}
    data_mode = reddit_source_mode()

    for depth in range(max_depth + 1):
        remaining_posts = max_posts - total_posts
        if remaining_posts <= 0:
            break
        batch_limit = 6 if data_mode == "keyless" else 8
        batch_queries = [q for q in seeds if q not in seen_queries][:batch_limit]
        if not batch_queries:
            break
        for q in batch_queries:
            seen_queries.add(q)
        log.info("recursive_depth_start", depth=depth, queries=batch_queries)
        sem = asyncio.Semaphore(4)
        per_query_limit = max(1, min(25, remaining_posts // len(batch_queries)))

        async def one(
            q: str,
            semaphore: asyncio.Semaphore = sem,
            limit: int = per_query_limit,
        ):
            async with semaphore:
                return await search_reddit(
                    q,
                    limit=limit,
                    time_filter=settings.REDDIT_TIME_FILTER,
                )

        results = await asyncio.gather(*[one(q) for q in batch_queries])
        flat = [p for r in results for p in r][:remaining_posts]
        total_posts += len(flat)
        stats["queries_run"] += len(batch_queries)
        pains = await normalize_posts(flat, niche, run_id, excluded_terms)
        previous_pains = list(all_pains)
        all_pains = dedup_and_aggregate(all_pains + pains)
        nov = novelty_ratio(pains, previous_pains)
        stats["depths"].append(
            {
                "depth": depth,
                "posts": len(flat),
                "pains": len(pains),
                "novelty": round(nov, 3),
                "total_unique": len(all_pains),
            }
        )
        log.info("recursive_depth_done", depth=depth, novelty=nov, total_unique=len(all_pains))
        if total_posts >= max_posts or (depth > 0 and nov < 0.10):
            log.info("recursive_stop", reason="budget_or_saturation", total_posts=total_posts)
            break
        if data_mode == "keyless":
            log.info("recursive_stop", reason="keyless_query_set_complete", total_posts=total_posts)
            break
        # Gate-guided expansion: only expand worth/need_more
        verdicts = await gate_classify_batch(all_pains[:20])
        keep_ids = {
            v.pain_id for v in verdicts if v.choice in ("worth_solving", "need_more_evidence")
        }
        keep = [p for p in all_pains if p.pain_id in keep_ids] or all_pains[:5]
        unsearched_seeds = [query for query in seeds if query not in seen_queries]
        expanded_seeds = await expand_queries(keep)
        seeds = list(dict.fromkeys(unsearched_seeds + expanded_seeds))
        if not seeds:
            break

    source_notes = {
        "live": "Live Reddit research with full provider metadata.",
        "keyless": (
            "Public Reddit RSS research. No API key required; vote and comment counts may be unavailable."
        ),
        "demo": "Explicit demonstration fixtures. Do not use for market decisions.",
    }
    stats.update(
        {
            "total_posts": total_posts,
            "unique_pains": len(all_pains),
            "run_id": run_id,
            "data_mode": data_mode,
            "sources_contacted": ["reddit"],
            "source_note": source_notes[data_mode],
        }
    )
    return all_pains, stats
