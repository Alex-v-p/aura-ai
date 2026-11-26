"""HTTP authentication and state dependencies."""

# FastAPI dependency markers are intentionally declared at the transport edge.
# ruff: noqa: B008

from datetime import UTC, datetime
from time import monotonic

from fastapi import Depends, Header, HTTPException, Request, status

from aura_core.entrypoints.api.state import AppState
from aura_core.platform.auth import Session


def app_state(request: Request) -> AppState:
    return request.app.state.aura


async def require_session(request: Request) -> Session:
    state = app_state(request)
    if not state.settings.oidc_issuer or not state.settings.owner_subject:
        raise HTTPException(status_code=503, detail="identity authorization is not configured")
    session = await state.sessions.get(request.cookies.get(state.settings.session_cookie.name))
    if session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="authentication required"
        )
    if (
        session.principal.issuer != state.settings.oidc_issuer
        or session.principal.subject != state.settings.owner_subject
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="owner authorization required"
        )
    return session


async def session_still_valid(request: Request, session: Session) -> bool:
    """Re-check, without sliding idle expiry, that a long-lived request's session is live.

    SSE streams authenticate once through ``require_session``; this re-reads the
    cookie's session so logout, idle expiry and absolute expiry end an open
    stream (BUGS-2). It reads the backend directly so that an open stream alone
    never extends the session's idle window.
    """
    state = app_state(request)
    settings = state.settings
    if not settings.oidc_issuer or not settings.owner_subject:
        return False
    session_id = request.cookies.get(settings.session_cookie.name)
    if not session_id:
        return False
    current = await state.sessions.backend.get(session_id)
    now = datetime.now(UTC)
    return (
        current is not None
        and current.absolute_expires_at > now
        and current.idle_expires_at > now
        and current.principal.issuer == settings.oidc_issuer
        and current.principal.subject == settings.owner_subject
        and current.principal.issuer == session.principal.issuer
        and current.principal.subject == session.principal.subject
        and secrets_equal(current.csrf_token, session.csrf_token)
    )


class StreamSessionGuard:
    """Per-stream session re-validation, optionally throttled for chatty streams.

    The guard starts as freshly validated because ``require_session`` has just
    authorized the connection.
    """

    def __init__(
        self, request: Request, session: Session, *, min_interval_seconds: float = 0.0
    ) -> None:
        self._request = request
        self._session = session
        self._min_interval_seconds = min_interval_seconds
        self._checked_at = monotonic()

    async def still_valid(self) -> bool:
        if (
            self._min_interval_seconds > 0
            and monotonic() - self._checked_at < self._min_interval_seconds
        ):
            return True
        valid = await session_still_valid(self._request, self._session)
        self._checked_at = monotonic()
        return valid


async def require_csrf(
    request: Request,
    session: Session = Depends(require_session),
    x_csrf_token: str | None = Header(default=None),
) -> Session:
    if x_csrf_token is None or not secrets_equal(x_csrf_token, session.csrf_token):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="csrf validation failed")
    origin = request.headers.get("origin")
    if origin is None or origin.rstrip("/") != app_state(request).settings.public_origin.rstrip(
        "/"
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="origin validation failed"
        )
    return session


def secrets_equal(left: str, right: str) -> bool:
    import hmac

    return hmac.compare_digest(left.encode(), right.encode())
