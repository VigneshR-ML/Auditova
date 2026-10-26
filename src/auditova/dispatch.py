from __future__ import annotations

import httpx

from .config import settings
from .logging_utils import get_logger

log = get_logger(__name__)


async def dispatch_research_worker() -> bool:
    """Start the bounded GitHub worker when an Actions token is configured."""
    return await _dispatch_worker(settings.GITHUB_RESEARCH_WORKFLOW)


async def dispatch_export_worker() -> bool:
    """Start the export worker for a queued export request."""
    return await _dispatch_worker("export-worker.yml")


async def _dispatch_worker(workflow: str) -> bool:
    token = settings.GITHUB_ACTIONS_TOKEN.strip()
    if not token:
        log.info("worker_dispatch_skipped", workflow=workflow, reason="token_not_configured")
        return False
    url = (
        f"https://api.github.com/repos/{settings.GITHUB_REPOSITORY}/actions/workflows/"
        f"{workflow}/dispatches"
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
        log.info("worker_dispatch_started", workflow=workflow)
        return True
    except Exception as exc:  # noqa: BLE001 - leave queued work available for retry
        log.warning("worker_dispatch_failed", workflow=workflow, error=str(exc))
        return False
