"""Run SSE and memory-activity transport helpers used by the run routes."""

import json
from collections.abc import Awaitable, Callable
from datetime import date, datetime
from enum import Enum
from typing import Any, cast
from uuid import UUID

from fastapi import HTTPException, Request

from aura_core.domains.interaction.conversations.public import ConversationNotFound
from aura_core.entrypoints.api.routes.conversations import state
from aura_core.platform.auth import Session
from aura_core.platform.telemetry import Stopwatch, new_span_id

STREAM_COMPONENT = "aura.runtime.stream_delivery"
# A run in one of these states produces no further durable events.
TERMINAL_RUN_STATUSES = frozenset({"canceled", "completed", "failed", "interrupted"})
# These events are delivered without an SSE id so they never become the
# browser's cursor into durable event history.
UNCURSORED_EVENT_TYPES = frozenset({"heartbeat", "model.thinking.delta"})
_MEMORY_ACTIVITY_STATUSES = frozenset({"queued", "completed", "failed"})
_MEMORY_ACTIVITY_ITEM_FIELDS = (
    "id",
    "action",
    "status",
    "scope",
    "candidateId",
    "memoryId",
    "memoryRevisionId",
    "policyRevisionId",
    "embeddingGenerationId",
    "reconciliationStatus",
    "occurredAt",
)


def record_stream_span(
    request: Request,
    operation: str,
    duration_ms: float,
    *,
    trace_id: str,
    parent_span_id: str | None,
    dependency: str,
    outcome: str,
    span_id: str | None = None,
    **attributes: str,
) -> None:
    """Record one stream-delivery span; ``attributes`` pass through unchanged."""

    state(request).metrics.record_span(
        STREAM_COMPONENT,
        operation,
        duration_ms,
        trace_id=trace_id,
        span_id=span_id or new_span_id(),
        parent_span_id=parent_span_id,
        dependency=dependency,
        outcome=outcome,
        **attributes,
    )


def memory_activity_payload(value: object) -> dict[str, object]:
    """Translate Core's snapshot DTO without leaking private memory content."""

    if isinstance(value, dict):
        source = cast(dict[str, object], value)
    else:
        source = {
            "runId": getattr(value, "run_id", None),
            "processingStatus": getattr(value, "processing_status", "settled"),
            "items": getattr(value, "items", ()),
            "lastEventId": getattr(value, "last_event_id", None),
            "reconciledAt": getattr(value, "reconciled_at", None),
        }
    items = source.get("items", ())
    rendered_items: list[dict[str, object]] = []
    raw_items = (
        cast(list[object] | tuple[object, ...], items) if isinstance(items, (list, tuple)) else ()
    )
    for item in raw_items:
        if isinstance(item, dict):
            rendered = cast(dict[str, object], item.copy())
        else:
            rendered = {
                "id": getattr(item, "id", None),
                "action": getattr(item, "action", None),
                "status": getattr(item, "status", None),
                "scope": getattr(item, "scope", None),
                "candidateId": getattr(item, "candidate_id", None),
                "memoryId": getattr(item, "memory_id", None),
                "memoryRevisionId": getattr(item, "memory_revision_id", None),
                "policyRevisionId": getattr(item, "policy_revision_id", None),
                "embeddingGenerationId": getattr(item, "embedding_generation_id", None),
                "reconciliationStatus": getattr(item, "reconciliation_status", "authoritative"),
                "occurredAt": getattr(item, "occurred_at", None),
            }
        # Activity snapshots are identifier-only.  Explicitly select the
        # contract fields instead of serializing arbitrary provider/domain
        # objects returned by a repository.
        rendered = {key: rendered.get(key) for key in _MEMORY_ACTIVITY_ITEM_FIELDS}
        rendered_items.append(cast(dict[str, object], json_safe(rendered)))
    return {
        "runId": json_safe(source.get("runId")),
        "processingStatus": json_safe(source.get("processingStatus", "settled")),
        "items": rendered_items,
        "lastEventId": json_safe(source.get("lastEventId")),
        "reconciledAt": json_safe(source.get("reconciledAt")),
    }


def json_safe(value: object) -> object:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        mapping = cast(dict[object, object], value)
        return {str(key): json_safe(item) for key, item in mapping.items()}
    if isinstance(value, (list, tuple)):
        items = cast(list[object] | tuple[object, ...], value)
        return [json_safe(item) for item in items]
    return value


