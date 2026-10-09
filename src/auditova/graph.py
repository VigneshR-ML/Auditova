from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from typing import Any, TypedDict
from uuid import uuid4

try:
    from langgraph.graph import END, StateGraph

    _HAS_LANGGRAPH = True
except ImportError:  # offline / minimal install
    END = "END"
    StateGraph = None  # type: ignore[assignment]
    _HAS_LANGGRAPH = False

from .config import settings
from .courtroom.debate import defense, prosecutor
from .courtroom.judge import judge_one
from .courtroom.researcher import gather_evidence
from .dedup import dedup_and_aggregate, text_similarity
from .logging_utils import get_logger
from .models import FinalReport, GateVerdict, PainCandidate
from .recursive import recursive_mine
from .scholarly_mine import SCHOLARLY_SOURCES, ScholarlyCacheRequest, mine_scholarly
from .store.db import FileStore
from .web_mine import WEB_SOURCE_SET, mine_web
from .worth_gate import gate_classify_batch

log = get_logger(__name__)

SCHOLARLY_SOURCE_SET = set(SCHOLARLY_SOURCES)
DEPTH_BUDGETS = {
    "brief": {
        "redditDepth": 0,
        "redditPosts": 60,
        "scholarlyQueries": 2,
        "scholarlyResults": 5,
        "webQueries": 2,
        "webResults": 5,
    },
    "full": {
        "redditDepth": 1,
        "redditPosts": 180,
        "scholarlyQueries": 4,
        "scholarlyResults": 10,
        "webQueries": 4,
        "webResults": 10,
    },
    "deep": {
        "redditDepth": 3,
        "redditPosts": 500,
        "scholarlyQueries": 8,
        "scholarlyResults": 20,
        "webQueries": 6,
        "webResults": 20,
    },
}


class CourtState(TypedDict, total=False):
    niche: str
    run_id: str
    sources: list[str]
    case_input: dict[str, Any]
    scholarly_cache: ScholarlyCacheRequest | None
    pains: list[PainCandidate]
    verdicts: list[GateVerdict]
    shortlist: list[PainCandidate]
    ranked: list[dict]
    report: dict


async def _court_one(pain: PainCandidate, gate: GateVerdict | None) -> dict:
    ev = await gather_evidence(pain)
    pro = await prosecutor(pain, ev)
    con = await defense(pain, ev)
    r = await judge_one(pain, gate, pro, con, ev)
    return r.model_dump()


def _stat_int(stats: Mapping[str, Any], *keys: str) -> int:
    """First integer found under keys; bools and missing values count as zero."""
    for key in keys:
        value = stats.get(key)
        if isinstance(value, bool):
            continue
        if isinstance(value, (int, float)):
            return int(value)
    return 0


def _merge_mine_stats(
    parts: list[tuple[list[PainCandidate], dict[str, Any]]],
    pains: list[PainCandidate],
    run_id: str,
) -> dict[str, Any]:
    """Merge stats from several mining lanes; additive over counts, identity-safe."""
    stats_dicts = [stats for _, stats in parts]
    contacted: list[str] = []
    for stats in stats_dicts:
        for source in stats.get("sources_contacted") or []:
            if source not in contacted:
                contacted.append(source)
    merged: dict[str, Any] = {
        "data_mode": "+".join(str(stats.get("data_mode", "unknown")) for stats in stats_dicts),
        "sources_contacted": contacted,
        "queries_run": sum(_stat_int(stats, "queries_run") for stats in stats_dicts),
        "total_results": sum(
            _stat_int(stats, "total_results", "total_posts") for stats in stats_dicts
        ),
        "total_posts": sum(
            _stat_int(stats, "total_posts", "total_results") for stats in stats_dicts
        ),
        "unique_pains": len(pains),
        "run_id": run_id,
        "source_note": " ".join(str(stats.get("source_note", "")) for stats in stats_dicts).strip(),
        "depths": [depth for stats in stats_dicts for depth in (stats.get("depths") or [])],
    }
    for stats in stats_dicts:
        for key, value in stats.items():
            if key in merged or isinstance(value, bool) or not isinstance(value, int):
                continue
            merged[key] = int(merged.get(key, 0)) + int(value)
    return merged


