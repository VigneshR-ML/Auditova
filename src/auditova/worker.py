from __future__ import annotations

import asyncio
import csv
import io
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager, suppress
from datetime import timedelta
from typing import Any

from .citation_audit import audit_citations_v2, has_v2_citation_data
from .config import settings
from .graph import run_pipeline
from .llm import LLMQuotaExhausted
from .logging_utils import get_logger
from .scholarly_mine import ScholarlyCacheRequest
from .source_capabilities import required_capability_for_source
from .storage import StorageError, SupabaseStorage
from .store.orm import ReportArtifact, utcnow
from .store.repository import Database, RepositoryError
from .telemetry import capture_exception, init_sentry
from .tools.reddit import reddit_api_configured
from .tools.scholarly import SOURCES as SCHOLARLY_SOURCES
from .web_mine import WEB_SOURCE_SET

log = get_logger(__name__)

SCHOLARLY_SOURCE_SET = frozenset(SCHOLARLY_SOURCES)


def _enabled_sources(source_plan: Any) -> list[str]:
    enabled: list[str] = []
    if isinstance(source_plan, list):
        for row in source_plan:
            if (
                isinstance(row, dict)
                and row.get("status") == "enabled"
                and isinstance(row.get("source"), str)
            ):
                enabled.append(row["source"])
    return enabled


def _planned_sources(source_plan: Any) -> list[str]:
    sources: list[str] = []
    if isinstance(source_plan, list):
        for row in source_plan:
            source = row.get("source") if isinstance(row, dict) else None
            if isinstance(source, str) and source not in sources:
                sources.append(source)
    return sources


def _official_reddit_configured() -> bool:
    return settings.REDDIT_SOURCE.lower() in {"auto", "official"} and reddit_api_configured()


def _csv_safe(value: Any) -> Any:
    if isinstance(value, str) and value.startswith(("=", "+", "-", "@", "\t", "\r")):
        return f"'{value}"
    return value


def _legacy_citation_audit(report: dict[str, Any]) -> int:
    """Returns citation coverage in basis points without trusting model-supplied IDs."""
    claims = 0
    cited_claims = 0
    for ranked in report.get("top5", []):
        allowed_urls: set[str] = set()
        evidence = ranked.get("evidence") or {}
        for fact in evidence.get("facts") or []:
            url = fact.get("url")
            if isinstance(url, str) and url.startswith(("https://", "http://")):
                allowed_urls.add(url)
        for side in ("prosecutor", "defense"):
            argument = ranked.get(side) or {}
            if argument.get("claim"):
                claims += 1
                citations = argument.get("citations") or []
                if citations and all(
                    isinstance(url, str) and url in allowed_urls for url in citations
                ):
                    cited_claims += 1
    if not claims:
        return 0
    return round(cited_claims * 10_000 / claims)


def citation_audit(report: dict[str, Any]) -> int:
    """Use canonical-ID audit v2 when present while preserving legacy graph reports."""
    if has_v2_citation_data(report):
        return audit_citations_v2(report).coverage_bps
    return _legacy_citation_audit(report)


async def _heartbeat_loop(
    heartbeat: Callable[[str, str], Awaitable[bool]], job_id: str, lease_token: str, job_type: str
) -> None:
    while True:
        await asyncio.sleep(settings.WORKER_HEARTBEAT_SECONDS)
        try:
            if not await heartbeat(job_id, lease_token):
                log.warning("worker_lease_lost", job_id=job_id, job_type=job_type)
                return
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("worker_heartbeat_failed", job_id=job_id, job_type=job_type)


@asynccontextmanager
async def _keep_lease_alive(
    heartbeat: Callable[[str, str], Awaitable[bool]], job_id: str, lease_token: str, job_type: str
) -> AsyncIterator[None]:
    task = asyncio.create_task(_heartbeat_loop(heartbeat, job_id, lease_token, job_type))
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