def memory_activity_loader(request: Request) -> Callable[..., Awaitable[Any]] | None:
    """Return the optional owner-scoped memory activity seam, if the store has one."""

    loader = getattr(state(request).store, "get_run_memory_activity", None)
    return cast(Callable[..., Awaitable[Any]], loader) if callable(loader) else None


async def memory_processing_status(
    request: Request,
    run_id: UUID,
    session: Session,
    *,
    conversation_id: UUID,
    trace_id: str,
    parent_span_id: str | None,
) -> str | None:
    timer = Stopwatch()
    loader = memory_activity_loader(request)
    if loader is None:
        return None
    ids = {"run_id": str(run_id), "conversation_id": str(conversation_id)}
    try:
        snapshot = await loader(run_id, session.principal.issuer, session.principal.subject)
    except LookupError:
        record_stream_span(
            request,
            "memory.activity.reconcile",
            timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=parent_span_id,
            dependency="memory_store",
            outcome="not_found",
            error_class="run_not_found",
            **ids,
        )
        return None
    except Exception:
        record_stream_span(
            request,
            "memory.activity.reconcile",
            timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=parent_span_id,
            dependency="memory_store",
            outcome="error",
            error_class="persistence",
            **ids,
        )
        raise
    payload = memory_activity_payload(snapshot)
    record_stream_span(
        request,
        "memory.activity.reconcile",
        timer.elapsed_ms(),
        trace_id=trace_id,
        parent_span_id=parent_span_id,
        dependency="memory_store",
        outcome="ok",
        **ids,
    )
    value = payload.get("processingStatus")
    return value if isinstance(value, str) else None


async def load_stream_run(
    request: Request,
    run_id: UUID,
    session: Session,
    *,
    connection_timer: Stopwatch,
    trace_id: str,
    connection_span_id: str,
) -> tuple[Any, Any]:
    """Load the owner's run for a stream and reconcile its memory processing status."""

    try:
        conversation, run = await state(request).store.find_run(
            run_id, session.principal.subject, session.principal.issuer
        )
    except ConversationNotFound as exc:
        record_stream_span(
            request,
            "sse.connect",
            connection_timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=connection_span_id,
            dependency="conversation_store",
            outcome="error",
            error_class="not_found",
            run_id=str(run_id),
        )
        raise HTTPException(status_code=404, detail="run not found") from exc
    # Reconnect reconciliation comes from the authoritative owner-scoped
    # projection, never from browser event payloads.  Older test doubles may
    # not expose the optional seam; in that case the publisher derives state
    # from durable activity events.
    memory_status = await memory_processing_status(
        request,
        run_id,
        session,
        conversation_id=conversation.id,
        trace_id=trace_id,
        parent_span_id=connection_span_id,
    )
    if memory_status is not None:
        await state(request).publisher.set_memory_processing_status(run_id, memory_status)
    return conversation, run


async def prepare_replay(
    request: Request,
    run_id: UUID,
    run: Any,
    conversation: Any,
    last_event_id: UUID | None,
    *,
    connection_timer: Stopwatch,
    trace_id: str,
    connection_span_id: str,
) -> tuple[Any, dict[str, str]]:
    """Hydrate durable history and return the replay plus the stream's metadata.

    Raises 410 when the client's ``Last-Event-ID`` cursor is no longer held.
    """

    publisher = state(request).publisher
    replay_timer = Stopwatch()
    sql_store = getattr(state(request), "sql_store", None)
    try:
        if sql_store is not None:
            await publisher.hydrate(await sql_store.event_history(run_id))
    except Exception:
        record_stream_span(
            request,
            "memory.activity.replay",
            replay_timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=connection_span_id,
            dependency="event_store",
            outcome="error",
            error_class="database",
            run_id=str(run.id),
            conversation_id=str(conversation.id),
        )
        raise
    # The request root was emitted before dependency calls. Expired-cursor
    # telemetry is a child of that root even though the request returns 410.
    stream_metadata = {
        "trace_id": trace_id,
        "run_id": str(run.id),
        "conversation_id": str(conversation.id),
    }
    state(request).metrics.increment(STREAM_COMPONENT, "sse_connections", **stream_metadata)
    if last_event_id is not None and not await publisher.contains(run_id, last_event_id):
        record_stream_span(
            request,
            "memory.activity.cursor_expired",
            connection_timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=connection_span_id,
            dependency="event_store",
            outcome="expired",
            error_class="cursor_expired",
            run_id=str(run_id),
            conversation_id=str(conversation.id),
        )
        raise HTTPException(status_code=410, detail="event cursor is no longer available")
    replay = await publisher.history(run_id, last_event_id)
    replay_duration_ms = replay_timer.elapsed_ms()

    if last_event_id is not None:
        record_reconnect_replay(request, replay_duration_ms, stream_metadata, connection_span_id)
    return replay, stream_metadata


