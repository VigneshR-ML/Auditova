from __future__ import annotations

import httpx
import pytest

from auditova import llm
from auditova.config import settings
from auditova.llm import LLMQuotaExhausted


class _StubClient:
    def __init__(self, response: httpx.Response) -> None:
        self._response = response

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args: object) -> bool:
        return False

    async def post(self, *args: object, **kwargs: object) -> httpx.Response:
        return self._response


def _response(status: int, **kwargs: object) -> httpx.Response:
    return httpx.Response(
        status,
        request=httpx.Request("POST", "https://api.openai.com/v1/chat/completions"),
        **kwargs,  # type: ignore[arg-type]
    )


def _client_for(response: httpx.Response, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **k: _StubClient(response))


async def test_quota_exhaustion_raises_actionable_error(monkeypatch: pytest.MonkeyPatch) -> None:
    response = _response(
        429,
        text='{"error": {"message": "insufficient_quota", "code": "credit_balance_exhausted"}}',
    )
    _client_for(response, monkeypatch)
    with pytest.raises(LLMQuotaExhausted, match="no credits left"):
        await llm.chat_json("system", "user")


async def test_plain_rate_limit_keeps_http_error(monkeypatch: pytest.MonkeyPatch) -> None:
    response = _response(429, text='{"error": {"message": "Rate limit reached"}}')
    _client_for(response, monkeypatch)
    with pytest.raises(httpx.HTTPStatusError):
        await llm.chat_json("system", "user")


async def test_server_error_keeps_http_error(monkeypatch: pytest.MonkeyPatch) -> None:
    _client_for(_response(500, text="boom"), monkeypatch)
    with pytest.raises(httpx.HTTPStatusError):
        await llm.chat_json("system", "user")


async def test_success_still_parses_json(monkeypatch: pytest.MonkeyPatch) -> None:
    _client_for(
        _response(200, json={"choices": [{"message": {"content": '{"ok": true}'}}]}),
        monkeypatch,
    )
    assert await llm.chat_json("system", "user") == {"ok": True}
