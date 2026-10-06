"""Governed collectors for the approved public-web research sources.

Each collector talks to one documented public JSON API over a GET request
validated by ``AdapterContext.request`` (allowlisted host, no redirects,
bounded response size). Parsers are pure functions so recorded payloads can be
unit-tested without network access.
"""

from __future__ import annotations

import html
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote

from ..logging_utils import get_logger
from .types import (
    AdapterContext,
    Attribution,
    Health,
    HealthStatus,
    RawItem,
    SourceCapability,
    SourceQuery,
)

log = get_logger(__name__)

WEB_SOURCES = ("hacker_news", "stack_exchange", "github", "sec_edgar", "cordis")
WEB_SOURCE_SET = frozenset(WEB_SOURCES)

_HTML_TAG_RE = re.compile(r"<[^>]+>")


def _strip_html(value: Any) -> str:
    if not isinstance(value, str) or not value:
        return ""
    text = _HTML_TAG_RE.sub(" ", value)
    return " ".join(html.unescape(text).split())


def _clean_title(value: Any) -> str:
    if not isinstance(value, str) or not value:
        return ""
    return " ".join(html.unescape(_HTML_TAG_RE.sub(" ", value)).split())


def _parse_iso(value: Any) -> datetime | None:
    if not isinstance(value, str) or len(value) < 10:
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed


def _parse_unix(value: Any) -> datetime | None:
    try:
        return datetime.fromtimestamp(int(value), tz=UTC)
    except (TypeError, ValueError, OSError):
        return None


def _parse_cordis_date(value: Any) -> datetime | None:
    if not isinstance(value, str) or len(value) < 10:
        return None
    return _parse_iso(value[:10])


def _bounded(value: Any, limit: int = 20_000) -> str:
    text = str(value or "")
    return text[:limit]


def _cordis_query(text: str) -> str:
    # CORDIS search rejects hyphenated terms with a 500; plain words are equivalent.
    return " ".join(text.replace("-", " ").split())


def _as_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, dict) else {}


def _parse_hacker_news(payload: Any, limit: int) -> list[RawItem]:
    hits = payload.get("hits") if isinstance(payload, dict) else None
    if not isinstance(hits, list):
        return []
    items: list[RawItem] = []
    for hit in hits:
        if not isinstance(hit, dict):
            continue
        object_id = str(hit.get("objectID") or "").strip()
        title = _clean_title(hit.get("title"))
        if not object_id or not title:
            continue
        link = str(hit.get("url") or "").strip()
        if not link.startswith(("http://", "https://")):
            link = f"https://news.ycombinator.com/item?id={object_id}"
        items.append(
            RawItem(
                source="hacker_news",
                external_id=object_id,
                title=title[:2_000],
                text=_bounded(hit.get("story_text"), 10_000),
                published_at=_parse_iso(hit.get("created_at")),
                attribution=Attribution(
                    source="hacker_news",
                    canonical_url=link,
                    author=str(hit.get("author") or "")[:1_000] or None,
                    required_notice="Hacker News submission; link attribution required.",
                ),
                metadata={
                    "points": int(hit.get("points") or 0),
                    "num_comments": int(hit.get("num_comments") or 0),
                },
            )
        )
        if len(items) >= limit:
            break
    return items


def _parse_stack_exchange(payload: Any, limit: int) -> list[RawItem]:
    questions = payload.get("items") if isinstance(payload, dict) else None
    if not isinstance(questions, list):
        return []
    items: list[RawItem] = []
    for question in questions:
        if not isinstance(question, dict):
            continue
        question_id = str(question.get("question_id") or "").strip()
        title = _clean_title(question.get("title"))
        link = str(question.get("link") or "").strip()
        if not question_id or not title or not link.startswith(("http://", "https://")):
            continue
        owner = _as_mapping(question.get("owner"))
        author = str(owner.get("display_name") or "")[:1_000] or None
        items.append(
            RawItem(
                source="stack_exchange",
                external_id=question_id,
                title=title[:2_000],
                text=_strip_html(question.get("body"))[:4_000],
                published_at=_parse_unix(question.get("creation_date")),
                attribution=Attribution(
                    source="stack_exchange",
                    canonical_url=link,
                    author=author,
                    license=str(question.get("content_license") or "") or None,
                    required_notice="Stack Overflow question; link attribution required.",
                ),
                metadata={
                    "score": int(question.get("score") or 0),
                    "view_count": int(question.get("view_count") or 0),
                    "answer_count": int(question.get("answer_count") or 0),
                    "is_answered": bool(question.get("is_answered")),
                },
            )
        )
        if len(items) >= limit:
            break
    return items


