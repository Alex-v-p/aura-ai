"""Offline service tests for static fetcher redirects, destinations and limits.

DNS is replaced by a deterministic resolver and HTTP by ``httpx.MockTransport``;
nothing touches the network.
"""

from __future__ import annotations

import asyncio
import gzip
import ipaddress
import sys
from collections.abc import AsyncIterator, Callable
from typing import Any
from uuid import uuid4

import httpx
import pytest

sys.path.insert(0, "services/aura-research-static-fetcher/src")

from aura_research_static_fetcher import policy  # noqa: E402
from aura_research_static_fetcher.fetcher import (  # noqa: E402
    StaticFetcher,
    _PinnedNetworkBackend,
)
from aura_research_static_fetcher.models import EvidenceResult  # noqa: E402

PUBLIC_ADDRESS = "93.184.216.34"
PRIVATE_HOSTS = {"rebind.example": "10.0.0.7", "internal.example": "127.0.0.1"}


def _resolver(host: str, *_args: Any, **_kwargs: Any) -> list[Any]:
    try:
        address = str(ipaddress.ip_address(host))
    except ValueError:
        address = PRIVATE_HOSTS.get(host, PUBLIC_ADDRESS)
    return [(2, 1, 6, "", (address, 443))]


@pytest.fixture(autouse=True)
def offline_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(policy.socket, "getaddrinfo", _resolver)


async def _fetch(
    handler: Callable[[httpx.Request], Any],
    url: str = "https://example.com/start",
    limits: dict[str, Any] | None = None,
) -> tuple[EvidenceResult, list[str]]:
    requested: list[str] = []

    async def recording(request: httpx.Request) -> httpx.Response:
        requested.append(str(request.url))
        response = handler(request)
        if asyncio.iscoroutine(response):
            response = await response
        return response

    async with httpx.AsyncClient(transport=httpx.MockTransport(recording)) as client:
        result = await StaticFetcher(client=client).fetch(uuid4(), url, limits)
    return result, requested


def _redirect_to(location: str) -> Callable[[httpx.Request], httpx.Response]:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/start":
            return httpx.Response(302, headers={"location": location})
        raise AssertionError(f"blocked destination reached the network: {request.url}")

    return handler


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("location", "reason"),
    [
        ("http://169.254.169.254/latest/meta-data/", "scheme"),
        ("https://169.254.169.254/latest/meta-data/", "non_public_address"),
        ("https://[::1]/", "non_public_address"),
        ("https://10.1.2.3/", "non_public_address"),
        ("https://internal.example/", "non_public_address"),
        ("https://example.com:8443/", "port"),
        ("ftp://example.com/", "scheme"),
        ("https://user:secret@example.com/", "userinfo"),
    ],
)
async def test_redirect_to_private_or_disallowed_destination_is_blocked(
    location: str, reason: str
) -> None:
    result, requested = await _fetch(_redirect_to(location))
    assert result.outcome == "destination_blocked"
    assert result.error_class == reason
    assert requested == ["https://example.com/start"]


@pytest.mark.asyncio
async def test_relative_redirect_is_revalidated_and_followed() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/start":
            return httpx.Response(301, headers={"location": "/final"})
        return httpx.Response(200, headers={"content-type": "text/plain"}, content=b"landed")

    result, requested = await _fetch(handler)
    assert result.outcome == "completed"
    assert result.redirects == 1
    assert str(result.final_url) == "https://example.com/final"
    assert requested == ["https://example.com/start", "https://example.com/final"]


@pytest.mark.asyncio
async def test_public_then_rebound_private_hostname_is_blocked_on_next_hop() -> None:
    """Every hop resolves again, so a host that rebinds to private is refused."""

    result, requested = await _fetch(_redirect_to("https://rebind.example/next"))
    assert result.outcome == "destination_blocked"
    assert result.error_class == "non_public_address"
    assert requested == ["https://example.com/start"]


