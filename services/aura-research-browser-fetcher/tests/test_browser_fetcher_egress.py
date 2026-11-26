"""Offline service tests for browser fetcher egress, limits and socket blocking.

No real browser and no network: Playwright is replaced by in-memory fakes and
DNS resolution by a deterministic resolver.
"""

from __future__ import annotations

import asyncio
import ipaddress
import re
import sys
import types
import zlib
from typing import Any
from uuid import uuid4

import httpx
import pytest

sys.path.insert(0, "services/aura-research-browser-fetcher/src")

from aura_research_browser_fetcher import fetcher as fetcher_module  # noqa: E402
from aura_research_browser_fetcher import policy  # noqa: E402
from aura_research_browser_fetcher.fetcher import (  # noqa: E402
    BrowserFetcher,
    _FetchState,
    _PinnedNetworkBackend,
    _ResponseLimit,
    _stream_bounded_body,
)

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


# --- Playwright fakes -------------------------------------------------------


class FakePage:
    def __init__(self, events: list[str], goto: Any) -> None:
        self._events = events
        self._goto = goto
        self.routes: list[tuple[str, Any]] = []
        self.url = "https://example.com/"

    async def route(self, pattern: str, handler: Any) -> None:
        self.routes.append((pattern, handler))

    async def goto(self, url: str, **_kwargs: Any) -> Any:
        self._events.append("goto")
        return await self._goto(url)


class FakeContext:
    def __init__(self, events: list[str], page: FakePage) -> None:
        self._events = events
        self._page = page
        self.web_socket_routes: list[tuple[str, Any]] = []
        self.init_scripts: list[str] = []
        self.closed = False

    async def route_web_socket(self, pattern: str, handler: Any) -> None:
        self._events.append("route_web_socket")
        self.web_socket_routes.append((pattern, handler))

    async def add_init_script(self, script: str | None = None, path: Any = None) -> None:
        del path
        self._events.append("add_init_script")
        assert script is not None
        self.init_scripts.append(script)

    async def new_page(self) -> FakePage:
        self._events.append("new_page")
        return self._page

    async def close(self) -> None:
        self.closed = True


class LegacyContext(FakeContext):
    """A Playwright context from before ``route_web_socket`` existed."""

    def __getattribute__(self, name: str) -> Any:
        if name == "route_web_socket":
            raise AttributeError(name)
        return super().__getattribute__(name)


class FakeBrowser:
    def __init__(self, context: FakeContext) -> None:
        self._context = context
        self.context_options: dict[str, Any] = {}
        self.closed = False

    async def new_context(self, **kwargs: Any) -> FakeContext:
        self.context_options = kwargs
        return self._context

    async def close(self) -> None:
        self.closed = True


class FakeChromium:
    def __init__(self, browser: FakeBrowser) -> None:
        self._browser = browser
        self.launch_options: dict[str, Any] = {}

    async def launch(self, **kwargs: Any) -> FakeBrowser:
        self.launch_options = kwargs
        return self._browser


class FakePlaywright:
    def __init__(self, chromium: FakeChromium) -> None:
        self.chromium = chromium

    async def __aenter__(self) -> FakePlaywright:
        return self

    async def __aexit__(self, *_exc: object) -> None:
        return None


class FakePlaywrightTimeoutError(Exception):
    pass


class Harness:
    def __init__(self, *, goto: Any, legacy: bool = False) -> None:
        self.events: list[str] = []
        self.page = FakePage(self.events, goto)
        context_type = LegacyContext if legacy else FakeContext
        self.context = context_type(self.events, self.page)
        self.browser = FakeBrowser(self.context)
        self.chromium = FakeChromium(self.browser)