class ResearchWorker:
    def __init__(self, database: Database):
        self.database = database

    async def _scholarly_cache_request(self, run: Any, selected: list[str]) -> Any:
        case = await self.database.get_case(run.owner_id, run.case_id)
        if case.get("cacheMode") != "allow":
            return None
        policy_signature = await self.database.source_policy_signature(selected)
        compatibility_key = self.database.compatibility_key(
            {**case["input"], "depth": run.depth}, run.source_plan
        )
        return ScholarlyCacheRequest(
            cache=self.database,
            policy_signature=policy_signature,
            methodology_version=settings.METHODOLOGY_VERSION,
            shareable=True,
            case_compatibility_key=compatibility_key,
        )

    async def process_once(self) -> bool:
        run = await self.database.claim_next_run(settings.WORKER_RELEASE)
        if not run:
            return False
        async with _keep_lease_alive(
            self.database.heartbeat_run, run.id, run.lease_token, "research_run"
        ):
            try:
                for source in _planned_sources(run.source_plan):
                    required_capability = required_capability_for_source(source)
                    if required_capability and not await self.database.has_capability(
                        run.owner_id, required_capability
                    ):
                        raise RepositoryError(
                            "ENTITLEMENT_REQUIRED",
                            f"Your plan no longer includes access to {source} research.",
                        )
                await self.database.transition_run(
                    run.id,
                    run.lease_token,
                    "preflight",
                    "collecting",
                    "Collecting approved source evidence.",
                )
                if settings.ENVIRONMENT == "production":
                    selected = await self.database.revalidate_run_source_plan(run)
                    if any(
                        source not in SCHOLARLY_SOURCE_SET
                        and source not in WEB_SOURCE_SET
                        and source != "reddit"
                        for source in selected
                    ):
                        raise RepositoryError(
                            "SOURCE_POLICY_BLOCKED",
                            "A source is approved but has no supported production collector.",
                        )
                    if "reddit" in selected and not _official_reddit_configured():
                        raise RepositoryError(
                            "SOURCE_POLICY_BLOCKED",
                            "Official Reddit API credentials are required for production research.",
                        )
                    await self.database.transition_run(
                        run.id,
                        run.lease_token,
                        "collecting",
                        "normalizing",
                        "Normalizing and deduplicating source evidence.",
                    )
                    case = await self.database.get_case(run.owner_id, run.case_id)
                    case_input = {**case["input"], "depth": run.depth}
                    cache_request = await self._scholarly_cache_request(run, selected)
                    report = (
                        await run_pipeline(
                            case_input["thesis"],
                            run.id,
                            persist=False,
                            sources=selected,
                            case_input=case_input,
                            scholarly_cache=cache_request,
                        )
                    ).model_dump(mode="json")
                    contacted = list(report.get("stats", {}).get("sources_contacted", selected))
                    coverage_status = (
                        "complete" if set(selected).issubset(set(contacted)) else "partial"
                    )
                    await self.database.transition_run(
                        run.id,
                        run.lease_token,
                        "normalizing",
                        "deliberating",
                        "Building the case for and against.",
                    )
                    await self.database.transition_run(
                        run.id,
                        run.lease_token,
                        "deliberating",
                        "judging",
                        "Aggregating evidence-linked findings.",
                    )
                    await self.database.transition_run(
                        run.id,
                        run.lease_token,
                        "judging",
                        "publishing",
                        "Auditing citations and publishing the report.",
                        coverage={"status": coverage_status, "sources": contacted},
                    )
                    audit_bps = citation_audit(report)
                    source_manifest = {
                        "sources": run.source_plan,
                        "contacted": contacted,
                        "coverage": coverage_status,
                    }
                    model_manifest = {
                        "workerRelease": settings.WORKER_RELEASE,
                        "mode": report.get("stats", {}).get("data_mode", "unknown"),
                    }
                    await self.database.publish_report(
                        run.id, run.lease_token, report, audit_bps, source_manifest, model_manifest
                    )
                    log.info("run_published", run_id=run.id, citation_audit_bps=audit_bps)
                    return True
                if not settings.ENABLE_DEMO_RESEARCH:
                    raise RepositoryError(
                        "SOURCE_POLICY_BLOCKED", "Research is disabled for this environment."
                    )
                if settings.REDDIT_SOURCE != "demo":
                    raise RepositoryError(
                        "SOURCE_POLICY_BLOCKED",
                        "The local worker only permits deterministic demo research.",
                    )
                await self.database.transition_run(
                    run.id,
                    run.lease_token,
                    "collecting",
                    "normalizing",
                    "Normalizing and deduplicating source evidence.",
                )
                case = await self.database.get_case(run.owner_id, run.case_id)
                case_input = {**case["input"], "depth": run.depth}
                report = (
                    await run_pipeline(
                        case_input["thesis"], run.id, persist=False, case_input=case_input
                    )
                ).model_dump(mode="json")
                await self.database.transition_run(
                    run.id,
                    run.lease_token,
                    "normalizing",
                    "deliberating",
                    "Building the case for and against.",
                )
                await self.database.transition_run(
                    run.id,
                    run.lease_token,
                    "deliberating",
                    "judging",
                    "Aggregating evidence-linked findings.",
                )
                await self.database.transition_run(
                    run.id,
                    run.lease_token,
                    "judging",
                    "publishing",
                    "Auditing citations and publishing the report.",
                )
                audit_bps = citation_audit(report)
                source_manifest = {
                    "sources": run.source_plan,
                    "contacted": report.get("stats", {}).get("sources_contacted", ["reddit"]),
                    "coverage": "partial",
                }
                model_manifest = {
                    "workerRelease": settings.WORKER_RELEASE,
                    "mode": report.get("stats", {}).get("data_mode", "unknown"),
                }
                await self.database.publish_report(
                    run.id, run.lease_token, report, audit_bps, source_manifest, model_manifest
                )
                log.info("run_published", run_id=run.id, citation_audit_bps=audit_bps)
            except RepositoryError as exc:
                if await self.database.fail_run(run.id, run.lease_token, exc.code, exc.message):
                    log.warning("run_failed", run_id=run.id, code=exc.code)
            except LLMQuotaExhausted as exc:
                if await self.database.fail_run(
                    run.id, run.lease_token, "LLM_QUOTA_EXHAUSTED", str(exc)
                ):
                    log.warning("run_failed", run_id=run.id, code="LLM_QUOTA_EXHAUSTED")
            except Exception as exc:
                log.exception(
                    "run_failed",
                    run_id=run.id,
                    code="INTERNAL_ERROR",
                    error_type=type(exc).__name__,
                    error=str(exc),
                )
                await self.database.fail_run(
                    run.id, run.lease_token, "INTERNAL_ERROR", "Research could not be completed."
                )
        return True

    async def run_forever(self) -> None:
        while True:
            processed = await self.process_once()
            if not processed:
                await asyncio.sleep(settings.WORKER_POLL_SECONDS)


