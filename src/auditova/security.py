from __future__ import annotations

import hashlib
import hmac
import json
import time
from collections import defaultdict, deque
from dataclasses import dataclass

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException, Request, status

from .config import settings


@dataclass(frozen=True)
class Principal:
    user_id: str
    email: str | None
    display_name: str | None


class SlidingWindowLimiter:
    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def check(self, key: str, limit: int, window_seconds: int) -> bool:
        now = time.monotonic()
        if len(self._buckets) > 10_000:
            for stale in [k for k, b in self._buckets.items() if not b or b[-1] < now - 3_600]:
                del self._buckets[stale]
        bucket = self._buckets[key]
        cutoff = now - window_seconds
        while bucket and bucket[0] <= cutoff:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(now)
        return True


_auth_cache: dict[str, tuple[float, Principal]] = {}
rate_limiter = SlidingWindowLimiter()


def _configuration_error(message: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=message)


async def require_user(request: Request) -> Principal:
    authorization = request.headers.get("authorization", "")
    if not authorization.startswith("Bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication is required."
        )
    if not settings.SUPABASE_URL or not settings.SUPABASE_ANON_KEY:
        raise _configuration_error("Authentication is not configured.")
    token = authorization.removeprefix("Bearer ").strip()
    if not token or len(token) > 8_192:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication failed."
        )
    cache_key = hashlib.sha256(token.encode()).hexdigest()
    cached = _auth_cache.get(cache_key)
    if cached and cached[0] > time.monotonic():
        return cached[1]
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(
                f"{settings.SUPABASE_URL.rstrip('/')}/auth/v1/user",
                headers={"apikey": settings.SUPABASE_ANON_KEY, "authorization": authorization},
            )
    except httpx.HTTPError as exc:
        raise _configuration_error("Authentication verification is unavailable.") from exc
    if response.status_code != status.HTTP_200_OK:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication failed."
        )
    payload = response.json()
    user_id = payload.get("id")
    if not isinstance(user_id, str) or not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication failed."
        )
    metadata = (
        payload.get("user_metadata") if isinstance(payload.get("user_metadata"), dict) else {}
    )
    display_name = metadata.get("full_name") or metadata.get("name")
    principal = Principal(
        user_id=user_id,
        email=payload.get("email") if isinstance(payload.get("email"), str) else None,
        display_name=display_name if isinstance(display_name, str) else None,
    )
    if len(_auth_cache) > 5_000:
        now = time.monotonic()
        for stale in [k for k, (exp, _) in _auth_cache.items() if exp <= now]:
            del _auth_cache[stale]
        if len(_auth_cache) > 5_000:
            _auth_cache.clear()
    _auth_cache[cache_key] = (time.monotonic() + settings.AUTH_CACHE_SECONDS, principal)
    return principal


def require_internal_signature(request: Request, body: bytes) -> None:
    secret = settings.INTERNAL_DISPATCH_SECRET
    if not secret:
        raise _configuration_error("Internal dispatch is not configured.")
    timestamp = request.headers.get("x-auditova-timestamp", "")
    nonce = request.headers.get("x-auditova-nonce", "")
    signature = request.headers.get("x-auditova-signature", "")
    if not timestamp.isdigit() or not nonce or not signature:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid internal signature."
        )
    if abs(time.time() - int(timestamp)) > settings.INTERNAL_DISPATCH_TOLERANCE_SECONDS:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Expired internal signature."
        )
    digest = hashlib.sha256(body).hexdigest()
    base = f"{request.method}\n{request.url.path}\n{timestamp}\n{nonce}\n{digest}".encode()
    expected = hmac.new(secret.encode(), base, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid internal signature."
        )


def _trusted_proxy(request: Request) -> bool:
    secret = settings.PROXY_SHARED_SECRET
    supplied = request.headers.get("x-auditova-proxy-secret", "")
    return bool(secret) and hmac.compare_digest(secret, supplied)


def client_identity(request: Request) -> str:
    """Real client IP; forwarded values are honoured only from the trusted web proxy."""
    if _trusted_proxy(request):
        forwarded = request.headers.get("x-auditova-client-ip", "").strip()[:64]
        if forwarded:
            return forwarded
    return request.client.host if request.client else "unknown"


def public_abuse_hash(request: Request, slug: str) -> str:
    if not settings.ABUSE_HASH_SECRET:
        raise _configuration_error("Public response protection is not configured.")
    host = client_identity(request)
    user_agent = (
        request.headers.get("x-auditova-client-ua")
        if _trusted_proxy(request)
        else request.headers.get("user-agent")
    ) or ""
    user_agent = user_agent[:200]
    value = f"{slug}:{host}:{user_agent}".encode()
    return hmac.new(settings.ABUSE_HASH_SECRET.encode(), value, hashlib.sha256).hexdigest()


def public_request_hash(payload: dict[str, object]) -> str:
    if not settings.ABUSE_HASH_SECRET:
        raise _configuration_error("Public response protection is not configured.")
    canonical = json.dumps(
        payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True
    ).encode()
    return hmac.new(settings.ABUSE_HASH_SECRET.encode(), canonical, hashlib.sha256).hexdigest()


def encrypt_email(email: str | None) -> tuple[str | None, str | None]:
    if not email:
        return None, None
    if not settings.FIELD_ENCRYPTION_KEY:
        raise _configuration_error("Email collection is not configured.")
    normalized = email.strip().lower()
    try:
        ciphertext = (
            Fernet(settings.FIELD_ENCRYPTION_KEY.encode()).encrypt(normalized.encode()).decode()
        )
    except (ValueError, TypeError) as exc:
        raise _configuration_error("Email collection is not configured.") from exc
    email_hash = hmac.new(
        settings.FIELD_ENCRYPTION_KEY.encode(), normalized.encode(), hashlib.sha256
    ).hexdigest()
    return ciphertext, email_hash


def decrypt_email(ciphertext: str) -> str:
    if not settings.FIELD_ENCRYPTION_KEY:
        raise _configuration_error("Email collection is not configured.")
    try:
        return Fernet(settings.FIELD_ENCRYPTION_KEY.encode()).decrypt(ciphertext.encode()).decode()
    except InvalidToken as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Stored email could not be decrypted.",
        ) from exc
