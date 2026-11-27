import base64
import hashlib
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest
from aura_core.domains.governance.identity.application import (
    InvalidLoginState,
    LoginConfiguration,
    LoginService,
    pkce_s256_challenge,
)
from aura_core.domains.governance.identity.models import ValidatedIdentity
from aura_core.domains.interaction.conversations.public import ConversationStore
from aura_core.platform.auth import (
    MemoryLoginStateBackend,
    MemorySessionBackend,
    SessionService,
    Settings,
)
from aura_core.platform.oidc import (
    OidcClient,
    OIDCValidationError,
    exchange_code,
    validate_claims,
)


def test_oidc_claims_require_issuer_audience_nonce_and_owner() -> None:
    identity = validate_claims(
        {
            "iss": "https://auth.example",
            "sub": "owner",
            "aud": ["aura"],
            "nonce": "n",
            "name": "Owner",
            "exp": (datetime.now(UTC) + timedelta(minutes=5)).timestamp(),
            "iat": datetime.now(UTC).timestamp(),
        },
        expected_issuer="https://auth.example",
        expected_audience="aura",
        expected_nonce="n",
        owner_subject="owner",
    )
    assert identity.subject == "owner"


def test_oidc_claim_mismatch_is_rejected() -> None:
    with pytest.raises(OIDCValidationError):
        validate_claims(
            {
                "iss": "https://evil.example",
                "sub": "owner",
                "aud": "aura",
                "nonce": "n",
                "exp": (datetime.now(UTC) + timedelta(minutes=5)).timestamp(),
                "iat": datetime.now(UTC).timestamp(),
            },
            expected_issuer="https://auth.example",
            expected_audience="aura",
            expected_nonce="n",
            owner_subject="owner",
        )


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": "aura"},
        {"aud": "aura", "exp": 4_102_444_800},
        {"aud": ["aura", "other"], "exp": 4_102_444_800, "iat": 1_700_000_000},
        {
            "aud": ["aura", "other"],
            "azp": "other",
            "exp": 4_102_444_800,
            "iat": 1_700_000_000,
        },
    ],
)
def test_oidc_requires_temporal_claims_and_authorized_party(
    claims: dict[str, object],
) -> None:
    with pytest.raises(OIDCValidationError):
        validate_claims(
            {
                "iss": "https://auth.example",
                "sub": "owner",
                "nonce": "n",
                **claims,
            },
            expected_issuer="https://auth.example",
            expected_audience="aura",
            expected_nonce="n",
            owner_subject="owner",
        )


def test_oidc_accepts_matching_authorized_party_for_multiple_audiences() -> None:
    identity = validate_claims(
        {
            "iss": "https://auth.example",
            "sub": "owner",
            "aud": ["aura", "other"],
            "azp": "aura",
            "nonce": "n",
            "exp": 4_102_444_800,
            "iat": 1_700_000_000,
        },
        expected_issuer="https://auth.example",
        expected_audience="aura",
        expected_nonce="n",
        owner_subject="owner",
    )
    assert identity.subject == "owner"


class _Provider:
    def __init__(self) -> None:
        self.challenges: list[str] = []
        self.verifiers: list[str] = []

    async def authorization_url(self, *, state: str, nonce: str, code_challenge: str) -> str:
        self.challenges.append(code_challenge)
        return f"https://identity.example/authorize?state={state}&nonce={nonce}"

    async def exchange(
        self, *, code: str, expected_nonce: str, code_verifier: str
    ) -> ValidatedIdentity:
        assert code == "secret-code"
        assert expected_nonce
        self.verifiers.append(code_verifier)
        return ValidatedIdentity("https://identity.example", "owner", "Owner")


def _login_service(provider: _Provider, audit: ConversationStore) -> LoginService:
    return LoginService(
        LoginConfiguration(
            "https://identity.example",
            "aura-web",
            "https://aura.example/api/v1/auth/callback",
            True,
        ),
        MemoryLoginStateBackend(),
        SessionService(MemorySessionBackend(), Settings()),
        provider,
        audit,
    )


def test_pkce_s256_challenge_matches_rfc7636_appendix_b() -> None:
    verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    assert pkce_s256_challenge(verifier) == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"


@pytest.mark.asyncio
async def test_login_sends_s256_challenge_and_exchanges_with_matching_verifier() -> None:
    provider = _Provider()
    service = _login_service(provider, ConversationStore())

    started = await service.start("/chat")
    state = parse_qs(urlsplit(started.authorization_url).query)["state"][0]
    await service.complete("secret-code", state, None, started.browser_binding)

    assert len(provider.verifiers) == 1
    verifier = provider.verifiers[0]
    assert 43 <= len(verifier) <= 128
    expected = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest())
    assert provider.challenges == [expected.rstrip(b"=").decode()]


@pytest.mark.asyncio
@pytest.mark.parametrize("presented", [None, "", "another-browser"])
async def test_login_completion_rejects_state_from_another_browser(
    presented: str | None,
) -> None:
    provider = _Provider()
    audit = ConversationStore()
    service = _login_service(provider, audit)
    started = await service.start("/chat")
    state = parse_qs(urlsplit(started.authorization_url).query)["state"][0]

    with pytest.raises(InvalidLoginState):
        await service.complete("secret-code", state, None, presented)
    # The state is consumed by the failed attempt, so the real browser cannot reuse it.
    with pytest.raises(InvalidLoginState):
        await service.complete("secret-code", state, None, started.browser_binding)

    assert provider.verifiers == []
    assert audit.auth_audit[-2]["metadata"] == {"reason": "browser_binding_mismatch"}