def export_content(report: ReportArtifact, export_format: str) -> tuple[bytes, str, str]:
    payload = {
        "reportId": report.id,
        "caseId": report.case_id,
        "version": report.version,
        "methodologyVersion": report.methodology_version,
        "freshUntil": report.fresh_until.isoformat(),
        "summary": report.summary,
        "report": report.report,
    }
    if export_format == "json":
        return (
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(),
            "application/json",
            "json",
        )
    if export_format == "csv":
        buffer = io.StringIO()
        writer = csv.DictWriter(
            buffer,
            fieldnames=["report_id", "case_id", "version", "verdict", "opportunity", "confidence"],
        )
        summary = report.summary
        writer.writeheader()
        writer.writerow(
            {
                "report_id": _csv_safe(report.id),
                "case_id": _csv_safe(report.case_id),
                "version": _csv_safe(report.version),
                "verdict": _csv_safe(summary.get("verdict", "")),
                "opportunity": _csv_safe(summary.get("opportunity", "")),
                "confidence": _csv_safe(summary.get("confidence", "")),
            }
        )
        return buffer.getvalue().encode(), "text/csv", "csv"
    raise RepositoryError("EXPORT_FORMAT_UNAVAILABLE", "This export format is not available.")


class ExportWorker:
    def __init__(self, database: Database):
        self.database = database

    async def _complete(
        self,
        job: Any,
        status: str,
        storage_path: str | None,
        expires_at: Any,
        error_code: str | None,
    ) -> bool:
        try:
            await self.database.complete_export(
                job.id, job.lease_token, status, storage_path, expires_at, error_code
            )
        except RepositoryError as exc:
            if exc.code != "EXPORT_CLAIM_LOST":
                raise
            log.warning("export_lease_lost", export_id=job.id)
            return False
        return True

    async def process_once(self) -> bool:
        claimed = await self.database.claim_next_export()
        if not claimed:
            return False
        job, report = claimed
        async with _keep_lease_alive(
            self.database.heartbeat_export, job.id, job.lease_token, "export"
        ):
            try:
                content, content_type, extension = export_content(report, job.format)
                storage_path = (
                    f"exports/{job.owner_id}/{report.id}/v{report.version}/"
                    f"{job.id}/attempt-{job.attempt}.{extension}"
                )
                await SupabaseStorage().upload(storage_path, content, content_type)
                if await self._complete(
                    job,
                    "ready",
                    storage_path,
                    utcnow() + timedelta(seconds=settings.EXPORT_SIGNED_URL_SECONDS),
                    None,
                ):
                    log.info(
                        "export_ready",
                        export_id=job.id,
                        report_id=report.id,
                        export_format=job.format,
                    )
            except RepositoryError as exc:
                if await self._complete(job, "failed", None, None, exc.code):
                    log.warning("export_failed", export_id=job.id, code=exc.code)
            except StorageError:
                if await self._complete(job, "failed", None, None, "STORAGE_UNAVAILABLE"):
                    log.warning("export_failed", export_id=job.id, code="STORAGE_UNAVAILABLE")
            except Exception:
                log.exception("export_failed", export_id=job.id, code="INTERNAL_ERROR")
                await self._complete(job, "failed", None, None, "INTERNAL_ERROR")
        return True


