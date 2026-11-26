"""Browser BFF authentication routes: login, OIDC callback, session probe and logout."""

from __future__ import annotations

from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import FastAPI, Header, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse, RedirectResponse

from aura_observatory.auth import sanitize_return_to
from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.settings import Settings

_AUTH_RECOVERY_QUERY = "auth_recovery"
_AUTH_RECOVERY_MARKERS = frozenset(
    {"state_missing", "state_invalid", "code_missing", "provider_denied", "callback_failed"}
)

router = RouteTable()


@router.get("/api/v1/auth/login")
async def login(request: Request, return_to: str = "/") -> RedirectResponse:
    resolved = context.settings(request)
    auth_service = context.auth(request)
    started = await auth_service.start_login(return_to)
    redirect = RedirectResponse(started.url, status_code=307)
    # Browser binding (BUGS-5): only the browser that started this login can
    # complete it.  SameSite=Lax keeps the cookie on the provider's top-level
    # GET redirect back to the callback.
    redirect.set_cookie(
        resolved.login_binding_cookie_name,
        started.browser_binding,
        max_age=resolved.login_state_ttl_seconds,
        httponly=True,
        secure=resolved.secure_cookies,
        samesite="lax",
        path="/",
    )
    return redirect


@router.get("/api/v1/auth/callback", include_in_schema=False)
async def callback(
    request: Request,
    code: str | None = Query(default=None),
    state: str | None = Query(default=None),
    error: str | None = Query(default=None),
) -> RedirectResponse:
    started = context.monotonic()
    app = request.app
    resolved = context.settings(request)
    auth_service = context.auth(request)

    def recover(
        marker: str,
        return_to: str | None = None,
        *,
        stage: str,
        outcome: str,
    ) -> RedirectResponse:
        _record_auth_callback(app, started, stage, outcome)
        response = _callback_recovery_response(resolved, marker, return_to)
        if state:
            # Only a callback that presented (and so consumed) a state ends the
            # pending login; a stray bare callback leaves it intact.
            _clear_login_binding_cookie(response, resolved)
        return response

    login_state = None
    if state:
        try:
            login_state = await auth_service.consume_login_state(
                state, request.cookies.get(resolved.login_binding_cookie_name)
            )
        except Exception:
            # Provider/state backend details never cross the callback
            # boundary. Treat malformed or unavailable state as a local
            # recovery, with no return path because it cannot be trusted.
            return recover("state_invalid", stage="login_state_store", outcome="unavailable")
    if login_state is None:
        # A state bound to another browser (or with no PKCE verifier) is
        # indistinguishable from an unknown one for the caller.
        marker = "state_missing" if not state else "state_invalid"
        outcome = "missing" if not state else "invalid"
        return recover(marker, stage="login_state_store", outcome=outcome)
    return_to = sanitize_return_to(login_state.return_to)
    if error is not None:
        return recover("provider_denied", return_to, stage="provider", outcome="denied")
    if not code:
        return recover("code_missing", return_to, stage="provider", outcome="code_missing")
    try:
        tokens, claims = await auth_service.authenticate_code(
            code, login_state.nonce, login_state.code_verifier
        )
    except PermissionError:
        return recover("callback_failed", return_to, stage="authorization", outcome="rejected")
    except Exception:
        return recover("callback_failed", return_to, stage="provider", outcome="exchange_failed")
    try:
        principal = auth_service.authorize_claims(claims)
    except Exception:
        return recover("callback_failed", return_to, stage="authorization", outcome="rejected")
    try:
        prior_session = request.cookies.get(resolved.effective_session_cookie_name)
        session_id, _session = await auth_service.create_session(
            principal, tokens, replace_session_id=prior_session
        )
    except Exception:
        return recover("callback_failed", return_to, stage="session_store", outcome="failed")
    _record_auth_callback(app, started, "callback", "success")
    redirect = RedirectResponse(return_to, status_code=303)
    # The session cookie writer stays in the composition root (app.py).
    context.app_module()._set_session_cookie(redirect, resolved, session_id)
    _clear_login_binding_cookie(redirect, resolved)
    return redirect


@router.get("/api/v1/auth/me")
async def me(request: Request) -> JSONResponse:
    resolved = context.settings(request)
    auth_service = context.auth(request)
    session_id = request.cookies.get(resolved.effective_session_cookie_name)
    session = await auth_service.get_session(session_id)
    if session is None:
        raise HTTPException(status_code=401, detail="authentication required")
    # Keep the browser-facing contract closed: owner identity is an
    # authentication concern, not Observatory telemetry.  The browser
    # only needs this ephemeral value for same-origin state changes.
    return JSONResponse({"csrfToken": session.csrf_token})


@router.post("/api/v1/auth/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    request: Request,
    csrf: str | None = Header(default=None, alias="X-Observatory-CSRF"),
) -> Response:
    resolved = context.settings(request)
    auth_service = context.auth(request)
    session_id = request.cookies.get(resolved.effective_session_cookie_name)
    session = await auth_service.get_session(session_id)
    if session is None:
        response = Response(status_code=status.HTTP_204_NO_CONTENT)
        _clear_session_cookie(response, resolved)
        return response
    try:
        auth_service.require_csrf(session, csrf, origin=request.headers.get("origin"))
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="invalid CSRF token") from exc
    await auth_service.revoke(session_id)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_session_cookie(response, resolved)
    return response


def _record_auth_callback(app: FastAPI, started: float, stage: str, outcome: str) -> None:
    """Record only bounded callback stage/outcome metadata in the metrics sink."""

    duration = max(0.0, (context.monotonic() - started) * 1000.0)
    labels = {"stage": stage, "outcome": outcome}
    app.state.query.metrics.record("observatory_auth_callback_duration_ms", duration, labels)
    app.state.query.metrics.record("observatory_auth_callback_outcome", labels=labels)


def _callback_recovery_response(
    settings: Settings, marker: str, return_to: str | None = None
) -> RedirectResponse:
    safe_marker = marker if marker in _AUTH_RECOVERY_MARKERS else "callback_failed"
    target = urlsplit(sanitize_return_to(return_to))
    query = [
        (key, value)
        for key, value in parse_qsl(target.query, keep_blank_values=True)
        if key != _AUTH_RECOVERY_QUERY
    ]
    query.append((_AUTH_RECOVERY_QUERY, safe_marker))
    location = urlunsplit(("", "", target.path or "/", urlencode(query), ""))
    response = RedirectResponse(location, status_code=303)
    _clear_session_cookie(response, settings)
    return response


def _clear_login_binding_cookie(response: Response, settings: Settings) -> None:
    """Expire the single-use login-binding cookie once the callback has run."""

    attributes = "Max-Age=0; Path=/; HttpOnly; SameSite=lax"
    if settings.secure_cookies:
        attributes += "; Secure"
    response.headers.append("set-cookie", f"{settings.login_binding_cookie_name}=; {attributes}")


def _clear_session_cookie(response: Response, settings: Settings) -> None:
    """Clear the opaque session without serializing an empty quoted value."""

    attributes = "Max-Age=0; Path=/; HttpOnly; SameSite=lax"
    if settings.secure_cookies:
        attributes += "; Secure"
    response.headers.append(
        "set-cookie", f"{settings.effective_session_cookie_name}=; {attributes}"
    )
