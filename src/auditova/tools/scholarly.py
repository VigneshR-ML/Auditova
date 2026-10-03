from __future__ import annotations

import asyncio
import logging
import re
import xml.etree.ElementTree as ET
from collections.abc import Mapping, Sequence
from html import unescape
from html.parser import HTMLParser
from typing import Literal, TypedDict, cast
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import httpx

SourceName = Literal["openalex", "arxiv", "europe_pmc", "crossref"]


class ScholarlyResult(TypedDict):
    """JSON-friendly result shared by all scholarly search providers."""

    source: SourceName
    title: str
    url: str
    snippet: str
    abstract: str
    authors: list[str]
    published_date: str
    doi: str
    open_access_url: str


SOURCES: tuple[SourceName, ...] = ("openalex", "arxiv", "europe_pmc", "crossref")
MAX_QUERY_LENGTH = 500
MAX_RESULTS_PER_SOURCE = 50
MAX_RESPONSE_BYTES = 8 * 1024 * 1024
MAX_ABSTRACT_LENGTH = 5_000
MAX_AUTHORS = 100
REQUEST_TIMEOUT = httpx.Timeout(15.0, connect=5.0, read=15.0, write=10.0, pool=5.0)

_OPENALEX_URL = "https://api.openalex.org/works"
_ARXIV_URL = "https://export.arxiv.org/api/query"
_EUROPE_PMC_URL = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
_CROSSREF_URL = "https://api.crossref.org/works"
_DOI_RE = re.compile(r"^10\.\d{4,9}/\S+$", re.IGNORECASE)
_EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
_TRACKING_QUERY_KEYS = {"fbclid", "gclid", "mc_cid", "mc_eid"}
_ATOM = "{http://www.w3.org/2005/Atom}"
_ARXIV = "{http://arxiv.org/schemas/atom}"

log = logging.getLogger(__name__)


class _HTMLTextExtractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.parts: list[str] = []

    def handle_data(self, data: str) -> None:
        if text := " ".join(data.split()):
            self.parts.append(text)


def _clean_text(value: object, limit: int = MAX_ABSTRACT_LENGTH) -> str:
    if not isinstance(value, str):
        return ""
    return " ".join(unescape(value).split())[:limit]


def _clean_date(value: object) -> str:
    if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 9_999:
        return str(value)
    return _clean_text(value, 100)


def _html_to_text(value: object) -> str:
    if not isinstance(value, str) or not value:
        return ""
    parser = _HTMLTextExtractor()
    try:
        parser.feed(value)
        parser.close()
    except (ValueError, TypeError):
        return _clean_text(value)
    return _clean_text(" ".join(parser.parts))


def _clean_url(value: object) -> str:
    text = _clean_text(value, 4_000)
    if not text:
        return ""
    try:
        parsed = urlsplit(text)
    except ValueError:
        return ""
    return text if parsed.scheme.lower() in {"http", "https"} and parsed.hostname else ""


def _normalize_doi(value: object) -> str:
    doi = _clean_text(value, 1_000).lower()
    for prefix in ("https://doi.org/", "http://doi.org/", "http://dx.doi.org/", "doi:"):
        if doi.startswith(prefix):
            doi = doi[len(prefix) :]
            break
    doi = doi.strip().rstrip(".,;)")
    return doi if _DOI_RE.match(doi) else ""


def _authors(values: object) -> list[str]:
    if not isinstance(values, Sequence) or isinstance(values, (str, bytes)):
        return []
    output: list[str] = []
    seen: set[str] = set()
    for value in values:
        name = _clean_text(value, 300)
        key = name.casefold()
        if name and key not in seen:
            output.append(name)
            seen.add(key)
        if len(output) >= MAX_AUTHORS:
            break
    return output


def _result(
    source: SourceName,
    title: object,
    url: object,
    abstract: object = "",
    authors: object = (),
    published_date: object = "",
    doi: object = "",
    open_access_url: object = "",
) -> ScholarlyResult | None:
    clean_title = _clean_text(title, 1_000)
    clean_url = _clean_url(url)
    if not clean_title or not clean_url:
        return None
    clean_abstract = _clean_text(abstract)
    return ScholarlyResult(
        source=source,
        title=clean_title,
        url=clean_url,
        snippet=clean_abstract[:800],
        abstract=clean_abstract,
        authors=_authors(authors),
        published_date=_clean_date(published_date),
        doi=_normalize_doi(doi),
        open_access_url=_clean_url(open_access_url),
    )


