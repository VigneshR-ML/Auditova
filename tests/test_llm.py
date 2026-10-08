from __future__ import annotations

import asyncio

import httpx
import pytest

from auditova import llm
from auditova.config import settings
from auditova.llm import LLMQuotaExhausted

SUCCESS = {"choices": [{"message": {"content": '{"ok": true}'}}]}


def _response(status: int, **kwargs: object) -> httpx.Response:
    return httpx.Response(
        status,
        request=httpx.Request("POST", "https://provider.test/v1/chat/completions"),
        **kwargs,  # type: ignore[arg-type]
    )


class _StubClient:
    def __init__(self, responses: list[httpx.Response]) -> None:
        self._responses = responses
        self.calls: list[dict] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args: object) -> bool:
        return False

    async def post(
        self, url: str, headers: dict | None = None, json: dict | None = None
    ) -> httpx.Response:
        self.calls.append(
            {
                "url": url,
                "auth": (headers or {}).get("Authorization"),
                "model": (json or {}).get("model"),
            }
        )
        index = min(len(self.calls) - 1, len(self._responses) - 1)
        return self._responses[index]


def _client_for(client: _StubClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(httpx, "AsyncClient", lambda *a, **k: client)

    async def _no_sleep(delay: float) -> None:
        return None

    monkeypatch.setattr(asyncio, "sleep", _no_sleep)


def _keys(monkeypatch: pytest.MonkeyPatch, groq: str = "", openai: str = "") -> None:
    monkeypatch.setattr(settings, "GROQ_API_KEY", groq)
    monkeypatch.setattr(settings, "OPENAI_API_KEY", openai)
    monkeypatch.setattr(settings, "LLM_PROVIDER", "groq")


async def test_no_keys_returns_mock(monkeypatch: pytest.MonkeyPatch) -> None:
    _keys(monkeypatch)
    result = await llm.chat_json("give query keywords", "user")
    assert "queries" in result


async def test_groq_primary_used_when_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _StubClient([_response(200, json=SUCCESS)])
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key", openai="openai-key")
    assert await llm.chat_json("system", "user") == {"ok": True}
    assert client.calls[0]["url"].startswith("https://api.groq.com/openai/v1")
    assert client.calls[0]["auth"] == "Bearer groq-key"
    assert client.calls[0]["model"] == settings.GROQ_MODEL


async def test_model_mapping_for_gate_and_judge(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _StubClient([_response(200, json=SUCCESS)])
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key", openai="openai-key")
    await llm.chat_json("system", "user", model=settings.GATE_MODEL)
    await llm.chat_json("system", "user", model=settings.JUDGE_MODEL)
    assert client.calls[0]["model"] == settings.GROQ_GATE_MODEL
    assert client.calls[1]["model"] == settings.GROQ_JUDGE_MODEL


async def test_fallback_to_openai_when_groq_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    boom = _response(500, text="boom")
    client = _StubClient([boom, boom, boom, _response(200, json=SUCCESS)])
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key", openai="openai-key")
    assert await llm.chat_json("system", "user") == {"ok": True}
    hosts = [call["url"].split("/")[2] for call in client.calls]
    assert hosts[0] == "api.groq.com"
    assert hosts[-1] == "api.openai.com"
    assert client.calls[-1]["model"] == settings.OPENAI_MODEL


async def test_quota_on_primary_continues_to_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _StubClient(
        [
            _response(429, text='{"error": {"message": "insufficient_quota"}}'),
            _response(200, json=SUCCESS),
        ]
    )
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key", openai="openai-key")
    assert await llm.chat_json("system", "user") == {"ok": True}


async def test_quota_on_all_providers_raises_actionable_error(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    quota = _response(429, text='{"error": {"message": "insufficient_quota"}}')
    client = _StubClient([quota])
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key", openai="openai-key")
    with pytest.raises(LLMQuotaExhausted, match="no credits left"):
        await llm.chat_json("system", "user")


async def test_rate_limit_retried_then_succeeds(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _StubClient(
        [
            _response(429, text='{"error": {"message": "Rate limit reached"}}'),
            _response(200, json=SUCCESS),
        ]
    )
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key")
    assert await llm.chat_json("system", "user") == {"ok": True}
    assert len(client.calls) == 2


async def test_bad_key_fails_over_without_retry(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _StubClient([_response(401, text="bad key"), _response(200, json=SUCCESS)])
    _client_for(client, monkeypatch)
    _keys(monkeypatch, groq="groq-key", openai="openai-key")
    assert await llm.chat_json("system", "user") == {"ok": True}
    groq_calls = [c for c in client.calls if "groq" in c["url"]]
    assert len(groq_calls) == 1
