from __future__ import annotations

from typing import Self

import httpx
import pytest

from auditova import billing
from auditova.billing import BillingError, create_checkout_transaction, paddle_base_url
from auditova.config import settings


def _response(status_code: int, payload: object) -> httpx.Response:
    return httpx.Response(status_code, json=payload, request=httpx.Request("POST", "https://x"))


class _Client:
    def __init__(self, response: httpx.Response | None = None, error: Exception | None = None):
        self._response = response
        self._error = error
        self.calls: list[dict] = []

    async def __aenter__(self) -> Self:
        return self

    async def __aexit__(self, *args: object) -> None:
        return None

    async def post(self, url: str, **kwargs: object) -> httpx.Response:
        self.calls.append({"url": url, **kwargs})
        if self._error:
            raise self._error
        assert self._response is not None
        return self._response


def _patch_client(monkeypatch: pytest.MonkeyPatch, client: _Client) -> None:
    def _factory(*args: object, **kwargs: object) -> _Client:
        return client

    monkeypatch.setattr(billing.httpx, "AsyncClient", _factory)


def test_base_url_follows_configured_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "PADDLE_ENVIRONMENT", "sandbox")
    assert paddle_base_url() == "https://sandbox-api.paddle.com"
    monkeypatch.setattr(settings, "PADDLE_ENVIRONMENT", "production")
    assert paddle_base_url() == "https://api.paddle.com"


@pytest.mark.asyncio
async def test_checkout_returns_validated_paddle_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "PADDLE_API_KEY", "pdl_key")
    monkeypatch.setattr(settings, "PADDLE_PRO_PRICE_ID", "pri_1")
    monkeypatch.setattr(settings, "PADDLE_ENVIRONMENT", "sandbox")
    client = _Client(
        _response(
            201,
            {
                "data": {
                    "id": "txn_01hzy",
                    "checkout": {"url": "https://auditova.paddle.com/checkout/_ptxn/txn_01hzy"},
                }
            },
        )
    )
    _patch_client(monkeypatch, client)

    result = await create_checkout_transaction("pro", "user-a", "checkout-request-0001")

    assert result["checkoutUrl"].startswith("https://auditova.paddle.com/checkout/")
    assert result["transactionId"] == "txn_01hzy"
    body = client.calls[0]["json"]
    assert body["items"] == [{"price_id": "pri_1", "quantity": 1}]
    assert body["custom_data"] == {"auditova_user_id": "user-a", "auditova_plan": "pro"}
    assert client.calls[0]["headers"]["Idempotency-Key"] == "checkout-request-0001"


@pytest.mark.asyncio
async def test_checkout_never_returns_off_platform_url(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "PADDLE_API_KEY", "pdl_key")
    monkeypatch.setattr(settings, "PADDLE_PRO_PRICE_ID", "pri_1")
    for hostile in (
        "https://evil.example/checkout",
        "http://auditova.paddle.com/checkout",
        "https://paddle.com.evil.example/x",
        "",
    ):
        _patch_client(
            monkeypatch,
            _Client(_response(201, {"data": {"id": "txn_1", "checkout": {"url": hostile}}})),
        )
        with pytest.raises(BillingError) as error:
            await create_checkout_transaction("pro", "user-a")
        assert error.value.code == "CHECKOUT_UNAVAILABLE"


@pytest.mark.asyncio
async def test_checkout_rejects_malformed_and_failed_responses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "PADDLE_API_KEY", "pdl_key")
    monkeypatch.setattr(settings, "PADDLE_ULTRA_PRICE_ID", "pri_2")

    _patch_client(monkeypatch, _Client(_response(201, {"data": {"id": "not-a-transaction"}})))
    with pytest.raises(BillingError) as malformed:
        await create_checkout_transaction("ultra", "user-a")
    assert malformed.value.code == "CHECKOUT_UNAVAILABLE"

    _patch_client(monkeypatch, _Client(_response(422, {"error": {}})))
    with pytest.raises(BillingError) as rejected:
        await create_checkout_transaction("ultra", "user-a")
    assert rejected.value.code == "CHECKOUT_REJECTED"

    _patch_client(monkeypatch, _Client(_response(503, {})))
    with pytest.raises(BillingError) as down:
        await create_checkout_transaction("ultra", "user-a")
    assert down.value.code == "CHECKOUT_PROVIDER_UNAVAILABLE"

    _patch_client(monkeypatch, _Client(error=httpx.ConnectError("offline")))
    with pytest.raises(BillingError) as offline:
        await create_checkout_transaction("ultra", "user-a")
    assert offline.value.code == "CHECKOUT_PROVIDER_UNAVAILABLE"


@pytest.mark.asyncio
async def test_checkout_requires_credentials_and_price(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "PADDLE_API_KEY", "")
    with pytest.raises(BillingError) as no_key:
        await create_checkout_transaction("pro", "user-a")
    assert no_key.value.code == "BILLING_NOT_CONFIGURED"

    monkeypatch.setattr(settings, "PADDLE_API_KEY", "pdl_key")
    monkeypatch.setattr(settings, "PADDLE_PRO_PRICE_ID", "")
    with pytest.raises(BillingError) as no_price:
        await create_checkout_transaction("pro", "user-a")
    assert no_price.value.code == "BILLING_NOT_CONFIGURED"