def _validate_request(
    query: str, max_results: int, user_agent: str, contact_email: str
) -> tuple[str, dict[str, str]]:
    if not isinstance(query, str) or not query.strip():
        raise ValueError("query must be a non-empty string")
    query = query.strip()
    if len(query) > MAX_QUERY_LENGTH:
        raise ValueError(f"query must not exceed {MAX_QUERY_LENGTH} characters")
    if isinstance(max_results, bool) or not isinstance(max_results, int):
        raise TypeError("max_results_per_source must be an integer")
    if not 1 <= max_results <= MAX_RESULTS_PER_SOURCE:
        raise ValueError(f"max_results_per_source must be between 1 and {MAX_RESULTS_PER_SOURCE}")
    if not isinstance(user_agent, str) or not user_agent.strip() or len(user_agent) > 256:
        raise ValueError("user_agent must be a non-empty string of at most 256 characters")
    if (
        not isinstance(contact_email, str)
        or len(contact_email) > 254
        or not _EMAIL_RE.match(contact_email)
    ):
        raise ValueError("contact_email must be a valid email address")
    return query, {
        "User-Agent": user_agent.strip(),
        "From": contact_email,
        "Accept": "application/json, application/atom+xml;q=0.9, application/xml;q=0.8",
    }


def _response_json(response: httpx.Response) -> Mapping[str, object]:
    response.raise_for_status()
    if len(response.content) > MAX_RESPONSE_BYTES:
        raise ValueError("scholarly provider response exceeded the size limit")
    data = response.json()
    if not isinstance(data, Mapping):
        raise TypeError("scholarly provider returned a non-object JSON response")
    return cast(Mapping[str, object], data)


def _response_xml(response: httpx.Response) -> ET.Element:
    response.raise_for_status()
    if len(response.content) > MAX_RESPONSE_BYTES:
        raise ValueError("scholarly provider response exceeded the size limit")
    return ET.fromstring(response.content)


def _openalex_abstract(value: object) -> str:
    if not isinstance(value, Mapping):
        return ""
    positioned: dict[int, str] = {}
    for word, positions in value.items():
        if not isinstance(word, str) or not isinstance(positions, list):
            continue
        for position in positions:
            if isinstance(position, int) and 0 <= position <= 100_000:
                positioned.setdefault(position, word)
    return _clean_text(" ".join(positioned[index] for index in sorted(positioned)))


def _parse_openalex(data: Mapping[str, object], limit: int) -> list[ScholarlyResult]:
    raw_results = data.get("results")
    if not isinstance(raw_results, list):
        return []
    output: list[ScholarlyResult] = []
    for item in raw_results:
        if not isinstance(item, Mapping):
            continue
        authors: list[str] = []
        for authorship in (
            item.get("authorships", []) if isinstance(item.get("authorships"), list) else []
        ):
            if not isinstance(authorship, Mapping):
                continue
            author = authorship.get("author")
            if isinstance(author, Mapping):
                authors.append(_clean_text(author.get("display_name"), 300))

        doi = _normalize_doi(item.get("doi"))
        if not doi and isinstance(item.get("ids"), Mapping):
            doi = _normalize_doi(item["ids"].get("doi"))  # type: ignore[union-attr]
        primary = item.get("primary_location")
        primary = primary if isinstance(primary, Mapping) else {}
        best_oa = item.get("best_oa_location")
        best_oa = best_oa if isinstance(best_oa, Mapping) else {}
        open_access = item.get("open_access")
        open_access = open_access if isinstance(open_access, Mapping) else {}
        oa_url = (
            best_oa.get("pdf_url") or best_oa.get("landing_page_url") or open_access.get("oa_url")
        )
        if not oa_url and open_access.get("is_oa") is True:
            oa_url = primary.get("pdf_url") or primary.get("landing_page_url")
        url = primary.get("landing_page_url") or (
            f"https://doi.org/{doi}" if doi else item.get("id")
        )
        parsed = _result(
            "openalex",
            item.get("title") or item.get("display_name"),
            url,
            _openalex_abstract(item.get("abstract_inverted_index")),
            authors,
            item.get("publication_date") or item.get("publication_year"),
            doi,
            oa_url,
        )
        if parsed:
            output.append(parsed)
        if len(output) >= limit:
            break
    return output


