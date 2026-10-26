from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from starlette.requests import Request

from auditova import dispatch
from auditova.api import main as api_main
from auditova.api.contracts import ExportInput
from auditova.security import Principal


async def test_export_dispatch_uses_export_workflow(monkeypatch):
    monkeypatch.setattr(dispatch.settings, "GITHUB_ACTIONS_TOKEN", "test-token")
    post = AsyncMock(
        return_value=httpx.Response(204, request=httpx.Request("POST", "https://api.github.com"))
    )
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    assert await dispatch.dispatch_export_worker()
    assert post.call_args.args[0].endswith("/export-worker.yml/dispatches")


async def test_dispatch_without_token_does_not_call_github(monkeypatch):
    monkeypatch.setattr(dispatch.settings, "GITHUB_ACTIONS_TOKEN", "")
    post = AsyncMock()
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    assert not await dispatch.dispatch_export_worker()
    post.assert_not_called()


@pytest.mark.parametrize("status,expected", [("queued", 1), ("ready", 0)])
async def test_export_api_dispatches_only_queued_jobs(monkeypatch, status, expected):
    start = AsyncMock(return_value=True)
    monkeypatch.setattr(api_main, "dispatch_export_worker", start)
    database = SimpleNamespace(
        has_capability=AsyncMock(return_value=True),
        create_export=AsyncMock(
            return_value=SimpleNamespace(id="export-1", status=status, format="csv")
        ),
    )
    principal = Principal(user_id="user-a", email="a@example.com", display_name="User A")
    response = await api_main.create_export(
        "report-1",
        Request({"type": "http", "headers": [(b"idempotency-key", b"export-request-1")]}),
        ExportInput(format="csv"),
        database,
        principal,
    )
    assert response.status_code == 202
    assert start.await_count == expected


async def test_dispatch_failure_preserves_queued_work(monkeypatch):
    monkeypatch.setattr(dispatch.settings, "GITHUB_ACTIONS_TOKEN", "test-token")
    monkeypatch.setattr(
        httpx.AsyncClient, "post", AsyncMock(side_effect=httpx.ConnectError("offline"))
    )
    assert not await dispatch.dispatch_export_worker()
