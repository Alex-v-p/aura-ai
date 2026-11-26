"""S06 auth hardening: PKCE + browser-bound login state (BUGS-5) and a
sliding session refresh that can never resurrect a revoked session (BUGS-6)."""

from __future__ import annotations

import asyncio
import hashlib
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any, cast
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from aura_observatory import auth as auth_module
from aura_observatory.auth import (
    SESSION_IDLE_TIMEOUT,
    SESSION_REFRESH_INTERVAL,
    LoginState,
    MemoryLoginStateBackend,
    MemorySessionBackend,
    ObservatoryAuth,
    Principal,
    RedisLoginStateBackend,
    RedisSessionBackend,
    Session,
    pkce_challenge,
)
from aura_observatory.entrypoints.api.app import create_app
from aura_observatory.settings import Settings

_DISCOVERY = {
    "authorization_endpoint": "https://authentik.example.invalid/authorize",
    "token_endpoint": "https://authentik.example.invalid/token",
    "jwks_uri": "https://authentik.example.invalid/jwks",
}


def _settings(**overrides: object) -> Settings:
    values: dict[str, object] = {
        "oidc_issuer": "https://authentik.example.invalid/application/o/aura-observatory/",
        "oidc_audience": "aura-observatory",
        "oidc_client_id": "aura-observatory",
        "owner_subject": "owner-subject",
    }
    values.update(overrides)
    return Settings(**cast(Any, values))


def _auth(settings: Settings, sessions: Any = None, states: Any = None) -> ObservatoryAuth:
    auth = ObservatoryAuth(
        settings, sessions or MemorySessionBackend(), states or MemoryLoginStateBackend()
    )

    async def discovery() -> Mapping[str, object]:
        return _DISCOVERY

    auth._discovery = discovery  # type: ignore[method-assign]
    return auth


def _client(app: Any, settings: Settings) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=settings.public_origin,
        follow_redirects=False,
    )


class _CapturingLoginStates(MemoryLoginStateBackend):
    def __init__(self) -> None:
        super().__init__()
        self.stored: dict[str, LoginState] = {}

    async def put(self, state: str, value: LoginState, ttl_seconds: int) -> None:
        self.stored[state] = value
        await super().put(state, value, ttl_seconds)


# --- BUGS-5: PKCE -----------------------------------------------------------


def test_pkce_challenge_matches_rfc7636_appendix_b_vector() -> None:
    verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    assert pkce_challenge(verifier) == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"


@pytest.mark.asyncio
async def test_login_redirect_carries_s256_challenge_and_sets_binding_cookie() -> None:
    settings = _settings()
    states = _CapturingLoginStates()
    auth = _auth(settings, states=states)
    app = create_app(settings, auth=auth, testing=True)

    async with _client(app, settings) as client:
        response = await client.get("/api/v1/auth/login", params={"return_to": "/runs"})

    assert response.status_code == 307
    query = parse_qs(urlsplit(response.headers["location"]).query)
    assert query["code_challenge_method"] == ["S256"]
    [state] = query["state"]
    stored = states.stored[state]
    assert stored.code_verifier
    assert query["code_challenge"] == [pkce_challenge(stored.code_verifier)]
    # The verifier itself never leaves the server.
    assert stored.code_verifier not in response.headers["location"]

    [binding_cookie] = [
        value
        for value in response.headers.get_list("set-cookie")
        if value.startswith(f"{settings.login_binding_cookie_name}=")
    ]
    binding = binding_cookie.split(";", 1)[0].split("=", 1)[1]
    assert binding
    assert "HttpOnly" in binding_cookie
    assert "Path=/" in binding_cookie
    assert "samesite=lax" in binding_cookie.casefold()
    assert stored.browser_binding_hash == hashlib.sha256(binding.encode()).hexdigest()
    assert binding not in response.headers["location"]


@pytest.mark.asyncio
async def test_secure_login_binding_cookie_meets_host_prefix_rules() -> None:
    origin = "https://observatory.example.invalid"
    settings = _settings(
        secure_cookies=True,
        public_origin=origin,
        oidc_redirect_uri=f"{origin}/api/v1/auth/callback",
    )
    assert settings.login_binding_cookie_name == "__Host-observatory_login"
    assert _settings(secure_cookies=False).login_binding_cookie_name == "observatory_login"
    app = create_app(settings, auth=_auth(settings), testing=True)

    async with _client(app, settings) as client:
        login = await client.get("/api/v1/auth/login")
        bare = await client.get("/api/v1/auth/callback", params={"state": "unknown"})

    for response in (login, bare):
        [cookie] = [
            value
            for value in response.headers.get_list("set-cookie")
            if value.startswith("__Host-observatory_login=")
        ]
        assert "Secure" in cookie
        assert "Path=/" in cookie
        assert "domain=" not in cookie.casefold()


