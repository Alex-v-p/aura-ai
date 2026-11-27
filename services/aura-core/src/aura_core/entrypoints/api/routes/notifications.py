"""Owner-authenticated notification APIs and metadata-only SSE replay."""

# FastAPI dependency markers are intentionally declared at the transport edge.
# ruff: noqa: B008, E501

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from time import monotonic
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from aura_core.domains.automation.notifications.public import (
    NotificationIdempotencyConflict,
    NotificationNotFound,
    NotificationStatus,
    NotificationVersionConflict,
    as_payload,
    decode_cursor,
)
from aura_core.entrypoints.api.errors import DomainErrorRule, map_domain_error
from aura_core.entrypoints.api.routes.dependencies import (
    StreamSessionGuard,
    require_csrf,
    require_session,
)
from aura_core.entrypoints.api.routes.notification_sse import (
    event_frame,
    heartbeat_frame,
    record_connection,
    record_replay_failure,
    record_replay_success,
)
from aura_core.entrypoints.api.state import AppState
from aura_core.platform.auth import Session
from aura_core.platform.telemetry import new_span_id

router = APIRouter(prefix="/api/v1/notifications", tags=["Notifications"])


class NotificationAcknowledgeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    expected_version: int = Field(alias="expectedVersion", ge=1)


class NotificationAcknowledgeAllRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    delivered_up_to: AwareDatetime | None = Field(default=None, alias="deliveredUpTo")


def _state(request: Request) -> AppState:
    return request.app.state.aura


_ERROR_RULES = (
    DomainErrorRule((NotificationNotFound,), 404, "notification not found"),
    DomainErrorRule((NotificationVersionConflict, NotificationIdempotencyConflict), 409),
)


def _error(exc: Exception) -> HTTPException:
    return map_domain_error(exc, _ERROR_RULES)


def _acknowledgement_error_class(exc: Exception) -> str:
    if isinstance(exc, NotificationNotFound):
        return "not_found"
    if isinstance(exc, (NotificationVersionConflict, NotificationIdempotencyConflict)):
        return "conflict"
    if isinstance(exc, (ValueError, TypeError)):
        return "validation"
    return "persistence"


def _record_acknowledgement(
    state: AppState, started: float, outcome: str, error_class: str | None = None
) -> None:
    duration = (monotonic() - started) * 1000
    trace_id = uuid4().hex
    state.metrics.increment(
        "aura.automation.notification_delivery",
        "notification_acknowledgement_outcome",
        outcome=outcome,
    )
    state.metrics.record_span(
        "aura.automation.notification_delivery",
        "notification.acknowledge",
        duration,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency="postgresql",
        outcome=outcome,
        error_class=error_class,
    )
    if outcome == "error":
        state.metrics.increment(
            "aura.automation.notification_delivery",
            "notification_failure_count",
            dependency="postgresql",
            outcome="error",
            error_class=error_class or "persistence",
        )


@router.get("")
async def list_notifications(
    request: Request,
    status_filter: NotificationStatus | None = Query(default=None, alias="status"),
    cursor: str | None = Query(default=None, min_length=1, max_length=1024),
    limit: int = Query(default=30, ge=1, le=100),
    session: Session = Depends(require_session),
) -> dict[str, object]:
    if cursor:
        try:
            decode_cursor(cursor, session.principal.issuer, session.principal.subject)
        except ValueError as exc:
            raise HTTPException(422, "invalid notification cursor") from exc
    try:
        page = await _state(request).notification_service.list(
            session.principal.issuer,
            session.principal.subject,
            status=status_filter,
            limit=limit,
            cursor=cursor,
        )
    except Exception as exc:
        raise _error(exc) from exc
    return {
        "items": [as_payload(item) for item in page.items],
        "nextCursor": page.next_cursor,
        "unacknowledgedCount": page.unacknowledged_count,
    }


@router.get("/{notification_id:uuid}")
async def get_notification(
    request: Request,
    notification_id: UUID,
    session: Session = Depends(require_session),
) -> dict[str, object]:
    try:
        item = await _state(request).notification_service.get(
            session.principal.issuer, session.principal.subject, notification_id
        )
    except Exception as exc:
        raise _error(exc) from exc
    return as_payload(item)


@router.post("/{notification_id:uuid}/acknowledge")
async def acknowledge_notification(
    request: Request,
    notification_id: UUID,
    body: NotificationAcknowledgeRequest,
    session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    started = monotonic()
    state = _state(request)
    try:
        item = await state.notification_service.acknowledge(
            session.principal.issuer,
            session.principal.subject,
            notification_id,
            expected_version=body.expected_version,
            idempotency_key=str(idempotency_key),
        )
    except Exception as exc:
        _record_acknowledgement(
            state,
            started,
            "error",
            _acknowledgement_error_class(exc),
        )
        raise _error(exc) from exc
    _record_acknowledgement(state, started, "ok")
    return as_payload(item)


@router.post("/acknowledge-all")
async def acknowledge_all_notifications(
    request: Request,
    body: NotificationAcknowledgeAllRequest | None = None,
    session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    # Known limitation: a bulk call records one notification.acknowledge span and
    # outcome, so acknowledgement durations mix single and bulk (up to 500 rows)
    # commands. A separate notification.acknowledge_all span and metric would need
    # new names in platform/telemetry.py, which sits at its size-ratchet ceiling.
    started = monotonic()
    state = _state(request)
    try:
        result = await state.notification_service.acknowledge_all(
            session.principal.issuer,
            session.principal.subject,
            delivered_up_to=body.delivered_up_to if body else None,
            idempotency_key=str(idempotency_key),
        )
    except Exception as exc:
        _record_acknowledgement(state, started, "error", _acknowledgement_error_class(exc))
        raise _error(exc) from exc
    _record_acknowledgement(state, started, "ok")
    return result.payload()


@router.get("/stream")
async def stream_notification_events(
    request: Request,
    session: Session = Depends(require_session),
    last_event_id: UUID | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    state = _state(request)
    issuer = session.principal.issuer
    subject = session.principal.subject
    if last_event_id is not None and not await state.notification_service.cursor_is_authorized(
        issuer, subject, last_event_id
    ):
        # Do not reveal whether another owner has a matching cursor.
        raise HTTPException(status_code=410, detail="event cursor is no longer available")

    connection_started = monotonic()
    trace_id = uuid4().hex
    record_connection(state, trace_id, connection_started)

    guard = StreamSessionGuard(request, session)

    async def generate() -> AsyncIterator[str]:
        cursor = last_event_id
        while True:
            replay_started = monotonic()
            try:
                events = await state.notification_service.replay(issuer, subject, after=cursor)
            except Exception:
                record_replay_failure(state, trace_id, replay_started)
                raise
            record_replay_success(state, trace_id, replay_started, len(events))
            for event in events:
                cursor = event.id
                yield event_frame(event)
                await asyncio.sleep(0)
            # NATS is only an optimization wakeup; PostgreSQL replay remains
            # authoritative, so a missed or duplicate wakeup cannot lose or
            # duplicate an inbox event. AppState subscribes to that wakeup and
            # a timeout produces a heartbeat.
            woke = await state.notification_service.wait_for_wakeup(15.0)
            # Logout or expiry during the wait, or while the heartbeat was
            # being sent, ends the stream before any later event (BUGS-2).
            if not await guard.still_valid():
                return
            if not woke:
                yield heartbeat_frame()
                if not await guard.still_valid():
                    return

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


__all__ = ["router"]
