from __future__ import annotations

import hashlib
import hmac
import json
import math
import re
import time
from base64 import urlsafe_b64decode, urlsafe_b64encode
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any
from uuid import UUID, uuid4

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import JSONResponse
from pydantic import ValidationError
from sqlalchemy import select
from starlette.middleware.base import BaseHTTPMiddleware

from ..billing import BillingError, create_checkout_transaction, ensure_checkout_configured
from ..config import settings
from ..dispatch import dispatch_export_worker, dispatch_research_worker
from ..logging_utils import get_logger
from ..security import (
    Principal,
    encrypt_email,
    public_abuse_hash,
    public_request_hash,
    rate_limiter,
    require_internal_signature,
    require_user,
)
from ..source_capabilities import DEFAULT_SOURCES, required_capability_for_source
from ..storage import StorageError, SupabaseStorage
from ..store.orm import SourcePolicy
from ..store.repository import CaseCursor, Database, RepositoryError
from ..telemetry import capture_exception, init_sentry
from ..validation_design import draft_campaign_content
from .contracts import (
    BillingCheckoutInput,
    CampaignCreateInput,
    CampaignUpdateInput,
    CaseInput,
    CompareInput,
    DispatchInput,
    ExportCompletionInput,
    ExportInput,
    PaddleEvent,
    PublicResponseInput,
    RefreshInput,
    ShowcaseCreateInput,
    ShowcaseModerationInput,
    WaitlistInput,
)

log = get_logger(__name__)
init_sentry("api")
_IDEMPOTENCY_PATTERN = re.compile(r"^[A-Za-z0-9._:-]{8,128}$")
_CASE_CURSOR_PREFIX = "v1."


class RequestIdMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        request_id = request.headers.get("x-request-id") or f"req_{uuid4().hex}"
        request.state.request_id = request_id[:128]
        response = await call_next(request)
        response.headers["x-request-id"] = request.state.request_id
        return response


class BodyLimitMiddleware:
    """Buffer HTTP bodies only up to the configured limit before routing."""

    def __init__(self, app: Any):
        self.app = app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        headers = dict(scope.get("headers") or [])
        content_length = headers.get(b"content-length", b"").decode("ascii", "ignore")
        if content_length.isdigit() and int(content_length) > settings.API_MAX_BODY_BYTES:
            await self._reject(scope, receive, send)
            return

        messages: list[dict[str, Any]] = []
        total_bytes = 0
        while True:
            message = await receive()
            messages.append(message)
            if message["type"] == "http.disconnect":
                break
            if message["type"] != "http.request":
                continue
            total_bytes += len(message.get("body", b""))
            if total_bytes > settings.API_MAX_BODY_BYTES:
                await self._reject(scope, receive, send)
                return
            if not message.get("more_body", False):
                break

        message_index = 0

        async def replay_receive() -> dict[str, Any]:
            nonlocal message_index
            if message_index >= len(messages):
                return {"type": "http.request", "body": b"", "more_body": False}
            message = messages[message_index]
            message_index += 1
            return message

        await self.app(scope, replay_receive, send)

    async def _reject(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        request_id = dict(scope.get("headers") or []).get(b"x-request-id", b"req_rejected")
        await JSONResponse(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            content={
                "error": {
                    "code": "PAYLOAD_TOO_LARGE",
                    "message": "Request body is too large.",
                    "requestId": request_id.decode("ascii", "ignore")[:128] or "req_rejected",
                }
            },
        )(scope, receive, send)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers["x-content-type-options"] = "nosniff"
        response.headers["x-frame-options"] = "DENY"
        response.headers["referrer-policy"] = "no-referrer"
        response.headers["permissions-policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["cache-control"] = (
            "no-store" if request.url.path.startswith("/v1/") else "no-cache"
        )
        if settings.ENVIRONMENT == "production":
            response.headers["strict-transport-security"] = (
                "max-age=63072000; includeSubDomains; preload"
            )
        return response


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    database = Database()
    await database.initialize()
    app.state.database = database
    yield
    await database.dispose()


app = FastAPI(
    title="Auditova API", version="1.0.0", docs_url=None, redoc_url=None, lifespan=lifespan
)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(BodyLimitMiddleware)
app.add_middleware(RequestIdMiddleware)
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=[host.strip() for host in settings.TRUSTED_HOSTS.split(",") if host.strip()],
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin.strip() for origin in settings.APP_ORIGINS.split(",") if origin.strip()],
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH"],
    allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
    max_age=600,
)


