from __future__ import annotations

import asyncio
import re
from datetime import UTC, datetime

from . import llm
from .config import settings
from .logging_utils import get_logger
from .models import PainCandidate, RawPost

log = get_logger(__name__)

WTP_EXPLICIT = re.compile(
    r"would pay|take my money|shut up and|pay \$\d|paying \$\d|\$ ?\d+/mo",
    re.IGNORECASE,
)
WTP_IMPLICIT = re.compile(
    r"waste.*hour|manual|copy.?paste|spreadsheet hell|workaround|pay.*(?:tool|plan)|paying for",
    re.IGNORECASE,
)
PAIN_SIGNAL = re.compile(
    r"\b(problem|issue|pain(?:ful)?|frustrat|struggl|annoy|hate|difficult|hard|manual(?:ly)?|"
    r"wast(?:e|ing)|broken|breaks?|fail(?:s|ed|ing)?|miss(?:ing|ed)?|los(?:e|t|ing)|"
    r"expensive|costs?|overlap|overwhelm|tedious|slow|confus|cannot|can't|doesn't work|"
    r"redo|error|onboard|complex|abandon|duplicate|stale|forgot|late|awkward|obsolete|"
    r"impossible|audit|access|buried|how do you|help with|wish there|"
    r"alternative to|looking for)\b",
    re.IGNORECASE,
)
PROMOTION_SIGNAL = re.compile(
    r"\b(i['’]?m |we['’]?re )?(building|built|made|launching|launched|created|"
    r"introducing)\b|\b(idea for|feedback|viability|free tool|check out my|"
    r"waitlist|lifetime deal|side hustle|earn forever|revenue stream|"
    r"using ai to|pricing use cases|i analyzed|here (are|is|['’]?s how)|founders making|startup-worthy|"
    r"would you use|"
    r"how (i would|to) (build|land|make)|best\b|^ai .*(generator|tracker|software|app))\b",
    re.IGNORECASE,
)
COMMUNITY_POST_SIGNAL = re.compile(
    r"\bwelcome to r/|introduce yourself|read first|community rules|weekly thread\b",
    re.IGNORECASE,
)
NICHE_STOPWORDS = {
    "about",
    "collection",
    "from",
    "with",
    "and",
    "that",
    "this",
    "the",
    "for",
    "into",
}


def _is_pain_post(post: RawPost, niche: str = "") -> bool:
    text = f"{post.title} {post.body}"
    if PROMOTION_SIGNAL.search(f"{post.title} {post.body[:600]}") or COMMUNITY_POST_SIGNAL.search(
        post.title
    ):
        return False
    if not PAIN_SIGNAL.search(text):
        return False
    title_has_problem = bool(PAIN_SIGNAL.search(post.title))
    title_asks_for_help = "?" in post.title and bool(
        re.search(r"\b(how|what|why|anyone|help|should|which)\b", post.title, re.IGNORECASE)
    )
    if not title_has_problem and not title_asks_for_help:
        return False
    niche_tokens = {
        token[:5]
        for token in re.findall(r"[a-z0-9]+", niche.lower())
        if len(token) >= 4 and token not in NICHE_STOPWORDS
    }
    if niche_tokens:
        lowered = text.lower()
        required_matches = 1 if len(niche_tokens) <= 2 else 2
        if sum(token in lowered for token in niche_tokens) < required_matches:
            return False
    return True


def _relevance_score(text: str, niche: str) -> float:
    niche_tokens = {
        token[:5]
        for token in re.findall(r"[a-z0-9]+", niche.lower())
        if len(token) >= 4 and token not in NICHE_STOPWORDS
    }
    if not niche_tokens:
        return 1.0
    lowered = text.lower()
    return min(1.0, sum(token in lowered for token in niche_tokens) / len(niche_tokens))


def _signal_strength(text: str, wtp: str) -> float:
    pain_hits = len(PAIN_SIGNAL.findall(text))
    quantified_hits = len(
        re.findall(
            r"\b\d+(?:\.\d+)?\s*(?:hours?|hrs?|days?|weeks?|%|dollars?)|\$\s*\d+",
            text,
            re.IGNORECASE,
        )
    )
    workaround_hits = len(
        re.findall(
            r"\b(?:workaround|spreadsheet|manual|copy.?paste|tried|currently using)\b",
            text,
            re.IGNORECASE,
        )
    )
    payment_weight = {"none": 0.0, "implicit": 0.12, "explicit": 0.25}[wtp]
    specificity = min(0.15, len(text) / 6000)
    return min(
        1.0,
        0.1
        + min(0.25, pain_hits * 0.05)
        + min(0.2, quantified_hits * 0.1)
        + min(0.18, workaround_hits * 0.06)
        + payment_weight
        + specificity,
    )


