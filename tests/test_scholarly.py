from __future__ import annotations

from collections.abc import Callable

import httpx
import pytest

from auditova.tools import scholarly

USER_AGENT = "auditova-tests/1.0"
CONTACT_EMAIL = "research@example.org"


def _install_mock_client(
    monkeypatch: pytest.MonkeyPatch,
    handler: Callable[[httpx.Request], httpx.Response],
) -> None:
    real_client = httpx.AsyncClient
    transport = httpx.MockTransport(handler)

    def client_factory(*args: object, **kwargs: object) -> httpx.AsyncClient:
        kwargs["transport"] = transport
        return real_client(*args, **kwargs)

    monkeypatch.setattr(scholarly.httpx, "AsyncClient", client_factory)


@pytest.mark.asyncio
async def test_search_scholarly_parses_all_sources_and_deduplicates_doi(monkeypatch):
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.host == "api.openalex.org":
            return httpx.Response(
                200,
                json={
                    "results": [
                        {"display_name": "missing title URL is still skipped"},
                        {
                            "title": "A shared clinical paper",
                            "doi": "https://doi.org/10.1234/SHARED",
                            "publication_date": "2024-02-03",
                            "authorships": [
                                {"author": {"display_name": "Ada Author"}},
                                {"author": None},
                            ],
                            "abstract_inverted_index": {
                                "useful": [1],
                                "A": [0],
                                "abstract": [2],
                            },
                            "primary_location": {
                                "landing_page_url": "https://journal.example/shared"
                            },
                            "best_oa_location": {
                                "pdf_url": "https://repository.example/shared.pdf"
                            },
                        },
                    ]
                },
            )
        if request.url.host == "export.arxiv.org":
            return httpx.Response(
                200,
                text="""<?xml version="1.0" encoding="UTF-8"?>
                <feed xmlns="http://www.w3.org/2005/Atom"
                      xmlns:arxiv="http://arxiv.org/schemas/atom">
                  <entry>
                    <id>https://arxiv.org/abs/2401.00001v1</id>
                    <title>  An arXiv\n paper  </title>
                    <summary>Preprint abstract.</summary>
                    <published>2024-01-02T00:00:00Z</published>
                    <author><name>Aria Researcher</name></author>
                    <arxiv:doi>10.5555/arxiv-paper</arxiv:doi>
                    <link rel="alternate" href="https://arxiv.org/abs/2401.00001v1" />
                    <link title="pdf" type="application/pdf"
                          href="https://arxiv.org/pdf/2401.00001v1" />
                  </entry>
                </feed>""",
                headers={"content-type": "application/atom+xml"},
            )
        if request.url.host == "www.ebi.ac.uk":
            return httpx.Response(
                200,
                json={
                    "resultList": {
                        "result": [
                            {
                                "source": "MED",
                                "id": "12345",
                                "title": "A Europe PMC paper",
                                "abstractText": "<p>PMC <b>abstract</b>.</p>",
                                "firstPublicationDate": "2023-05-06",
                                "doi": "10.7777/pmc-paper",
                                "isOpenAccess": "Y",
                                "pmcid": "PMC12345",
                                "authorList": {
                                    "author": [{"firstName": "Emil", "lastName": "Example"}]
                                },
                                "fullTextUrlList": {
                                    "fullTextUrl": [
                                        {"url": "https://europepmc.org/articles/PMC12345"}
                                    ]
                                },
                            }
                        ]
                    }
                },
            )
        if request.url.host == "api.crossref.org":
            return httpx.Response(
                200,
                json={
                    "message": {
                        "items": [
                            {
                                "title": ["Crossref copy of the shared paper"],
                                "DOI": "10.1234/shared",
                                "URL": "https://doi.org/10.1234/shared",
                                "abstract": "<jats:p>A longer shared abstract from Crossref.</jats:p>",
                                "author": [{"given": "Cara", "family": "Crossref"}],
                                "published-online": {"date-parts": [[2024, 2, 4]]},
                                "link": [{"URL": "https://publisher.example/shared-full-text"}],
                            },
                            {
                                "title": ["A Crossref-only paper"],
                                "DOI": "10.8888/crossref-paper",
                                "URL": "https://doi.org/10.8888/crossref-paper",
                                "author": [{"name": "Chris Contributor"}],
                                "issued": {"date-parts": [[2022]]},
                            },
                        ]
                    }
                },
            )
        raise AssertionError(f"unexpected request: {request.url}")

    _install_mock_client(monkeypatch, handler)
    results = await scholarly.search_scholarly(
        "chronic pain",
        sources=["openalex", "arxiv", "europe_pmc", "crossref"],
        max_results_per_source=5,
        user_agent=USER_AGENT,
        contact_email=CONTACT_EMAIL,
    )

    assert len(results) == 4
    assert {result["source"] for result in results} == {
        "openalex",
        "arxiv",
        "europe_pmc",
        "crossref",
    }
    assert all(
        set(result) == set(scholarly.ScholarlyResult.__required_keys__) for result in results
    )

    shared = next(result for result in results if result["doi"] == "10.1234/shared")
    assert shared["source"] == "openalex"
    assert shared["authors"] == ["Ada Author", "Cara Crossref"]
    assert shared["abstract"] == "A longer shared abstract from Crossref."
    assert shared["open_access_url"] == "https://repository.example/shared.pdf"

    arxiv = next(result for result in results if result["source"] == "arxiv")
    assert arxiv["title"] == "An arXiv paper"
    assert arxiv["open_access_url"] == "https://arxiv.org/pdf/2401.00001v1"

    europe_pmc = next(result for result in results if result["source"] == "europe_pmc")
    assert europe_pmc["abstract"] == "PMC abstract ."
    assert europe_pmc["authors"] == ["Emil Example"]

    crossref = next(result for result in results if result["source"] == "crossref")
    assert crossref["published_date"] == "2022"

    assert len(requests) == 4
    assert all(request.headers["user-agent"] == USER_AGENT for request in requests)
    assert all(request.headers["from"] == CONTACT_EMAIL for request in requests)
    assert (
        next(request for request in requests if request.url.host == "api.openalex.org").url.params[
            "per-page"
        ]
        == "5"
    )
    assert (
        next(request for request in requests if request.url.host == "export.arxiv.org").url.params[
            "max_results"
        ]
        == "5"
    )


