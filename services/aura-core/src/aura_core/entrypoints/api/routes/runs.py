"""Run command and SSE HTTP translations."""

# FastAPI dependency markers are intentionally declared at the transport edge.
# ruff: noqa: B008

import asyncio
import json
from collections.abc import AsyncIterator
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from aura_core.domains.execution.runs.events import new_event
from aura_core.domains.execution.runs.public import message_payload, run_payload
from aura_core.domains.interaction.conversations.public import (
    ActiveRunConflict,
    AgentUnavailable,
    ArchivedConversationConflict,
    ConversationNotFound,
    IdempotencyConflict,
    VersionConflict,
)
from aura_core.entrypoints.api.routes.conversations import conversation_payload, state
from aura_core.entrypoints.api.routes.dependencies import (
    StreamSessionGuard,
    require_csrf,
    require_session,
)
from aura_core.entrypoints.api.routes.run_streaming import (
    STREAM_COMPONENT,
    TERMINAL_RUN_STATUSES,
    load_stream_run,
    memory_activity_loader,
    memory_activity_payload,
    prepare_replay,
    record_event_delivery,
    record_sse_delivery,
    record_stream_span,
    serialize_event,
    sse_frame,
)
from aura_core.platform.auth import Session
from aura_core.platform.telemetry import Stopwatch, new_span_id

router = APIRouter(prefix="/api/v1/runs", tags=["Runs"])
# Run streams can deliver many deltas per second, so the per-event session
# re-check (BUGS-2) reads the session store at most once per interval.
RUN_STREAM_SESSION_RECHECK_SECONDS = 1.0


class RegenerateRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    conversationVersion: int = Field(ge=1)
    clientTimeZone: str | None = Field(default=None, min_length=1, max_length=128)


async def _regenerate_csrf(request: Request) -> Session:
    run_id = _path_uuid(request)
    trace_id = _regeneration_trace(request)
    try:
        session = await require_session(request)
        return await require_csrf(request, session, request.headers.get("x-csrf-token"))
    except HTTPException as exc:
        state(request).metrics.record_span(
            "aura.execution.run_coordinator",
            "run.regenerate",
            0.0,
            trace_id=trace_id,
            span_id=new_span_id(),
            parent_span_id=None,
            dependency="identity_authorization",
            outcome="denied",
            error_class="authorization" if exc.status_code in {401, 403} else "persistence",
            run_id=str(run_id),
        )
        state(request).metrics.increment(
            "aura.execution.run_coordinator",
            "conversation_regeneration_outcome",
            trace_id=trace_id,
            run_id=str(run_id),
            outcome="denied",
        )
        raise


def _path_uuid(request: Request) -> UUID:
    for part in request.url.path.rstrip("/").split("/"):
        try:
            return UUID(part)
        except ValueError:
            continue
    return UUID(int=0)


def _regeneration_trace(request: Request) -> str:
    """Create one fresh trace shared by a regeneration request."""

    trace_id = getattr(request.state, "regeneration_trace_id", None)
    if not isinstance(trace_id, str):
        trace_id = uuid4().hex
        request.state.regeneration_trace_id = trace_id
    return trace_id


