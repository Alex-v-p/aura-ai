from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from aura_core.domains.governance.identity.application import (
    IdentityValidationError,
    browser_binding_digest,
    pkce_s256_challenge,
)
from aura_core.domains.governance.identity.models import (
    OidcLoginState,
    ValidatedIdentity,
)
from aura_core.entrypoints.api.app import create_app
from aura_core.platform.auth import Principal, Settings
from fastapi import FastAPI
from pydantic import ValidationError


class IdentityProvider:
    def __init__(self) -> None:
        self.challenges: list[str] = []
        self.verifiers: list[str] = []

    async def authorization_url(self, *, state: str, nonce: str, code_challenge: str) -> str:
        self.challenges.append(code_challenge)
        return (
            f"https://identity.example/authorize?state={state}&nonce={nonce}"
            f"&code_challenge={code_challenge}&code_challenge_method=S256"
        )

    async def exchange(
        self, *, code: str, expected_nonce: str, code_verifier: str
    ) -> ValidatedIdentity:
        assert code == "authorization-code"
        assert expected_nonce == "nonce"
        self.verifiers.append(code_verifier)
        return ValidatedIdentity("https://identity.example", "owner", "Owner")


def _settings(*, secure: bool, origin: str) -> Settings:
    return Settings(
        public_origin=origin,
        oidc_issuer="https://identity.example",
        oidc_client_id="aura-web",
        oidc_client_secret="secret",
        oidc_audience="aura-web",
        oidc_redirect_uri=f"{origin}/api/v1/auth/callback",
        owner_subject="owner",
        secure_cookies=secure,
    )


async def _put_login_state(app: FastAPI, binding: str) -> None:
    await app.state.aura.oidc_states.put(
        "login-state",
        OidcLoginState(
            "/",
            "nonce",
            datetime.now(UTC) + timedelta(minutes=5),
            "verifier-" + "v" * 50,
            browser_binding_digest(binding),
        ),
        300,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("secure", "origin", "cookie_name"),
    [
        (True, "https://aura.example", "__Host-aura_session"),
        (False, "http://aura.example", "aura_session"),
    ],
)
async def test_cookie_policy_rotates_reads_and_revokes_session(
    secure: bool, origin: str, cookie_name: str
) -> None:
    settings = _settings(secure=secure, origin=origin)
    app = create_app(settings, testing=True)
    app.state.aura.login.provider = IdentityProvider()
    previous_id, _ = await app.state.aura.sessions.create(
        Principal("https://identity.example", "owner")
    )
    await _put_login_state(app, "browser-binding")
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=origin,
        headers={"Origin": origin},
    )
    client.cookies.set(cookie_name, previous_id)
    client.cookies.set(settings.login_binding_cookie.name, "browser-binding")
    try:
        callback = await client.get(
            "/api/v1/auth/callback",
            params={"code": "authorization-code", "state": "login-state"},
        )
        assert callback.status_code == 302
        set_cookie = callback.headers["set-cookie"]
        assert set_cookie.startswith(f"{cookie_name}=")
        assert "HttpOnly" in set_cookie
        assert "SameSite=lax" in set_cookie
        assert "Path=/" in set_cookie
        assert "Domain=" not in set_cookie
        assert ("Secure" in set_cookie) is secure

        rotated_id = callback.cookies.get(cookie_name)
        assert rotated_id is not None and rotated_id != previous_id
        assert await app.state.aura.sessions.get(previous_id) is None
        rotated = await app.state.aura.sessions.get(rotated_id)
        assert rotated is not None
        assert (await client.get("/api/v1/auth/session")).status_code == 200

        logout = await client.post(
            "/api/v1/auth/logout",
            headers={"X-CSRF-Token": rotated.csrf_token},
        )
        assert logout.status_code == 204
        deleted_cookie = logout.headers["set-cookie"]
        assert deleted_cookie.startswith(f"{cookie_name}=")
        assert "Max-Age=0" in deleted_cookie
        assert "HttpOnly" in deleted_cookie
        assert "SameSite=lax" in deleted_cookie
        assert "Path=/" in deleted_cookie
        assert "Domain=" not in deleted_cookie
        assert ("Secure" in deleted_cookie) is secure
        assert await app.state.aura.sessions.get(rotated_id) is None
    finally:
        await client.aclose()


