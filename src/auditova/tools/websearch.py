from __future__ import annotations

import httpx

from ..config import settings
from ..logging_utils import get_logger

log = get_logger(__name__)


async def web_search(query: str, max_results: int = 5) -> list[dict]:
    """Tavily broad-web search; never fabricate evidence."""
    if settings.TAVILY_API_KEY:
        try:
            async with httpx.AsyncClient(timeout=30) as client:
                r = await client.post(
                    "https://api.tavily.com/search",
                    json={
                        "api_key": settings.TAVILY_API_KEY,
                        "query": query,
                        "max_results": max_results,
                        "search_depth": "advanced",
                    },
                )
                r.raise_for_status()
                return [
                    {
                        "title": x.get("title", ""),
                        "url": x.get("url", ""),
                        "snippet": x.get("content", "")[:800],
                    }
                    for x in r.json().get("results", [])
                ]
        except Exception as e:  # noqa: BLE001 - provider failure returns no external evidence
            log.warning("tavily_failed", error=str(e))
    return []
