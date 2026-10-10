from __future__ import annotations

import csv
import io
import json
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects import postgresql, sqlite
from starlette.requests import Request

from auditova.api import main as api_main
from auditova.api.contracts import BillingCheckoutInput, ExportInput, WaitlistInput
from auditova.config import settings
from auditova.security import Principal, decrypt_email
from auditova.store.orm import Profile, ReportArtifact, WaitlistEntry, utcnow
from auditova.store.repository import CaseCursor, Database
from auditova.worker import citation_audit, export_content


def request(path: str = "/health", headers: dict[str, str] | None = None) -> Request:
    encoded_headers = [
        (key.lower().encode(), value.encode()) for key, value in (headers or {}).items()
    ]
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": path,
            "headers": encoded_headers,
            "client": ("192.0.2.1", 1234),
            "server": ("testserver", 80),
            "scheme": "http",
            "query_string": b"",
        }
    )


@pytest.fixture
async def database(tmp_path: Path):
    store = Database(f"sqlite+aiosqlite:///{tmp_path / 'launch.db'}")
    await store.initialize()
    await store.ensure_principal("user-a", "a@example.com", "User A")
    await store.ensure_principal("user-b", "b@example.com", "User B")
    yield store
    await store.dispose()


def case_payload() -> dict[str, object]:
    return {
        "title": "Invoice follow-up assistant",
        "thesis": "A relationship-aware assistant helps agencies follow up on unpaid invoices.",
        "customerHint": "Small agencies",
        "geographies": ["US"],
        "language": "en",
        "constraints": [],
        "excludedTerms": [],
        "requestedSources": ["github"],
        "depth": "brief",
        "cacheMode": "private",
    }


async def published_report(database: Database) -> str:
    _, created = await database.create_case_and_run(
        "user-a",
        case_payload(),
        "launch-report-0001",
        [{"source": "github", "status": "enabled"}],
    )
    run = await database.claim_next_run("test-worker")
    assert run and run.id == created["runId"]
    for expected, next_status in (
        ("preflight", "collecting"),
        ("collecting", "normalizing"),
        ("normalizing", "deliberating"),
        ("deliberating", "judging"),
        ("judging", "publishing"),
    ):
        await database.transition_run(run.id, run.lease_token, expected, next_status, next_status)
    artifact = await database.publish_report(
        run.id,
        run.lease_token,
        {"niche": "invoices", "top5": [{"final_score": 7, "jev": {"confidence": 0.7}}]},
        10_000,
        {},
        {},
    )
    return artifact.id


def test_uuid_type_uses_postgresql_uuid_and_sqlite_strings() -> None:
    column_type = Profile.__table__.c.user_id.type

    assert str(column_type.compile(dialect=postgresql.dialect())) == "UUID"
    assert str(column_type.compile(dialect=sqlite.dialect())) == "VARCHAR(36)"


def test_waitlist_contract_is_strict_and_normalizes_email() -> None:
    payload = WaitlistInput(
        email="Founder@Example.COM",
        useCase="A research workflow",
        consent=True,
        source="landing",
    )

    assert payload.email == "founder@example.com"
    with pytest.raises(ValidationError):
        WaitlistInput(
            email="not-an-email",
            useCase="A research workflow",
            consent=True,
            source="landing",
        )
    with pytest.raises(ValidationError):
        WaitlistInput(
            email="founder@example.com",
            useCase="A research workflow",
            consent=False,
            source="landing",
        )
    with pytest.raises(ValidationError):
        WaitlistInput(
            email="founder@example.com",
            useCase="A research workflow",
            consent=True,
            source="landing",
            unexpected=True,
        )
    with pytest.raises(ValidationError):
        ExportInput(format="pdf")


@pytest.mark.asyncio
async def test_checkout_requires_an_explicit_billing_release_flag(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "BILLING_ENABLED", False)
    principal = Principal(user_id="user-a", email=None, display_name=None)

    with pytest.raises(HTTPException) as error:
        await api_main.billing_checkout(
            request("/v1/billing/checkout", {"idempotency-key": "billing-checkout-0001"}),
            BillingCheckoutInput(planCode="pro"),
            SimpleNamespace(),
            principal,
        )

    assert error.value.status_code == 503