@router.post("/{run_id}/cancel", status_code=status.HTTP_202_ACCEPTED)
async def cancel_run(
    request: Request,
    run_id: UUID,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    persistence_timer = Stopwatch()
    try:
        run = await state(request).coordinator.cancel(
            run_id,
            session.principal.subject,
            session.principal.issuer,
            idempotency_key,
        )
    except ConversationNotFound as exc:
        _record_cancel_error(request, run_id, persistence_timer.elapsed_ms())
        raise HTTPException(status_code=404, detail="run not found") from exc
    except IdempotencyConflict as exc:
        _record_cancel_error(request, run_id, persistence_timer.elapsed_ms())
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except ArchivedConversationConflict as exc:
        _record_command_error(request, run_id, "run.cancel", persistence_timer.elapsed_ms())
        raise HTTPException(status_code=409, detail="archived conversation is read-only") from exc
    state(request).metrics.increment(
        "aura.execution.run_coordinator",
        "cancellations",
        trace_id=run.id.hex,
        run_id=str(run.id),
        conversation_id=str(run.conversation_id),
        status=run.status.value,
    )
    _record_run_command(
        request,
        run.id,
        run.conversation_id,
        "run.cancel",
        persistence_timer.elapsed_ms(),
    )
    return run_payload(run)


@router.post("/{run_id}/retry", status_code=status.HTTP_202_ACCEPTED)
async def retry_run(
    request: Request,
    run_id: UUID,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    persistence_timer = Stopwatch()
    try:
        conversation, message, run = await state(request).store.retry(
            run_id, session.principal.subject, idempotency_key, session.principal.issuer
        )
    except ConversationNotFound as exc:
        _record_command_error(request, run_id, "run.retry", persistence_timer.elapsed_ms())
        raise HTTPException(status_code=404, detail="run not found") from exc
    except (
        ActiveRunConflict,
        ArchivedConversationConflict,
        IdempotencyConflict,
        AgentUnavailable,
    ) as exc:
        _record_command_error(request, run_id, "run.retry", persistence_timer.elapsed_ms())
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    metadata = {
        "trace_id": run.id.hex,
        "run_id": str(run.id),
        "conversation_id": str(run.conversation_id),
    }
    state(request).metrics.increment(
        "aura.execution.run_coordinator",
        "retries",
        retry_of_run_id=str(run.retry_of_run_id or run.id),
        **metadata,
    )
    _record_run_command(
        request,
        run.id,
        run.conversation_id,
        "run.retry",
        persistence_timer.elapsed_ms(),
    )
    state(request).metrics.increment(
        "aura.runtime.model_routing",
        "model_selection_persisted",
        provider=run.provider,
        model_id=run.model_id,
        agent_revision_id=str(run.agent_revision_id),
        model_policy_revision_id=str(run.model_policy_revision_id),
        **metadata,
    )
    await state(request).coordinator.enqueue(run)
    return {
        "conversation": conversation_payload(
            conversation, state(request).agents, state(request).personas
        ),
        "userMessage": message_payload(message),
        "run": run_payload(run),
    }


@router.post("/{run_id}/regenerate", status_code=status.HTTP_202_ACCEPTED)
async def regenerate_run(
    request: Request,
    run_id: UUID,
    body: RegenerateRunRequest,
    session: Session = Depends(_regenerate_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    trace_id = _regeneration_trace(request)
    timer = Stopwatch()
    try:
        conversation, message, run, branch = await state(request).store.regenerate(
            run_id,
            body.conversationVersion,
            idempotency_key,
            session.principal.subject,
            session.principal.issuer,
            body.clientTimeZone,
        )
    except ConversationNotFound as exc:
        _record_command_error(
            request,
            run_id,
            "run.regenerate",
            timer.elapsed_ms(),
            "not_found",
            trace_id,
        )
        _record_regeneration_outcome(request, run_id, "not_found", trace_id=trace_id)
        raise HTTPException(status_code=404, detail="run not found") from exc
    except (VersionConflict, ActiveRunConflict, ArchivedConversationConflict) as exc:
        _record_command_error(
            request,
            run_id,
            "run.regenerate",
            timer.elapsed_ms(),
            "conflict",
            trace_id,
        )
        _record_regeneration_outcome(request, run_id, "conflict", trace_id=trace_id)
        raise HTTPException(status_code=409, detail="conversation version conflict") from exc
    except IdempotencyConflict as exc:
        _record_command_error(
            request,
            run_id,
            "run.regenerate",
            timer.elapsed_ms(),
            "idempotency",
            trace_id,
        )
        _record_regeneration_outcome(request, run_id, "idempotent", trace_id=trace_id)
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except Exception:
        _record_command_error(
            request,
            run_id,
            "run.regenerate",
            timer.elapsed_ms(),
            trace_id=trace_id,
        )
        _record_regeneration_outcome(request, run_id, "error", trace_id=trace_id)
        raise
    _record_run_command(
        request,
        run.id,
        conversation.id,
        "run.regenerate",
        timer.elapsed_ms(),
        trace_id=trace_id,
        branch_id=branch.id,
        regenerated_from_run_id=run.regenerated_from_run_id,
    )
    state(request).metrics.increment(
        "aura.execution.run_coordinator",
        "conversation_regeneration_outcome",
        trace_id=trace_id,
        outcome="ok",
        conversation_id=str(conversation.id),
        run_id=str(run.id),
        branch_id=str(branch.id),
        regenerated_from_run_id=str(run.regenerated_from_run_id),
    )
    await state(request).coordinator.enqueue(run)
    return {
        "conversation": conversation_payload(
            conversation, state(request).agents, state(request).personas
        ),
        "branch": {
            "id": str(branch.id),
            "conversationId": str(branch.conversation_id),
            "parentBranchId": str(branch.parent_branch_id) if branch.parent_branch_id else None,
            "forkedFromMessageId": str(branch.forked_from_message_id)
            if branch.forked_from_message_id
            else None,
            "headMessageId": str(branch.head_message_id) if branch.head_message_id else None,
            "origin": branch.origin.value,
            "createdAt": branch.created_at.isoformat(),
        },
        "userMessage": message_payload(message),
        "run": run_payload(run),
    }


@router.get("/{run_id}/memory-activity")
async def get_run_memory_activity(
    request: Request,
    run_id: UUID,
    session: Session = Depends(require_session),
) -> dict[str, object]:
    """Return the authoritative owner-scoped memory activity snapshot.

    The memory domain owns the durable projection.  This route only performs
    authentication, invokes that public seam, and selects the identifier-only
    transport shape used to reconcile SSE activity events.
    """

    timer = Stopwatch()
    trace_id = uuid4().hex
    try:
        loader = memory_activity_loader(request)
        if loader is None:
            raise ConversationNotFound
        snapshot = await loader(run_id, session.principal.issuer, session.principal.subject)
    except (ConversationNotFound, LookupError) as exc:
        record_stream_span(
            request,
            "memory.activity.reconcile",
            timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=None,
            dependency="memory_store",
            outcome="not_found",
            error_class="run_not_found",
            run_id=str(run_id),
        )
        raise HTTPException(status_code=404, detail="run not found") from exc
    except Exception:
        record_stream_span(
            request,
            "memory.activity.reconcile",
            timer.elapsed_ms(),
            trace_id=trace_id,
            parent_span_id=None,
            dependency="memory_store",
            outcome="error",
            error_class="persistence",
            run_id=str(run_id),
        )
        raise
    record_stream_span(
        request,
        "memory.activity.reconcile",
        timer.elapsed_ms(),
        trace_id=trace_id,
        parent_span_id=None,
        dependency="memory_store",
        outcome="ok",
        run_id=str(run_id),
    )
    payload = memory_activity_payload(snapshot)
    processing_status = payload.get("processingStatus")
    if isinstance(processing_status, str):
        await state(request).publisher.set_memory_processing_status(run_id, processing_status)
    return payload


@router.get("/{run_id}/events")
async def stream_run_events(
    request: Request,
    run_id: UUID,
    session: Session = Depends(require_session),
    last_event_id: UUID | None = Header(default=None, alias="Last-Event-ID"),
) -> Response:
    connection_timer = Stopwatch()
    trace_id = uuid4().hex
    connection_span_id = new_span_id()
    # The session dependency has authorized this request before the handler
    # runs. Establish the root before any owner-scoped dependency call so
    # reconciliation and replay failures always have a valid parent.
    record_stream_span(
        request,
        "sse.connect",
        connection_timer.elapsed_ms(),
        trace_id=trace_id,
        span_id=connection_span_id,
        parent_span_id=None,
        dependency="sse_client",
        outcome="ok",
        run_id=str(run_id),
    )
    conversation, run = await load_stream_run(
        request,
        run_id,
        session,
        connection_timer=connection_timer,
        trace_id=trace_id,
        connection_span_id=connection_span_id,
    )
    assistant = next(
        (item for item in conversation.messages if item.id == run.assistant_message_id), None
    )
    snapshot = new_event(
        "run.snapshot",
        run.id,
        conversation.id,
        0,
        {
            "run": run_payload(run, include_attachments=True),
            "assistantMessage": message_payload(assistant) if assistant else None,
        },
    )
    publisher = state(request).publisher
    replay, stream_metadata = await prepare_replay(
        request,
        run_id,
        run,
        conversation,
        last_event_id,
        connection_timer=connection_timer,
        trace_id=trace_id,
        connection_span_id=connection_span_id,
    )
    guard = StreamSessionGuard(
        request, session, min_interval_seconds=RUN_STREAM_SESSION_RECHECK_SECONDS
    )

    async def generate() -> AsyncIterator[str]:
        # This event is reconstructed from authoritative persisted run state
        # on every connection. It intentionally has no SSE id so it cannot
        # replace the cursor into durable event history.
        snapshot_timer = Stopwatch()
        snapshot_payload = json.dumps(snapshot.payload(), separators=(",", ":"))
        state(request).metrics.increment(STREAM_COMPONENT, "events_delivered", **stream_metadata)
        record_sse_delivery(
            request, stream_metadata, connection_span_id, snapshot_timer.elapsed_ms()
        )
        yield f"event: {snapshot.event_type}\ndata: {snapshot_payload}\n\n"
        await asyncio.sleep(0)
        if (
            not replay
            and run.status.value in TERMINAL_RUN_STATUSES
            and not await publisher.has_pending_memory_activity(run_id)
        ):
            return
        async for event in publisher.stream(run_id, last_event_id):
            # Logout or expiry while streaming ends the stream (BUGS-2).
            if not await guard.still_valid():
                return
            delivery_timer = Stopwatch()
            payload = serialize_event(
                request, event, delivery_timer, stream_metadata, connection_span_id
            )
            record_event_delivery(
                request, event, delivery_timer, stream_metadata, connection_span_id
            )
            yield sse_frame(event, payload)
            await asyncio.sleep(0)

    return StreamingResponse(
        generate(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


def _record_cancel_error(request: Request, run_id: UUID, duration_ms: float) -> None:
    _record_command_error(request, run_id, "run.cancel", duration_ms)
    state(request).metrics.increment(
        "aura.execution.run_coordinator",
        "errors",
        trace_id=run_id.hex,
        run_id=str(run_id),
        error_class="cancel",
    )


def _record_command_error(
    request: Request,
    run_id: UUID,
    operation: str,
    duration_ms: float,
    error_class: str | None = None,
    trace_id: str | None = None,
    parent_span_id: str | None = None,
) -> None:
    state(request).metrics.record_span(
        "aura.execution.run_coordinator",
        operation,
        duration_ms,
        trace_id=trace_id or run_id.hex,
        span_id=new_span_id(),
        parent_span_id=parent_span_id,
        dependency="conversation_store",
        outcome="error",
        error_class=error_class or ("cancel" if operation == "run.cancel" else "persistence"),
        run_id=str(run_id),
    )


def _record_regeneration_outcome(
    request: Request,
    run_id: UUID,
    outcome: str,
    *,
    trace_id: str | None = None,
    conversation_id: UUID | None = None,
    branch_id: UUID | None = None,
    created_run_id: UUID | None = None,
    regenerated_from_run_id: UUID | None = None,
) -> None:
    attributes: dict[str, str] = {
        "trace_id": trace_id or run_id.hex,
        "run_id": str(created_run_id or run_id),
        "regenerated_from_run_id": str(regenerated_from_run_id or run_id),
        "outcome": outcome,
    }
    if conversation_id is not None:
        attributes["conversation_id"] = str(conversation_id)
    if branch_id is not None:
        attributes["branch_id"] = str(branch_id)
    state(request).metrics.increment(
        "aura.execution.run_coordinator",
        "conversation_regeneration_outcome",
        **attributes,
    )


def _record_run_command(
    request: Request,
    run_id: UUID,
    conversation_id: UUID,
    operation: str,
    duration_ms: float,
    *,
    trace_id: str | None = None,
    parent_span_id: str | None = None,
    branch_id: UUID | None = None,
    regenerated_from_run_id: UUID | None = None,
) -> None:
    trace_id = trace_id or run_id.hex
    root_id = new_span_id()
    lineage: dict[str, str] = {}
    if branch_id:
        lineage["branch_id"] = str(branch_id)
    if regenerated_from_run_id:
        lineage["regenerated_from_run_id"] = str(regenerated_from_run_id)
    state(request).metrics.record_span(
        "aura.execution.run_coordinator",
        operation,
        duration_ms,
        trace_id=trace_id,
        span_id=root_id,
        parent_span_id=parent_span_id,
        dependency="conversation_store",
        outcome="ok",
        run_id=str(run_id),
        conversation_id=str(conversation_id),
        **lineage,
    )
    state(request).metrics.record_span(
        "aura.interaction.conversation_persistence",
        "conversation.persist",
        duration_ms,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=root_id,
        dependency="postgresql",
        outcome="ok",
        run_id=str(run_id),
        conversation_id=str(conversation_id),
        **lineage,
    )