def database_for(request: Request) -> Database:
    return request.app.state.database


def _parse_case_cursor(cursor: str) -> CaseCursor:
    if len(cursor) > 512:
        raise ValueError("Cursor is too long.")
    if cursor.startswith(_CASE_CURSOR_PREFIX):
        encoded = cursor.removeprefix(_CASE_CURSOR_PREFIX)
        decoded = urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
        payload = json.loads(decoded)
        if not isinstance(payload, dict):
            raise ValueError("Cursor payload is invalid.")
        timestamp = payload.get("updatedAt")
        case_id = payload.get("id")
        if not isinstance(timestamp, str) or not isinstance(case_id, str):
            raise ValueError("Cursor payload is invalid.")
        parsed_id = str(UUID(case_id))
    else:
        # Timestamp-only cursors remain accepted while clients migrate to v1.
        timestamp = cursor
        parsed_id = None
    parsed_timestamp = datetime.fromisoformat(timestamp)
    if parsed_timestamp.tzinfo is None:
        parsed_timestamp = parsed_timestamp.replace(tzinfo=UTC)
    return CaseCursor(updated_at=parsed_timestamp.astimezone(UTC), case_id=parsed_id)


def _encode_case_cursor(cursor: CaseCursor | None) -> str | None:
    if not cursor:
        return None
    payload = json.dumps(
        {"updatedAt": cursor.updated_at.isoformat(), "id": cursor.case_id},
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode()
    return _CASE_CURSOR_PREFIX + urlsafe_b64encode(payload).decode().rstrip("=")


def request_id(request: Request) -> str:
    return getattr(request.state, "request_id", "req_unknown")


def error_payload(request: Request, code: str, message: str) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "requestId": request_id(request)}}


def require_idempotency_key(request: Request) -> str:
    value = request.headers.get("idempotency-key", "")
    if not _IDEMPOTENCY_PATTERN.fullmatch(value):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail="A valid Idempotency-Key is required."
        )
    return value


async def abandon_checkout_reservation(
    database: Database, owner_id: str, idempotency_key: str
) -> None:
    try:
        await database.abandon_checkout(owner_id, idempotency_key)
    except Exception:
        # The reservation also expires, preserving provider-idempotent retries after a DB outage.
        log.exception("billing_checkout_reservation_release_failed", owner_id=owner_id)


def enforce_authenticated_rate(request: Request, principal: Principal) -> None:
    key = f"auth:{principal.user_id}"
    if not rate_limiter.check(
        key, settings.API_RATE_LIMIT_AUTHENTICATED, settings.API_RATE_LIMIT_WINDOW_SECONDS
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests. Try again shortly.",
        )


def require_browser_origin(request: Request, *, required: bool = False) -> None:
    origin = request.headers.get("origin")
    if not origin:
        if required:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN, detail="Request origin is required."
            )
        return
    allowed = {value.strip() for value in settings.APP_ORIGINS.split(",") if value.strip()}
    if origin not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Request origin is not allowed."
        )