async def _run_bounded_loop(
    research_worker: ResearchWorker,
    export_worker: ExportWorker,
    *,
    mode: str,
    max_runtime_seconds: float,
    max_items: int,
    poll_seconds: float,
    idle_exit_polls: int = 0,
) -> dict[str, int]:
    from time import monotonic

    deadline = monotonic() + max_runtime_seconds
    processed = {"research": 0, "exports": 0, "idle_polls": 0}
    consecutive_idle = 0
    while processed["research"] + processed["exports"] < max_items:
        remaining = deadline - monotonic()
        if remaining <= 0:
            break
        did_work = False
        if mode in {"all", "research"} and await research_worker.process_once():
            processed["research"] += 1
            did_work = True
        if (
            mode in {"all", "export"}
            and processed["research"] + processed["exports"] < max_items
            and await export_worker.process_once()
        ):
            processed["exports"] += 1
            did_work = True
        if not did_work:
            processed["idle_polls"] += 1
            consecutive_idle += 1
            # Empty queues exit early so scheduled sweeps stay cheap; a real
            # backlog keeps the worker busy until the runtime budget is spent.
            if 0 < idle_exit_polls <= consecutive_idle:
                break
            await asyncio.sleep(min(poll_seconds, max(0.0, remaining)))
        else:
            consecutive_idle = 0
    return processed


def _normalize_worker_mode(mode: str | None) -> str:
    normalized = (mode or settings.WORKER_MODE).strip().lower()
    if normalized not in {"all", "research", "export"}:
        raise ValueError("Worker mode must be one of: all, research, export.")
    return normalized


async def run_bounded(
    mode: str | None = None,
    *,
    max_runtime_seconds: float | None = None,
    max_items: int | None = None,
    poll_seconds: float | None = None,
    idle_exit_polls: int | None = None,
) -> dict[str, int]:
    normalized_mode = _normalize_worker_mode(mode)
    runtime = (
        settings.WORKER_MAX_RUNTIME_SECONDS
        if max_runtime_seconds is None
        else float(max_runtime_seconds)
    )
    limit = settings.WORKER_MAX_ITEMS_PER_EXECUTION if max_items is None else int(max_items)
    interval = settings.WORKER_POLL_SECONDS if poll_seconds is None else float(poll_seconds)
    idle_exit = settings.WORKER_IDLE_EXIT_POLLS if idle_exit_polls is None else int(idle_exit_polls)
    if runtime <= 0:
        raise ValueError("Bounded worker runtime must be positive.")
    if limit < 1:
        raise ValueError("Bounded worker executions must allow at least one item.")
    if interval <= 0:
        raise ValueError("Bounded worker poll interval must be positive.")
    if idle_exit < 0:
        raise ValueError("Idle exit polls cannot be negative.")
    database = Database()
    await database.initialize()
    try:
        return await _run_bounded_loop(
            ResearchWorker(database),
            ExportWorker(database),
            mode=normalized_mode,
            max_runtime_seconds=runtime,
            max_items=limit,
            poll_seconds=interval,
            idle_exit_polls=idle_exit,
        )
    finally:
        await database.dispose()


async def main(mode: str = "all") -> None:
    normalized_mode = _normalize_worker_mode(mode)
    database = Database()
    await database.initialize()
    research_worker = ResearchWorker(database)
    export_worker = ExportWorker(database)
    try:
        while True:
            research_processed = (
                await research_worker.process_once()
                if normalized_mode in {"all", "research"}
                else False
            )
            export_processed = (
                await export_worker.process_once()
                if normalized_mode in {"all", "export"}
                else False
            )
            if not research_processed and not export_processed:
                await asyncio.sleep(settings.WORKER_POLL_SECONDS)
    finally:
        await database.dispose()


def run() -> None:
    init_sentry("worker")
    try:
        asyncio.run(main())
    except Exception as exc:
        capture_exception(exc)
        raise


def run_research_job() -> None:
    init_sentry("research-worker")
    try:
        asyncio.run(run_bounded("research"))
    except Exception as exc:
        capture_exception(exc)
        raise


def run_export_job() -> None:
    init_sentry("export-worker")
    try:
        asyncio.run(run_bounded("export"))
    except Exception as exc:
        capture_exception(exc)
        raise


if __name__ == "__main__":
    run()