def _parse_github(payload: Any, limit: int) -> list[RawItem]:
    repositories = payload.get("items") if isinstance(payload, dict) else None
    if not isinstance(repositories, list):
        return []
    items: list[RawItem] = []
    for repository in repositories:
        if not isinstance(repository, dict):
            continue
        repo_id = repository.get("id")
        full_name = _clean_title(repository.get("full_name"))
        html_url = str(repository.get("html_url") or "").strip()
        if repo_id is None or not full_name or not html_url.startswith(("http://", "https://")):
            continue
        owner = _as_mapping(repository.get("owner"))
        items.append(
            RawItem(
                source="github",
                external_id=str(repo_id),
                title=full_name[:2_000],
                text=_bounded(repository.get("description"), 4_000),
                published_at=_parse_iso(repository.get("created_at")),
                attribution=Attribution(
                    source="github",
                    canonical_url=html_url,
                    author=str(owner.get("login") or "")[:1_000] or None,
                    required_notice="Repository metadata; link attribution required.",
                ),
                metadata={
                    "stargazers": int(repository.get("stargazers_count") or 0),
                    "language": str(repository.get("language") or ""),
                },
            )
        )
        if len(items) >= limit:
            break
    return items


def _parse_sec_edgar(payload: Any, limit: int) -> list[RawItem]:
    hits = payload.get("hits") if isinstance(payload, dict) else None
    hits = hits.get("hits") if isinstance(hits, dict) else None
    if not isinstance(hits, list):
        return []
    items: list[RawItem] = []
    for hit in hits:
        if not isinstance(hit, dict):
            continue
        record = _as_mapping(hit.get("_source"))
        document_id = str(hit.get("_id") or "")
        accession = str(record.get("adsh") or "")
        ciks_raw = record.get("ciks")
        ciks = ciks_raw if isinstance(ciks_raw, list) else []
        if not document_id or ":" not in document_id or not accession or not ciks:
            continue
        document_file = document_id.split(":", 1)[1]
        try:
            cik = int(str(ciks[0]))
        except (TypeError, ValueError):
            continue
        canonical_url = (
            f"https://www.sec.gov/Archives/edgar/data/{cik}/"
            f"{accession.replace('-', '')}/{quote(document_file)}"
        )
        display_names = record.get("display_names")
        company = str(display_names[0]) if isinstance(display_names, list) and display_names else ""
        form = str(record.get("form") or "filing")
        title = f"{form} — {company}".strip(" —") if company else form
        items.append(
            RawItem(
                source="sec_edgar",
                external_id=document_id[:1_000],
                title=title[:2_000],
                text=_bounded(record.get("file_description"), 2_000),
                published_at=_parse_cordis_date(record.get("file_date")),
                attribution=Attribution(
                    source="sec_edgar",
                    canonical_url=canonical_url,
                    author=company[:1_000] or None,
                    required_notice="SEC EDGAR public filing; source link required.",
                ),
                metadata={
                    "form": form,
                    "cik": cik,
                    "file_date": str(record.get("file_date") or ""),
                },
            )
        )
        if len(items) >= limit:
            break
    return items


def _cordis_body(hit: Mapping[str, Any]) -> tuple[Mapping[str, Any], str] | None:
    for key, value in hit.items():
        if key == "@attributes":
            continue
        if isinstance(value, dict):
            content_type = str(value.get("contenttype") or key)
            return value, content_type
    return None


def _cordis_url(content_type: str, body: Mapping[str, Any]) -> str | None:
    identifier = str(body.get("id") or body.get("rcn") or "").strip()
    if not identifier:
        return None
    if content_type == "project":
        return f"https://cordis.europa.eu/project/id/{identifier}"
    if content_type == "programme":
        return f"https://cordis.europa.eu/programme/id/{identifier}"
    if content_type == "article":
        return f"https://cordis.europa.eu/article/id/{identifier}"
    if content_type == "result":
        return f"https://cordis.europa.eu/project/id/{identifier.split('_')[0]}/reporting"
    return None