@app.exception_handler(RepositoryError)
async def repository_error_handler(request: Request, exc: RepositoryError) -> JSONResponse:
    status_by_code = {
        "CASE_NOT_FOUND": 404,
        "RUN_NOT_FOUND": 404,
        "REPORT_NOT_FOUND": 404,
        "CAMPAIGN_NOT_FOUND": 404,
        "SHOWCASE_NOT_FOUND": 404,
        "EXPORT_NOT_FOUND": 404,
        "EXPORT_NOT_READY": 409,
        "EXPORT_EXPIRED": 410,
        "QUOTA_EXHAUSTED": 402,
        "ENTITLEMENT_REQUIRED": 403,
        "CONSENT_REQUIRED": 403,
        "IDEMPOTENCY_KEY_REUSED": 409,
        "INVALID_STATE_TRANSITION": 409,
        "RUN_CLAIM_LOST": 409,
        "CHECKOUT_IN_PROGRESS": 409,
        "CHECKOUT_CLAIM_LOST": 409,
        "MODERATION_REQUIRED": 409,
        "DISPATCH_ATTEMPT_REUSED": 409,
        "DISPATCH_NONCE_REPLAYED": 409,
        "DISPATCH_NOT_ALLOWED": 409,
        "WAITLIST_WRITE_FAILED": 503,
    }
    return JSONResponse(
        status_code=status_by_code.get(exc.code, 400),
        content=error_payload(request, exc.code, exc.message),
    )


@app.exception_handler(HTTPException)
async def http_error_handler(request: Request, exc: HTTPException) -> JSONResponse:
    code_by_status = {
        401: "AUTHENTICATION_REQUIRED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        413: "PAYLOAD_TOO_LARGE",
        429: "RATE_LIMITED",
        503: "SERVICE_UNAVAILABLE",
    }
    message = exc.detail if isinstance(exc.detail, str) else "The request could not be completed."
    return JSONResponse(
        status_code=exc.status_code,
        content=error_payload(
            request, code_by_status.get(exc.status_code, "REQUEST_REJECTED"), message
        ),
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content=error_payload(request, "INPUT_INVALID", "One or more fields are invalid."),
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception) -> JSONResponse:
    capture_exception(exc)
    log.exception("unhandled_api_error", request_id=request_id(request), error=str(exc))
    return JSONResponse(
        status_code=500,
        content=error_payload(request, "INTERNAL_ERROR", "The request could not be completed."),
    )


async def principal_for(request: Request, database: Database = Depends(database_for)) -> Principal:
    principal = await require_user(request)
    enforce_authenticated_rate(request, principal)
    await database.ensure_principal(principal.user_id, principal.email, principal.display_name)
    return principal


async def build_source_plan(
    database: Database, requested_sources: list[str], capabilities: set[str] | None = None
) -> list[dict[str, Any]]:
    selected = requested_sources or list(DEFAULT_SOURCES)
    capabilities = capabilities or set()
    now = datetime.now(UTC)
    async with database.sessions() as session:
        policies = {
            policy.source: policy
            for policy in (
                await session.scalars(select(SourcePolicy).where(SourcePolicy.source.in_(selected)))
            ).all()
        }
    plan = []
    for source in selected:
        required_capability = required_capability_for_source(source)
        policy = policies.get(source)
        if not policy:
            state = "unavailable"
            reason = "No source policy exists."
            policy_state = state
            policy_reason = reason
            policy_version = None
        else:
            environment_allowed = settings.ENVIRONMENT in policy.allowed_environments
            reviewed_at = policy.reviewed_at
            review_due_at = policy.review_due_at
            if reviewed_at.tzinfo is None:
                reviewed_at = reviewed_at.replace(tzinfo=UTC)
            if review_due_at.tzinfo is None:
                review_due_at = review_due_at.replace(tzinfo=UTC)
            enabled = (
                policy.production_enabled
                and policy.commercial_status == "approved"
                and environment_allowed
                and reviewed_at <= now < review_due_at
            )
            if enabled:
                state = "enabled"
                reason = "Approved by current source policy."
            elif review_due_at <= now or reviewed_at > now:
                state = "under_review"
                reason = "Source policy review is not current."
            elif policy.commercial_status == "contract_required":
                state = "contract_required"
                reason = "Commercial authorization is not active."
            elif policy.commercial_status == "review":
                state = "under_review"
                reason = "Source policy review is incomplete."
            else:
                state = "disabled"
                reason = "Source policy disables collection."
            policy_state = state
            policy_reason = reason
            policy_version = policy.policy_version

        if required_capability and required_capability not in capabilities:
            state = "entitlement_required"
            reason = f"Your plan does not include the {required_capability} capability."
        row: dict[str, Any] = {
            "source": source,
            "status": state,
            "reason": reason,
            "policyStatus": policy_state,
            "policyReason": policy_reason,
        }
        if policy_version is not None:
            row["policyVersion"] = policy_version
        if required_capability:
            row["requiredCapability"] = required_capability
        plan.append(row)
    return plan


