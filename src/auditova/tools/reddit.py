"""Reddit collection.

Primary path: the official Reddit Data API (paid usage beyond the free tier)
authenticated with OAuth client credentials. Fallbacks, in order:

- ``demo``: deterministic fixtures for local development only;
- ``rss``: public Reddit RSS, keyless but contract-gated and metadata-poor.

No third-party scraping providers are used.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import re
import tempfile
import time
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import quote_plus, urlparse

import httpx
from tenacity import retry, stop_after_attempt, wait_exponential

from ..config import settings
from ..logging_utils import get_logger
from ..models import RawPost

log = get_logger(__name__)

TOKEN_URL = "https://www.reddit.com/api/v1/access_token"
API_BASE = "https://oauth.reddit.com"
ATOM = "{http://www.w3.org/2005/Atom}"
_ALLOWED_SORT = {"relevance", "hot", "top", "new", "comments"}
_ALLOWED_TIME = {"hour", "day", "week", "month", "year", "all"}

_rss_lock = asyncio.Lock()
_last_rss_request = 0.0
_api_lock = asyncio.Lock()
_last_api_request = 0.0
_token_lock = asyncio.Lock()
_token: str | None = None
_token_expires_at = 0.0


def _rss_cache_path(keyword: str, limit: int, sort: str, time_filter: str) -> Path:
    cache_directory = Path(settings.REDDIT_CACHE_DIR).expanduser()
    if not cache_directory.is_absolute():
        raise ValueError("REDDIT_CACHE_DIR must be an absolute path.")
    cache_key = json.dumps(
        {"keyword": keyword, "limit": limit, "sort": sort, "timeFilter": time_filter},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    key = hashlib.sha256(cache_key.encode()).hexdigest()[:24]
    return cache_directory.resolve() / f"{key}.json"


def _rss_cache_enabled() -> bool:
    return (
        settings.REDDIT_CACHE_TTL_SECONDS > 0
        and settings.REDDIT_CACHE_MAX_ENTRIES > 0
        and settings.REDDIT_CACHE_MAX_BYTES > 0
    )


def _discard_rss_cache_file(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError as exc:
        log.warning("reddit_rss_cache_discard_failed", path=str(path), error=str(exc))


def _prune_rss_cache(cache_directory: Path) -> None:
    """Remove expired entries first, then oldest files until cache limits are met."""
    try:
        entries: list[tuple[float, int, Path]] = []
        now = time.time()
        for path in cache_directory.glob("*.json"):
            try:
                stat = path.stat()
            except FileNotFoundError:
                continue
            except OSError as exc:
                log.warning("reddit_rss_cache_stat_failed", path=str(path), error=str(exc))
                continue
            if now - stat.st_mtime > settings.REDDIT_CACHE_TTL_SECONDS:
                _discard_rss_cache_file(path)
                continue
            entries.append((stat.st_mtime, stat.st_size, path))
    except OSError as exc:
        log.warning("reddit_rss_cache_prune_failed", path=str(cache_directory), error=str(exc))
        return

    entries.sort(key=lambda entry: entry[0])
    total_bytes = sum(size for _, size, _ in entries)
    while entries and (
        len(entries) > settings.REDDIT_CACHE_MAX_ENTRIES
        or total_bytes > settings.REDDIT_CACHE_MAX_BYTES
    ):
        _, size, path = entries.pop(0)
        total_bytes -= size
        _discard_rss_cache_file(path)


def _load_rss_cache(path: Path) -> list[RawPost] | None:
    if not _rss_cache_enabled():
        return None
    try:
        stat = path.stat()
        if (
            time.time() - stat.st_mtime > settings.REDDIT_CACHE_TTL_SECONDS
            or stat.st_size > settings.REDDIT_CACHE_MAX_BYTES
        ):
            _discard_rss_cache_file(path)
            return None
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, list):
            raise TypeError("RSS cache payload must be a list.")
        return [RawPost.model_validate(item) for item in payload]
    except (FileNotFoundError, json.JSONDecodeError, OSError, TypeError, ValueError):
        _discard_rss_cache_file(path)
        return None


def _save_rss_cache(path: Path, posts: list[RawPost]) -> None:
    if not _rss_cache_enabled():
        return
    temporary: Path | None = None
    try:
        payload = json.dumps(
            [post.model_dump(mode="json") for post in posts],
            ensure_ascii=True,
            separators=(",", ":"),
        ).encode()
        if len(payload) > settings.REDDIT_CACHE_MAX_BYTES:
            log.warning("reddit_rss_cache_entry_too_large", path=str(path), size=len(payload))
            return
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        _prune_rss_cache(path.parent)
        with tempfile.NamedTemporaryFile(
            dir=path.parent, prefix=f".{path.stem}-", delete=False
        ) as file:
            temporary = Path(file.name)
            file.write(payload)
        temporary.replace(path)
        _prune_rss_cache(path.parent)
    except OSError as exc:
        log.warning("reddit_rss_cache_write_failed", path=str(path), error=str(exc))
    finally:
        if temporary:
            _discard_rss_cache_file(temporary)


class _TextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        text = " ".join(data.split())
        if text:
            self.parts.append(text)


def _html_to_text(value: str) -> str:
    parser = _TextExtractor()
    parser.feed(value)
    text = " ".join(parser.parts)
    return text.split(" submitted by ", 1)[0].strip()


def _parse_reddit_rss(payload: str, keyword: str, limit: int) -> list[RawPost]:
    root = ET.fromstring(payload)
    posts: list[RawPost] = []
    for entry in root.findall(f"{ATOM}entry"):
        reddit_id = (entry.findtext(f"{ATOM}id") or "").strip()
        if not reddit_id.startswith("t3_"):
            continue
        link = entry.find(f"{ATOM}link")
        url = (link.get("href", "") if link is not None else "").strip()
        path_parts = [part for part in urlparse(url).path.split("/") if part]
        subreddit = path_parts[1] if len(path_parts) > 1 and path_parts[0] == "r" else ""
        author = entry.find(f"{ATOM}author")
        content = entry.findtext(f"{ATOM}content") or ""
        posts.append(
            RawPost(
                post_id=reddit_id.removeprefix("t3_"),
                title=(entry.findtext(f"{ATOM}title") or "").strip()[:500],
                body=_html_to_text(content)[:6000],
                subreddit=subreddit,
                author=(author.findtext(f"{ATOM}name") if author is not None else "") or "",
                url=url,
                created_utc=(entry.findtext(f"{ATOM}updated") or "").strip(),
                query=keyword,
            )
        )
        if len(posts) >= limit:
            break
    return posts


@retry(stop=stop_after_attempt(3), wait=wait_exponential(min=1, max=8), reraise=True)
async def _search_reddit_rss(
    keyword: str,
    limit: int,
    sort: str,
    time_filter: str,
) -> list[RawPost]:
    global _last_rss_request

    allowed_sort = sort if sort in _ALLOWED_SORT else "relevance"
    allowed_time = time_filter if time_filter in _ALLOWED_TIME else "year"
    safe_limit = max(1, min(limit, 100))
    cache_path = (
        _rss_cache_path(keyword, safe_limit, allowed_sort, allowed_time)
        if _rss_cache_enabled()
        else None
    )
    if cache_path:
        _prune_rss_cache(cache_path.parent)
        cached = _load_rss_cache(cache_path)
        if cached is not None:
            log.info("reddit_rss_cache_hit", keyword=keyword, posts=len(cached))
            return cached

    path = f"/search.rss?q={quote_plus(keyword)}&sort={allowed_sort}&t={allowed_time}&limit={safe_limit}"
    async with _rss_lock:
        elapsed = time.monotonic() - _last_rss_request
        delay = max(0.0, settings.REDDIT_REQUEST_DELAY_SECONDS - elapsed)
        if delay:
            await asyncio.sleep(delay)
        async with httpx.AsyncClient(
            follow_redirects=True,
            timeout=30,
            headers={
                "User-Agent": settings.REDDIT_USER_AGENT,
                "Accept": "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
            },
        ) as client:
            response: httpx.Response | None = None
            for host in ("https://www.reddit.com", "https://old.reddit.com"):
                response = await client.get(f"{host}{path}")
                _last_rss_request = time.monotonic()
                if response.is_success and "/login/" not in str(response.url):
                    break
                await asyncio.sleep(settings.REDDIT_REQUEST_DELAY_SECONDS)
            if response is None:
                return []
            response.raise_for_status()
    posts = _parse_reddit_rss(response.text, keyword, safe_limit)
    if cache_path:
        _save_rss_cache(cache_path, posts)
    return posts


def reddit_api_configured() -> bool:
    return bool(settings.REDDIT_CLIENT_ID.strip() and settings.REDDIT_CLIENT_SECRET.strip())


async def _fetch_reddit_token(client: httpx.AsyncClient) -> tuple[str, float]:
    """OAuth token for the official Reddit API.

    Script-type apps (username + password configured) use the password grant;
    otherwise the application-only grant is used. Both count toward the
    Reddit Data API paid usage tier.
    """
    client_id = settings.REDDIT_CLIENT_ID.strip()
    client_secret = settings.REDDIT_CLIENT_SECRET.strip()
    username = settings.REDDIT_USERNAME.strip()
    password = settings.REDDIT_PASSWORD
    if username and password:
        grant: dict[str, str] = {
            "grant_type": "password",
            "username": username,
            "password": password,
        }
    else:
        grant = {"grant_type": "client_credentials"}
    response = await client.post(
        TOKEN_URL,
        data=grant,
        auth=(client_id, client_secret),
        headers={"User-Agent": settings.REDDIT_USER_AGENT},
        timeout=15,
    )
    response.raise_for_status()
    payload = response.json()
    token = payload.get("access_token", "") if isinstance(payload, dict) else ""
    if not token:
        raise ValueError("Reddit OAuth did not return an access token.")
    try:
        expires_in = int(payload.get("expires_in", 3600))
    except (TypeError, ValueError):
        expires_in = 3600
    return token, time.time() + max(expires_in - 60, 60)


async def _reddit_token(client: httpx.AsyncClient, force_refresh: bool = False) -> str:
    global _token, _token_expires_at
    async with _token_lock:
        if not force_refresh and _token and time.time() < _token_expires_at:
            return _token
        token, expires_at = await _fetch_reddit_token(client)
        _token, _token_expires_at = token, expires_at
        return token


def _parse_listing(payload: Any, keyword: str, limit: int) -> list[RawPost]:
    posts: list[RawPost] = []
    children = payload.get("data", {}).get("children", []) if isinstance(payload, dict) else []
    for child in children:
        data = child.get("data", {}) if isinstance(child, dict) else {}
        if not isinstance(data, dict) or data.get("kind") == "t5":
            continue
        post_id = str(data.get("id") or "")
        if not post_id:
            continue
        permalink = str(data.get("permalink") or "")
        url = f"https://www.reddit.com{permalink}" if permalink else str(data.get("url") or "")
        try:
            score = int(data.get("score") or 0)
        except (TypeError, ValueError):
            score = 0
        try:
            num_comments = int(data.get("num_comments") or 0)
        except (TypeError, ValueError):
            num_comments = 0
        try:
            upvote_ratio = float(data.get("upvote_ratio") or 0.0)
        except (TypeError, ValueError):
            upvote_ratio = 0.0
        created = data.get("created_utc")
        posts.append(
            RawPost(
                post_id=post_id[:128],
                title=str(data.get("title") or "")[:500],
                body=str(data.get("selftext") or "")[:6000],
                subreddit=str(data.get("subreddit") or ""),
                author=str(data.get("author") or ""),
                url=url,
                score=score,
                num_comments=num_comments,
                upvote_ratio=upvote_ratio,
                created_utc=str(created) if created is not None else "",
                query=keyword,
            )
        )
        if len(posts) >= limit:
            break
    return posts


def _parse_comment_bodies(payload: Any, limit: int = 20) -> list[str]:
    bodies: list[str] = []
    try:
        listing = payload[1]["data"]["children"]
    except (IndexError, KeyError, TypeError):
        return bodies
    if not isinstance(listing, list):
        return bodies
    for child in listing:
        data = child.get("data", {}) if isinstance(child, dict) else {}
        if not isinstance(data, dict):
            continue
        body = str(data.get("body") or "").strip()
        if body and body != "[deleted]":
            bodies.append(body[:2000])
        if len(bodies) >= limit:
            break
    return bodies


@retry(stop=stop_after_attempt(3), wait=wait_exponential(min=1, max=8), reraise=True)
async def _search_reddit_official(
    keyword: str,
    limit: int,
    sort: str,
    time_filter: str,
    include_comments: bool,
    client: httpx.AsyncClient | None = None,
) -> list[RawPost]:
    """Search via the official Reddit Data API (paid usage)."""
    if not reddit_api_configured():
        raise ValueError("Reddit API credentials are not configured.")
    allowed_sort = sort if sort in _ALLOWED_SORT else "relevance"
    allowed_time = time_filter if time_filter in _ALLOWED_TIME else "year"
    if client is None:
        async with httpx.AsyncClient(timeout=30, follow_redirects=True) as owned:
            return await _search_reddit_official(
                keyword, limit, sort, time_filter, include_comments, client=owned
            )

    async def _get(url: str, params: dict[str, Any]) -> httpx.Response:
        global _last_api_request
        async with _api_lock:
            elapsed = time.monotonic() - _last_api_request
            delay = max(0.0, settings.REDDIT_REQUEST_DELAY_SECONDS - elapsed)
            if delay:
                await asyncio.sleep(delay)
            token = await _reddit_token(client)
            response = await client.get(
                url,
                params=params,
                headers={
                    "Authorization": f"bearer {token}",
                    "User-Agent": settings.REDDIT_USER_AGENT,
                },
                timeout=30,
            )
            _last_api_request = time.monotonic()
        if response.status_code == 401:
            token = await _reddit_token(client, force_refresh=True)
            async with _api_lock:
                response = await client.get(
                    url,
                    params=params,
                    headers={
                        "Authorization": f"bearer {token}",
                        "User-Agent": settings.REDDIT_USER_AGENT,
                    },
                    timeout=30,
                )
                _last_api_request = time.monotonic()
        response.raise_for_status()
        return response

    listing = await _get(
        f"{API_BASE}/search",
        {
            "q": keyword,
            "sort": allowed_sort,
            "t": allowed_time,
            "limit": min(limit, 100),
            "type": "link",
            "restrict_sr": "false",
            "raw_json": "1",
        },
    )
    posts = _parse_listing(listing.json(), keyword, limit)
    if include_comments:
        for post in posts[:10]:
            try:
                comments_response = await _get(
                    f"{API_BASE}/comments/{post.post_id}",
                    {"limit": "20", "depth": "1", "sort": "top", "raw_json": "1"},
                )
                post.comments = _parse_comment_bodies(comments_response.json())
            except Exception as exc:  # noqa: BLE001 - one post's comments never fail the run
                log.warning("reddit_comments_failed", post_id=post.post_id, error=str(exc))
    return posts


async def search_reddit(
    keyword: str,
    limit: int = 25,
    sort: str = "relevance",
    time_filter: str = "year",
    include_comments: bool = True,
) -> list[RawPost]:
    """Search Reddit via the configured source mode."""
    source = settings.REDDIT_SOURCE.lower()
    if settings.ENVIRONMENT == "production":
        if source not in {"auto", "official"}:
            raise ValueError("Production Reddit research requires the official API source.")
        if not reddit_api_configured():
            raise ValueError("Reddit API credentials are not configured.")
        # Production must never fall back to RSS or deterministic fixtures.
        return await _search_reddit_official(keyword, limit, sort, time_filter, include_comments)
    if source == "demo":
        return _demo_posts(keyword, limit)
    if source not in {"auto", "official", "rss"}:
        raise ValueError("REDDIT_SOURCE must be one of: auto, official, rss, demo")

    if source in {"auto", "official"} and reddit_api_configured():
        try:
            return await _search_reddit_official(
                keyword, limit, sort, time_filter, include_comments
            )
        except Exception as exc:  # noqa: BLE001 - auto mode falls back to public RSS
            log.warning("reddit_api_failed", keyword=keyword, error=str(exc))
            if source == "official":
                return []
    elif source == "official":
        log.error("reddit_api_missing_credentials", keyword=keyword)
        return []

    try:
        posts = await _search_reddit_rss(keyword, limit, sort, time_filter)
        log.info("reddit_rss_search_done", keyword=keyword, posts=len(posts))
        return posts
    except (httpx.HTTPError, ET.ParseError) as exc:
        log.warning("reddit_rss_failed", keyword=keyword, error=str(exc))
        return []


def reddit_source_mode() -> str:
    source = settings.REDDIT_SOURCE.lower()
    if source == "demo":
        return "demo"
    if source in {"auto", "official"} and reddit_api_configured():
        return "live"
    return "keyless"


def _demo_posts(keyword: str, limit: int) -> list[RawPost]:
    fixtures = [
        (
            "Manual reconciliation consumes every Friday",
            "Copying transactions between tools takes six hours each week. Would pay to stop doing this.",
            342,
            89,
        ),
        (
            "Missing client approvals cause expensive rework",
            "We miss approvals and redo completed work because nobody knows which message is final.",
            264,
            73,
        ),
        (
            "Manual reporting takes longer than the actual work",
            "Building the same client report manually every month is frustrating and error prone.",
            231,
            58,
        ),
        (
            "Subscription costs keep growing with no clear owner",
            "We pay for overlapping tools and still cannot see who uses what.",
            198,
            47,
        ),
        (
            "Painful onboarding takes new team members weeks",
            "Our process lives in people's heads and stale documents. Onboarding is painful.",
            176,
            52,
        ),
        (
            "Customers abandon setup before reaching value",
            "Configuration is too complex and support repeats the same walkthrough every day.",
            165,
            61,
        ),
        (
            "Data exports break whenever a vendor changes fields",
            "The spreadsheet workaround fails without warning and creates cleanup work.",
            149,
            39,
        ),
        (
            "Invoices are chased manually every month",
            "Following up on late payments is awkward and takes hours. I would pay for a better workflow.",
            138,
            44,
        ),
        (
            "Important requests get buried in shared inboxes",
            "There is no reliable owner or deadline, so customer requests are forgotten.",
            127,
            36,
        ),
        (
            "Forecasts are obsolete before meetings start",
            "Inventory and sales numbers arrive too late to make purchasing decisions.",
            116,
            32,
        ),
        (
            "Permissions are impossible to audit",
            "Former contractors retain access and nobody can quickly review every system.",
            104,
            28,
        ),
        (
            "Broken mobile workflows require returning to a laptop",
            "Field staff write notes twice because core actions do not work on mobile.",
            93,
            25,
        ),
    ]
    slug = re.sub(r"[^a-z0-9]+", "-", keyword.lower()).strip("-")[:48]
    return [
        RawPost(
            post_id=f"demo-{slug}-{index}",
            title=title,
            body=body,
            subreddit="SaaS",
            author=f"demo-user-{index}",
            url=f"https://reddit.com/mock/{slug}/{index}",
            score=score,
            num_comments=comments,
            query=keyword,
            comments=[body, "Same problem here", "We built a workaround for this"],
        )
        for index, (title, body, score, comments) in enumerate(fixtures[:limit])
    ]