async def _mine_node(state: CourtState) -> CourtState:
    requested = list(dict.fromkeys(s for s in (state.get("sources") or []) if isinstance(s, str)))
    scholarly = [s for s in requested if s in SCHOLARLY_SOURCE_SET]
    web = [s for s in requested if s in WEB_SOURCE_SET]
    reddit_selected = "reddit" in requested
    case_input = state.get("case_input") or {}
    depth = str(case_input.get("depth", "full"))
    budget = DEPTH_BUDGETS.get(depth, DEPTH_BUDGETS["full"])
    run_id = state.get("run_id") or str(uuid4())[:8]
    results: list[tuple[list[PainCandidate], dict[str, Any]]] = []
    if not requested:
        results.append(
            await recursive_mine(
                state["niche"],
                run_id=run_id,
                max_depth=budget["redditDepth"],
                max_posts=budget["redditPosts"],
                case_input=case_input,
            )
        )
    else:
        coros = []
        if scholarly:
            coros.append(
                mine_scholarly(
                    state["niche"],
                    run_id=run_id,
                    sources=scholarly,
                    max_queries=budget["scholarlyQueries"],
                    max_results_per_source=budget["scholarlyResults"],
                    case_input=case_input,
                    query_cache=state.get("scholarly_cache"),
                )
            )
        if web:
            coros.append(
                mine_web(
                    state["niche"],
                    run_id=run_id,
                    sources=web,
                    max_queries=budget["webQueries"],
                    max_results_per_source=budget["webResults"],
                    case_input=case_input,
                )
            )
        if reddit_selected:
            coros.append(
                recursive_mine(
                    state["niche"],
                    run_id=run_id,
                    max_depth=budget["redditDepth"],
                    max_posts=budget["redditPosts"],
                    case_input=case_input,
                )
            )
        if coros:
            results = list(await asyncio.gather(*coros))
    if results:
        if len(results) == 1:
            # Single-lane runs keep that lane's stats verbatim.
            pains, stats = results[0]
        else:
            combined = [pain for part in results for pain in part[0]]
            pains = dedup_and_aggregate(combined)
            stats = _merge_mine_stats(results, pains, run_id)
    else:
        pains = []
        stats = {
            "data_mode": "none",
            "sources_contacted": [],
            "queries_run": 0,
            "total_posts": 0,
            "unique_pains": 0,
            "run_id": state.get("run_id", ""),
            "source_note": "No supported source was selected for this run.",
        }
    verdicts = await gate_classify_batch(pains)
    vmap = {v.pain_id: v for v in verdicts}
    viable = [
        pain
        for pain in pains
        if vmap.get(pain.pain_id)
        and vmap[pain.pain_id].choice in ("worth_solving", "need_more_evidence")
    ]
    scored = sorted(
        viable,
        key=lambda p: (
            vmap[p.pain_id].p * vmap[p.pain_id].confidence,
            len(set(p.post_ids)),
            p.num_comments,
        ),
        reverse=True,
    )
    shortlist = scored[: settings.TOP_K_COURTROOM]
    log.info("mine_done", total=len(pains), shortlist=len(shortlist), stats=stats)
    return {
        "pains": pains,
        "verdicts": verdicts,
        "shortlist": shortlist,
        "run_id": stats.get("run_id", state.get("run_id", "")),
        "report": stats,
    }


async def _court_node(state: CourtState) -> CourtState:
    vmap = {v.pain_id: v for v in state.get("verdicts", [])}
    # Evidence retrieval is I/O-bound and the LLM module already serializes
    # Groq request starts, so candidates can gather evidence concurrently.
    sem = asyncio.Semaphore(4)

    async def one(p: PainCandidate):
        async with sem:
            return await _court_one(p, vmap.get(p.pain_id))

    ranked = await asyncio.gather(*[one(p) for p in state.get("shortlist", [])])
    ranked = sorted(ranked, key=lambda r: r.get("final_score", 0), reverse=True)
    finalists: list[dict] = []
    for candidate in ranked:
        candidate_text = candidate["pain"]["title"]
        if all(
            text_similarity(
                candidate_text,
                selected["pain"]["title"],
            )
            < 0.35
            for selected in finalists
        ):
            finalists.append(candidate)
        if len(finalists) >= settings.TOP_RESULTS:
            break

    for i, r in enumerate(finalists, 1):
        r["rank"] = i
    finalist_ids = {r["pain"]["pain_id"] for r in finalists}
    dropped = [
        {
            "pain_id": r["pain"]["pain_id"],
            "title": r["pain"]["title"],
            "final_score": r["final_score"],
        }
        for r in ranked
        if r["pain"]["pain_id"] not in finalist_ids
    ]
    return {
        "ranked": ranked,
        "report": {
            **(state.get("report", {})),
            "dropped": dropped,
            "top5": finalists,
            "requested_results": settings.TOP_RESULTS,
            "returned_results": len(finalists),
        },
    }


def build_graph():
    if not _HAS_LANGGRAPH:

        class _SeqGraph:
            async def ainvoke(self, state: CourtState) -> CourtState:
                s1 = await _mine_node(state)
                merged: CourtState = {**state, **s1}
                s2 = await _court_node(merged)
                return {**merged, **s2}

        return _SeqGraph()

    g = StateGraph(CourtState)

    g.add_node("mine", _mine_node)
    g.add_node("court", _court_node)
    g.set_entry_point("mine")
    g.add_edge("mine", "court")
    g.add_edge("court", END)
    return g.compile()


async def run_pipeline(
    niche: str,
    run_id: str = "",
    *,
    persist: bool = True,
    sources: Sequence[str] | None = None,
    case_input: dict[str, Any] | None = None,
    scholarly_cache: ScholarlyCacheRequest | None = None,
) -> FinalReport:
    from .epistemic import detect_conflicts, falsification_criteria, threshold_snapshot
    from .models import RankedPain

    # Pre-register gate thresholds before any evidence is evaluated.
    preregistered = threshold_snapshot(run_id or "pending")
    app = build_graph()
    final = await app.ainvoke(
        {
            "niche": niche,
            "run_id": run_id or str(uuid4())[:8],
            "sources": sources or [],
            "case_input": case_input or {},
            "scholarly_cache": scholarly_cache,
        }
    )
    top5_raw = (final.get("report", {}).get("top5") or [])[: settings.TOP_RESULTS]
    preregistered["run_id"] = final.get("run_id", run_id)
    for ranked in top5_raw:
        if isinstance(ranked, dict) and not ranked.get("falsification_criteria"):
            ranked["falsification_criteria"] = falsification_criteria(ranked)
    top5 = [RankedPain(**r) for r in top5_raw]
    conflicts = detect_conflicts([r for r in top5_raw if isinstance(r, dict)])
    epistemic = {
        **preregistered,
        "conflict_count": len(conflicts),
        "pains_with_falsification": sum(1 for item in top5 if item.falsification_criteria),
    }
    report = FinalReport(
        run_id=final.get("run_id", run_id),
        niche=niche,
        top5=top5,
        dropped=final.get("report", {}).get("dropped", []),
        stats={k: v for k, v in final.get("report", {}).items() if k not in ("top5", "dropped")},
        conflicts=conflicts,
        epistemic=epistemic,
    )
    if persist:
        FileStore().save_report(report)
    return report
