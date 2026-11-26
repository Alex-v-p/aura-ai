"""Owner-authenticated HTTP translation for bounded manual workflows."""

# FastAPI dependency markers are intentionally declared at the transport edge.
# ruff: noqa: B008, E501

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import cast
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from aura_core.bootstrap.workflow_uow import (
    AdmissionGatedWorkflowApplication,
    WorkflowAdmissionUnavailable,
    WorkflowLifecycleCursorExpired,
    WorkflowLifecycleCursorNotFound,
)
from aura_core.domains.automation.workflows.public import (
    InputField,
    WorkflowAuthoritySnapshot,
    WorkflowCreateDraftCommand,
    WorkflowDeletionScope,
    WorkflowIdempotencyConflict,
    WorkflowNotFound,
    WorkflowRevision,
    WorkflowStep,
    WorkflowTraceContext,
    WorkflowTransitionError,
    WorkflowValidationError,
    WorkflowVersionConflict,
)
from aura_core.entrypoints.api.errors import DomainErrorRule, map_domain_error
from aura_core.entrypoints.api.routes import workflow_payloads as payloads
from aura_core.entrypoints.api.routes.dependencies import (
    StreamSessionGuard,
    require_csrf,
    require_session,
)
from aura_core.entrypoints.api.state import AppState
from aura_core.platform.auth import Session

router = APIRouter(prefix="/api/v1/workflows", tags=["Workflows"])


class WorkflowCommand(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    expected_version: int = Field(alias="expectedVersion", ge=1)


class StartWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    revision_id: UUID = Field(alias="revisionId")
    input: dict[str, str] = Field(default_factory=dict)


class ResolveWorkflowRequest(WorkflowCommand):
    action: str
    step_execution_id: UUID = Field(alias="stepExecutionId")


class CreateWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    display_name: str = Field(alias="displayName", min_length=1, max_length=160)
    input_fields: list[dict[str, str]] = Field(alias="inputFields", max_length=16)
    steps: list[dict[str, object]] = Field(min_length=1, max_length=8)


class CloneWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    revision_id: UUID = Field(alias="revisionId")
    expected_definition_version: int = Field(alias="expectedDefinitionVersion", ge=1)


class UpdateWorkflowRequest(CreateWorkflowRequest):
    expected_version: int = Field(alias="expectedVersion", ge=1)


class DeleteWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)
    scope: str
    expected_version: int = Field(alias="expectedVersion", ge=1)


def _state(request: Request) -> AppState:
    return cast(AppState, request.app.state.aura)


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


def _revision(
    body: CreateWorkflowRequest, *, workflow_id: UUID, issuer: str, subject: str,
    revision_id: UUID | None = None,
) -> WorkflowRevision:
    fields, steps = _workflow_parts(body)
    return WorkflowRevision(
        revision_id or uuid4(), workflow_id, issuer, subject, body.display_name,
        fields, steps,
    )


def _workflow_parts(
    body: CreateWorkflowRequest,
) -> tuple[tuple[InputField, ...], tuple[WorkflowStep, ...]]:
    """Parse the owner-supplied definition; malformed input is a public validation error."""
    try:
        return payloads.parse_workflow_parts(body.input_fields, body.steps)
    except WorkflowValidationError:
        raise
    except (KeyError, TypeError, ValueError) as exc:
        raise WorkflowValidationError("workflow definition is invalid") from exc


_ERROR_RULES = (
    DomainErrorRule((WorkflowNotFound,), 404, "workflow resource not found"),
    DomainErrorRule((WorkflowAdmissionUnavailable,), 503, "workflow admission is disabled"),
    DomainErrorRule(
        (WorkflowLifecycleCursorNotFound,), 404, "workflow lifecycle cursor was not found"
    ),
    DomainErrorRule(
        (WorkflowLifecycleCursorExpired,), 410, "workflow lifecycle cursor has expired"
    ),
    DomainErrorRule(
        (WorkflowTransitionError, WorkflowVersionConflict, WorkflowIdempotencyConflict), 409
    ),
    DomainErrorRule((WorkflowValidationError,), 422),
)


def _error(exc: Exception) -> HTTPException:
    return map_domain_error(exc, _ERROR_RULES)


def _service(request: Request) -> AdmissionGatedWorkflowApplication:
    return _state(request).workflow_service


def _owner(session: Session) -> tuple[str, str]:
    return session.principal.issuer, session.principal.subject


def _trace_context(request: Request) -> WorkflowTraceContext:
    """Create one opaque trace parent for each production HTTP command."""

    del request
    return WorkflowTraceContext(trace_id=uuid4().hex)