def record_reconnect_replay(
    request: Request,
    replay_duration_ms: float,
    stream_metadata: dict[str, str],
    connection_span_id: str,
) -> None:
    """Record the reconnect counter and its replay spans for a resumed stream."""

    state(request).metrics.increment(STREAM_COMPONENT, "sse_reconnects", **stream_metadata)
    for operation in ("sse.reconnect", "memory.activity.replay"):
        record_stream_span(
            request,
            operation,
            replay_duration_ms,
            trace_id=stream_metadata["trace_id"],
            parent_span_id=connection_span_id,
            dependency="event_store",
            outcome="ok",
            run_id=stream_metadata["run_id"],
            conversation_id=stream_metadata["conversation_id"],
        )


def serialize_event(
    request: Request,
    event: Any,
    delivery_timer: Stopwatch,
    stream_metadata: dict[str, str],
    connection_span_id: str,
) -> str:
    """Serialize one event's payload, recording a serialization error span on failure."""

    try:
        return json.dumps(event.payload(), separators=(",", ":"))
    except Exception:
        record_stream_span(
            request,
            "sse.deliver",
            delivery_timer.elapsed_ms(),
            trace_id=stream_metadata["trace_id"],
            parent_span_id=connection_span_id,
            dependency="sse_client",
            outcome="error",
            error_class="serialization",
            run_id=stream_metadata["run_id"],
            conversation_id=stream_metadata["conversation_id"],
        )
        raise


def sse_frame(event: Any, payload: str) -> str:
    """Format one durable or transient event as an SSE frame."""

    cursor = "" if event.event_type in UNCURSORED_EVENT_TYPES else f"id: {event.event_id}\n"
    return f"{cursor}event: {event.event_type}\ndata: {payload}\n\n"


def record_event_delivery(
    request: Request,
    event: Any,
    delivery_timer: Stopwatch,
    stream_metadata: dict[str, str],
    connection_span_id: str,
) -> None:
    """Record delivery metrics for one streamed event before it is yielded."""

    metrics = state(request).metrics
    metrics.increment(STREAM_COMPONENT, "events_delivered", **stream_metadata)
    if event.event_type == "model.thinking.delta":
        # Reasoning text is intentionally excluded from metrics and
        # logs; only the bounded lifecycle outcome is observable.
        metrics.increment(
            STREAM_COMPONENT,
            "thinking_stream_outcome",
            outcome="delivered",
            **stream_metadata,
        )
    if event.event_type == "memory.activity":
        activity_status = event.data.get("status")
        activity_status = (
            activity_status
            if isinstance(activity_status, str) and activity_status in _MEMORY_ACTIVITY_STATUSES
            else "unknown"
        )
        metrics.observe(
            STREAM_COMPONENT,
            "memory_activity_delivery_duration_ms",
            delivery_timer.elapsed_ms(),
            status=activity_status,
            **stream_metadata,
        )
        metrics.increment(
            STREAM_COMPONENT,
            "memory_activity_delivery_outcome",
            outcome="ok",
            status=activity_status,
            **stream_metadata,
        )
    record_sse_delivery(request, stream_metadata, connection_span_id, delivery_timer.elapsed_ms())


def record_sse_delivery(
    request: Request,
    stream_metadata: dict[str, str],
    connection_span_id: str,
    duration_ms: float,
) -> None:
    record_stream_span(
        request,
        "sse.deliver",
        duration_ms,
        trace_id=stream_metadata["trace_id"],
        parent_span_id=connection_span_id,
        dependency="sse_client",
        outcome="ok",
        run_id=stream_metadata["run_id"],
        conversation_id=stream_metadata["conversation_id"],
    )
