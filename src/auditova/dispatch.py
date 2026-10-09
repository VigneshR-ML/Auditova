from __future__ import annotations

import httpx

from .config import settings
from .logging_utils import get_logger

log = get_logger(__name__)


async def dispatch_research_worker() -> bool:
    """Start the bounded GitHub worker when an Actions token is configured."""
    token = settings.GITHUB_ACTIONS_TOKEN.strip()
    if not token:
        log.info("research_dispatch_skipped", reason="GITHUB_ACTIONS_TOKEN is not configured")
        return False
    url = (
        f"https://api.github.com/repos/{settings.GITHUB_REPOSITORY}/actions/workflows/"
        f"{settings.GITHUB_RESEARCH_WORKFLOW}/dispatches"
    )
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(
                url,
                headers={
                    "Accept": "application/vnd.github+json",
                    "Authorization": f"Bearer {token}",
                    "X-GitHub-Api-Version": "2022-11-28",
                },
                json={"ref": settings.GITHUB_WORKFLOW_REF},
            )
        response.raise_for_status()
        log.info("research_dispatch_started", workflow=settings.GITHUB_RESEARCH_WORKFLOW)
        return True
    except Exception as exc:  # noqa: BLE001 - hourly sweep remains the recovery path
        log.warning("research_dispatch_failed", error=str(exc))
        return False
