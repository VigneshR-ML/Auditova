from __future__ import annotations

import json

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


async def chat_json(
    system: str, user: str, model: str | None = None, max_tokens: int = 2000
) -> dict | list:
    """OpenAI-compatible chat returning parsed JSON or deterministic development output."""
    model = model or settings.OPENAI_MODEL
    if not settings.OPENAI_API_KEY:
        log.warning("no_openai_key_using_mock", model=model)
        return _mock_json(system, user)
    async with httpx.AsyncClient(timeout=60) as client:
        r = await client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}"},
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
        try:
            r.raise_for_status()
        except httpx.HTTPStatusError as exc:
            if r.status_code == 429 and "insufficient_quota" in r.text:
                raise LLMQuotaExhausted(
                    "The OpenAI account has no credits left. Add credits at "
                    "platform.openai.com/settings/organization/billing, then "
                    "re-run research."
                ) from exc
            raise
        content = r.json()["choices"][0]["message"]["content"]
        return json.loads(content)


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
