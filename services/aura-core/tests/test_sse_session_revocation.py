"""BUGS-2: Core SSE streams end when their session is revoked or expires."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from aura_core.domains.execution.runs.events import new_event
from aura_core.domains.execution.tasks.contracts import TaskSourceKind
from aura_core.domains.execution.tasks.repository import MemoryTaskProjectionRepository
from aura_core.domains.execution.tasks.service import TaskProjectionService
from aura_core.entrypoints.api.app import create_app
from aura_core.entrypoints.api.routes import approvals as approval_routes
from aura_core.entrypoints.api.routes import notifications as notification_routes
from aura_core.entrypoints.api.routes import runs as run_routes
from aura_core.entrypoints.api.routes import tasks as task_routes
from aura_core.entrypoints.api.routes import workflows as workflow_routes
from aura_core.entrypoints.api.routes.dependencies import (
    StreamSessionGuard,
    session_still_valid,
)
from aura_core.platform.auth import Principal, Session, Settings
from fastapi import FastAPI
from starlette.requests import Request

ISSUER = "https://authentik.dev.example"
OWNER = "owner-subject"
ORIGIN = "https://aura.dev.example"
CHUNK_TIMEOUT_SECONDS = 3.0


def _app(**overrides: Any) -> FastAPI:
    values: dict[str, Any] = {
        "public_origin": ORIGIN,
        "oidc_issuer": ISSUER,
        "owner_subject": OWNER,
        "default_model": "fake",
        "secure_cookies": False,
    }
    values.update(overrides)
    return create_app(Settings(**values), testing=True)


def _request(app: FastAPI, session_id: str | None) -> Request:
    headers: list[tuple[bytes, bytes]] = []
    if session_id is not None:
        cookie = f"{app.state.aura.settings.session_cookie.name}={session_id}"
        headers.append((b"cookie", cookie.encode()))

    async def receive() -> dict[str, object]:
        # Never reports a disconnect; the stream must end on its own.
        await asyncio.sleep(3600)
        return {"type": "http.disconnect"}

    return Request({"type": "http", "app": app, "headers": headers}, receive)


async def _owner_session(app: FastAPI) -> tuple[str, Session]:
    return await app.state.aura.sessions.create(Principal(ISSUER, OWNER, "Owner"))


def _text(chunk: object) -> str:
    return chunk.decode() if isinstance(chunk, bytes) else str(chunk)


async def _next_chunk(iterator: AsyncIterator[object]) -> str | None:
    try:
        chunk = await asyncio.wait_for(anext(iterator), timeout=CHUNK_TIMEOUT_SECONDS)
    except StopAsyncIteration:
        return None
    return _text(chunk)


async def _drain(iterator: AsyncIterator[object], *, limit: int = 20) -> list[str]:
    chunks: list[str] = []
    for _ in range(limit):
        chunk = await _next_chunk(iterator)
        if chunk is None:
            return chunks
        chunks.append(chunk)
    raise AssertionError(f"stream did not end after {limit} chunks: {chunks!r}")


# --- Fakes ------------------------------------------------------------------


@dataclass(frozen=True)
class _ReplayEvent:
    id: UUID
    kind: str

    def payload(self) -> dict[str, object]:
        return {"schemaVersion": 1, "eventType": self.kind, "eventId": str(self.id)}


class _ReplayLog:
    """Owner-scoped replay log shared by the approval and notification fakes."""

    def __init__(self, kind: str) -> None:
        self.kind = kind
        self.events: list[_ReplayEvent] = []

    def emit(self) -> UUID:
        event = _ReplayEvent(uuid4(), self.kind)
        self.events.append(event)
        return event.id

    def after(self, cursor: object | None) -> list[_ReplayEvent]:
        ids = [event.id for event in self.events]
        if cursor is None or cursor not in ids:
            return list(self.events)
        return self.events[ids.index(cast(UUID, cursor)) + 1 :]


class _InboxService:
    def __init__(self, kind: str) -> None:
        self.log = _ReplayLog(kind)
        self.delivered: object | None = None

    async def cursor_is_authorized(self, issuer: str, subject: str, cursor: UUID) -> bool:
        return True

    async def replay(
        self, issuer: str, subject: str, after: UUID | None = None
    ) -> tuple[_ReplayEvent, ...]:
        return tuple(self.log.after(after))

    async def wait_for_wakeup(self, timeout: float) -> bool:
        await asyncio.sleep(0.01)
        return False


class _WorkflowLifecycle:
    def __init__(self) -> None:
        self.log = _ReplayLog("workflow.revision.published")

    async def replay(
        self, issuer: str, subject: str, cursor: object | None, *, trace_context: object = None
    ) -> list[dict[str, object]]:
        return [event.payload() for event in self.log.after(cursor)]

    async def wait(self, timeout: float) -> bool:
        await asyncio.sleep(0.01)
        return False


class _TaskService(TaskProjectionService):
    def __init__(self) -> None:
        super().__init__(MemoryTaskProjectionRepository())
        self.log = _ReplayLog("task.invalidated")

    async def find_by_task_id(self, owner_scope_id: UUID, task_id: UUID) -> Any:
        return SimpleNamespace(source_kind=TaskSourceKind.WORKFLOW_INSTANCE, source_id=task_id)

    async def replay_events(
        self, owner_scope_id: UUID, source_kind: object, source_id: UUID, cursor: object
    ) -> Any:
        return [
            SimpleNamespace(event_id=event.id, as_dict=event.payload)
            for event in self.log.after(cursor)
        ]


class _RunStore:
    def __init__(self, run_id: UUID, conversation_id: UUID) -> None:
        self.conversation = SimpleNamespace(id=conversation_id, messages=[])
        self.run = SimpleNamespace(
            id=run_id, status=SimpleNamespace(value="running"), assistant_message_id=None
        )

    async def find_run(self, run_id: UUID, subject: str, issuer: str) -> tuple[Any, Any]:
        return self.conversation, self.run


class _RunPublisher:
    def __init__(self, run_id: UUID, conversation_id: UUID) -> None:
        self.run_id = run_id
        self.conversation_id = conversation_id
        self.queue: asyncio.Queue[Any] = asyncio.Queue()
        self.sequence = 0

    def emit(self) -> UUID:
        self.sequence += 1
        event = new_event("run.status", self.run_id, self.conversation_id, self.sequence, {})
        self.queue.put_nowait(event)
        return event.event_id

    async def set_memory_processing_status(self, run_id: UUID, status: str) -> None:
        return None

    async def hydrate(self, events: object) -> None:
        return None

    async def contains(self, run_id: UUID, event_id: UUID) -> bool:
        return True

    async def history(self, run_id: UUID, last_event_id: UUID | None) -> list[Any]:
        return []

    async def has_pending_memory_activity(self, run_id: UUID) -> bool:
        return True

    async def stream(self, run_id: UUID, last_event_id: UUID | None) -> AsyncIterator[Any]:
        while True:
            yield await self.queue.get()


# --- Per-endpoint harness ----------------------------------------------------


@dataclass
class _Stream:
    iterator: AsyncIterator[object]
    emit: Callable[[], UUID]


StreamOpener = Callable[[FastAPI, Request, Session, pytest.MonkeyPatch], Awaitable[_Stream]]


async def _open_approvals(
    app: FastAPI, request: Request, session: Session, monkeypatch: pytest.MonkeyPatch
) -> _Stream:
    service = _InboxService("approval.status_changed")
    app.state.aura.approval_service = service
    response = await approval_routes.stream_approval_events(request, session, None)
    return _Stream(cast(AsyncIterator[object], response.body_iterator), service.log.emit)


async def _open_notifications(
    app: FastAPI, request: Request, session: Session, monkeypatch: pytest.MonkeyPatch
) -> _Stream:
    service = _InboxService("notification.delivered")
    app.state.aura.notification_service = service
    response = await notification_routes.stream_notification_events(request, session, None)
    return _Stream(cast(AsyncIterator[object], response.body_iterator), service.log.emit)


async def _open_workflows(
    app: FastAPI, request: Request, session: Session, monkeypatch: pytest.MonkeyPatch
) -> _Stream:
    lifecycle = _WorkflowLifecycle()
    app.state.aura.workflow_lifecycle = lifecycle
    response = await workflow_routes.stream_workflow_events(request, session, None)
    return _Stream(cast(AsyncIterator[object], response.body_iterator), lifecycle.log.emit)


async def _open_tasks(
    app: FastAPI, request: Request, session: Session, monkeypatch: pytest.MonkeyPatch
) -> _Stream:
    service = _TaskService()
    app.state.aura.task_projection_service = service
    # Re-check on every poll so the test does not depend on wall-clock throttling.
    monkeypatch.setattr(task_routes, "TASK_STREAM_SESSION_RECHECK_SECONDS", 0.0)
    response = await task_routes.stream_task_events(request, uuid4(), None, session)
    return _Stream(cast(AsyncIterator[object], response.body_iterator), service.log.emit)


async def _open_runs(
    app: FastAPI, request: Request, session: Session, monkeypatch: pytest.MonkeyPatch
) -> _Stream:
    run_id, conversation_id = uuid4(), uuid4()
    publisher = _RunPublisher(run_id, conversation_id)
    app.state.aura.store = _RunStore(run_id, conversation_id)
    app.state.aura.publisher = publisher
    app.state.aura.sql_store = None
    monkeypatch.setattr(run_routes, "run_payload", lambda *_args, **_kwargs: {})
    # Re-check on every event so the test does not depend on wall-clock throttling.
    monkeypatch.setattr(run_routes, "RUN_STREAM_SESSION_RECHECK_SECONDS", 0.0)
    response = await run_routes.stream_run_events(request, run_id, session, None)
    return _Stream(cast(AsyncIterator[object], response.body_iterator), publisher.emit)


OPENERS: dict[str, StreamOpener] = {
    "approvals": _open_approvals,
    "notifications": _open_notifications,
    "runs": _open_runs,
    "tasks": _open_tasks,
    "workflows": _open_workflows,
}


@pytest.mark.asyncio
@pytest.mark.parametrize("endpoint", sorted(OPENERS))
async def test_stream_keeps_delivering_while_session_is_live(
    endpoint: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    stream = await OPENERS[endpoint](app, _request(app, session_id), session, monkeypatch)
    try:
        assert await _next_chunk(stream.iterator) is not None
        later = stream.emit()
        for _ in range(5):
            chunk = await _next_chunk(stream.iterator)
            assert chunk is not None, "stream ended while the session was live"
            if str(later) in chunk:
                break
        else:
            raise AssertionError("event emitted while the session was live was not delivered")
    finally:
        await cast(Any, stream.iterator).aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("endpoint", sorted(OPENERS))
async def test_stream_ends_after_logout_and_never_delivers_later_events(
    endpoint: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    stream = await OPENERS[endpoint](app, _request(app, session_id), session, monkeypatch)
    try:
        first = await _next_chunk(stream.iterator)
        assert first is not None

        await app.state.aura.sessions.revoke(session_id)
        after_logout = stream.emit()

        remaining = await _drain(stream.iterator)
        assert all(str(after_logout) not in chunk for chunk in remaining)
    finally:
        await cast(Any, stream.iterator).aclose()


@pytest.mark.asyncio
@pytest.mark.parametrize("endpoint", sorted(OPENERS))
async def test_stream_ends_when_session_expires_while_open(
    endpoint: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    stream = await OPENERS[endpoint](app, _request(app, session_id), session, monkeypatch)
    try:
        assert await _next_chunk(stream.iterator) is not None
        past = datetime.now(UTC) - timedelta(seconds=1)
        expired = Session(session.principal, session.csrf_token, past, session.absolute_expires_at)
        await app.state.aura.sessions.backend.put(session_id, expired)
        after_expiry = stream.emit()

        remaining = await _drain(stream.iterator)
        assert all(str(after_expiry) not in chunk for chunk in remaining)
    finally:
        await cast(Any, stream.iterator).aclose()


@pytest.mark.asyncio
async def test_approval_stream_ended_by_session_recheck_records_denied_outcome(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    stream = await _open_approvals(app, _request(app, session_id), session, monkeypatch)
    try:
        assert await _next_chunk(stream.iterator) is not None
        await app.state.aura.sessions.revoke(session_id)
        await _drain(stream.iterator)
    finally:
        await cast(Any, stream.iterator).aclose()

    outcomes = [
        dict(item.dimensions).get("outcome")
        for item in app.state.aura.metrics.measurements
        if item.component_id == approval_routes.APPROVAL_COMPONENT
        and item.metric == "approval_sse_duration_ms"
    ]
    # One metric and one span, both labelled as session-ended, not "canceled".
    assert outcomes == [approval_routes.STREAM_SESSION_REVOKED_OUTCOME] * 2
    assert approval_routes.STREAM_SESSION_REVOKED_OUTCOME not in {"canceled", "error"}


@pytest.mark.asyncio
async def test_task_stream_throttles_session_recheck(monkeypatch: pytest.MonkeyPatch) -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    request = _request(app, session_id)
    service = _TaskService()
    app.state.aura.task_projection_service = service
    monkeypatch.setattr(task_routes, "TASK_STREAM_SESSION_RECHECK_SECONDS", 60.0)
    response = await task_routes.stream_task_events(request, uuid4(), None, session)
    iterator = cast(AsyncIterator[object], response.body_iterator)
    try:
        assert await _next_chunk(iterator) is not None
        await app.state.aura.sessions.revoke(session_id)
        # Inside the re-check interval the stream keeps polling without a
        # session lookup on every 0.5s tick.
        for _ in range(2):
            assert await _next_chunk(iterator) is not None
    finally:
        await cast(Any, iterator).aclose()


@pytest.mark.asyncio
async def test_task_stream_with_default_throttle_still_ends_after_logout() -> None:
    assert task_routes.TASK_STREAM_SESSION_RECHECK_SECONDS == pytest.approx(1.0)
    app = _app()
    session_id, session = await _owner_session(app)
    service = _TaskService()
    app.state.aura.task_projection_service = service
    response = await task_routes.stream_task_events(
        _request(app, session_id), uuid4(), None, session
    )
    iterator = cast(AsyncIterator[object], response.body_iterator)
    try:
        assert await _next_chunk(iterator) is not None
        await app.state.aura.sessions.revoke(session_id)
        # The throttled re-check still ends the stream within about a second.
        remaining = await _drain(iterator, limit=6)
        assert all(chunk == ": keep-alive\n\n" for chunk in remaining)
    finally:
        await cast(Any, iterator).aclose()


# --- Helper unit tests -------------------------------------------------------


@pytest.mark.asyncio
async def test_session_recheck_accepts_live_session_without_sliding_idle_expiry() -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    backend = app.state.aura.sessions.backend
    near_idle = datetime.now(UTC) + timedelta(minutes=1)
    stored = Session(session.principal, session.csrf_token, near_idle, session.absolute_expires_at)
    await backend.put(session_id, stored)

    assert await session_still_valid(_request(app, session_id), session)
    # An open stream alone must not keep an idle session alive.
    after = await backend.get(session_id)
    assert after is not None and after.idle_expires_at == near_idle


@pytest.mark.asyncio
async def test_session_recheck_rejects_missing_foreign_and_replaced_sessions() -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    assert not await session_still_valid(_request(app, None), session)
    assert not await session_still_valid(_request(app, "unknown-session"), session)

    other_id, _other = await app.state.aura.sessions.create(Principal(ISSUER, OWNER, "Owner"))
    # A different live session cookie does not keep this stream's session alive.
    assert not await session_still_valid(_request(app, other_id), session)

    foreign_id, foreign = await app.state.aura.sessions.create(
        Principal(ISSUER, "someone-else", "Other")
    )
    assert not await session_still_valid(_request(app, foreign_id), foreign)

    absolute_past = datetime.now(UTC) - timedelta(seconds=1)
    await app.state.aura.sessions.backend.put(
        session_id,
        Session(session.principal, session.csrf_token, session.idle_expires_at, absolute_past),
    )
    assert not await session_still_valid(_request(app, session_id), session)


@pytest.mark.asyncio
async def test_session_recheck_fails_closed_when_identity_is_unconfigured() -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    request = _request(app, session_id)
    assert await session_still_valid(request, session)
    app.state.aura.settings = app.state.aura.settings.model_copy(update={"owner_subject": ""})
    assert not await session_still_valid(request, session)


@pytest.mark.asyncio
async def test_stream_guard_throttles_rechecks_within_interval() -> None:
    app = _app()
    session_id, session = await _owner_session(app)
    guard = StreamSessionGuard(_request(app, session_id), session, min_interval_seconds=60.0)
    await app.state.aura.sessions.revoke(session_id)
    # Inside the interval the connect-time validation still stands.
    assert await guard.still_valid()

    unthrottled = StreamSessionGuard(_request(app, session_id), session)
    assert not await unthrottled.still_valid()