@pytest.mark.asyncio
async def test_bare_callback_without_state_keeps_a_pending_login_intact() -> None:
    settings = _settings()
    app = create_app(settings, auth=_auth(settings), testing=True)

    async with _client(app, settings) as client:
        response = await client.get("/api/v1/auth/callback")

    assert response.headers["location"] == "/?auth_recovery=state_missing"
    assert not any(
        value.startswith(f"{settings.login_binding_cookie_name}=")
        for value in response.headers.get_list("set-cookie")
    )


@pytest.mark.asyncio
async def test_code_exchange_fails_closed_without_a_verifier() -> None:
    auth = _auth(_settings())

    with pytest.raises(ValueError, match="PKCE"):
        await auth.authenticate_code("one-time-code", "nonce", "")


@pytest.mark.asyncio
async def test_token_request_sends_the_stored_code_verifier(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    settings = _settings()
    auth = _auth(settings)
    captured: list[dict[str, list[str]]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(parse_qs(request.content.decode()))
        return httpx.Response(400, json={"error": "invalid_grant"})

    real_client = httpx.AsyncClient

    def client_factory(**kwargs: Any) -> httpx.AsyncClient:
        return real_client(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(auth_module.httpx, "AsyncClient", client_factory)
    with pytest.raises(httpx.HTTPStatusError):
        await auth.authenticate_code("one-time-code", "nonce", "the-code-verifier")

    assert captured[0]["code_verifier"] == ["the-code-verifier"]
    assert captured[0]["code"] == ["one-time-code"]


# --- BUGS-5: browser binding -------------------------------------------------


async def _callback_with_binding(binding: str | None) -> tuple[httpx.Response, list[str]]:
    settings = _settings()
    states = _CapturingLoginStates()
    auth = _auth(settings, states=states)
    state, _nonce = await auth.begin_login("/runs", browser_binding="the-real-binding")
    calls: list[str] = []

    async def authenticate(
        code: str, _nonce: str, verifier: str
    ) -> tuple[dict[str, str], Mapping[str, object]]:
        # The callback hands the exchange exactly the verifier stored at login.
        assert verifier == states.stored[state].code_verifier
        calls.append(code)
        return {}, {
            "iss": settings.oidc_issuer,
            "sub": settings.owner_subject,
            "aud": [settings.oidc_audience],
        }

    auth.authenticate_code = authenticate  # type: ignore[method-assign]
    app = create_app(settings, auth=auth, testing=True)
    async with _client(app, settings) as client:
        if binding is not None:
            client.cookies.set(settings.login_binding_cookie_name, binding)
        response = await client.get(
            "/api/v1/auth/callback", params={"state": state, "code": "one-time-code"}
        )
    return response, calls


@pytest.mark.asyncio
async def test_callback_without_binding_cookie_is_rejected_before_code_exchange() -> None:
    response, calls = await _callback_with_binding(None)

    assert response.status_code == 303
    assert response.headers["location"] == "/?auth_recovery=state_invalid"
    assert calls == []


@pytest.mark.asyncio
async def test_callback_from_another_browser_is_rejected_before_code_exchange() -> None:
    response, calls = await _callback_with_binding("attacker-binding")

    assert response.headers["location"] == "/?auth_recovery=state_invalid"
    assert calls == []


@pytest.mark.asyncio
async def test_callback_from_the_initiating_browser_completes_with_its_verifier() -> None:
    response, calls = await _callback_with_binding("the-real-binding")

    assert response.status_code == 303
    assert response.headers["location"] == "/runs"
    assert calls == ["one-time-code"]


@pytest.mark.asyncio
async def test_legacy_login_state_without_pkce_or_binding_is_rejected() -> None:
    settings = _settings()
    states = MemoryLoginStateBackend()
    auth = _auth(settings, states=states)
    await states.put(
        "legacy-state", LoginState("nonce", "/", datetime.now(UTC) + timedelta(minutes=5)), 300
    )

    assert await auth.consume_login_state("legacy-state", "any-binding") is None


class _FakeRedis:
    def __init__(self) -> None:
        self.values: dict[str, str] = {}

    async def setex(self, key: str, ttl: int, value: str) -> None:
        del ttl
        self.values[key] = value

    async def set(self, key: str, value: str, *, ex: int, xx: bool) -> bool | None:
        del ex
        assert xx is True
        if key not in self.values:
            return None
        self.values[key] = value
        return True

    async def get(self, key: str) -> str | None:
        return self.values.get(key)

    async def getdel(self, key: str) -> str | None:
        return self.values.pop(key, None)

    async def delete(self, key: str) -> None:
        self.values.pop(key, None)


@pytest.mark.asyncio
async def test_redis_login_state_round_trips_pkce_and_binding() -> None:
    states = RedisLoginStateBackend(_FakeRedis())
    expires = datetime.now(UTC) + timedelta(minutes=5)
    await states.put("state", LoginState("nonce", "/", expires, "verifier", "hash"), 300)

    assert await states.consume("state") == LoginState("nonce", "/", expires, "verifier", "hash")


# --- BUGS-6: sliding refresh -------------------------------------------------


def _session(idle_in: timedelta) -> Session:
    now = datetime.now(UTC)
    return Session(
        Principal("issuer", "owner-subject"),
        "csrf",
        now + idle_in,
        now + timedelta(days=1),
    )


class _CountingSessions(MemorySessionBackend):
    def __init__(self) -> None:
        super().__init__()
        self.writes = 0
        self.read_done = asyncio.Event()
        self.release = asyncio.Event()
        self.gate = False

    async def get(self, session_id: str) -> Session | None:
        value = await super().get(session_id)
        if self.gate:
            self.read_done.set()
            await self.release.wait()
        return value

    async def put(self, session_id: str, session: Session, ttl_seconds: int) -> None:
        self.writes += 1
        await super().put(session_id, session, ttl_seconds)

    async def refresh(self, session_id: str, session: Session, ttl_seconds: int) -> bool:
        self.writes += 1
        return await super().refresh(session_id, session, ttl_seconds)


@pytest.mark.asyncio
async def test_get_within_refresh_interval_performs_no_write() -> None:
    sessions = _CountingSessions()
    auth = _auth(_settings(), sessions=sessions)
    fresh = _session(SESSION_IDLE_TIMEOUT - SESSION_REFRESH_INTERVAL / 2)
    await sessions.put("sid", fresh, 3600)
    sessions.writes = 0

    assert await auth.get_session("sid") == fresh
    assert await auth.get_session("sid") == fresh
    assert sessions.writes == 0


@pytest.mark.asyncio
async def test_get_after_refresh_interval_extends_idle_expiry() -> None:
    sessions = _CountingSessions()
    auth = _auth(_settings(), sessions=sessions)
    stale = _session(timedelta(hours=1))
    await sessions.put("sid", stale, 3600)
    sessions.writes = 0

    refreshed = await auth.get_session("sid")

    assert refreshed is not None
    assert refreshed.idle_expires_at > stale.idle_expires_at
    assert sessions.writes == 1
    assert await sessions.get("sid") == refreshed


@pytest.mark.asyncio
async def test_in_flight_refresh_cannot_resurrect_a_revoked_session() -> None:
    sessions = _CountingSessions()
    auth = _auth(_settings(), sessions=sessions)
    await sessions.put("sid", _session(timedelta(hours=1)), 3600)
    sessions.gate = True

    in_flight = asyncio.create_task(auth.get_session("sid"))
    await sessions.read_done.wait()
    await auth.revoke("sid")
    sessions.release.set()

    assert await in_flight is None
    sessions.gate = False
    assert await sessions.get("sid") is None
    assert await auth.get_session("sid") is None


@pytest.mark.asyncio
async def test_redis_refresh_uses_set_xx_and_never_recreates_a_deleted_key() -> None:
    redis = _FakeRedis()
    backend = RedisSessionBackend(redis)
    session = _session(timedelta(hours=1))

    assert await backend.refresh("sid", session, 60) is False
    assert redis.values == {}

    await backend.put("sid", session, 60)
    assert await backend.refresh("sid", session, 60) is True