def _local_extract(post: RawPost, niche: str, run_id: str) -> PainCandidate:
    text = f"{post.title} {post.body} {' '.join(post.comments[:5])}"
    if WTP_EXPLICIT.search(text):
        wtp = "explicit"
    elif WTP_IMPLICIT.search(text):
        wtp = "implicit"
    else:
        wtp = "none"
    sols = re.findall(
        r"(?:alternative to|tried|using|switched from)\s+([A-Z][A-Za-z0-9 .]{2,25})", text
    )[:5]
    collected = evidence_date(post.created_utc)
    return PainCandidate(
        title=post.title[:220] or post.body[:220],
        description=(
            post.body[:600] + " | top comment: " + (post.comments[0][:300] if post.comments else "")
        )[:900],
        niche=niche,
        subreddit=post.subreddit,
        post_url=post.url,
        post_ids=[post.post_id],
        author_ids=[post.author] if post.author and post.author != "/u/[deleted]" else [],
        upvotes=post.score,
        num_comments=post.num_comments,
        unique_authors=1 + sum(1 for c in post.comments if "me too" in c.lower() or "+1" in c),
        affected_signals={
            "me-too_comments": sum(
                1 for c in post.comments if "me too" in c.lower() or "same" in c.lower()
            )
        },
        current_solutions_mentioned=sols,
        solution_approaches_inferred=["one-click automation of top workaround"]
        if wtp != "none"
        else [],
        emotion="angry" if "hate" in text.lower() or "rant" in text.lower() else "frustrated",
        willingness_to_pay_signal=wtp,  # type: ignore[arg-type]
        relevance_score=round(_relevance_score(text, niche), 3),
        signal_strength=round(_signal_strength(text, wtp), 3),
        evidence_urls=[post.url] if post.url else [],
        run_id=run_id,
        voice_of_customer=extract_voice_phrases(post.title, post.body, post.comments[:3]),
        switching_friction=extract_switching_friction(text),
        evidence_dates={post.url: collected} if collected and post.url else {},
    )


async def _llm_extract_batch(posts: list[RawPost], niche: str) -> list[dict]:
    sys = (
        "Extract at most one concrete startup pain from each Reddit post. Do not invent claims. "
        "Skip any post that is not about the niche stated on the first line: mark it "
        '{"source_index":N,"skip":true} and omit it from pains entirely rather than '
        "stretching it into one. "
        'Return JSON {"pains": [{"source_index":0,"title":"","description":"",'
        '"emotion":"","willingness_to_pay_signal":"","current_solutions_mentioned":[],'
        '"solution_approaches_inferred":[],"switching_friction":[]}]}. '
        "willingness_to_pay_signal must be grounded in the post text: explicit only for a "
        "stated price or payment, implicit only for a concrete paid workaround or quantified "
        "cost, otherwise none. "
        "Preserve the POST index in source_index."
    )
    bundle = "\n\n".join(
        f"POST {i}: [{p.subreddit}] {p.title}\n{p.body[:500]}\nComments: {' | '.join(p.comments[:3])}"
        for i, p in enumerate(posts[:6])
    )
    try:
        data = await llm.chat_json(sys, f"Niche={niche}\n{bundle}", model=settings.OPENAI_MODEL)
        if isinstance(data, dict) and isinstance(data.get("pains"), list):
            return data["pains"]
    except Exception as e:  # noqa: BLE001 - external LLM failures must use local extraction
        log.warning("llm_extract_failed", error=str(e))
    return []


def _matches_excluded_term(text: str, excluded_terms: list[str]) -> bool:
    normalized = text.lower()
    return any(term.lower() in normalized for term in excluded_terms if term.strip())


VOICE_QUOTE_RE = re.compile(r'"([^"]{8,140})"')
VOICE_FIRST_PERSON_RE = re.compile(
    r"\b(i|we)\s+(hate|waste|spend|struggle|manually|still|can't|cannot|wish|pay|lose|lost|"
    r"miss|forget|dread|avoid|tried|use|rely)\b[^.!?\n]{0,120}",
    re.IGNORECASE,
)
FRICTION_RE = re.compile(
    r"\b(switch(?:ed|ing)?|stuck with|locked?-?in|migrat\w+|can't leave|cannot leave|"
    r"vendor|renewal|learning curve|data export|onboarding)\b",
    re.IGNORECASE,
)


def _sentences(text: str) -> list[str]:
    return [part.strip() for part in re.split(r"(?<=[.!?\n])\s+", text or "") if part.strip()]


