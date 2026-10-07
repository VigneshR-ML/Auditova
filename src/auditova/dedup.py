from __future__ import annotations

import math
import re

from .decision import assess_demand
from .models import PainCandidate

TOKEN_ALIASES = {
    "client": "customer",
    "clients": "customer",
    "customer": "customer",
    "customers": "customer",
    "late": "overdue",
    "overdue": "overdue",
    "unpaid": "overdue",
    "invoice": "invoice",
    "invoices": "invoice",
    "invoicing": "invoice",
    "manually": "manual",
    "payments": "payment",
    "paying": "payment",
}
TOKEN_STOPWORDS = {
    "about",
    "after",
    "been",
    "could",
    "does",
    "from",
    "have",
    "into",
    "should",
    "that",
    "their",
    "them",
    "there",
    "they",
    "this",
    "what",
    "when",
    "with",
    "would",
    "your",
}


def _normalized_tokens(value: str) -> set[str]:
    tokens: set[str] = set()
    for raw in re.findall(r"[a-z0-9]+", value.lower()):
        if len(raw) < 4 or raw in TOKEN_STOPWORDS:
            continue
        token = TOKEN_ALIASES.get(raw, raw)
        if token == raw:
            for suffix in ("ing", "ed", "es", "s"):
                if token.endswith(suffix) and len(token) - len(suffix) >= 4:
                    token = token[: -len(suffix)]
                    break
        tokens.add(token)
    return tokens


def _tfidf_cosine(a: str, b: str) -> float:
    try:
        from sklearn.feature_extraction.text import TfidfVectorizer
        from sklearn.metrics.pairwise import cosine_similarity

        m = TfidfVectorizer(stop_words="english").fit_transform([a, b])
        return float(cosine_similarity(m[0], m[1])[0][0])
    except (ImportError, ValueError):
        sa, sb = set(a.lower().split()), set(b.lower().split())
        if not sa or not sb:
            return 0.0
        return len(sa & sb) / math.sqrt(len(sa) * len(sb))


def text_similarity(a: str, b: str) -> float:
    left, right = _normalized_tokens(a), _normalized_tokens(b)
    lexical = len(left & right) / math.sqrt(len(left) * len(right)) if left and right else 0.0
    return max(_tfidf_cosine(a, b), lexical)


def dedup_and_aggregate(pains: list[PainCandidate], threshold: float = 0.55) -> list[PainCandidate]:
    """Merge near-duplicates without counting the same source post twice."""
    clusters: list[PainCandidate] = []
    for p in pains:
        best, best_s = None, 0.0
        for c in clusters:
            s = text_similarity(
                p.title + " " + p.description[:200], c.title + " " + c.description[:200]
            )
            if s > best_s:
                best, best_s = c, s
        if best is not None and best_s >= threshold:
            existing_ids = set(best.post_ids)
            existing_urls = set(best.evidence_urls)
            existing_authors = set(best.author_ids)
            new_ids = [post_id for post_id in p.post_ids if post_id not in existing_ids]
            has_only_existing_urls = bool(p.evidence_urls) and all(
                url in existing_urls for url in p.evidence_urls
            )
            if (p.post_ids and not new_ids) or has_only_existing_urls:
                continue

            is_author_crosspost = bool(p.author_ids) and set(p.author_ids).issubset(
                existing_authors
            )
            if is_author_crosspost:
                best.post_ids.extend(new_ids)
                best.evidence_urls = list(dict.fromkeys(best.evidence_urls + p.evidence_urls))[:20]
                continue

            contribution = len(new_ids) / len(p.post_ids) if p.post_ids else 1.0
            best.upvotes += round(p.upvotes * contribution)
            best.num_comments += round(p.num_comments * contribution)
            best.post_count += max(1, round(p.post_count * contribution))
            best.unique_authors += max(1, round(p.unique_authors * contribution))
            best.post_ids.extend(new_ids)
            best.author_ids = list(dict.fromkeys(best.author_ids + p.author_ids))
            best.evidence_urls = list(dict.fromkeys(best.evidence_urls + p.evidence_urls))[:20]
            best.relevance_score = max(best.relevance_score, p.relevance_score)
            best.signal_strength = max(best.signal_strength, p.signal_strength)
            for solution in p.current_solutions_mentioned:
                if solution not in best.current_solutions_mentioned:
                    best.current_solutions_mentioned.append(solution)
            for phrase in p.voice_of_customer:
                if phrase not in best.voice_of_customer and len(best.voice_of_customer) < 8:
                    best.voice_of_customer.append(phrase)
            for friction in p.switching_friction:
                if friction not in best.switching_friction and len(best.switching_friction) < 5:
                    best.switching_friction.append(friction)
            for url, collected in p.evidence_dates.items():
                best.evidence_dates.setdefault(url, collected)
            am = dict(best.affected_signals)
            for k, v in p.affected_signals.items():
                increment = round(v * contribution) if isinstance(v, int) else 1
                am[k] = am.get(k, 0) + increment
            best.affected_signals = am
        else:
            clusters.append(p)
    for c in clusters:
        c.velocity_per_week = round(c.post_count * 1.0, 2)
        c.demand_level, c.independent_sources = assess_demand(c)
    clusters.sort(
        key=lambda x: x.upvotes * 0.6 + x.num_comments * 2 + x.post_count * 20, reverse=True
    )
    return clusters


def novelty_ratio(
    new: list[PainCandidate], old: list[PainCandidate], threshold: float = 0.55
) -> float:
    if not new:
        return 0.0
    fresh = 0
    for p in new:
        if all(text_similarity(p.title, o.title) < threshold for o in old):
            fresh += 1
    return fresh / len(new)
