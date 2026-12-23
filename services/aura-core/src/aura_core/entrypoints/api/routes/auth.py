"""OIDC BFF route translations."""

# FastAPI dependency markers are intentionally declared at the transport edge.
# ruff: noqa: B008

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import RedirectResponse

from aura_core.domains.governance.identity.application import (
    IdentityConfigurationError,
    IdentityValidationError,
    InvalidLoginState,
)
from aura_core.entrypoints.api.errors import http_exception_handler
from aura_core.entrypoints.api.routes.conversations import state as app_state
from aura_core.entrypoints.api.routes.dependencies import require_csrf, require_session
from aura_core.platform.auth import Session

router = APIRouter(prefix="/api/v1/auth", tags=["Authentication"])


@router.get("/session")
async def get_session(session: Session = Depends(require_session)) -> dict[str, object]:
    return {
        "principal": {
            "issuer": session.principal.issuer,
            "subject": session.principal.subject,
            "displayName": session.principal.display_name,
        },
        "csrfToken": session.csrf_token,
        "idleExpiresAt": session.idle_expires_at.isoformat(),
        "absoluteExpiresAt": session.absolute_expires_at.isoformat(),
    }


@router.get("/login")
async def start_login(request: Request, return_to: str = "/") -> Response:
    try:
        result = await app_state(request).login.start(return_to)
    except IdentityValidationError as exc:
        raise HTTPException(status_code=503, detail="identity provider unavailable") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except IdentityConfigurationError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    binding = app_state(request).settings.login_binding_cookie
    response = RedirectResponse(result.authorization_url, status_code=302)
    response.set_cookie(
        binding.name,
        result.browser_binding,
        max_age=binding.max_age,
        secure=binding.secure,
        httponly=binding.httponly,
        samesite=binding.samesite,
        path=binding.path,
    )
    return response


def _clear_login_binding(request: Request, response: Response) -> None:
    binding = app_state(request).settings.login_binding_cookie
    response.delete_cookie(
        binding.name,
        path=binding.path,
        secure=binding.secure,
        httponly=binding.httponly,
        samesite=binding.samesite,
    )


async def _failed_callback(request: Request, status_code: int, detail: str) -> Response:
    # The binding is single-use: a failed callback must not leave it behind.
    # Build the contract's ErrorEnvelope through the shared handler, then clear the cookie.
    response = await http_exception_handler(
        request, HTTPException(status_code=status_code, detail=detail)
    )
    _clear_login_binding(request, response)
    return response


# Closed vocabulary of OIDC Core 3.1.2.6 and RFC 6749 4.1.2.1 authorization error codes.
# Anything else is recorded as "unrecognized"; provider text is never echoed or stored.
_PROVIDER_ERROR_CODES = frozenset(
    {
        "access_denied",
        "account_selection_required",
        "consent_required",
        "interaction_required",
        "invalid_request",
        "invalid_request_object",
        "invalid_request_uri",
        "invalid_scope",
        "login_required",
        "registration_not_supported",
        "request_not_supported",
        "request_uri_not_supported",
        "server_error",
        "temporarily_unavailable",
        "unauthorized_client",
        "unsupported_response_type",
    }
)
_TRANSIENT_PROVIDER_ERRORS = frozenset({"server_error", "temporarily_unavailable"})
PROVIDER_DENIED_MESSAGE = "Sign-in was cancelled or denied by the identity provider"
PROVIDER_UNAVAILABLE_MESSAGE = "The identity provider could not complete sign-in; try again later"


async def _provider_error_callback(request: Request, error: str, state: str) -> Response:
    error_code = error if error in _PROVIDER_ERROR_CODES else "unrecognized"
    binding = app_state(request).settings.login_binding_cookie
    try:
        await app_state(request).login.reject_provider_error(
            state, request.cookies.get(binding.name), error_code
        )
    except InvalidLoginState as exc:
        return await _failed_callback(request, 400, str(exc))
    if error_code in _TRANSIENT_PROVIDER_ERRORS:
        return await _failed_callback(request, 503, PROVIDER_UNAVAILABLE_MESSAGE)
    return await _failed_callback(request, 403, PROVIDER_DENIED_MESSAGE)


@router.get("/callback")
async def complete_login(
    request: Request,
    state: str,
    code: str | None = None,
    error: str | None = None,
    error_description: str | None = None,
) -> Response:
    # error_description is provider-controlled free text: accepted, never used.
    del error_description
    # Any error parameter, even an empty one, fails closed: it never falls
    # through to the code exchange.
    if error is not None:
        return await _provider_error_callback(request, error, state)
    if not code:
        return await _failed_callback(request, 400, "authorization code or error is required")
    settings = app_state(request).settings
    cookie = settings.session_cookie
    binding = settings.login_binding_cookie
    try:
        result = await app_state(request).login.complete(
            code,
            state,
            request.cookies.get(cookie.name),
            request.cookies.get(binding.name),
        )
    except InvalidLoginState as exc:
        return await _failed_callback(request, 400, str(exc))
    except IdentityConfigurationError as exc:
        return await _failed_callback(request, 503, str(exc))
    except IdentityValidationError:
        return await _failed_callback(request, 403, "identity validation failed")
    response = RedirectResponse(result.return_to, status_code=302)
    response.set_cookie(
        cookie.name,
        result.session_id,
        secure=cookie.secure,
        httponly=cookie.httponly,
        samesite=cookie.samesite,
        path=cookie.path,
    )
    _clear_login_binding(request, response)
    return response


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    request: Request, response: Response, session: Session = Depends(require_csrf)
) -> None:
    del session
    settings = app_state(request).settings
    cookie = settings.session_cookie
    await app_state(request).login.logout(request.cookies.get(cookie.name))
    response.delete_cookie(
        cookie.name,
        path=cookie.path,
        secure=cookie.secure,
        httponly=cookie.httponly,
        samesite=cookie.samesite,
    )