def extract_voice_phrases(
    title: str, body: str, comments: list[str] | tuple[str, ...] = (), limit: int = 5
) -> list[str]:
    """Customer language in their own words: quoted spans plus first-person pain lines."""
    phrases: list[str] = []
    corpus = " ".join([title or "", body or "", *list(comments)[:3]])
    for quote in VOICE_QUOTE_RE.finditer(corpus):
        phrase = " ".join(quote.group(1).split())
        if phrase not in phrases:
            phrases.append(phrase)
    for sentence in _sentences(corpus):
        if len(phrases) >= limit:
            break
        if len(sentence) > 160:
            continue
        match = VOICE_FIRST_PERSON_RE.search(sentence)
        if match and sentence not in phrases:
            phrases.append(" ".join(sentence.split()))
    return phrases[:limit]


def extract_switching_friction(text: str, limit: int = 5) -> list[str]:
    """Sentences that name switching costs, lock-in, or migration pain."""
    friction: list[str] = []
    for sentence in _sentences(text):
        if len(friction) >= limit:
            break
        if len(sentence) > 220:
            continue
        if FRICTION_RE.search(sentence) and sentence not in friction:
            friction.append(" ".join(sentence.split()))
    return friction


def evidence_date(value: object) -> str | None:
    """Normalize a provider date (ISO string, epoch, or date prefix) to ISO, else None."""
    if isinstance(value, datetime):
        moment = value if value.tzinfo else value.replace(tzinfo=UTC)
        return moment.isoformat()
    if isinstance(value, (int, float)) and value > 0:
        try:
            return datetime.fromtimestamp(float(value), tz=UTC).isoformat()
        except (OSError, OverflowError, ValueError):
            return None
    if isinstance(value, str) and value.strip():
        text = value.strip()
        if re.fullmatch(r"\d{9,12}", text):
            return evidence_date(int(text))
        try:
            parsed = datetime.fromisoformat(text[:10] if len(text) == 10 else text)
        except ValueError:
            return None
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed.isoformat()
    return None


async def normalize_posts(
    posts: list[RawPost], niche: str, run_id: str, excluded_terms: list[str] | None = None
) -> list[PainCandidate]:
    """Hybrid: LLM batch where key exists, else deterministic local (keeps pipeline offline-capable)."""
    excluded = excluded_terms or []
    relevance_niche = "" if settings.REDDIT_SOURCE.lower() == "demo" else niche
    eligible_posts = [
        post
        for post in posts
        if _is_pain_post(post, relevance_niche)
        and not _matches_excluded_term(f"{post.title}\n{post.body}", excluded)
    ]
    if llm.llm_configured() and eligible_posts:
        sem = asyncio.Semaphore(4)

        async def one_chunk(chunk: list[RawPost]) -> list[PainCandidate]:
            async with sem:
                extracted = await _llm_extract_batch(chunk, niche)
                out = [_local_extract(post, niche, run_id) for post in chunk]
                skipped = {
                    e.get("source_index")
                    for e in extracted
                    if isinstance(e, dict) and e.get("skip") is True
                }
                for position, e in enumerate(extracted):
                    if not isinstance(e, dict):
                        continue
                    source_index = e.get("source_index", position)
                    if not isinstance(source_index, int) or not 0 <= source_index < len(out):
                        continue
                    base = out[source_index]
                    if isinstance(e, dict) and e.get("title"):
                        base.title = str(e["title"])[:220]
                        base.description = str(e.get("description", base.description))[:900]
                        if e.get("emotion") in ("frustrated", "angry", "resigned"):
                            base.emotion = e["emotion"]
                        if e.get("willingness_to_pay_signal") in ("none", "implicit", "explicit"):
                            base.willingness_to_pay_signal = e["willingness_to_pay_signal"]
                        base.current_solutions_mentioned = list(
                            e.get("current_solutions_mentioned", [])
                            or base.current_solutions_mentioned
                        )[:8]
                        base.solution_approaches_inferred = list(
                            e.get("solution_approaches_inferred", [])
                            or base.solution_approaches_inferred
                        )[:8]
                        if isinstance(e.get("switching_friction"), list):
                            base.switching_friction = [
                                str(item)[:220]
                                for item in e["switching_friction"]
                                if str(item).strip()
                            ][:5]
                return [
                    pain
                    for index, pain in enumerate(out)
                    if index not in skipped
                    and not _matches_excluded_term(f"{pain.title}\n{pain.description}", excluded)
                ]

        chunks = [eligible_posts[i : i + 6] for i in range(0, len(eligible_posts), 6)]
        results = await asyncio.gather(*[one_chunk(c) for c in chunks])
        return [p for r in results for p in r]
    return [
        _local_extract(post, niche, run_id)
        for post in eligible_posts
        if _is_pain_post(post, relevance_niche)
    ]
