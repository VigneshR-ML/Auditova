from __future__ import annotations

import os
import time

import httpx
import pytest

from auditova.config import settings
from auditova.models import RawPost
from auditova.tools import reddit


@pytest.fixture
def creds(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "test-id")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_SECRET", "test-secret")
    monkeypatch.setattr(settings, "REDDIT_USERNAME", "")
    monkeypatch.setattr(settings, "REDDIT_PASSWORD", "")
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "official")
    reddit._token = None
    reddit._token_expires_at = 0.0
    yield
    reddit._token = None
    reddit._token_expires_at = 0.0


def _listing():
    return {
        "data": {
            "children": [
                {
                    "data": {
                        "id": "abc123",
                        "title": "Invoices take all day",
                        "selftext": "Manual follow-up is painful.",
                        "subreddit": "freelance",
                        "author": "operator",
                        "permalink": "/r/freelance/comments/abc123/invoices_take_all_day/",
                        "score": 42,
                        "num_comments": 7,
                        "upvote_ratio": 0.91,
                        "created_utc": 1725000000.0,
                    }
                },
                {"data": {"kind": "t5", "id": "ignored"}},
                {"data": {"id": "", "title": "Missing id is skipped"}},
            ]
        }
    }


def _comments():
    return [
        {},
        {
            "data": {
                "children": [
                    {"data": {"body": "Same problem here"}},
                    {"data": {"body": "[deleted]"}},
                    {"data": {"body": "We built a workaround"}},
                ]
            }
        },
    ]


def _client(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


@pytest.mark.asyncio
async def test_official_search_parses_posts_and_comments(creds):
    seen: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/api/v1/access_token":
            return httpx.Response(200, json={"access_token": "tok-1", "expires_in": 3600})
        if request.url.path == "/search":
            assert request.headers["authorization"] == "bearer tok-1"
            return httpx.Response(200, json=_listing())
        if request.url.path.startswith("/comments/"):
            return httpx.Response(200, json=_comments())
        raise AssertionError(f"unexpected request: {request.url}")

    posts = await reddit._search_reddit_official(
        "freelance invoicing", 10, "relevance", "year", True, client=_client(handler)
    )
    assert len(posts) == 1
    post = posts[0]
    assert post.post_id == "abc123"
    assert post.subreddit == "freelance"
    assert post.url == "https://www.reddit.com/r/freelance/comments/abc123/invoices_take_all_day/"
    assert post.score == 42
    assert post.num_comments == 7
    assert post.upvote_ratio == pytest.approx(0.91)
    assert post.comments == ["Same problem here", "We built a workaround"]
    assert post.query == "freelance invoicing"


@pytest.mark.asyncio
async def test_official_token_uses_password_grant_for_script_apps(
    creds, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(settings, "REDDIT_USERNAME", "script-user")
    monkeypatch.setattr(settings, "REDDIT_PASSWORD", "script-pass")
    grants: list[str] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/access_token":
            grants.append(request.content.decode())
            return httpx.Response(200, json={"access_token": "tok-2", "expires_in": 3600})
        return httpx.Response(200, json={"data": {"children": []}})

    posts = await reddit._search_reddit_official(
        "q", 5, "relevance", "year", False, client=_client(handler)
    )
    assert posts == []
    assert any("grant_type=password" in body for body in grants)
    assert any("username=script-user" in body for body in grants)


@pytest.mark.asyncio
async def test_official_search_refreshes_token_on_401(creds):
    tokens = iter(["expired", "fresh"])

    async def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/api/v1/access_token":
            return httpx.Response(200, json={"access_token": next(tokens), "expires_in": 3600})
        if request.headers["authorization"] == "bearer expired":
            return httpx.Response(401, json={"message": "Unauthorized"})
        return httpx.Response(200, json=_listing())

    posts = await reddit._search_reddit_official(
        "q", 10, "top", "month", False, client=_client(handler)
    )
    assert [p.post_id for p in posts] == ["abc123"]
    assert reddit._token == "fresh"


@pytest.mark.asyncio
async def test_official_requires_credentials(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_SECRET", "")
    with pytest.raises(ValueError, match="credentials are not configured"):
        await reddit._search_reddit_official("q", 5, "relevance", "year", False)


@pytest.mark.asyncio
async def test_dispatcher_rejects_unknown_source(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "scraper")
    with pytest.raises(ValueError, match="REDDIT_SOURCE must be one of"):
        await reddit.search_reddit("q")


@pytest.mark.asyncio
async def test_dispatcher_official_without_credentials_returns_empty(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "official")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_SECRET", "")
    assert await reddit.search_reddit("q") == []


def test_source_mode_matrix(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "id")
    monkeypatch.setattr(settings, "REDDIT_CLIENT_SECRET", "secret")
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "demo")
    assert reddit.reddit_source_mode() == "demo"
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "auto")
    assert reddit.reddit_source_mode() == "live"
    monkeypatch.setattr(settings, "REDDIT_CLIENT_ID", "")
    assert reddit.reddit_source_mode() == "keyless"
    monkeypatch.setattr(settings, "REDDIT_SOURCE", "rss")
    assert reddit.reddit_source_mode() == "keyless"


def test_rss_cache_uses_absolute_configured_directory_and_prunes(
    monkeypatch: pytest.MonkeyPatch, tmp_path
) -> None:
    cache_directory = tmp_path / "reddit-cache"
    monkeypatch.setattr(settings, "REDDIT_CACHE_DIR", str(cache_directory))
    monkeypatch.setattr(settings, "REDDIT_CACHE_TTL_SECONDS", 60)
    monkeypatch.setattr(settings, "REDDIT_CACHE_MAX_ENTRIES", 1)
    monkeypatch.setattr(settings, "REDDIT_CACHE_MAX_BYTES", 10_000)
    first = reddit._rss_cache_path("first", 10, "relevance", "year")
    second = reddit._rss_cache_path("second", 10, "relevance", "year")

    assert first.is_absolute()
    assert first.parent == cache_directory.resolve()
    reddit._save_rss_cache(first, [RawPost(post_id="first", title="First")])
    os.utime(first, (0, 0))
    reddit._save_rss_cache(second, [RawPost(post_id="second", title="Second")])

    assert not first.exists()
    assert reddit._load_rss_cache(second)
    os.utime(second, (time.time() - 61, time.time() - 61))
    assert reddit._load_rss_cache(second) is None
    assert not second.exists()