@pytest.mark.asyncio
async def test_pinned_backend_ignores_connect_time_hostname() -> None:
    """Connect-time DNS cannot swap in a private address after validation."""

    calls: list[tuple[str, int]] = []

    class RecordingBackend:
        async def connect_tcp(self, host: str, port: int, **_kwargs: Any) -> str:
            calls.append((host, port))
            return "stream"

    backend = _PinnedNetworkBackend(PUBLIC_ADDRESS)
    backend._backend = RecordingBackend()
    await backend.connect_tcp("rebind.example", 443)
    assert calls == [(PUBLIC_ADDRESS, 443)]


@pytest.mark.asyncio
async def test_redirect_chain_over_limit_is_blocked() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        hop = int(request.url.path.rsplit("/", 1)[-1] or 0)
        return httpx.Response(302, headers={"location": f"/hop/{hop + 1}"})

    result, requested = await _fetch(handler, "https://example.com/hop/0", {"maxRedirects": 2})
    assert result.outcome == "redirect_blocked"
    assert result.error_class == "redirect_limit"
    assert result.redirects == 2
    assert len(requested) == 3


@pytest.mark.asyncio
async def test_redirect_without_location_is_blocked() -> None:
    result, _ = await _fetch(lambda _request: httpx.Response(302))
    assert result.outcome == "redirect_blocked"
    assert result.error_class == "missing_location"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "url",
    ["http://example.com/", "file:///etc/passwd", "https://127.0.0.1/", "https://example.com/#x"],
)
async def test_disallowed_initial_target_is_blocked_before_any_request(url: str) -> None:
    def must_not_connect(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("blocked destination reached the network")

    result, requested = await _fetch(must_not_connect, url)
    assert result.outcome == "destination_blocked"
    assert requested == []


@pytest.mark.asyncio
async def test_declared_content_length_over_limit_is_rejected() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/plain"}, content=b"x" * 4096)

    result, _ = await _fetch(handler, limits={"maxTransferredBytes": 1024})
    assert result.outcome == "limit_rejected"
    assert result.error_class == "response_bytes"


@pytest.mark.asyncio
async def test_streamed_body_without_content_length_over_limit_is_rejected() -> None:
    async def chunks() -> AsyncIterator[bytes]:
        for _ in range(8):
            yield b"y" * 512

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/plain"}, content=chunks())

    result, _ = await _fetch(
        handler, limits={"maxTransferredBytes": 8192, "maxDecompressedBytes": 1024}
    )
    assert result.outcome == "limit_rejected"
    assert result.error_class == "decompressed_bytes"


@pytest.mark.asyncio
async def test_extracted_text_is_truncated_to_utf8_limit() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200, headers={"content-type": "text/plain"}, content=("é" * 100).encode()
        )

    result, _ = await _fetch(handler, limits={"maxExtractedUtf8Bytes": 11})
    assert result.outcome == "completed"
    assert result.text == "é" * 5
    assert len((result.text or "").encode("utf-8")) <= 11


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("headers", "content", "error_class"),
    [
        ({"content-type": "application/octet-stream"}, b"bytes", "media_type"),
        ({"content-type": "image/png"}, b"\x89PNG", "media_type"),
        (
            {"content-type": "text/html", "content-encoding": "gzip"},
            gzip.compress(b"<html>"),
            "content_encoding",
        ),
        ({"content-type": "text/html"}, b"\x00\x01binary", "mime_mismatch"),
        ({"content-type": "text/plain"}, b"<!doctype html><p>x", "mime_mismatch"),
    ],
)
async def test_unsupported_media_and_encodings_are_rejected(
    headers: dict[str, str], content: bytes, error_class: str
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers=headers, content=content)

    result, _ = await _fetch(handler)
    assert result.outcome == "unsupported_media_type"
    assert result.error_class == error_class
    assert result.text is None


@pytest.mark.asyncio
async def test_deadline_maps_to_timeout() -> None:
    async def slow(_request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(5)
        return httpx.Response(200, headers={"content-type": "text/plain"}, content=b"late")

    result, _ = await _fetch(slow, limits={"deadlineMs": 50})
    assert result.outcome == "timeout"
    assert result.error_class == "timeout"


@pytest.mark.asyncio
async def test_transport_error_maps_to_provider_unavailable() -> None:
    def broken(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    result, _ = await _fetch(broken)
    assert result.outcome == "provider_unavailable"
    assert result.error_class == "http_error"