def require_enabled_source_plan(source_plan: list[dict[str, Any]]) -> None:
    if settings.ENVIRONMENT == "production" and not any(
        row["status"] == "enabled" for row in source_plan
    ):
        raise RepositoryError(
            "SOURCE_POLICY_BLOCKED", "No approved source is available for this case."
        )


@app.get("/health")
async def health(request: Request, database: Database = Depends(database_for)) -> Response:
    healthy = await database.healthcheck()
    return JSONResponse(
        status_code=status.HTTP_200_OK if healthy else status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "ok": healthy,
            "service": "auditova",
            "version": "1.0.0",
            "requestId": request_id(request),
        },
    )


@app.get("/livez")
async def livez(request: Request) -> Response:
    """Process liveness probe that does not depend on the remote database."""
    return JSONResponse(
        status_code=status.HTTP_200_OK,
        content={
            "ok": True,
            "service": "auditova",
            "version": "1.0.0",
            "requestId": request_id(request),
        },
    )


@app.get("/v1/billing/entitlement")
async def entitlement(
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {"data": await database.entitlement(principal.user_id), "requestId": request_id(request)}


@app.get("/v1/usage")
async def usage(
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.usage_ledger(principal.user_id),
        "requestId": request_id(request),
    }


@app.post("/v1/cases/preflight")
async def preflight_case(
    request: Request,
    payload: CaseInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    entitlement_data = await database.entitlement(principal.user_id)
    source_plan = await build_source_plan(
        database, payload.requestedSources, set(entitlement_data["capabilities"])
    )
    preview = await database.preview_case(
        principal.user_id, payload.model_dump(mode="json"), source_plan
    )
    return {
        "data": {
            "sourcePlan": source_plan,
            "preview": preview,
            "entitlement": entitlement_data,
        },
        "requestId": request_id(request),
    }


@app.post("/v1/cases")
async def create_case(
    request: Request,
    payload: CaseInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> Response:
    idempotency_key = require_idempotency_key(request)
    entitlement_data = await database.entitlement(principal.user_id)
    source_plan = await build_source_plan(
        database, payload.requestedSources, set(entitlement_data["capabilities"])
    )
    require_enabled_source_plan(source_plan)
    code, response = await database.create_case_and_run(
        principal.user_id, payload.model_dump(mode="json"), idempotency_key, source_plan
    )
    if response.get("runId"):
        await dispatch_research_worker()
    return JSONResponse(
        status_code=code, content={"data": response, "requestId": request_id(request)}
    )


@app.get("/v1/cases")
async def list_cases(
    request: Request,
    cursor: str | None = None,
    limit: int = 25,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    safe_limit = max(1, min(limit, 50))
    parsed_cursor: CaseCursor | None = None
    if cursor:
        try:
            parsed_cursor = _parse_case_cursor(cursor)
        except (UnicodeDecodeError, ValueError) as exc:
            raise HTTPException(status_code=400, detail="Invalid cursor.") from exc
    cases, next_cursor = await database.list_cases(principal.user_id, parsed_cursor, safe_limit)
    return {
        "data": cases,
        "nextCursor": _encode_case_cursor(next_cursor),
        "requestId": request_id(request),
    }


@app.get("/v1/cases/{case_id}")
async def get_case(
    case_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.get_case(principal.user_id, case_id),
        "requestId": request_id(request),
    }


@app.post("/v1/cases/{case_id}/refresh")
async def refresh_case(
    case_id: str,
    request: Request,
    payload: RefreshInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> Response:
    idempotency_key = require_idempotency_key(request)
    case = await database.get_case(principal.user_id, case_id)
    entitlement_data = await database.entitlement(principal.user_id)
    source_plan = await build_source_plan(
        database,
        case["input"].get("requestedSources", []),
        set(entitlement_data["capabilities"]),
    )
    require_enabled_source_plan(source_plan)
    code, response = await database.create_case_and_run(
        principal.user_id,
        payload.model_dump(mode="json"),
        idempotency_key,
        source_plan,
        refresh_case_id=case_id,
    )
    if response.get("runId"):
        await dispatch_research_worker()
    return JSONResponse(
        status_code=code, content={"data": response, "requestId": request_id(request)}
    )


@app.get("/v1/runs/{run_id}")
async def get_run(
    run_id: str,
    request: Request,
    response: Response,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    run = await database.get_run(principal.user_id, run_id)
    if run["status"] not in {"completed", "failed", "cancelled"}:
        response.headers["Retry-After"] = str(max(1, math.ceil(settings.WORKER_POLL_SECONDS)))
    return {"data": run, "requestId": request_id(request)}


@app.post("/v1/runs/{run_id}/cancel")
async def cancel_run(
    run_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.cancel_run(principal.user_id, run_id),
        "requestId": request_id(request),
    }


@app.post("/v1/internal/runs/{run_id}/dispatch")
async def dispatch_run(
    run_id: str,
    request: Request,
    payload: DispatchInput,
    database: Database = Depends(database_for),
) -> dict[str, Any]:
    body = await request.body()
    require_internal_signature(request, body)
    if payload.runId != run_id:
        raise HTTPException(status_code=400, detail="Dispatch run does not match path.")
    dispatch = await database.record_dispatch_attempt(
        run_id,
        payload.attempt,
        payload.targetRelease,
        request.headers["x-auditova-nonce"],
        body,
    )
    return {
        "data": {
            "runId": run_id,
            "attempt": dispatch.attempt,
            "accepted": True,
            "workerRelease": payload.targetRelease,
        },
        "requestId": request_id(request),
    }


@app.get("/v1/reports/{report_id}")
async def get_report(
    report_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.get_report(principal.user_id, report_id),
        "requestId": request_id(request),
    }


@app.post("/v1/reports/compare")
async def compare_reports(
    request: Request,
    payload: CompareInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    entitlement_data = await database.entitlement(principal.user_id)
    maximum = (
        10
        if "compare.10" in entitlement_data["capabilities"]
        else 3
        if "compare.3" in entitlement_data["capabilities"]
        else 0
    )
    if len(payload.reportIds) > maximum:
        raise RepositoryError(
            "ENTITLEMENT_REQUIRED", "Your plan does not include that many report comparisons."
        )
    return {
        "data": await database.compare_reports(principal.user_id, payload.reportIds),
        "requestId": request_id(request),
    }


@app.post("/v1/reports/{report_id}/exports")
async def create_export(
    report_id: str,
    request: Request,
    payload: ExportInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> Response:
    idempotency_key = require_idempotency_key(request)
    if not await database.has_capability(principal.user_id, f"export.{payload.format}"):
        raise RepositoryError(
            "ENTITLEMENT_REQUIRED", "Your plan does not include that export format."
        )
    job = await database.create_export(
        principal.user_id, report_id, payload.format, idempotency_key
    )
    if job.status == "queued":
        await dispatch_export_worker()
    return JSONResponse(
        status_code=202,
        content={
            "data": {
                "id": job.id,
                "status": job.status,
                "format": job.format,
                "idempotencyKey": idempotency_key,
            },
            "requestId": request_id(request),
        },
    )


@app.get("/v1/exports")
async def list_exports(
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.list_exports(principal.user_id),
        "requestId": request_id(request),
    }


@app.get("/v1/exports/{export_id}")
async def get_export(
    export_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.get_export(principal.user_id, export_id),
        "requestId": request_id(request),
    }


@app.get("/v1/exports/{export_id}/download")
async def export_download(
    export_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    job = await database.export_download(principal.user_id, export_id)
    expires_at = job.expires_at
    if expires_at and expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=UTC)
    remaining_seconds = int((expires_at - datetime.now(UTC)).total_seconds()) if expires_at else 0
    if remaining_seconds <= 0:
        raise RepositoryError("EXPORT_EXPIRED", "Export has expired.")
    try:
        signed_url = await SupabaseStorage().signed_url(
            job.storage_path or "", min(settings.EXPORT_SIGNED_URL_SECONDS, remaining_seconds)
        )
    except StorageError as exc:
        raise HTTPException(status_code=503, detail="Export delivery is unavailable.") from exc
    return {
        "data": {
            "url": signed_url,
            "expiresAt": job.expires_at.isoformat() if job.expires_at else None,
        },
        "requestId": request_id(request),
    }


@app.post("/v1/internal/exports/{export_id}/complete")
async def complete_export(
    export_id: str,
    request: Request,
    payload: ExportCompletionInput,
    database: Database = Depends(database_for),
) -> dict[str, Any]:
    body = await request.body()
    require_internal_signature(request, body)
    expires_at = None
    if payload.expiresAt:
        try:
            expires_at = datetime.fromisoformat(payload.expiresAt).astimezone(UTC)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="Invalid export expiration.") from exc
    job = await database.complete_export(
        export_id,
        payload.leaseToken,
        payload.status,
        payload.storagePath,
        expires_at,
        payload.errorCode,
    )
    return {"data": database.export_projection(job), "requestId": request_id(request)}


@app.post("/v1/validation-campaigns")
async def create_campaign(
    request: Request,
    payload: CampaignCreateInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> Response:
    idempotency_key = require_idempotency_key(request)
    campaign = await database.create_campaign(
        principal.user_id, payload.reportId, payload.model_dump(mode="json"), idempotency_key
    )
    return JSONResponse(
        status_code=201,
        content={
            "data": database.campaign_projection(campaign),
            "idempotencyKey": idempotency_key,
            "requestId": request_id(request),
        },
    )


@app.get("/v1/validation-campaigns")
async def list_campaigns(
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.list_campaigns(principal.user_id),
        "requestId": request_id(request),
    }


@app.get("/v1/validation-campaigns/{campaign_id}/analytics")
async def campaign_analytics(
    campaign_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.campaign_analytics(principal.user_id, campaign_id),
        "requestId": request_id(request),
    }


@app.patch("/v1/validation-campaigns/{campaign_id}")
async def update_campaign(
    campaign_id: str,
    request: Request,
    payload: CampaignUpdateInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    campaign = await database.update_campaign(
        principal.user_id, campaign_id, payload.model_dump(mode="json", exclude_none=True)
    )
    return {"data": database.campaign_projection(campaign), "requestId": request_id(request)}


@app.post("/v1/validation-campaigns/{campaign_id}/publish")
async def publish_campaign(
    campaign_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    campaign = await database.publish_campaign(principal.user_id, campaign_id)
    return {"data": database.campaign_projection(campaign), "requestId": request_id(request)}


@app.post("/v1/validation-campaigns/{campaign_id}/close")
async def close_campaign_endpoint(
    campaign_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    campaign = await database.close_campaign(principal.user_id, campaign_id)
    return {"data": database.campaign_projection(campaign), "requestId": request_id(request)}


@app.get("/v1/reports/{report_id}/validation-draft")
async def validation_draft(
    report_id: str,
    request: Request,
    pain_id: str = "",
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    if not pain_id:
        raise HTTPException(status_code=422, detail="pain_id is required.")
    projection = await database.get_report(principal.user_id, report_id)
    try:
        content = draft_campaign_content(projection.get("report") or {}, pain_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"data": {"content": content, "reportId": report_id}, "requestId": request_id(request)}


@app.get("/v1/public/validation/{slug}")
async def public_campaign(
    slug: str, request: Request, database: Database = Depends(database_for)
) -> dict[str, Any]:
    return {"data": await database.get_public_campaign(slug), "requestId": request_id(request)}


@app.post("/v1/public/waitlist")
async def public_waitlist(
    request: Request,
    payload: WaitlistInput,
    database: Database = Depends(database_for),
) -> Response:
    require_browser_origin(request, required=True)
    idempotency_key = require_idempotency_key(request)
    abuse_hash = public_abuse_hash(request, "waitlist")
    if not rate_limiter.check(
        f"public:waitlist:{abuse_hash}",
        settings.API_RATE_LIMIT_PUBLIC,
        settings.API_RATE_LIMIT_WINDOW_SECONDS,
    ):
        raise HTTPException(status_code=429, detail="Too many requests. Try again shortly.")
    ciphertext, email_hash = encrypt_email(payload.email)
    if not ciphertext or not email_hash:
        raise HTTPException(status_code=503, detail="Email collection is not configured.")
    await database.upsert_waitlist(
        email_ciphertext=ciphertext,
        email_hash=email_hash,
        use_case=payload.useCase,
        source=payload.source,
        request_hash=public_request_hash(payload.model_dump(mode="json")),
        abuse_hash=abuse_hash,
        idempotency_key=idempotency_key,
        policy_version=settings.WAITLIST_POLICY_VERSION,
    )
    return JSONResponse(
        status_code=status.HTTP_201_CREATED,
        content={"data": {"accepted": True}, "requestId": request_id(request)},
    )


@app.post("/v1/public/validation/{slug}/responses")
async def public_response(
    slug: str,
    request: Request,
    payload: PublicResponseInput,
    database: Database = Depends(database_for),
) -> Response:
    require_browser_origin(request)
    if not rate_limiter.check(
        f"public:{public_abuse_hash(request, slug)}",
        settings.API_RATE_LIMIT_PUBLIC,
        settings.API_RATE_LIMIT_WINDOW_SECONDS,
    ):
        raise HTTPException(status_code=429, detail="Too many responses. Try again shortly.")
    idempotency_key = require_idempotency_key(request)
    public = await database.get_public_campaign(slug)
    if payload.response not in public["responseOptions"]:
        raise HTTPException(status_code=400, detail="Response is not a campaign option.")
    if payload.feedback and not public["allowFeedback"]:
        raise RepositoryError("CONSENT_REQUIRED", "This campaign does not accept feedback.")
    if payload.email and not public["allowEmail"]:
        raise RepositoryError("CONSENT_REQUIRED", "This campaign does not collect email addresses.")
    if payload.country and not public["allowExplicitCountry"]:
        raise RepositoryError(
            "CONSENT_REQUIRED", "This campaign does not collect country information."
        )
    ciphertext, email_hash = encrypt_email(payload.email)
    response = await database.record_validation_response(
        slug=slug,
        response_value=payload.response,
        feedback=payload.feedback,
        email_ciphertext=ciphertext,
        email_hash=email_hash,
        country=payload.country,
        contact_consent=payload.contactConsent,
        abuse_hash=public_abuse_hash(request, slug),
        idempotency_key=idempotency_key,
    )
    return JSONResponse(
        status_code=201, content={"data": response, "requestId": request_id(request)}
    )


@app.post("/v1/showcase")
async def create_showcase(
    request: Request,
    payload: ShowcaseCreateInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> Response:
    idempotency_key = require_idempotency_key(request)
    entry = await database.create_showcase_entry(
        principal.user_id, payload.reportId, payload.model_dump(mode="json"), idempotency_key
    )
    return JSONResponse(
        status_code=201,
        content={
            "data": {
                "id": entry.id,
                "slug": entry.slug,
                "moderationStatus": entry.moderation_status,
                "publicationStatus": entry.publication_status,
            },
            "idempotencyKey": idempotency_key,
            "requestId": request_id(request),
        },
    )


@app.get("/v1/showcase")
async def list_showcase(
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    return {
        "data": await database.list_showcase_entries(principal.user_id),
        "requestId": request_id(request),
    }


@app.post("/v1/showcase/{entry_id}/publish")
async def publish_showcase(
    entry_id: str,
    request: Request,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    entry = await database.publish_showcase_entry(principal.user_id, entry_id)
    return {"data": database.showcase_projection(entry), "requestId": request_id(request)}


@app.post("/v1/internal/showcase/{entry_id}/moderation")
async def moderate_showcase(
    entry_id: str,
    request: Request,
    payload: ShowcaseModerationInput,
    database: Database = Depends(database_for),
) -> dict[str, Any]:
    body = await request.body()
    require_internal_signature(request, body)
    entry = await database.moderate_showcase_entry(entry_id, payload.decision, payload.reason)
    return {"data": database.showcase_projection(entry), "requestId": request_id(request)}


@app.get("/v1/public/showcase")
async def public_showcase(
    request: Request, limit: int = 20, database: Database = Depends(database_for)
) -> dict[str, Any]:
    return {
        "data": await database.list_public_showcase(max(1, min(limit, 50))),
        "requestId": request_id(request),
    }


@app.get("/v1/public/showcase/{slug}")
async def public_showcase_entry(
    slug: str, request: Request, database: Database = Depends(database_for)
) -> dict[str, Any]:
    return {"data": await database.get_public_showcase(slug), "requestId": request_id(request)}


@app.post("/v1/billing/checkout")
async def billing_checkout(
    request: Request,
    payload: BillingCheckoutInput,
    database: Database = Depends(database_for),
    principal: Principal = Depends(principal_for),
) -> dict[str, Any]:
    if not settings.BILLING_ENABLED:
        raise HTTPException(status_code=503, detail="Billing is not enabled for this release.")
    idempotency_key = require_idempotency_key(request)
    try:
        ensure_checkout_configured(payload.planCode)
    except BillingError as exc:
        raise HTTPException(status_code=503, detail=exc.message) from exc
    cached_checkout = await database.begin_checkout(
        principal.user_id, payload.planCode, idempotency_key
    )
    if cached_checkout is not None:
        return {"data": cached_checkout, "requestId": request_id(request)}
    try:
        checkout = await create_checkout_transaction(
            payload.planCode, principal.user_id, idempotency_key
        )
        result = await database.complete_checkout(principal.user_id, idempotency_key, checkout)
    except BillingError as exc:
        await abandon_checkout_reservation(database, principal.user_id, idempotency_key)
        if exc.code == "BILLING_NOT_CONFIGURED":
            raise HTTPException(status_code=503, detail=exc.message) from exc
        log.warning("billing_checkout_failed", code=exc.code, request_id=request_id(request))
        raise HTTPException(status_code=502, detail=exc.message) from exc
    except RepositoryError:
        await abandon_checkout_reservation(database, principal.user_id, idempotency_key)
        raise
    return {
        "data": result,
        "requestId": request_id(request),
    }


def verify_paddle_signature(raw_body: bytes, header: str) -> bool:
    if not settings.PADDLE_WEBHOOK_SECRET:
        return False
    fields = dict(part.split("=", 1) for part in header.split(";") if "=" in part)
    timestamp = fields.get("ts", "")
    signature = fields.get("h1", "")
    if (
        not timestamp.isdigit()
        or not signature
        or abs(time.time() - int(timestamp)) > settings.PADDLE_WEBHOOK_TOLERANCE_SECONDS
    ):
        return False
    expected = hmac.new(
        settings.PADDLE_WEBHOOK_SECRET.encode(),
        f"{timestamp}:{raw_body.decode()}".encode(),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, signature)


@app.post("/v1/webhooks/paddle")
async def paddle_webhook(
    request: Request, database: Database = Depends(database_for)
) -> dict[str, Any]:
    raw_body = await request.body()
    if len(raw_body) > settings.API_MAX_BODY_BYTES:
        raise HTTPException(status_code=413, detail="Request body is too large.")
    if not verify_paddle_signature(raw_body, request.headers.get("paddle-signature", "")):
        raise HTTPException(status_code=401, detail="Invalid webhook signature.")
    try:
        event = PaddleEvent.model_validate(json.loads(raw_body))
    except (json.JSONDecodeError, ValidationError) as exc:
        raise HTTPException(status_code=400, detail="Invalid webhook payload.") from exc
    result = await database.record_paddle_event(
        event.event_id,
        event.event_type,
        event.occurred_at,
        event.model_dump(mode="json"),
        hashlib.sha256(raw_body).hexdigest(),
    )
    return {"data": result, "requestId": request_id(request)}
