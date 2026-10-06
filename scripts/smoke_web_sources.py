#!/usr/bin/env python3
"""Live smoke test: collect from all five approved public-web sources.

Hits the real public APIs through the governed catalog, then runs the full
mine_web pipeline. This script performs live network requests and must never
run under pytest. Usage: python scripts/smoke_web_sources.py "niche text"
"""

from __future__ import annotations

import asyncio
import sys

from auditova.sources import (
    DEFAULT_CATALOG,
    AdapterContext,
    QuotaGovernor,
    ResultCache,
    SourceQuery,
)
from auditova.sources.web_adapters import WEB_SOURCES
from auditova.web_mine import mine_web


async def main(niche: str) -> int:
    failures = 0
    context = AdapterContext.from_settings(
        governor=QuotaGovernor.from_settings(), cache=ResultCache()
    )
    for source in WEB_SOURCES:
        try:
            items = await DEFAULT_CATALOG.collect(source, SourceQuery(niche, limit=5), context)
        except Exception as exc:  # noqa: BLE001 - smoke output, not control flow
            print(f"FAIL {source}: {type(exc).__name__}: {exc}")
            failures += 1
            continue
        titles = [item.title[:70] for item in items[:3]]
        print(f"OK   {source}: {len(items)} items")
        for title in titles:
            print(f"       - {title}")
        if not items:
            print(f"WARN {source}: no items returned for {niche!r}")

    pains, stats = await mine_web(niche, max_queries=2, max_results_per_source=5)
    print(f"mine_web: {stats['unique_pains']} pains from {stats['total_results']} results")
    print(f"sources_contacted={stats['sources_contacted']}")
    print(f"note={stats['source_note']}")
    for pain in pains[:5]:
        print(f"  pain: {pain.title[:80]} [{pain.subreddit}] {pain.post_url[:80]}")
    return 1 if failures else 0


if __name__ == "__main__":
    niche_arg = sys.argv[1] if len(sys.argv) > 1 else "invoice follow-up for agencies"
    raise SystemExit(asyncio.run(main(niche_arg)))