def _paper(
    title: str,
    *,
    doi: str = "",
    url: str = "",
    source: scholarly.SourceName = "openalex",
) -> scholarly.ScholarlyResult:
    return scholarly.ScholarlyResult(
        source=source,
        title=title,
        url=url,
        snippet="",
        abstract="",
        authors=[],
        published_date="",
        doi=doi,
        open_access_url="",
    )


def test_deduplicate_uses_doi_canonical_url_and_normalized_title():
    results = scholarly._deduplicate(
        [
            _paper("First", doi="10.1000/one", url="https://one.example/a"),
            _paper("Different", doi="10.1000/one", url="https://two.example/b"),
            _paper("URL first", url="https://www.example.org/paper/?utm_source=test"),
            _paper("URL second", url="http://example.org/paper"),
            _paper("Same: punctuation title!"),
            _paper("same punctuation title"),
        ]
    )

    assert len(results) == 3
    assert [result["title"] for result in results] == [
        "First",
        "URL first",
        "Same: punctuation title!",
    ]


@pytest.mark.asyncio
async def test_search_scholarly_returns_other_sources_when_one_fails(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "api.openalex.org":
            return httpx.Response(503, text="temporarily unavailable")
        if request.url.host == "api.crossref.org":
            return httpx.Response(
                200,
                json={
                    "message": {
                        "items": [
                            {
                                "title": ["Surviving result"],
                                "DOI": "10.9999/survivor",
                                "URL": "https://doi.org/10.9999/survivor",
                            }
                        ]
                    }
                },
            )
        raise AssertionError(f"unexpected request: {request.url}")

    _install_mock_client(monkeypatch, handler)
    results = await scholarly.search_scholarly(
        "resilience",
        ["openalex", "crossref"],
        2,
        USER_AGENT,
        CONTACT_EMAIL,
    )

    assert [result["title"] for result in results] == ["Surviving result"]


@pytest.mark.asyncio
async def test_search_scholarly_treats_malformed_payload_as_source_failure(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "export.arxiv.org":
            return httpx.Response(200, content=b"<not-closed")
        if request.url.host == "www.ebi.ac.uk":
            return httpx.Response(
                200,
                json={
                    "resultList": {
                        "result": [
                            {
                                "source": "MED",
                                "id": "9",
                                "title": "Valid companion result",
                            }
                        ]
                    }
                },
            )
        raise AssertionError(f"unexpected request: {request.url}")

    _install_mock_client(monkeypatch, handler)
    results = await scholarly.search_scholarly(
        "malformed response",
        ["arxiv", "europe_pmc"],
        3,
        USER_AGENT,
        CONTACT_EMAIL,
    )

    assert [result["title"] for result in results] == ["Valid companion result"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("query", "sources", "limit", "user_agent", "email", "error"),
    [
        ("", ["openalex"], 1, USER_AGENT, CONTACT_EMAIL, ValueError),
        (
            "x" * (scholarly.MAX_QUERY_LENGTH + 1),
            ["openalex"],
            1,
            USER_AGENT,
            CONTACT_EMAIL,
            ValueError,
        ),
        ("valid", [], 1, USER_AGENT, CONTACT_EMAIL, ValueError),
        ("valid", ["unknown"], 1, USER_AGENT, CONTACT_EMAIL, ValueError),
        ("valid", ["openalex"], 0, USER_AGENT, CONTACT_EMAIL, ValueError),
        (
            "valid",
            ["openalex"],
            scholarly.MAX_RESULTS_PER_SOURCE + 1,
            USER_AGENT,
            CONTACT_EMAIL,
            ValueError,
        ),
        ("valid", ["openalex"], 1, "", CONTACT_EMAIL, ValueError),
        ("valid", ["openalex"], 1, USER_AGENT, "not-an-email", ValueError),
    ],
)
async def test_search_scholarly_rejects_unbounded_or_invalid_inputs(
    query, sources, limit, user_agent, email, error
):
    with pytest.raises(error):
        await scholarly.search_scholarly(query, sources, limit, user_agent, email)


@pytest.mark.asyncio
async def test_adapter_never_returns_more_than_requested(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.params["rows"] == "2"
        return httpx.Response(
            200,
            json={
                "message": {
                    "items": [
                        {
                            "title": [f"Paper {index}"],
                            "URL": f"https://example.org/{index}",
                        }
                        for index in range(5)
                    ]
                }
            },
        )

    _install_mock_client(monkeypatch, handler)
    results = await scholarly.search_scholarly(
        "bounded", ["crossref"], 2, USER_AGENT, CONTACT_EMAIL
    )

    assert [result["title"] for result in results] == ["Paper 0", "Paper 1"]