def _parse_arxiv(root: ET.Element, limit: int) -> list[ScholarlyResult]:
    output: list[ScholarlyResult] = []
    for entry in root.findall(f"{_ATOM}entry"):
        links: list[tuple[str, str, str]] = []
        for link in entry.findall(f"{_ATOM}link"):
            links.append(
                (
                    link.get("rel", ""),
                    link.get("type", ""),
                    _clean_url(link.get("href", "")),
                )
            )
        alternate = next((url for rel, _, url in links if rel == "alternate" and url), "")
        pdf = next(
            (
                url
                for _, content_type, url in links
                if url and (content_type == "application/pdf" or "/pdf/" in url)
            ),
            "",
        )
        authors = [
            author.findtext(f"{_ATOM}name") or "" for author in entry.findall(f"{_ATOM}author")
        ]
        parsed = _result(
            "arxiv",
            entry.findtext(f"{_ATOM}title"),
            alternate or entry.findtext(f"{_ATOM}id"),
            entry.findtext(f"{_ATOM}summary"),
            authors,
            entry.findtext(f"{_ATOM}published"),
            entry.findtext(f"{_ARXIV}doi"),
            pdf or alternate or entry.findtext(f"{_ATOM}id"),
        )
        if parsed:
            output.append(parsed)
        if len(output) >= limit:
            break
    return output


def _europe_pmc_authors(item: Mapping[str, object]) -> list[str]:
    author_list = item.get("authorList")
    author_list = author_list if isinstance(author_list, Mapping) else {}
    raw_authors = author_list.get("author")
    output: list[str] = []
    if isinstance(raw_authors, list):
        for author in raw_authors:
            if isinstance(author, Mapping):
                name = author.get("fullName") or " ".join(
                    filter(
                        None,
                        (
                            _clean_text(author.get("firstName"), 150),
                            _clean_text(author.get("lastName"), 150),
                        ),
                    )
                )
                output.append(_clean_text(name, 300))
    if not output and isinstance(item.get("authorString"), str):
        output = [part.strip() for part in str(item["authorString"]).split(",")]
    return _authors(output)


def _europe_pmc_oa_url(item: Mapping[str, object]) -> str:
    urls = item.get("fullTextUrlList")
    urls = urls if isinstance(urls, Mapping) else {}
    entries = urls.get("fullTextUrl")
    if isinstance(entries, Mapping):
        entries = [entries]
    if isinstance(entries, list):
        for entry in entries:
            if isinstance(entry, Mapping) and _clean_url(entry.get("url")):
                return _clean_url(entry.get("url"))
    pmcid = _clean_text(item.get("pmcid"), 100)
    if pmcid and str(item.get("isOpenAccess", "")).upper() == "Y":
        return f"https://europepmc.org/articles/{pmcid}"
    return ""


def _parse_europe_pmc(data: Mapping[str, object], limit: int) -> list[ScholarlyResult]:
    result_list = data.get("resultList")
    result_list = result_list if isinstance(result_list, Mapping) else {}
    raw_results = result_list.get("result")
    if not isinstance(raw_results, list):
        return []
    output: list[ScholarlyResult] = []
    for item in raw_results:
        if not isinstance(item, Mapping):
            continue
        article_source = _clean_text(item.get("source"), 50)
        article_id = _clean_text(item.get("id"), 200)
        doi = _normalize_doi(item.get("doi"))
        url = (
            f"https://europepmc.org/article/{article_source}/{article_id}"
            if article_source and article_id
            else (f"https://doi.org/{doi}" if doi else "")
        )
        journal_info = item.get("journalInfo")
        journal_info = journal_info if isinstance(journal_info, Mapping) else {}
        parsed = _result(
            "europe_pmc",
            item.get("title"),
            url,
            _html_to_text(item.get("abstractText")),
            _europe_pmc_authors(item),
            item.get("firstPublicationDate")
            or item.get("electronicPublicationDate")
            or journal_info.get("printPublicationDate")
            or item.get("pubYear"),
            doi,
            _europe_pmc_oa_url(item),
        )
        if parsed:
            output.append(parsed)
        if len(output) >= limit:
            break
    return output


def _crossref_date(item: Mapping[str, object]) -> str:
    for key in ("published-print", "published-online", "published", "issued", "created"):
        value = item.get(key)
        if not isinstance(value, Mapping):
            continue
        parts = value.get("date-parts")
        if isinstance(parts, list) and parts and isinstance(parts[0], list):
            clean_parts = [str(part) for part in parts[0][:3] if isinstance(part, int)]
            if clean_parts:
                return "-".join([clean_parts[0]] + [part.zfill(2) for part in clean_parts[1:]])
        if key == "created" and isinstance(value.get("date-time"), str):
            return _clean_text(value.get("date-time"), 100)
    return ""


