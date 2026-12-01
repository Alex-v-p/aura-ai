"""Owner-only, metadata-only live telemetry stream (Server-Sent Events)."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Mapping
from typing import Any
from uuid import uuid4

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import StreamingResponse

from aura_observatory.entrypoints.api.origins import _browser_sse_origin_allowed
from aura_observatory.entrypoints.api.payloads import (
    _now_iso,
    _overview_payload,
    _query_live_event_payload,
)
from aura_observatory.entrypoints.api.routing import Endpoint, RouteTable
from aura_observatory.entrypoints.api.validation import _validate_uuid

router = RouteTable()


@router.get_bound("/api/v1/events")
def _events_route(app: FastAPI) -> Endpoint:
    """Bind the stream to its app: in-process callers may pass a scope without ``app``."""

    async def events(
        request: Request,
        last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    ) -> StreamingResponse:
        resolved = app.state.settings
        origin_values = request.headers.getlist("origin")
        origin = origin_values[0] if len(origin_values) == 1 else None
        browser_origin_allowed = _browser_sse_origin_allowed(request, resolved.public_origin)
        if (
            origin != resolved.public_origin
            and not (not origin_values and browser_origin_allowed)
            and not (app.state.testing and not origin_values)
        ):
            raise HTTPException(status_code=403, detail="same-origin request required")
        await app.state.owner_session(request)
        try:
            _validate_uuid(last_event_id, "last event identifier")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        stream_session_id = request.cookies.get(resolved.effective_session_cookie_name)

        return StreamingResponse(
            _stream(app, request, last_event_id, stream_session_id),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    return events


async def _session_is_authorized(app: FastAPI, stream_session_id: str | None) -> bool:
    # A stream outlives its initial request. Re-fetch the server
    # session before every snapshot/change/heartbeat so logout,
    # expiry, and owner revocation terminate the stream silently.
    resolved = app.state.settings
    session = await app.state.auth.get_session(stream_session_id)
    return session is not None and (
        not resolved.owner_subject or session.principal.subject == resolved.owner_subject
    )


async def _disconnected(request: Request) -> bool:
    try:
        return await request.is_disconnected()
    except RuntimeError:
        # Unit/in-process ASGI callers may not provide a receive
        # channel; the server still owns disconnect detection.
        return False


async def _stream_closed(app: FastAPI, request: Request, stream_session_id: str | None) -> bool:
    return await _disconnected(request) or not await _session_is_authorized(app, stream_session_id)


async def _initial_cursors(
    run_repository: Any, last_event_id: str | None
) -> tuple[str | None, str | None]:
    """Return (run cursor, query cursor) anchored before the authoritative snapshot."""

    run_cursor = last_event_id
    query_cursor = last_event_id
    if last_event_id:
        has_event = getattr(run_repository, "has_event", None)
        try:
            run_cursor_known = (
                bool(await has_event(last_event_id)) if callable(has_event) else False
            )
        except Exception:
            run_cursor_known = False
        if run_cursor_known:
            query_cursor = None
        else:
            latest_event_id = getattr(run_repository, "latest_event_id", None)
            try:
                run_cursor = await latest_event_id() if callable(latest_event_id) else None
            except Exception:
                run_cursor = None
            query_cursor = None
    elif callable(getattr(run_repository, "latest_event_id", None)):
        try:
            run_cursor = await run_repository.latest_event_id()
        except Exception:
            run_cursor = None
    return run_cursor, query_cursor


def _evidence_payload(evidence_event: Mapping[str, object]) -> str | None:
    # Run-evidence changes use the existing metadata-only SSE channel.
    # The repository event projection intentionally carries only the
    # run resource identity; manifests and content remain REST-only.
    evidence_id = evidence_event.get("id")
    data = evidence_event.get("data")
    if not isinstance(data, Mapping):
        return None
    event_payload = {
        "schemaVersion": 1,
        "eventId": evidence_id or str(uuid4()),
        "eventType": "observation.changed",
        "occurredAt": _now_iso(),
        "resourceType": "run",
        "resourceId": data.get("resourceId"),
        "capturePolicy": "metadata_only",
    }
    id_line = f"id: {evidence_id}\n" if evidence_id else ""
    return f"{id_line}event: observation.changed\ndata: {json.dumps(event_payload, separators=(',', ':'))}\n\n"  # noqa: E501


def _query_payload(event: Mapping[str, object]) -> str:
    data = event.get("data")
    if not isinstance(data, Mapping):
        data = {}
    event_type = str(event.get("type", "heartbeat"))
    event_id = event.get("id")
    event_payload = _query_live_event_payload(
        event_type,
        data,
        event_id=event_id,
    )
    id_line = f"id: {event_id}\n" if event_id else ""
    return f"{id_line}event: {event_type}\ndata: {json.dumps(event_payload, separators=(',', ':'))}\n\n"  # noqa: E501


async def _pump_query_events(
    app: FastAPI,
    query_cursor: str | None,
    snapshot: Mapping[str, Any],
    query_events: asyncio.Queue[dict[str, object]],
) -> None:
    try:
        async for event in app.state.query.events_after(
            query_cursor, snapshot.get("snapshotSequence")
        ):
            await query_events.put(event)
    except asyncio.CancelledError:
        raise
    except Exception:
        # A disconnected ClickHouse/query stream is represented by
        # the next REST snapshot; never put provider diagnostics in
        # SSE data.
        return


async def _stream(
    app: FastAPI, request: Request, last_event_id: str | None, stream_session_id: str | None
) -> AsyncIterator[str]:
    if await _stream_closed(app, request, stream_session_id):
        return
    # Establish the run-evidence high-water mark before taking the
    # authoritative telemetry snapshot.  This closes the event-loss
    # window for unknown/mixed Last-Event-ID cursors: changes after
    # this anchor are replayed after the snapshot.
    run_repository = app.state.run_evidence_repository
    run_cursor, query_cursor = await _initial_cursors(run_repository, last_event_id)
    snapshot = await app.state.query.overview()
    if await _stream_closed(app, request, stream_session_id):
        return
    yield (
        "event: snapshot\ndata: "
        + json.dumps(_overview_payload(snapshot), separators=(",", ":"))
        + "\n\n"
    )

    for evidence_event in await run_repository.events_after(run_cursor):
        if await _stream_closed(app, request, stream_session_id):
            return
        rendered = _evidence_payload(evidence_event)
        if rendered is not None:
            event_id = evidence_event.get("id")
            if isinstance(event_id, str):
                run_cursor = event_id
            yield rendered

    # Keep the telemetry producer running in its own bounded task and
    # poll run evidence between queue reads.  This makes late evidence
    # visible without waiting for the telemetry stream's heartbeat.
    query_events: asyncio.Queue[dict[str, object]] = asyncio.Queue()
    query_task = asyncio.create_task(_pump_query_events(app, query_cursor, snapshot, query_events))
    try:
        while True:
            if await _stream_closed(app, request, stream_session_id):
                return
            for evidence_event in await run_repository.events_after(run_cursor):
                rendered = _evidence_payload(evidence_event)
                if rendered is not None:
                    event_id = evidence_event.get("id")
                    if isinstance(event_id, str):
                        run_cursor = event_id
                    yield rendered
            try:
                event = query_events.get_nowait()
            except asyncio.QueueEmpty:
                if query_task.done():
                    break
                try:
                    event = await asyncio.wait_for(query_events.get(), timeout=0.5)
                except TimeoutError:
                    continue
            if await _stream_closed(app, request, stream_session_id):
                return
            yield _query_payload(event)
    finally:
        if not query_task.done():
            query_task.cancel()
        await asyncio.gather(query_task, return_exceptions=True)