def test_production_cannot_disable_secure_host_cookie() -> None:
    with pytest.raises(ValidationError):
        Settings(
            environment="production",
            role="api",
            public_origin="https://aura.example",
            oidc_issuer="https://identity.example",
            oidc_redirect_uri="https://aura.example/api/v1/auth/callback",
            owner_subject="owner",
            secure_cookies=False,
        )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("secure", "origin", "binding_name"),
    [
        (True, "https://aura.example", "__Host-aura_login"),
        (False, "http://aura.example", "aura_login"),
    ],
)
async def test_login_sets_browser_binding_cookie_and_pkce_round_trips(
    secure: bool, origin: str, binding_name: str
) -> None:
    app = create_app(_settings(secure=secure, origin=origin), testing=True)
    provider = IdentityProvider()
    app.state.aura.login.provider = provider
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=origin, headers={"Origin": origin}
    )
    try:
        login = await client.get("/api/v1/auth/login", params={"return_to": "/chat"})
        assert login.status_code == 302
        binding_cookie = login.headers["set-cookie"]
        assert binding_cookie.startswith(f"{binding_name}=")
        assert "HttpOnly" in binding_cookie
        assert "SameSite=lax" in binding_cookie
        assert "Path=/" in binding_cookie
        assert "Max-Age=600" in binding_cookie
        assert "Domain=" not in binding_cookie
        assert ("Secure" in binding_cookie) is secure
        query = parse_qs(urlsplit(login.headers["location"]).query)
        assert query["code_challenge_method"] == ["S256"]
        assert query["code_challenge"] == provider.challenges

        # Only the hash of the binding cookie is stored with the pending login.
        state = query["state"][0]
        saved = await app.state.aura.oidc_states.consume(state)
        assert saved is not None
        raw_binding = login.cookies[binding_name]
        assert saved.browser_binding_hash == browser_binding_digest(raw_binding)
        assert raw_binding not in repr(saved)
        # The provider fake expects a fixed nonce; re-store the state with it.
        await app.state.aura.oidc_states.put(
            state,
            OidcLoginState(
                saved.return_to,
                "nonce",
                saved.expires_at,
                saved.code_verifier,
                saved.browser_binding_hash,
            ),
            300,
        )
        callback = await client.get(
            "/api/v1/auth/callback", params={"code": "authorization-code", "state": state}
        )
        assert callback.status_code == 302
        assert callback.headers["location"] == "/chat"
        assert provider.verifiers == [saved.code_verifier]
        assert pkce_s256_challenge(saved.code_verifier) == provider.challenges[0]
        cleared = [
            value
            for value in callback.headers.get_list("set-cookie")
            if value.startswith(f"{binding_name}=")
        ]
        assert len(cleared) == 1 and "Max-Age=0" in cleared[0]
    finally:
        await client.aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("presented", [None, "attacker-browser-binding"])
async def test_callback_without_matching_browser_binding_is_rejected(
    presented: str | None,
) -> None:
    origin = "https://aura.example"
    settings = _settings(secure=True, origin=origin)
    app = create_app(settings, testing=True)
    provider = IdentityProvider()
    app.state.aura.login.provider = provider
    await _put_login_state(app, "victim-browser-binding")
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=origin, headers={"Origin": origin}
    )
    if presented is not None:
        client.cookies.set(settings.login_binding_cookie.name, presented)
    try:
        callback = await client.get(
            "/api/v1/auth/callback",
            params={"code": "authorization-code", "state": "login-state"},
        )
        assert callback.status_code == 400
        assert callback.headers["content-type"].startswith("application/problem+json")
        assert callback.json()["code"] == "BAD_REQUEST"
        set_cookies = callback.headers.get_list("set-cookie")
        # No session is issued; only the single-use binding cookie is cleared.
        assert all(not value.startswith("__Host-aura_session=") for value in set_cookies)
        assert len(set_cookies) == 1
        assert set_cookies[0].startswith(f"{settings.login_binding_cookie.name}=")
        assert "Max-Age=0" in set_cookies[0]
        assert provider.verifiers == []
        # The state is single-use even when the browser binding is wrong.
        assert await app.state.aura.oidc_states.consume("login-state") is None
    finally:
        await client.aclose()


class FailingIdentityProvider(IdentityProvider):
    async def exchange(
        self, *, code: str, expected_nonce: str, code_verifier: str
    ) -> ValidatedIdentity:
        raise IdentityValidationError("token exchange failed")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("state", "provider_factory", "expected_status", "expected_code"),
    [
        ("unknown-state", IdentityProvider, 400, "BAD_REQUEST"),
        ("login-state", FailingIdentityProvider, 403, "FORBIDDEN"),
    ],
)
async def test_failed_callback_clears_browser_binding_cookie(
    state: str,
    provider_factory: type[IdentityProvider],
    expected_status: int,
    expected_code: str,
) -> None:
    origin = "https://aura.example"
    settings = _settings(secure=True, origin=origin)
    app = create_app(settings, testing=True)
    app.state.aura.login.provider = provider_factory()
    await _put_login_state(app, "browser-binding")
    binding = settings.login_binding_cookie
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=origin, headers={"Origin": origin}
    )
    client.cookies.set(binding.name, "browser-binding")
    try:
        callback = await client.get(
            "/api/v1/auth/callback",
            params={"code": "authorization-code", "state": state},
        )
        assert callback.status_code == expected_status
        assert callback.headers["content-type"].startswith("application/problem+json")
        envelope = callback.json()
        assert envelope["code"] == expected_code
        assert envelope["status"] == expected_status
        assert envelope["traceId"]
        assert envelope["resource"] == "/api/v1/auth/callback"
        set_cookies = callback.headers.get_list("set-cookie")
        assert len(set_cookies) == 1
        cleared = set_cookies[0]
        assert cleared.startswith(f"{binding.name}=")
        assert "Max-Age=0" in cleared
        assert "Path=/" in cleared
        assert "Secure" in cleared
        assert "HttpOnly" in cleared
        assert "SameSite=lax" in cleared
        assert callback.cookies.get(settings.session_cookie.name) is None
    finally:
        await client.aclose()
