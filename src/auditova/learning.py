"""Close the learning loop (Dovetail/Enterpret USP).

Campaign responses become case signals that steer the next research refresh,
and every newly published report carries the verdict changes versus the
previous report on the same case — so founders see exactly what moved.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from .dedup import text_similarity

MATCH_THRESHOLD = 0.55


def summarize_campaign_signals(responses: Sequence[Mapping[str, Any]]) -> dict[str, Any]:
    """Aggregate raw validation responses into a case-level signal summary."""
    option_counts: dict[str, int] = {}
    feedback: list[str] = []
    consented = 0
    total = 0
    for response in responses:
        if not isinstance(response, Mapping):
            continue
        total += 1
        option = str(response.get("response_value") or "unknown")
        option_counts[option] = option_counts.get(option, 0) + 1
        if response.get("contact_consent") is True:
            consented += 1
        note = response.get("feedback")
        if isinstance(note, str) and note.strip() and len(feedback) < 5:
            feedback.append(note.strip()[:500])
    top_option = max(option_counts, key=lambda key: option_counts[key]) if option_counts else ""
    return {
        "responseCount": total,
        "optionCounts": option_counts,
        "topOption": top_option,
        "topFeedback": feedback,
        "consentedContacts": consented,
    }


def _mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _item_identity(item: Mapping[str, Any]) -> tuple[str, str, float, list[str], str]:
    """(title, decision-or-choice, score, evidence urls, key for matching)."""
    pain = _mapping(item.get("pain"))
    title = str(item.get("title") or pain.get("title") or "")
    decision = str(item.get("decision") or "")
    gate = _mapping(item.get("jev"))
    choice = decision or str(gate.get("choice") or "")
    try:
        score = float(item.get("final_score", 0.0) or 0.0)
    except (TypeError, ValueError):
        score = 0.0
    urls: list[str] = []
    evidence = _mapping(item.get("evidence"))
    records = evidence.get("facts")
    if not isinstance(records, list):
        records = []
    for fact in records:
        record = _mapping(fact)
        if record.get("url"):
            urls.append(str(record["url"]))
    pain_urls = pain.get("evidence_urls")
    if not isinstance(pain_urls, list):
        pain_urls = []
    for url in pain_urls:
        if isinstance(url, str) and url not in urls:
            urls.append(url)
    return title, choice, score, urls, title


def _same_pain(old: Mapping[str, Any], new: Mapping[str, Any]) -> bool:
    old_title, _, _, old_urls, _ = _item_identity(old)
    new_title, _, _, new_urls, _ = _item_identity(new)
    if old_urls and new_urls and set(old_urls) & set(new_urls):
        return True
    return bool(
        old_title and new_title and text_similarity(old_title, new_title) >= MATCH_THRESHOLD
    )


def diff_verdicts(
    old_report: Mapping[str, Any] | None, new_report: Mapping[str, Any] | None
) -> list[dict[str, Any]]:
    """Show exactly what changed between two reports on the same case.

    Each entry names the pain, the old and new verdict, and whether it moved.
    Entries for vanished pains are marked dropped; brand-new pains are marked new.
    """
    old_items = [
        item for item in ((old_report or {}).get("top5") or []) if isinstance(item, Mapping)
    ]
    new_items = [
        item for item in ((new_report or {}).get("top5") or []) if isinstance(item, Mapping)
    ]
    if not old_items or not new_items:
        return []
    changes: list[dict[str, Any]] = []
    matched_old: set[int] = set()
    for new in new_items:
        new_title, new_choice, new_score, _, _ = _item_identity(new)
        entry: dict[str, Any] = {
            "title": new_title[:220],
            "oldDecision": "",
            "oldScore": 0.0,
            "newDecision": new_choice,
            "newScore": round(new_score, 2),
            "changed": True,
            "isNew": True,
        }
        for index, old in enumerate(old_items):
            if index in matched_old:
                continue
            if _same_pain(old, new):
                matched_old.add(index)
                old_title, old_choice, old_score, _, _ = _item_identity(old)
                entry.update(
                    {
                        "title": (new_title or old_title)[:220],
                        "oldDecision": old_choice,
                        "oldScore": round(old_score, 2),
                        "changed": old_choice != new_choice,
                        "isNew": False,
                    }
                )
                break
        changes.append(entry)
    for index, old in enumerate(old_items):
        if index in matched_old:
            continue
        old_title, old_choice, old_score, _, _ = _item_identity(old)
        changes.append(
            {
                "title": old_title[:220],
                "oldDecision": old_choice,
                "oldScore": round(old_score, 2),
                "newDecision": "",
                "newScore": 0.0,
                "changed": True,
                "isNew": False,
                "dropped": True,
            }
        )
    return changes
