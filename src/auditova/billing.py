"""Paddle Billing checkout transactions.

Entitlement is never granted here. This module only creates a provider
transaction and returns Paddle's hosted checkout URL; the signed
``subscription.*`` webhook remains the sole source of plan truth.
"""

from __future__ import annotations

from urllib.parse import urlparse

import httpx

from .config import settings
from .logging_utils import get_logger

log = get_logger(__name__)

PRODUCTION_BASE_URL = "https://api.paddle.com"
SANDBOX_BASE_URL = "https://sandbox-api.paddle.com"
ALLOWED_CHECKOUT_SUFFIXES = (".paddle.com",)


class BillingError(Exception):
    """Provider checkout could not be created."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def paddle_base_url() -> str:
    return (
        SANDBOX_BASE_URL
        if settings.PADDLE_ENVIRONMENT.strip().lower() == "sandbox"
        else PRODUCTION_BASE_URL
    )


def price_id_for_plan(plan_code: str) -> str:
    price_id = (
        settings.PADDLE_PRO_PRICE_ID if plan_code == "pro" else settings.PADDLE_ULTRA_PRICE_ID
    )
    if not price_id.strip():
        raise BillingError("BILLING_NOT_CONFIGURED", "Billing is not configured.")
    return price_id.strip()


def ensure_checkout_configured(plan_code: str) -> None:
    if not settings.PADDLE_API_KEY.strip():
        raise BillingError("BILLING_NOT_CONFIGURED", "Billing is not configured.")
    price_id_for_plan(plan_code)


def _validated_checkout_url(candidate: object) -> str:
    if not isinstance(candidate, str) or not candidate:
        raise BillingError("CHECKOUT_UNAVAILABLE", "The checkout session could not be created.")
    url = candidate.strip()
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise BillingError("CHECKOUT_UNAVAILABLE", "The checkout session could not be created.")
    host = parsed.hostname.lower()
    if not host.endswith(ALLOWED_CHECKOUT_SUFFIXES):
        raise BillingError("CHECKOUT_UNAVAILABLE", "The checkout session could not be created.")
    return url


async def create_checkout_transaction(
    plan_code: str, user_id: str, idempotency_key: str | None = None
) -> dict[str, str]:
    """Create a Paddle transaction and return its hosted checkout URL."""
    ensure_checkout_configured(plan_code)
    payload = {
        "items": [{"price_id": price_id_for_plan(plan_code), "quantity": 1}],
        "collection_mode": "automatic",
        "custom_data": {"auditova_user_id": user_id, "auditova_plan": plan_code},
    }
    if settings.PADDLE_CHECKOUT_URL.strip():
        payload["checkout"] = {"url": settings.PADDLE_CHECKOUT_URL.strip()}

    try:
        async with httpx.AsyncClient(timeout=30) as client:
            response = await client.post(
                f"{paddle_base_url()}/transactions",
                json=payload,
                headers={
                    "Authorization": f"Bearer {settings.PADDLE_API_KEY.strip()}",
                    "Content-Type": "application/json",
                    **({"Idempotency-Key": idempotency_key} if idempotency_key else {}),
                },
            )
    except httpx.HTTPError as exc:
        log.warning("paddle_checkout_unreachable", error=str(exc))
        raise BillingError(
            "CHECKOUT_PROVIDER_UNAVAILABLE", "Checkout is temporarily unavailable."
        ) from exc

    if response.status_code >= 500:
        log.warning("paddle_checkout_provider_error", status=response.status_code)
        raise BillingError("CHECKOUT_PROVIDER_UNAVAILABLE", "Checkout is temporarily unavailable.")
    if response.status_code >= 400:
        log.warning("paddle_checkout_rejected", status=response.status_code)
        raise BillingError("CHECKOUT_REJECTED", "Checkout could not be started.")

    try:
        data = response.json().get("data") or {}
    except ValueError as exc:
        raise BillingError(
            "CHECKOUT_UNAVAILABLE", "The checkout session could not be created."
        ) from exc

    transaction_id = data.get("id")
    if not isinstance(transaction_id, str) or not transaction_id.startswith("txn_"):
        raise BillingError("CHECKOUT_UNAVAILABLE", "The checkout session could not be created.")
    checkout_url = _validated_checkout_url((data.get("checkout") or {}).get("url"))
    log.info("paddle_checkout_created", plan=plan_code, transaction=transaction_id)
    return {"transactionId": transaction_id, "checkoutUrl": checkout_url, "planCode": plan_code}
