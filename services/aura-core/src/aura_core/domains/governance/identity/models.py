"""Identity-owned session and OIDC DTOs."""

from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True, slots=True)
class Principal:
    issuer: str
    subject: str
    display_name: str | None = None


@dataclass(frozen=True, slots=True)
class ProviderTokens:
    access_token: str | None = None
    refresh_token: str | None = None
    token_type: str | None = None


@dataclass(frozen=True, slots=True)
class Session:
    principal: Principal
    csrf_token: str
    idle_expires_at: datetime
    absolute_expires_at: datetime
    provider_tokens: ProviderTokens | None = None


@dataclass(frozen=True, slots=True)
class OidcLoginState:
    """Server-side pending login.

    ``code_verifier`` is the RFC 7636 PKCE secret sent only in the token request.
    ``browser_binding_hash`` is the SHA-256 hex digest of the login-binding
    cookie issued to the initiating browser; the raw cookie value is never stored.
    """

    return_to: str
    nonce: str
    expires_at: datetime
    code_verifier: str
    browser_binding_hash: str


@dataclass(frozen=True, slots=True)
class ValidatedIdentity:
    issuer: str
    subject: str
    display_name: str | None
    provider_tokens: ProviderTokens | None = None
