from __future__ import annotations

import asyncio
from collections.abc import Sequence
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
from .worth_gate import gate_classify_batch

log = get_logger(__name__)

SCHOLARLY_SOURCE_SET = set(SCHOLARLY_SOURCES)
DEPTH_BUDGETS = {
    "brief": {
        "redditDepth": 0,
        "redditPosts": 60,
        "scholarlyQueries": 2,
        "scholarlyResults": 5,
    },
    "full": {
        "redditDepth": 1,
        "redditPosts": 180,
        "scholarlyQueries": 4,
        "scholarlyResults": 10,
    },
    "deep": {
        "redditDepth": 3,
        "redditPosts": 500,
        "scholarlyQueries": 8,
        "scholarlyResults": 20,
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
    pro, con = await asyncio.gather(prosecutor(pain, ev), defense(pain, ev))
    r = await judge_one(pain, gate, pro, con, ev)
    return r.model_dump()


async def _mine_node(state: CourtState) -> CourtState:
    requested = list(dict.fromkeys(s for s in (state.get("sources") or []) if isinstance(s, str)))
    scholarly = [s for s in requested if s in SCHOLARLY_SOURCE_SET]
    reddit_selected = "reddit" in requested
    case_input = state.get("case_input") or {}
    depth = str(case_input.get("depth", "full"))
    budget = DEPTH_BUDGETS.get(depth, DEPTH_BUDGETS["full"])
    if scholarly and reddit_selected:
        scholarly_result, reddit_result = await asyncio.gather(
            mine_scholarly(
                state["niche"],
                run_id=state.get("run_id") or str(uuid4())[:8],
                sources=scholarly,
                max_queries=budget["scholarlyQueries"],
                max_results_per_source=budget["scholarlyResults"],
                case_input=case_input,
                query_cache=state.get("scholarly_cache"),
            ),
            recursive_mine(
                state["niche"],
                run_id=state.get("run_id") or str(uuid4())[:8],
                max_depth=budget["redditDepth"],
                max_posts=budget["redditPosts"],
                case_input=case_input,
            ),
        )
        scholarly_pains, scholarly_stats = scholarly_result
        reddit_pains, reddit_stats = reddit_result
        pains = dedup_and_aggregate(scholarly_pains + reddit_pains)
        contacted = list(
            dict.fromkeys(
                scholarly_stats.get("sources_contacted", scholarly)
                + reddit_stats.get("sources_contacted", ["reddit"])
            )
        )
        stats = {
            "data_mode": (
                f"{scholarly_stats.get('data_mode', 'scholarly')}+"
                f"{reddit_stats.get('data_mode', 'unknown')}"
            ),
            "sources_contacted": contacted,
            "queries_run": scholarly_stats.get("queries_run", 0)
            + reddit_stats.get("queries_run", 0),
            "total_results": scholarly_stats.get("total_results", 0)
            + reddit_stats.get("total_posts", 0),
            "total_posts": scholarly_stats.get("total_posts", 0)
            + reddit_stats.get("total_posts", 0),
            "unique_pains": len(pains),
            "run_id": state.get("run_id") or scholarly_stats.get("run_id", ""),
            "source_note": (
                f"{scholarly_stats.get('source_note', '')} {reddit_stats.get('source_note', '')}"
            ).strip(),
            "depths": reddit_stats.get("depths", []),
        }
    elif scholarly:
        pains, stats = await mine_scholarly(
            state["niche"],
            run_id=state.get("run_id") or str(uuid4())[:8],
            sources=scholarly,
            max_queries=budget["scholarlyQueries"],
            max_results_per_source=budget["scholarlyResults"],
            case_input=case_input,
            query_cache=state.get("scholarly_cache"),
        )
    elif reddit_selected or not requested:
        pains, stats = await recursive_mine(
            state["niche"],
            run_id=state.get("run_id") or str(uuid4())[:8],
            max_depth=budget["redditDepth"],
            max_posts=budget["redditPosts"],
            case_input=case_input,
        )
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
    sem = asyncio.Semaphore(5)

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
    from .models import RankedPain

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
    top5 = [RankedPain(**r) for r in top5_raw]
    report = FinalReport(
        run_id=final.get("run_id", run_id),
        niche=niche,
        top5=top5,
        dropped=final.get("report", {}).get("dropped", []),
        stats={k: v for k, v in final.get("report", {}).items() if k not in ("top5", "dropped")},
    )
    if persist:
        FileStore().save_report(report)
    return report
