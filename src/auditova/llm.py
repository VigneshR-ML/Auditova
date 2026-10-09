from __future__ import annotations

import asyncio
import json
import time

import httpx

from .config import settings
from .logging_utils import get_logger

log = get_logger(__name__)

SYSTEM_JSON = "You must respond with valid JSON only. No markdown fences."


class LLMQuotaExhausted(Exception):
    """The model provider refused for billing reasons (no credits left).

    Raised instead of a generic HTTP error so the worker records an
    operator-actionable run failure instead of INTERNAL_ERROR.
    """


class _ProviderDead(Exception):
    """Wrong model or bad key for this provider: fail over, do not retry."""


PROVIDER_BASE_URLS = {
    "groq": "https://api.groq.com/openai/v1",
    "openai": "https://api.openai.com/v1",
}

_RETRYABLE_STATUSES = frozenset({408, 425, 429, 500, 502, 503, 504})
_groq_rate_lock: asyncio.Lock | None = None
_groq_rate_loop: asyncio.AbstractEventLoop | None = None
_groq_last_request_at = 0.0


async def _wait_for_provider_slot(provider: str) -> None:
    """Keep free-tier Groq requests below its per-minute rate limit."""
    if provider != "groq":
        return
    global _groq_last_request_at, _groq_rate_lock, _groq_rate_loop
    loop = asyncio.get_running_loop()
    if _groq_rate_loop is not loop:
        _groq_rate_loop = loop
        _groq_rate_lock = asyncio.Lock()
        _groq_last_request_at = 0.0
    assert _groq_rate_lock is not None
    async with _groq_rate_lock:
        wait = settings.LLM_REQUEST_INTERVAL_SECONDS - (time.monotonic() - _groq_last_request_at)
        if wait > 0:
            await asyncio.sleep(wait)
        _groq_last_request_at = time.monotonic()


def _provider_chain() -> list[tuple[str, str]]:
    """Configured providers in try order: primary first, then the other."""
    keys = {"groq": settings.GROQ_API_KEY, "openai": settings.OPENAI_API_KEY}
    primary = settings.LLM_PROVIDER if settings.LLM_PROVIDER in keys else "groq"
    ordered = [primary] + [name for name in ("groq", "openai") if name != primary]
    return [(name, keys[name]) for name in ordered if keys[name]]


def llm_configured() -> bool:
    """Whether any model provider has a key (Groq free tier or OpenAI)."""
    return bool(_provider_chain())


def _model_for(provider: str, requested: str | None) -> str:
    """Map the canonical OpenAI model setting onto the provider's models."""
    if provider == "groq":
        if requested == settings.JUDGE_MODEL:
            return settings.GROQ_JUDGE_MODEL
        if requested == settings.GATE_MODEL:
            return settings.GROQ_GATE_MODEL
        return settings.GROQ_MODEL
    return requested or settings.OPENAI_MODEL


def _quota_message(provider: str) -> str:
    if provider == "openai":
        return (
            "The OpenAI account has no credits left. Add credits at "
            "platform.openai.com/settings/organization/billing, then re-run research."
        )
    return (
        "The Groq account refused for billing reasons. Check the key and "
        "limits at console.groq.com, then re-run research."
    )


def _retry_delay(response: httpx.Response, attempt: int) -> float:
    try:
        header = float(response.headers.get("retry-after", ""))
        return max(0.0, min(header, 30.0))
    except (TypeError, ValueError):
        return float(min(2**attempt, 8))