def _install_fake_playwright(monkeypatch: pytest.MonkeyPatch, harness: Harness) -> None:
    package = types.ModuleType("playwright")
    async_api = types.ModuleType("playwright.async_api")
    async_api.async_playwright = lambda: FakePlaywright(harness.chromium)  # type: ignore[attr-defined]
    async_api.TimeoutError = FakePlaywrightTimeoutError  # type: ignore[attr-defined]
    package.async_api = async_api  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "playwright", package)
    monkeypatch.setitem(sys.modules, "playwright.async_api", async_api)


async def _no_response(_url: str) -> None:
    return None


# --- BUGS-4: WebSocket and WebRTC are blocked -------------------------------


@pytest.mark.asyncio
async def test_launch_disables_non_proxied_webrtc_and_keeps_sandbox(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    harness = Harness(goto=_no_response)
    _install_fake_playwright(monkeypatch, harness)

    result = await BrowserFetcher().fetch(uuid4(), "https://example.com/")

    assert result.outcome == "provider_unavailable"
    assert result.error_class == "no_response"
    options = harness.chromium.launch_options
    assert options["headless"] is True
    assert options["chromium_sandbox"] is True
    assert "--force-webrtc-ip-handling-policy=disable_non_proxied_udp" in options["args"]
    assert "--webrtc-ip-handling-policy=disable_non_proxied_udp" in options["args"]
    # Chromium's own sockets go to a blackhole proxy, loopback included.
    assert "--proxy-server=http://127.0.0.1:9" in options["args"]
    assert "--proxy-bypass-list=<-loopback>" in options["args"]
    assert harness.browser.closed and harness.context.closed


@pytest.mark.asyncio
async def test_websockets_and_webrtc_are_blocked_before_any_page_script(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    harness = Harness(goto=_no_response)
    _install_fake_playwright(monkeypatch, harness)

    await BrowserFetcher().fetch(uuid4(), "https://example.com/")

    assert [pattern for pattern, _ in harness.context.web_socket_routes] == ["**/*"]
    assert len(harness.context.init_scripts) == 1
    script = harness.context.init_scripts[0]
    removed = re.search(r"for \(const name of \[(.*?)\]\)", script, re.DOTALL)
    assert removed is not None
    names = set(re.findall(r'"([A-Za-z]+)"', removed.group(1)))
    # Workers run without init scripts, so the WebSocket mock would not apply.
    for constructor in (
        "Worker",
        "SharedWorker",
        "RTCPeerConnection",
        "webkitRTCPeerConnection",
        "RTCDataChannel",
    ):
        assert constructor in names
    # Hardening is applied to the context before the page exists or navigates.
    assert harness.events.index("route_web_socket") < harness.events.index("new_page")
    assert harness.events.index("add_init_script") < harness.events.index("new_page")
    assert harness.events.index("new_page") < harness.events.index("goto")


@pytest.mark.asyncio
async def test_websocket_handler_closes_socket_without_connecting_to_server(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    harness = Harness(goto=_no_response)
    _install_fake_playwright(monkeypatch, harness)
    await BrowserFetcher().fetch(uuid4(), "https://example.com/")
    _pattern, handler = harness.context.web_socket_routes[0]

    class FakeWebSocketRoute:
        url = "ws://10.0.0.7/internal"

        def __init__(self) -> None:
            self.closed_with: tuple[int | None, str | None] | None = None
            self.connected = False

        def connect_to_server(self) -> None:
            self.connected = True

        async def close(self, *, code: int | None = None, reason: str | None = None) -> None:
            self.closed_with = (code, reason)

    web_socket = FakeWebSocketRoute()
    await handler(web_socket)

    assert web_socket.connected is False
    assert web_socket.closed_with == (1008, "websocket_blocked")


@pytest.mark.asyncio
async def test_fetch_fails_closed_when_runtime_cannot_route_websockets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    navigations: list[str] = []

    async def record_goto(url: str) -> None:
        navigations.append(url)

    harness = Harness(goto=record_goto, legacy=True)
    _install_fake_playwright(monkeypatch, harness)

    result = await BrowserFetcher().fetch(uuid4(), "https://example.com/")

    assert result.outcome == "provider_unavailable"
    assert result.error_class == "browser_error"
    assert navigations == []
    assert harness.context.closed and harness.browser.closed


# --- TEST-9: destination, redirect, size and time limits --------------------


@pytest.mark.asyncio
async def test_top_level_non_https_and_private_targets_never_launch_browser(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    harness = Harness(goto=_no_response)
    _install_fake_playwright(monkeypatch, harness)
    fetcher = BrowserFetcher()

    for url, reason in (
        ("http://example.com/", "scheme_or_port"),
        ("ftp://example.com/", "scheme_or_port"),
        ("https://example.com:8443/", "scheme_or_port"),
        ("https://169.254.169.254/latest/meta-data/", "non_public_address"),
        ("https://internal.example/", "non_public_address"),
    ):
        result = await fetcher.fetch(uuid4(), url)
        assert result.outcome == "destination_blocked"
        assert result.error_class == reason
    assert harness.chromium.launch_options == {}


@pytest.mark.asyncio
async def test_fetch_deadline_maps_to_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    async def slow_goto(_url: str) -> None:
        await asyncio.sleep(5)

    harness = Harness(goto=slow_goto)
    _install_fake_playwright(monkeypatch, harness)

    result = await BrowserFetcher().fetch(uuid4(), "https://example.com/", {"deadlineMs": 50})

    assert result.outcome == "timeout"
    assert result.error_class == "timeout"


class FakeRequest:
    def __init__(
        self,
        url: str,
        *,
        resource_type: str = "document",
        method: str = "GET",
        redirected_from: FakeRequest | None = None,
    ) -> None:
        self.url = url
        self.resource_type = resource_type
        self.method = method
        self.redirected_from = redirected_from
        self.headers = {"accept": "text/html"}


class FakeRoute:
    def __init__(self, request: FakeRequest) -> None:
        self.request = request
        self.aborted = False
        self.fulfilled: dict[str, Any] | None = None

    async def abort(self) -> None:
        self.aborted = True

    async def fulfill(self, **kwargs: Any) -> None:
        self.fulfilled = kwargs


class StreamingTransport(httpx.AsyncBaseTransport):
    """Like ``httpx.MockTransport`` but leaves the body unread, as on the wire.

    ``MockTransport`` materializes responses, which ``aiter_raw`` refuses.
    """

    def __init__(self, handler: Any) -> None:
        self._handler = handler

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        response = self._handler(request)
        body = response.content

        class Body(httpx.AsyncByteStream):
            async def __aiter__(self) -> Any:
                yield body

        return httpx.Response(
            response.status_code,
            headers=response.headers,
            stream=Body(),
            request=request,
        )


def _mock_egress(monkeypatch: pytest.MonkeyPatch, handler: Any) -> list[str]:
    pinned: list[str] = []

    def transport(address: str) -> StreamingTransport:
        pinned.append(address)
        return StreamingTransport(handler)

    monkeypatch.setattr(fetcher_module, "_PinnedAsyncHTTPTransport", transport)
    return pinned


@pytest.mark.asyncio
async def test_route_rejects_redirect_to_private_or_metadata_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def must_not_connect(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("blocked destination reached the network")

    _mock_egress(monkeypatch, must_not_connect)
    origin = FakeRequest("https://example.com/")
    for target in (
        "https://169.254.169.254/latest/meta-data/",
        "https://rebind.example/",
        "http://example.com/",
        "file:///etc/passwd",
    ):
        route = FakeRoute(FakeRequest(target, redirected_from=origin))
        await BrowserFetcher()._route_request(route)
        assert route.aborted is True
        assert route.fulfilled is None


@pytest.mark.asyncio
async def test_route_blocks_websocket_and_media_resource_types(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def must_not_connect(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("blocked resource reached the network")

    _mock_egress(monkeypatch, must_not_connect)
    for resource_type in ("websocket", "image", "font", "media"):
        route = FakeRoute(FakeRequest("https://example.com/x", resource_type=resource_type))
        await BrowserFetcher()._route_request(route)
        assert route.aborted is True


@pytest.mark.asyncio
async def test_route_redirect_chain_over_limit_is_blocked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def must_not_connect(_request: httpx.Request) -> httpx.Response:
        raise AssertionError("over-limit redirect reached the network")

    _mock_egress(monkeypatch, must_not_connect)
    request = FakeRequest("https://example.com/0")
    for index in range(1, 4):
        request = FakeRequest(f"https://example.com/{index}", redirected_from=request)
    state = _FetchState()
    route = FakeRoute(request)

    await BrowserFetcher()._route_request(route, max_redirects=2, state=state)

    assert route.aborted is True
    assert state.redirect_blocked is True


@pytest.mark.asyncio
async def test_route_fulfils_public_request_through_pinned_validated_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "example.com"
        return httpx.Response(200, headers={"content-type": "text/html"}, content=b"<html>ok")

    pinned = _mock_egress(monkeypatch, handler)
    route = FakeRoute(FakeRequest("https://example.com/page"))

    await BrowserFetcher()._route_request(route)

    assert pinned == [PUBLIC_ADDRESS]
    assert route.aborted is False
    assert route.fulfilled is not None
    assert route.fulfilled["status"] == 200
    assert route.fulfilled["body"] == b"<html>ok"


@pytest.mark.asyncio
async def test_route_response_over_byte_limit_is_rejected(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, headers={"content-type": "text/html"}, content=b"x" * 2048)

    _mock_egress(monkeypatch, handler)
    state = _FetchState()
    route = FakeRoute(FakeRequest("https://example.com/large"))

    await BrowserFetcher()._route_request(route, max_bytes=1024, state=state)

    assert route.aborted is True
    assert route.fulfilled is None
    assert state.limit_rejected is True
    assert state.limit_error == "wire_bytes"


class FakeStreamResponse:
    def __init__(self, chunks: list[bytes], encoding: str = "") -> None:
        self._chunks = chunks
        self.headers = {"content-encoding": encoding} if encoding else {}

    async def aiter_raw(self) -> Any:
        for chunk in self._chunks:
            yield chunk


@pytest.mark.asyncio
async def test_bounded_body_rejects_compression_bomb_and_unknown_encoding() -> None:
    compressor = zlib.compressobj(9, zlib.DEFLATED, 16 + zlib.MAX_WBITS)
    bomb = compressor.compress(b"\x00" * 1_000_000) + compressor.flush()
    assert len(bomb) < 4096

    with pytest.raises(_ResponseLimit, match="decompressed_bytes"):
        await _stream_bounded_body(FakeStreamResponse([bomb], "gzip"), 64 * 1024)
    with pytest.raises(_ResponseLimit, match="wire_bytes"):
        await _stream_bounded_body(FakeStreamResponse([b"a" * 600, b"b" * 600]), 1024)
    with pytest.raises(ValueError, match="unsupported_content_encoding"):
        await _stream_bounded_body(FakeStreamResponse([b"x"], "br"), 1024)

    body, wire, decoded = await _stream_bounded_body(FakeStreamResponse([b"ok"]), 1024)
    assert (body, wire, decoded) == (b"ok", 2, 2)


@pytest.mark.asyncio
async def test_pinned_backend_connects_only_to_validated_address() -> None:
    """A later DNS answer (rebinding) cannot change the connected address."""

    calls: list[tuple[str, int]] = []

    class RecordingBackend:
        async def connect_tcp(self, host: str, port: int, **_kwargs: Any) -> str:
            calls.append((host, port))
            return "stream"

    backend = _PinnedNetworkBackend(PUBLIC_ADDRESS)
    backend._backend = RecordingBackend()

    await backend.connect_tcp("rebind.example", 443)

    assert calls == [(PUBLIC_ADDRESS, 443)]