@pytest.mark.asyncio
async def test_checkout_provider_failure_releases_local_idempotency_reservation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class CheckoutDatabase:
        def __init__(self) -> None:
            self.abandoned: list[tuple[str, str]] = []

        async def begin_checkout(self, *args: str) -> None:
            return None

        async def abandon_checkout(self, owner_id: str, idempotency_key: str) -> None:
            self.abandoned.append((owner_id, idempotency_key))

    monkeypatch.setattr(settings, "BILLING_ENABLED", True)
    monkeypatch.setattr(api_main, "ensure_checkout_configured", lambda plan_code: None)

    async def unavailable(*args: str) -> dict[str, str]:
        raise api_main.BillingError("CHECKOUT_PROVIDER_UNAVAILABLE", "Checkout is unavailable.")

    monkeypatch.setattr(api_main, "create_checkout_transaction", unavailable)
    database = CheckoutDatabase()
    principal = Principal(user_id="user-a", email=None, display_name=None)

    with pytest.raises(HTTPException) as error:
        await api_main.billing_checkout(
            request("/v1/billing/checkout", {"idempotency-key": "billing-checkout-0002"}),
            BillingCheckoutInput(planCode="pro"),
            database,
            principal,
        )

    assert error.value.status_code == 502
    assert database.abandoned == [("user-a", "billing-checkout-0002")]


@pytest.mark.asyncio
async def test_body_limit_rejects_chunked_requests_without_content_length(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "API_MAX_BODY_BYTES", 4)
    received = iter(
        [
            {"type": "http.request", "body": b"123", "more_body": True},
            {"type": "http.request", "body": b"45", "more_body": False},
        ]
    )
    sent: list[dict] = []

    async def receive() -> dict:
        return next(received)

    async def send(message: dict) -> None:
        sent.append(message)

    async def downstream(*args: object) -> None:
        raise AssertionError("oversized request reached the application")

    middleware = api_main.BodyLimitMiddleware(downstream)
    await middleware({"type": "http", "headers": []}, receive, send)

    assert sent[0]["status"] == 413
    assert json.loads(sent[1]["body"])["error"]["code"] == "PAYLOAD_TOO_LARGE"