async def _attempt(
    client: httpx.AsyncClient,
    provider: str,
    key: str,
    system: str,
    user: str,
    requested_model: str | None,
    max_tokens: int,
) -> dict | list:
    model = _model_for(provider, requested_model)
    last_error: Exception | None = None
    response: httpx.Response | None = None
    max_attempts = settings.GROQ_MAX_ATTEMPTS if provider == "groq" else settings.LLM_MAX_ATTEMPTS
    for attempt in range(max(1, max_attempts)):
        try:
            await _wait_for_provider_slot(provider)
            response = await client.post(
                f"{PROVIDER_BASE_URLS[provider]}/chat/completions",
                headers={"Authorization": f"Bearer {key}"},
                json={
                    "model": model,
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": system + "\n" + SYSTEM_JSON},
                        {"role": "user", "content": user},
                    ],
                    "max_tokens": max_tokens,
                    "temperature": 0.2,
                },
            )
            if response.status_code == 429 and "insufficient_quota" in response.text:
                raise LLMQuotaExhausted(_quota_message(provider))
            if response.status_code in (400, 401):
                # Wrong model or bad key for this provider: fail over
                # immediately instead of burning retries.
                raise _ProviderDead(f"{provider} rejected the request ({response.status_code})")
            if response.status_code in _RETRYABLE_STATUSES:
                last_error = httpx.HTTPStatusError(
                    f"{response.status_code} from {provider}",
                    request=response.request,
                    response=response,
                )
            else:
                response.raise_for_status()
                return json.loads(response.json()["choices"][0]["message"]["content"])
        except LLMQuotaExhausted:
            raise
        except _ProviderDead:
            raise
        except (httpx.HTTPError, TimeoutError, ConnectionError, ValueError, KeyError) as exc:
            last_error = exc
        if attempt < max_attempts - 1:
            await asyncio.sleep(_retry_delay(response, attempt) if response is not None else 1.0)
    raise last_error or RuntimeError(f"{provider} returned no usable response")


async def chat_json(
    system: str, user: str, model: str | None = None, max_tokens: int = 2000
) -> dict | list:
    """OpenAI-compatible chat returning parsed JSON or deterministic development output."""
    chain = _provider_chain()
    if not chain:
        log.warning("no_llm_key_using_mock", model=model)
        return _mock_json(system, user)
    quota_error: LLMQuotaExhausted | None = None
    last_error: Exception = RuntimeError("no LLM provider configured")
    async with httpx.AsyncClient(timeout=60) as client:
        for provider, key in chain:
            try:
                return await _attempt(client, provider, key, system, user, model, max_tokens)
            except LLMQuotaExhausted as exc:
                quota_error = exc
                log.warning("llm_quota_exhausted_try_next", provider=provider)
            except Exception as exc:  # noqa: BLE001 - provider failed, try the next one
                last_error = exc
                log.warning("llm_provider_failed_try_next", provider=provider, error=str(exc))
    if quota_error is not None:
        raise quota_error
    raise last_error


def _mock_json(system: str, user: str) -> dict:
    s = (system + user).lower()
    if "query" in s or "keyword" in s:
        return {
            "queries": [
                "pain alternative",
                "hate workflow",
                "how do you deal with",
                "frustrated with",
                "wish there was",
                "too expensive tool",
            ]
        }
    if "prosecutor" in s:
        return {
            "claim": "Strong recurring pain with WTP signals.",
            "swot": {
                "strengths": ["clear ICP"],
                "weaknesses": [],
                "opportunities": ["underserved niche"],
                "threats": [],
            },
            "score_1_10": 8.0,
            "citations": [],
        }
    if "defense" in s:
        return {
            "claim": "Crowded space, low severity for most.",
            "swot": {
                "strengths": [],
                "weaknesses": ["crowded"],
                "opportunities": [],
                "threats": ["incumbents"],
            },
            "score_1_10": 4.0,
            "citations": [],
        }
    if "judge" in s or "rank" in s:
        return {
            "final_score": 7.5,
            "breakdown": {
                "pain_intensity": 8,
                "frequency": 7,
                "wtp": 7,
                "low_competition": 6,
                "feasibility": 8,
                "evergreen": 8,
            },
            "mvp_idea": "Concierge MVP automating top workaround.",
            "icp": "Operators in niche subreddits",
            "why_now": "Tool fatigue + API availability",
        }
    if "pain" in s or "extract" in s:
        return {
            "pains": [
                {
                    "title": "Manual workaround is eating hours every week",
                    "description": "Users report spending hours on copy-paste workaround, tried sheets + zapier, still breaks.",
                    "emotion": "frustrated",
                    "willingness_to_pay_signal": "implicit",
                    "current_solutions_mentioned": ["spreadsheets", "zapier"],
                    "solution_approaches_inferred": ["one-click automation", "managed template"],
                }
            ]
        }
    return {}