def _parse_cordis(payload: Any, limit: int) -> list[RawItem]:
    hits = payload.get("hits") if isinstance(payload, dict) else None
    raw_hits = hits.get("hit") if isinstance(hits, dict) else hits
    if isinstance(raw_hits, dict):
        raw_hits = [raw_hits]
    if not isinstance(raw_hits, list):
        return []
    items: list[RawItem] = []
    for hit in raw_hits:
        if not isinstance(hit, dict):
            continue
        found = _cordis_body(hit)
        if found is None:
            continue
        body, content_type = found
        canonical_url = _cordis_url(content_type, body)
        title = _clean_title(body.get("title"))
        if not canonical_url or not title:
            continue
        text = (
            _strip_html(body.get("teaser"))
            or _strip_html(body.get("objective"))
            or _strip_html(body.get("description"))
            or _strip_html(body.get("summary"))
        )
        attributes = _as_mapping(hit.get("@attributes"))
        identifier = str(body.get("id") or body.get("rcn") or "")
        items.append(
            RawItem(
                source="cordis",
                external_id=identifier[:1_000],
                title=title[:2_000],
                text=text[:4_000],
                published_at=(
                    _parse_cordis_date(body.get("lastUpdateDate"))
                    or _parse_cordis_date(body.get("sourceUpdateDate"))
                    or _parse_cordis_date(body.get("contentUpdateDate"))
                ),
                attribution=Attribution(
                    source="cordis",
                    canonical_url=canonical_url,
                    required_notice="CORDIS (European Commission); attribution required.",
                ),
                metadata={
                    "contenttype": content_type,
                    "acronym": str(body.get("acronym") or ""),
                    "search_score": str(attributes.get("score") or ""),
                },
            )
        )
        if len(items) >= limit:
            break
    return items


@dataclass(frozen=True)
class WebSourceSpec:
    url: str
    params: Callable[[SourceQuery, int], Mapping[str, str | int]]
    parse: Callable[[Any, int], list[RawItem]]
    headers: Mapping[str, str] = field(default_factory=dict)


_SPECS: dict[str, WebSourceSpec] = {
    "hacker_news": WebSourceSpec(
        url="https://hn.algolia.com/api/v1/search",
        params=lambda query, limit: {
            "query": query.text,
            "tags": "story",
            "hitsPerPage": limit,
        },
        parse=_parse_hacker_news,
    ),
    "stack_exchange": WebSourceSpec(
        url="https://api.stackexchange.com/2.3/search/advanced",
        params=lambda query, limit: {
            "order": "desc",
            "sort": "relevance",
            "q": query.text,
            "site": "stackoverflow",
            "pagesize": limit,
            "filter": "withbody",
        },
        parse=_parse_stack_exchange,
    ),
    "github": WebSourceSpec(
        url="https://api.github.com/search/repositories",
        params=lambda query, limit: {"q": query.text, "per_page": limit},
        headers={"Accept": "application/vnd.github+json"},
        parse=_parse_github,
    ),
    "sec_edgar": WebSourceSpec(
        url="https://efts.sec.gov/LATEST/search-index",
        params=lambda query, limit: {"q": query.text.replace('"', " ")},
        parse=_parse_sec_edgar,
    ),
    "cordis": WebSourceSpec(
        url="https://cordis.europa.eu/search/en",
        params=lambda query, limit: {"q": _cordis_query(query.text), "format": "json"},
        parse=_parse_cordis,
    ),
}


class WebSearchAdapter:
    """Governed GET-only collector for one approved public-web API."""

    def __init__(self, capability: SourceCapability):
        spec = _SPECS.get(capability.source)
        if spec is None:
            raise ValueError(f"unsupported web adapter: {capability.source}")
        expected_host = spec.url.split("/")[2]
        if capability.allowed_hosts and capability.allowed_hosts != (expected_host,):
            raise ValueError(f"web adapter host mismatch: {capability.source}")
        self.capability = capability
        self._spec = spec

    async def collect(self, query: SourceQuery, context: AdapterContext) -> Sequence[RawItem]:
        if len(query.text) > self.capability.max_query_length:
            raise ValueError(f"{self.capability.source} query exceeds its configured limit")
        limit = max(1, min(query.limit, self.capability.max_items))
        cached = await context.cache.get(self.capability.source, query)
        if cached is not None:
            return cached

        response = await context.request(
            self.capability,
            "GET",
            self._spec.url,
            params=self._spec.params(query, limit),
            headers=dict(self._spec.headers) or None,
        )
        response.raise_for_status()
        items = tuple(self._spec.parse(response.json(), limit))
        await context.cache.put(self.capability.source, query, items)
        log.info(
            "web_adapter_collected",
            source=self.capability.source,
            query_length=len(query.text),
            item_count=len(items),
        )
        return items

    async def health(self, context: AdapterContext) -> Health:
        del context
        return Health(
            source=self.capability.source,
            status=HealthStatus.HEALTHY,
            message="approved public-web collector",
        )