def _crossref_authors(item: Mapping[str, object]) -> list[str]:
    raw_authors = item.get("author")
    if not isinstance(raw_authors, list):
        return []
    output: list[str] = []
    for author in raw_authors:
        if not isinstance(author, Mapping):
            continue
        name = author.get("name") or " ".join(
            filter(
                None,
                (
                    _clean_text(author.get("given"), 150),
                    _clean_text(author.get("family"), 150),
                ),
            )
        )
        output.append(_clean_text(name, 300))
    return _authors(output)


def _crossref_oa_url(item: Mapping[str, object]) -> str:
    links = item.get("link")
    if not isinstance(links, list):
        return ""
    for link in links:
        if isinstance(link, Mapping) and _clean_url(link.get("URL")):
            return _clean_url(link.get("URL"))
    return ""


def _parse_crossref(data: Mapping[str, object], limit: int) -> list[ScholarlyResult]:
    message = data.get("message")
    message = message if isinstance(message, Mapping) else {}
    raw_results = message.get("items")
    if not isinstance(raw_results, list):
        return []
    output: list[ScholarlyResult] = []
    for item in raw_results:
        if not isinstance(item, Mapping):
            continue
        title = item.get("title")
        if isinstance(title, list):
            title = next((part for part in title if isinstance(part, str) and part.strip()), "")
        doi = _normalize_doi(item.get("DOI"))
        parsed = _result(
            "crossref",
            title,
            item.get("URL") or (f"https://doi.org/{doi}" if doi else ""),
            _html_to_text(item.get("abstract")),
            _crossref_authors(item),
            _crossref_date(item),
            doi,
            _crossref_oa_url(item),
        )
        if parsed:
            output.append(parsed)
        if len(output) >= limit:
            break
    return output


async def search_openalex(
    query: str,
    max_results: int,
    user_agent: str,
    contact_email: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> list[ScholarlyResult]:
    query, headers = _validate_request(query, max_results, user_agent, contact_email)
    if client is None:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, follow_redirects=True) as owned:
            return await search_openalex(
                query, max_results, user_agent, contact_email, client=owned
            )
    response = await client.get(
        _OPENALEX_URL,
        params={"search": query, "per-page": max_results, "mailto": contact_email},
        headers=headers,
        timeout=REQUEST_TIMEOUT,
    )
    return _parse_openalex(_response_json(response), max_results)


async def search_arxiv(
    query: str,
    max_results: int,
    user_agent: str,
    contact_email: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> list[ScholarlyResult]:
    query, headers = _validate_request(query, max_results, user_agent, contact_email)
    if client is None:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, follow_redirects=True) as owned:
            return await search_arxiv(query, max_results, user_agent, contact_email, client=owned)
    response = await client.get(
        _ARXIV_URL,
        params={"search_query": f"all:{query}", "start": 0, "max_results": max_results},
        headers=headers,
        timeout=REQUEST_TIMEOUT,
    )
    return _parse_arxiv(_response_xml(response), max_results)


async def search_europe_pmc(
    query: str,
    max_results: int,
    user_agent: str,
    contact_email: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> list[ScholarlyResult]:
    query, headers = _validate_request(query, max_results, user_agent, contact_email)
    if client is None:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, follow_redirects=True) as owned:
            return await search_europe_pmc(
                query, max_results, user_agent, contact_email, client=owned
            )
    response = await client.get(
        _EUROPE_PMC_URL,
        params={
            "query": query,
            "format": "json",
            "pageSize": max_results,
            "resultType": "core",
            "email": contact_email,
        },
        headers=headers,
        timeout=REQUEST_TIMEOUT,
    )
    return _parse_europe_pmc(_response_json(response), max_results)


async def search_crossref(
    query: str,
    max_results: int,
    user_agent: str,
    contact_email: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> list[ScholarlyResult]:
    query, headers = _validate_request(query, max_results, user_agent, contact_email)
    if client is None:
        async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, follow_redirects=True) as owned:
            return await search_crossref(
                query, max_results, user_agent, contact_email, client=owned
            )
    response = await client.get(
        _CROSSREF_URL,
        params={"query": query, "rows": max_results, "mailto": contact_email},
        headers=headers,
        timeout=REQUEST_TIMEOUT,
    )
    return _parse_crossref(_response_json(response), max_results)