def _mock_oidc_transport(monkeypatch: pytest.MonkeyPatch, requests: list[httpx.Request]) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path.endswith("/.well-known/openid-configuration"):
            return httpx.Response(
                200,
                json={
                    "authorization_endpoint": "https://identity.example/authorize",
                    "token_endpoint": "https://identity.example/token",
                    "jwks_uri": "https://identity.example/jwks",
                },
            )
        if request.url.path == "/token":
            return httpx.Response(200, json={"token_type": "Bearer"})
        return httpx.Response(200, json={"keys": []})

    original = httpx.AsyncClient

    def factory(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        return original(*args, transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr("aura_core.platform.oidc.httpx.AsyncClient", factory)


@pytest.mark.asyncio
async def test_oidc_client_authorization_url_carries_s256_code_challenge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _mock_oidc_transport(monkeypatch, [])
    client = OidcClient(
        issuer="https://identity.example",
        client_id="aura-web",
        client_secret="secret",
        redirect_uri="https://aura.example/api/v1/auth/callback",
        audience="aura-web",
        owner_subject="owner",
    )

    url = await client.authorization_url(state="s", nonce="n", code_challenge="challenge")

    query = parse_qs(urlsplit(url).query)
    assert query["code_challenge"] == ["challenge"]
    assert query["code_challenge_method"] == ["S256"]


@pytest.mark.asyncio
async def test_oidc_token_request_carries_code_verifier(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    requests: list[httpx.Request] = []
    _mock_oidc_transport(monkeypatch, requests)

    # The fake token endpoint returns no id_token, so validation stops after
    # the token request has been captured.
    with pytest.raises(OIDCValidationError):
        await exchange_code(
            issuer="https://identity.example",
            client_id="aura-web",
            client_secret="secret",
            code="secret-code",
            redirect_uri="https://aura.example/api/v1/auth/callback",
            expected_nonce="n",
            audience="aura-web",
            owner_subject="owner",
            code_verifier="the-verifier",
        )

    token_request = next(request for request in requests if request.url.path == "/token")
    form = parse_qs(token_request.content.decode())
    assert form["code_verifier"] == ["the-verifier"]
    assert form["code"] == ["secret-code"]


@pytest.mark.asyncio
async def test_login_logout_and_denials_write_metadata_only_audit() -> None:
    audit = ConversationStore()
    service = _login_service(_Provider(), audit)

    with pytest.raises(ValueError):
        await service.start("//untrusted.example")
    with pytest.raises(ValueError):
        await service.complete("secret-code", "missing", None, None)
    started = await service.start("/chat")
    state = parse_qs(urlsplit(started.authorization_url).query)["state"][0]
    completed = await service.complete("secret-code", state, None, started.browser_binding)
    await service.logout(completed.session_id)

    assert [(entry["action"], entry["outcome"]) for entry in audit.auth_audit] == [
        ("auth.login", "denied"),
        ("auth.login", "denied"),
        ("auth.login", "started"),
        ("auth.login", "succeeded"),
        ("auth.logout", "succeeded"),
    ]
    serialized = repr(audit.auth_audit)
    assert "secret-code" not in serialized
    assert state not in serialized
    assert started.browser_binding not in serialized


@pytest.mark.asyncio
async def test_provider_error_rejection_consumes_bound_state_and_audits() -> None:
    provider = _Provider()
    audit = ConversationStore()
    service = _login_service(provider, audit)
    started = await service.start("/chat")
    state = parse_qs(urlsplit(started.authorization_url).query)["state"][0]

    await service.reject_provider_error(state, started.browser_binding, "access_denied")

    assert audit.auth_audit[-1]["outcome"] == "denied"
    assert audit.auth_audit[-1]["metadata"] == {
        "reason": "provider_error",
        "provider_error": "access_denied",
    }
    # The rejection burns the state: neither a replayed error nor a code can reuse it.
    with pytest.raises(InvalidLoginState):
        await service.reject_provider_error(state, started.browser_binding, "access_denied")
    assert audit.auth_audit[-1]["metadata"] == {
        "reason": "invalid_state",
        "provider_error": "access_denied",
    }
    with pytest.raises(InvalidLoginState):
        await service.complete("secret-code", state, None, started.browser_binding)
    assert provider.verifiers == []


@pytest.mark.asyncio
@pytest.mark.parametrize("presented", [None, "", "another-browser"])
async def test_provider_error_rejection_requires_matching_browser(
    presented: str | None,
) -> None:
    audit = ConversationStore()
    service = _login_service(_Provider(), audit)
    started = await service.start("/chat")
    state = parse_qs(urlsplit(started.authorization_url).query)["state"][0]

    with pytest.raises(InvalidLoginState):
        await service.reject_provider_error(state, presented, "server_error")
    assert audit.auth_audit[-1]["metadata"] == {
        "reason": "browser_binding_mismatch",
        "provider_error": "server_error",
    }
    # The mismatched attempt consumed the state, so the real browser cannot reuse it.
    with pytest.raises(InvalidLoginState):
        await service.reject_provider_error(state, started.browser_binding, "server_error")


@pytest.mark.asyncio
async def test_provider_error_rejection_rejects_unknown_state() -> None:
    audit = ConversationStore()
    service = _login_service(_Provider(), audit)

    with pytest.raises(InvalidLoginState):
        await service.reject_provider_error("missing", "binding", "unrecognized")
    assert audit.auth_audit[-1]["metadata"] == {
        "reason": "invalid_state",
        "provider_error": "unrecognized",
    }