@pytest.mark.asyncio
async def test_waitlist_endpoint_encrypts_email_and_is_idempotent(
    database: Database, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "FIELD_ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setattr(settings, "ABUSE_HASH_SECRET", "waitlist-abuse-secret")
    api_main.rate_limiter._buckets.clear()
    payload = WaitlistInput(
        email="Founder@Example.COM",
        useCase="A research workflow",
        consent=True,
        source="landing",
    )
    headers = {
        "origin": "http://localhost:3000",
        "idempotency-key": "waitlist-request-0001",
        "user-agent": "test-agent",
    }

    response = await api_main.public_waitlist(
        request("/v1/public/waitlist", headers), payload, database
    )
    duplicate = await api_main.public_waitlist(
        request("/v1/public/waitlist", headers), payload, database
    )
    email_duplicate_headers = {**headers, "idempotency-key": "waitlist-request-0002"}
    email_duplicate = await api_main.public_waitlist(
        request("/v1/public/waitlist", email_duplicate_headers), payload, database
    )

    assert response.status_code == 201
    assert duplicate.status_code == 201
    assert email_duplicate.status_code == 201
    body = json.loads(response.body)
    assert body["data"] == {"accepted": True}
    assert "email" not in response.body.decode().lower()
    async with database.sessions() as session:
        rows = list((await session.scalars(select(WaitlistEntry))).all())
    assert len(rows) == 1
    assert rows[0].email_ciphertext != payload.email
    assert decrypt_email(rows[0].email_ciphertext) == payload.email
    assert rows[0].request_hash != rows[0].email_hash


def test_case_cursor_round_trip_and_legacy_timestamp_support() -> None:
    cursor = CaseCursor(updated_at=utcnow(), case_id="00000000-0000-0000-0000-000000000001")

    encoded = api_main._encode_case_cursor(cursor)
    assert encoded and encoded.startswith("v1.")
    assert api_main._parse_case_cursor(encoded) == cursor
    legacy = api_main._parse_case_cursor(cursor.updated_at.isoformat())
    assert legacy.updated_at == cursor.updated_at
    assert legacy.case_id is None


@pytest.mark.asyncio
async def test_transient_run_response_advises_polling_interval() -> None:
    class RunDatabase:
        async def get_run(self, owner_id: str, run_id: str):
            return {"id": run_id, "status": "collecting"}

    response = api_main.Response()
    principal = Principal(user_id="user-a", email=None, display_name=None)
    body = await api_main.get_run(
        "run-id",
        request("/v1/runs/run-id"),
        response,
        RunDatabase(),
        principal,  # type: ignore[arg-type]
    )

    assert body["data"]["status"] == "collecting"
    assert response.headers["retry-after"] == "2"


@pytest.mark.asyncio
async def test_health_status_tracks_database_health() -> None:
    class HealthDatabase:
        def __init__(self, healthy: bool):
            self.healthy = healthy

        async def healthcheck(self) -> bool:
            return self.healthy

    healthy = await api_main.health(request(), HealthDatabase(True))  # type: ignore[arg-type]
    unhealthy = await api_main.health(request(), HealthDatabase(False))  # type: ignore[arg-type]

    assert healthy.status_code == 200
    assert unhealthy.status_code == 503


@pytest.mark.asyncio
async def test_livez_does_not_require_database() -> None:
    response = await api_main.livez(request())

    assert response.status_code == 200


@pytest.mark.asyncio
async def test_failed_export_is_requeued_and_claim_rejects_owner_mismatch(
    database: Database,
) -> None:
    report_id = await published_report(database)
    job = await database.create_export("user-a", report_id, "csv", "launch-export-0001")
    claimed = await database.claim_next_export()
    assert claimed and claimed[0].id == job.id
    await database.complete_export(
        job.id, claimed[0].lease_token, "failed", None, None, "STORAGE_UNAVAILABLE"
    )

    requeued = await database.create_export("user-a", report_id, "csv", "launch-export-0002")
    assert requeued.id == job.id
    assert requeued.status == "queued"
    async with database.sessions.begin() as session:
        report = await session.get(ReportArtifact, report_id)
        assert report
        report.owner_id = "user-b"

    assert await database.claim_next_export() is None
    failed = await database.get_export("user-a", job.id)
    assert failed["status"] == "failed"
    assert failed["errorCode"] == "REPORT_OWNER_MISMATCH"


@pytest.mark.asyncio
async def test_export_signed_url_is_capped_to_remaining_job_lifetime(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, int] = {}

    class ExportDatabase:
        async def export_download(self, owner_id: str, export_id: str):
            return SimpleNamespace(
                storage_path="exports/test.csv", expires_at=utcnow() + timedelta(seconds=30)
            )

    class Storage:
        async def signed_url(self, path: str, expires_in: int) -> str:
            captured["expires_in"] = expires_in
            return "https://storage.test/signed"

    monkeypatch.setattr(api_main, "SupabaseStorage", Storage)
    principal = Principal(user_id="user-a", email=None, display_name=None)

    response = await api_main.export_download(
        "export-id", request("/v1/exports/export-id/download"), ExportDatabase(), principal
    )

    assert response["data"]["url"] == "https://storage.test/signed"
    assert 1 <= captured["expires_in"] <= 30


def test_csv_export_escapes_formula_leading_values() -> None:
    report = ReportArtifact(
        id="00000000-0000-0000-0000-000000000001",
        case_id="00000000-0000-0000-0000-000000000002",
        run_id="00000000-0000-0000-0000-000000000003",
        owner_id="00000000-0000-0000-0000-000000000004",
        version=1,
        report={},
        summary={"verdict": '=HYPERLINK("bad")', "opportunity": "+1", "confidence": "@x"},
        methodology_version="1",
        fresh_until=utcnow() + timedelta(days=1),
        citation_audit_bps=10_000,
    )

    content, _, _ = export_content(report, "csv")
    row = next(csv.DictReader(io.StringIO(content.decode())))

    assert row["verdict"].startswith("'=")
    assert row["opportunity"].startswith("'+")
    assert row["confidence"].startswith("'@")


def test_citation_audit_rejects_citations_from_another_ranked_case() -> None:
    report = {
        "top5": [
            {
                "evidence": {"facts": [{"url": "https://example.test/one"}]},
                "prosecutor": {"claim": "First case", "citations": ["https://example.test/one"]},
                "defense": {"claim": "First objection", "citations": ["https://example.test/two"]},
            },
            {
                "evidence": {"facts": [{"url": "https://example.test/two"}]},
                "prosecutor": {"claim": "Second case", "citations": ["https://example.test/two"]},
                "defense": {"claim": "Second objection", "citations": ["https://example.test/one"]},
            },
        ]
    }

    assert citation_audit(report) == 5_000
