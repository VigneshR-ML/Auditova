from __future__ import annotations

import re
from typing import Any

from . import llm
from .config import settings
from .logging_utils import get_logger

log = get_logger(__name__)

SEED_TEMPLATES = [
    "{niche} frustrating problem",
    "{niche} manual workaround",
    "{niche} struggling help",
    "{niche} too expensive",
    "{niche} wish there was",
    "{niche} anyone else",
]
QUERY_STOPWORDS = {"and", "for", "from", "with", "the", "that", "collection"}


def _compact_niche(niche: str) -> str:
    words = [
        word for word in re.findall(r"[a-zA-Z0-9-]+", niche) if word.lower() not in QUERY_STOPWORDS
    ]
    return " ".join(words[:5]) or niche


def _scope_context(scope: dict[str, Any] | None) -> str:
    if not scope:
        return ""
    fields = (
        ("Customer", scope.get("customerHint")),
        ("Geographies", ", ".join(scope.get("geographies", []))),
        ("Language", scope.get("language")),
        ("Constraints", ", ".join(scope.get("constraints", []))),
    )
    lines = [f"{label}: {value}" for label, value in fields if value]
    signals_line = _validation_signals_line(scope.get("validationSignals"))
    if signals_line:
        lines.append(signals_line)
    return "\n".join(lines)


def _validation_signals_line(signals: Any) -> str:
    """Summarize closed-campaign responses so refresh queries adapt to learning."""
    if not isinstance(signals, list) or not signals:
        return ""
    total = 0
    campaigns = 0
    options: dict[str, int] = {}
    for entry in signals:
        if not isinstance(entry, dict):
            continue
        summary = entry.get("summary")
        if not isinstance(summary, dict):
            continue
        campaigns += 1
        try:
            total += int(summary.get("responseCount", 0) or 0)
        except (TypeError, ValueError):
            continue
        counts = summary.get("optionCounts")
        if isinstance(counts, dict):
            for option, count in counts.items():
                try:
                    options[str(option)] = options.get(str(option), 0) + int(count or 0)
                except (TypeError, ValueError):
                    continue
    if not total:
        return ""
    top = max(options, key=lambda key: options[key]) if options else ""
    detail = f"; strongest option '{top}' ({options[top]}/{total})" if top else ""
    return f"Validation signals: {total} responses across {campaigns} campaigns{detail}."


async def generate_seed_queries(
    niche: str, subreddits: list[str] | None = None, scope: dict[str, Any] | None = None
) -> list[str]:
    scope_context = _scope_context(scope)
    if settings.OPENAI_API_KEY:
        sys = 'Generate Reddit search queries to surface pain points. Return JSON {"queries": [...]}. 8-12 specific queries.'
        user = (
            f"Niche: {niche}\n{scope_context}\nSubreddits: {subreddits or []}\n"
            "Include complaint patterns: 'alternative to', 'how do you', 'I hate', "
            "'frustrated', 'too expensive'."
        )
        try:
            data = await llm.chat_json(sys, user, model=settings.OPENAI_MODEL)
            qs = data.get("queries", []) if isinstance(data, dict) else []
            qs = [q for q in qs if isinstance(q, str) and q.strip()][:12]
            if len(qs) >= 4:
                return qs
        except Exception as e:  # noqa: BLE001 - external LLM failure uses deterministic queries
            log.warning("seed_gen_failed", error=str(e))
    search_niche = _compact_niche(" ".join(filter(None, [niche, scope_context])))
    return [t.format(niche=search_niche) for t in SEED_TEMPLATES]


async def expand_queries(pains: list, per_pain: int = 2) -> list[str]:
    """Recursive expansion: competitor names + workaround phrases -> new queries."""
    out: set[str] = set()
    for p in pains[:10]:
        title = getattr(p, "title", str(p))
        for sol in (getattr(p, "current_solutions_mentioned", []) or [])[:per_pain]:
            out.add(f"alternative to {sol}")
            out.add(f"{sol} frustrating OR hate OR problem")
        # keyword shard from title
        words = [w for w in title.split() if len(w) > 4][:4]
        if words:
            out.add(" ".join(words[:3]) + " pain")
    return sorted(out)[:20]