@router.get("")
async def list_workflows(request: Request, response: Response, session: Session = Depends(require_session)) -> dict[str, object]:
    _no_store(response)
    try:
        page = await _service(request).list_definitions(
            *_owner(session), trace_context=_trace_context(request)
        )
    except Exception as exc:
        raise _error(exc) from exc
    items = payloads.page_items(page)
    return {"items": [payloads.definition_public(item) for item in items], "nextCursor": payloads.next_cursor(page)}


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_workflow(
    request: Request, response: Response, body: CreateWorkflowRequest,
    session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    issuer, subject = _owner(session)
    try:
        service = _service(request)
        fields, steps = _workflow_parts(body)
        result = await service.create_draft_command(
            WorkflowCreateDraftCommand(
                issuer=issuer, subject=subject,
                display_name=body.display_name,
                input_fields=fields,
                steps=steps,
            ),
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        )
        item = result.revision
    except Exception as exc:
        raise _error(exc) from exc
    return payloads.draft_public(item)


@router.get("/stream")
async def stream_workflow_events(
    request: Request,
    session: Session = Depends(require_session),
    last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
) -> StreamingResponse:
    state = _state(request)
    issuer, subject = _owner(session)
    trace_context = _trace_context(request)
    cursor: UUID | None = None
    if last_event_id is not None:
        try:
            cursor = UUID(last_event_id)
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, "Last-Event-ID must be a UUID") from exc
    try:
        await state.workflow_lifecycle.replay(
            issuer, subject, cursor, trace_context=trace_context
        )
    except Exception as exc:
        raise _error(exc) from exc
    guard = StreamSessionGuard(request, session)

    async def generate() -> AsyncIterator[str]:
        replay_cursor: object | None = cursor
        try:
            while True:
                events = await state.workflow_lifecycle.replay(
                    issuer, subject, replay_cursor,
                    trace_context=trace_context,
                )
                for event in events:
                    event_id = event.get("eventId") or event.get("event_id")
                    if event_id is None:
                        continue
                    replay_cursor = UUID(str(event_id))
                    payload = payloads.event_public(event)
                    yield f"id: {event_id}\nevent: {payload.get('eventType', 'workflow.lifecycle')}\ndata: {json.dumps(payload, separators=(',', ':'))}\n\n"
                    await asyncio.sleep(0)
                woke = await state.workflow_lifecycle.wait(15.0)
                # Logout or expiry during the wait, or while the heartbeat was
                # being sent, ends the stream before any later event (BUGS-2).
                if not await guard.still_valid():
                    return
                if not woke:
                    heartbeat = {"schemaVersion": 1, "eventType": "heartbeat", "occurredAt": datetime.now(UTC).isoformat()}
                    yield f"event: heartbeat\ndata: {json.dumps(heartbeat, separators=(',', ':'))}\n\n"
                    if not await guard.still_valid():
                        return
        except asyncio.CancelledError:
            raise
    return StreamingResponse(
        generate(), media_type="text/event-stream",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@router.get("/{workflow_id:uuid}")
async def get_workflow(request: Request, workflow_id: UUID, response: Response, session: Session = Depends(require_session)) -> dict[str, object]:
    _no_store(response)
    try:
        return payloads.definition_public(await _service(request).get_definition(*_owner(session), workflow_id))
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/drafts", status_code=status.HTTP_201_CREATED)
async def clone_workflow_draft(
    request: Request, workflow_id: UUID, body: CloneWorkflowRequest, response: Response,
    session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        item = await _service(request).clone_draft_in_workflow(
            *_owner(session), workflow_id, revision_id=body.revision_id,
            expected_definition_version=body.expected_definition_version,
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        )
        return payloads.draft_public(item)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/{workflow_id:uuid}/drafts/{draft_id:uuid}")
async def get_workflow_draft(
    request: Request, workflow_id: UUID, draft_id: UUID, response: Response,
    session: Session = Depends(require_session),
) -> dict[str, object]:
    _no_store(response)
    try:
        return payloads.draft_public(await _service(request).get_revision_in_workflow(
            *_owner(session), workflow_id, draft_id
        ))
    except Exception as exc:
        raise _error(exc) from exc


@router.patch("/{workflow_id:uuid}/drafts/{draft_id:uuid}")
async def update_workflow_draft(
    request: Request, workflow_id: UUID, draft_id: UUID, body: UpdateWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    issuer, subject = _owner(session)
    try:
        updated = await _service(request).update_draft_in_workflow(
            _revision(body, workflow_id=workflow_id, issuer=issuer, subject=subject, revision_id=draft_id),
            workflow_id=workflow_id, expected_version=body.expected_version,
            issuer=issuer, subject=subject, idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        )
        return payloads.draft_public(updated)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/drafts/{draft_id:uuid}/validate")
async def validate_workflow_draft(
    request: Request, workflow_id: UUID, draft_id: UUID, body: WorkflowCommand,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        await _service(request).get_revision_in_workflow(*_owner(session), workflow_id, draft_id)
        result = await _service(request).validate_draft(
            *_owner(session), draft_id, expected_version=body.expected_version,
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        )
        return payloads.validation_public(result)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/drafts/{draft_id:uuid}/publish", status_code=status.HTTP_201_CREATED)
async def publish_workflow_draft(
    request: Request, workflow_id: UUID, draft_id: UUID, body: WorkflowCommand,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        await _service(request).get_revision_in_workflow(*_owner(session), workflow_id, draft_id)
        return payloads.revision_public(await _service(request).publish(
            draft_id, expected_version=body.expected_version, issuer=session.principal.issuer,
            subject=session.principal.subject,
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        ))
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/{workflow_id:uuid}/revisions/{revision_id:uuid}")
async def get_workflow_revision(
    request: Request, workflow_id: UUID, revision_id: UUID, response: Response,
    session: Session = Depends(require_session),
) -> dict[str, object]:
    _no_store(response)
    try:
        return payloads.revision_public(await _service(request).get_revision_in_workflow(
            *_owner(session), workflow_id, revision_id
        ))
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/retire")
async def retire_workflow(request: Request, workflow_id: UUID, body: WorkflowCommand, response: Response, session: Session = Depends(require_csrf), idempotency_key: UUID = Header(alias="Idempotency-Key")) -> dict[str, object]:
    _no_store(response)
    try:
        await _service(request).retire_definition(
            *_owner(session), workflow_id, expected_version=body.expected_version,
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        )
        return payloads.definition_public(await _service(request).get_definition(*_owner(session), workflow_id))
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/revisions/{revision_id:uuid}/retire")
async def retire_revision(request: Request, workflow_id: UUID, revision_id: UUID, body: WorkflowCommand, response: Response, session: Session = Depends(require_csrf), idempotency_key: UUID = Header(alias="Idempotency-Key")) -> dict[str, object]:
    _no_store(response)
    try:
        await _service(request).get_revision_in_workflow(*_owner(session), workflow_id, revision_id)
        return payloads.revision_public(await _service(request).retire_revision(
            *_owner(session), revision_id, expected_version=body.expected_version,
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        ))
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances", status_code=status.HTTP_202_ACCEPTED)
async def start_workflow(request: Request, workflow_id: UUID, body: StartWorkflowRequest, response: Response, session: Session = Depends(require_csrf), idempotency_key: UUID = Header(alias="Idempotency-Key")) -> dict[str, object]:
    _no_store(response)
    try:
        issuer, subject = _owner(session)
        await _service(request).get_revision_in_workflow(
            issuer, subject, workflow_id, body.revision_id
        )
        item = await _service(request).admit(
            issuer,
            subject,
            body.revision_id,
            input_values=body.input,
            idempotency_key=str(idempotency_key),
            authority=WorkflowAuthoritySnapshot(issuer, subject),
            trace_context=_trace_context(request),
        )
        state = await _service(request).get_state_in_workflow(
            issuer, subject, workflow_id, item.id
        )
        return payloads.instance_public(state)
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/{workflow_id:uuid}/instances")
async def list_workflow_instances(
    request: Request, workflow_id: UUID, response: Response,
    session: Session = Depends(require_session),
    limit: int = 50, cursor: str | None = None,
) -> dict[str, object]:
    _no_store(response)
    if not 1 <= limit <= 100:
        raise HTTPException(422, "workflow page limit is out of bounds")
    try:
        page = await _service(request).list_instances_in_workflow(
            *_owner(session), workflow_id, limit=limit, cursor=cursor,
        )
        items = payloads.page_items(page)
        return {"items": [payloads.instance_summary_public(item) for item in items], "nextCursor": payloads.next_cursor(page)}
    except Exception as exc:
        raise _error(exc) from exc


@router.get("/{workflow_id:uuid}/instances/{instance_id:uuid}")
async def get_instance(request: Request, workflow_id: UUID, instance_id: UUID, response: Response, session: Session = Depends(require_session)) -> dict[str, object]:
    _no_store(response)
    try:
        return payloads.instance_public(await _service(request).get_state_in_workflow(
            *_owner(session), workflow_id, instance_id
        ))
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances/{instance_id:uuid}/cancel", status_code=status.HTTP_202_ACCEPTED)
async def cancel_instance(request: Request, workflow_id: UUID, instance_id: UUID, body: WorkflowCommand, response: Response, session: Session = Depends(require_csrf), idempotency_key: UUID = Header(alias="Idempotency-Key")) -> dict[str, object]:
    _no_store(response)
    try:
        await _service(request).get_instance_in_workflow(*_owner(session), workflow_id, instance_id)
        result = await _service(request).cancel(
            *_owner(session), instance_id, expected_version=body.expected_version,
            idempotency_key=str(idempotency_key),
            trace_context=_trace_context(request),
        )
        return payloads.instance_public(getattr(result, "instance", result))
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances/{instance_id:uuid}/resolve")
async def resolve_instance(request: Request, workflow_id: UUID, instance_id: UUID, body: ResolveWorkflowRequest, response: Response, session: Session = Depends(require_csrf), idempotency_key: UUID = Header(alias="Idempotency-Key")) -> dict[str, object]:
    _no_store(response)
    try:
        service = _service(request)
        await service.get_instance_in_workflow(*_owner(session), workflow_id, instance_id)
        if body.action == "request_replay":
            result = await service.request_replay(
                *_owner(session), instance_id, expected_version=body.expected_version,
                step_execution_id=str(body.step_execution_id),
                idempotency_key=str(idempotency_key),
                trace_context=_trace_context(request),
            )
        elif body.action == "settle_failed":
            result = await service.settle_failed(
                *_owner(session), instance_id, expected_version=body.expected_version,
                step_execution_id=str(body.step_execution_id),
                idempotency_key=str(idempotency_key),
                trace_context=_trace_context(request),
            )
        elif body.action in {"reconcile_completed", "reconcile_failed"}:
            result = await service.reconcile(
                *_owner(session), instance_id, expected_version=body.expected_version,
                confirmed=body.action == "reconcile_completed",
                step_execution_id=str(body.step_execution_id),
                idempotency_key=str(idempotency_key),
                trace_context=_trace_context(request),
            )
        else:
            raise WorkflowValidationError("unsupported workflow resolution action")
        return payloads.instance_public(getattr(result, "instance", result))
    except Exception as exc:
        raise _error(exc) from exc


async def _delete_workflow_resource(
    request: Request, workflow_id: UUID, target_id: UUID, body: DeleteWorkflowRequest,
    scope: WorkflowDeletionScope, session: Session, idempotency_key: UUID,
) -> dict[str, object]:
    service = _service(request)
    issuer, subject = _owner(session)
    if body.scope != payloads.deletion_contract_scope(scope):
        raise WorkflowValidationError("workflow deletion scope is invalid")
    receipt = await service.delete_receipt(
        issuer, subject, workflow_id, target_id, scope=scope,
        expected_version=body.expected_version,
        idempotency_key=str(idempotency_key),
        trace_context=_trace_context(request),
    )
    return payloads.deletion_receipt(scope, receipt)


@router.post("/{workflow_id:uuid}/drafts/{draft_id:uuid}/deletions")
async def delete_workflow_draft(
    request: Request, workflow_id: UUID, draft_id: UUID, body: DeleteWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, draft_id, body, WorkflowDeletionScope.DRAFT, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/deletions")
async def delete_workflow_definition(
    request: Request, workflow_id: UUID, body: DeleteWorkflowRequest, response: Response,
    session: Session = Depends(require_csrf), idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, workflow_id, body, WorkflowDeletionScope.RETIRED_DEFINITION, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/revisions/{revision_id:uuid}/deletions")
async def delete_workflow_revision(
    request: Request, workflow_id: UUID, revision_id: UUID, body: DeleteWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, revision_id, body, WorkflowDeletionScope.PUBLISHED_REVISION, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances/{instance_id:uuid}/deletions")
async def delete_workflow_instance_state(
    request: Request, workflow_id: UUID, instance_id: UUID, body: DeleteWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, instance_id, body, WorkflowDeletionScope.TERMINAL_INSTANCE, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances/{instance_id:uuid}/history-deletions")
async def delete_workflow_instance_history(
    request: Request, workflow_id: UUID, instance_id: UUID, body: DeleteWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, instance_id, body, WorkflowDeletionScope.INSTANCE_HISTORY, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances/{instance_id:uuid}/result-deletions")
async def delete_workflow_instance_result(
    request: Request, workflow_id: UUID, instance_id: UUID, body: DeleteWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, instance_id, body, WorkflowDeletionScope.INSTANCE_RESULT, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


@router.post("/{workflow_id:uuid}/instances/{instance_id:uuid}/checkpoint-deletions")
async def delete_workflow_instance_checkpoints(
    request: Request, workflow_id: UUID, instance_id: UUID, body: DeleteWorkflowRequest,
    response: Response, session: Session = Depends(require_csrf),
    idempotency_key: UUID = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    _no_store(response)
    try:
        return await _delete_workflow_resource(request, workflow_id, instance_id, body, WorkflowDeletionScope.INSTANCE_CHECKPOINTS, session, idempotency_key)
    except Exception as exc:
        raise _error(exc) from exc


# Re-exported for boundary tests that exercise these mappers directly.
_event_public = payloads.event_public
_deletion_receipt = payloads.deletion_receipt

__all__ = ["router"]