def _canonical_url(value: str) -> str:
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except ValueError:
        return ""
    if parsed.scheme.lower() not in {"http", "https"} or not parsed.hostname:
        return ""
    host = parsed.hostname.lower().removeprefix("www.")
    if (
        port
        and not (parsed.scheme.lower() == "http" and port == 80)
        and not (parsed.scheme.lower() == "https" and port == 443)
    ):
        host = f"{host}:{port}"
    path = re.sub(r"/{2,}", "/", parsed.path).rstrip("/") or "/"
    query = urlencode(
        sorted(
            (key, value)
            for key, value in parse_qsl(parsed.query, keep_blank_values=True)
            if not key.lower().startswith("utm_") and key.lower() not in _TRACKING_QUERY_KEYS
        )
    )
    return urlunsplit(("", host, path, query, ""))


def _title_key(value: str) -> str:
    return " ".join(re.findall(r"\w+", value.casefold(), flags=re.UNICODE))


def _is_duplicate(first: ScholarlyResult, second: ScholarlyResult) -> bool:
    if first["doi"] and first["doi"] == second["doi"]:
        return True
    first_urls = {_canonical_url(first[key]) for key in ("url", "open_access_url") if first[key]}
    second_urls = {_canonical_url(second[key]) for key in ("url", "open_access_url") if second[key]}
    if first_urls and second_urls and first_urls.intersection(second_urls):
        return True
    first_title = _title_key(first["title"])
    return bool(first_title and first_title == _title_key(second["title"]))


def _merge_result(target: ScholarlyResult, incoming: ScholarlyResult) -> None:
    for key in ("url", "published_date", "doi", "open_access_url"):
        if not target[key] and incoming[key]:
            target[key] = incoming[key]  # type: ignore[literal-required]
    if len(incoming["abstract"]) > len(target["abstract"]):
        target["abstract"] = incoming["abstract"]
        target["snippet"] = incoming["abstract"][:800]
    elif len(incoming["snippet"]) > len(target["snippet"]):
        target["snippet"] = incoming["snippet"]
    target["authors"] = _authors([*target["authors"], *incoming["authors"]])


def _deduplicate(results: Sequence[ScholarlyResult]) -> list[ScholarlyResult]:
    output: list[ScholarlyResult] = []
    for result in results:
        matches = [
            index for index, existing in enumerate(output) if _is_duplicate(existing, result)
        ]
        if not matches:
            output.append(result.copy())
            continue
        primary = matches[0]
        _merge_result(output[primary], result)
        for index in reversed(matches[1:]):
            _merge_result(output[primary], output[index])
            del output[index]
    return output


async def _search_source(
    source: SourceName,
    query: str,
    max_results: int,
    user_agent: str,
    contact_email: str,
    client: httpx.AsyncClient,
) -> list[ScholarlyResult]:
    try:
        if source == "openalex":
            return await search_openalex(
                query, max_results, user_agent, contact_email, client=client
            )
        if source == "arxiv":
            return await search_arxiv(query, max_results, user_agent, contact_email, client=client)
        if source == "europe_pmc":
            return await search_europe_pmc(
                query, max_results, user_agent, contact_email, client=client
            )
        return await search_crossref(query, max_results, user_agent, contact_email, client=client)
    except Exception as exc:  # noqa: BLE001 - isolate failures to the affected provider
        log.warning("Scholarly source %s failed: %s", source, exc)
        return []


async def search_scholarly(
    query: str,
    sources: Sequence[str],
    max_results_per_source: int,
    user_agent: str,
    contact_email: str,
) -> list[ScholarlyResult]:
    """Search selected free scholarly APIs concurrently and return normalized unique results."""
    query, _ = _validate_request(query, max_results_per_source, user_agent, contact_email)
    if isinstance(sources, (str, bytes)) or not isinstance(sources, Sequence) or not sources:
        raise ValueError("sources must be a non-empty sequence")
    if len(sources) > len(SOURCES):
        raise ValueError(f"at most {len(SOURCES)} scholarly sources may be requested")

    selected: list[SourceName] = []
    for source in sources:
        if source not in SOURCES:
            raise ValueError(f"unsupported scholarly source: {source!r}")
        typed_source = cast(SourceName, source)
        if typed_source not in selected:
            selected.append(typed_source)
    async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT, follow_redirects=True) as client:
        batches = await asyncio.gather(
            *(
                _search_source(
                    source,
                    query,
                    max_results_per_source,
                    user_agent,
                    contact_email,
                    client,
                )
                for source in selected
            )
        )
    return _deduplicate([result for batch in batches for result in batch])
