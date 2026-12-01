"""Conversation HTTP translations; rules live in the conversation service."""

# FastAPI dependency markers are intentionally declared at the transport edge.
# ruff: noqa: B008

from datetime import datetime
from time import perf_counter
from typing import Annotated, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from aura_core.domains.artifacts.attachments.public import AttachmentAdmissionError
from aura_core.domains.artifacts.generated.public import (
    GeneratedArtifactConflict,
    GeneratedArtifactNotFound,
    GeneratedArtifactStorageError,
    GeneratedArtifactValidationError,
)
from aura_core.domains.execution.runs.public import Run, RunStatus, message_payload, run_payload
from aura_core.domains.interaction.conversations.public import (
    ActiveRunConflict,
    AgentSwitchConfirmationRequired,
    AgentUnavailable,
    AnswerNotFound,
    AnswerStillStreaming,
    ArchivedConversationConflict,
    Conversation,
    ConversationArchiveState,
    ConversationAttachmentReference,
    ConversationListFilters,
    ConversationNotFound,
    IdempotencyConflict,
    InvalidConversationCursor,
    InvalidConversationMetadata,
    ModelUnavailable,
    ModelVisionRequiredError,
    PersonaUnavailable,
    VersionConflict,
)
from aura_core.entrypoints.api.routes.conversation_payloads import (
    branch_payload,
    conversation_payload,
    detail_payload,
)
from aura_core.entrypoints.api.routes.dependencies import require_csrf, require_session
from aura_core.entrypoints.api.state import AppState
from aura_core.platform.auth import Session
from aura_core.platform.telemetry import Stopwatch, new_span_id
from aura_core.runtime.models.ports import ModelDescriptor

router = APIRouter(prefix="/api/v1/conversations", tags=["Conversations"])


class DocumentAttachmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["document"]
    documentId: UUID


class ImageAttachmentInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["image"]
    attachmentId: UUID


AttachmentInput = Annotated[
    DocumentAttachmentInput | ImageAttachmentInput, Field(discriminator="kind")
]


class CreateConversationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=32768)
    modelId: str | None = Field(default=None, min_length=1, max_length=255)
    agentRevisionId: UUID | None = None
    personaRevisionId: UUID | None = None
    clientTimeZone: str | None = Field(default=None, min_length=1, max_length=128)
    attachments: list[AttachmentInput] | None = Field(default=None, max_length=8)


class UpdateConversationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    modelId: str | None = Field(default=None, min_length=1, max_length=255)
    agentRevisionId: UUID | None = None
    personaRevisionId: UUID | None = None
    useAgentDefaultPersona: Literal[True] | None = None
    version: int = Field(ge=1)
    transcriptSharingConfirmed: bool = False

    @model_validator(mode="after")
    def validate_persona_operation(self) -> UpdateConversationRequest:
        if self.personaRevisionId is not None and self.useAgentDefaultPersona is True:
            raise ValueError("personaRevisionId and useAgentDefaultPersona are mutually exclusive")
        return self


class CreateRunRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message: str = Field(min_length=1, max_length=32768)
    conversationVersion: int = Field(ge=1)
    branchId: UUID | None = None
    clientTimeZone: str | None = Field(default=None, min_length=1, max_length=128)
    attachments: list[AttachmentInput] | None = Field(default=None, max_length=8)


class CreateBranchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sourceUserMessageId: UUID
    message: str = Field(min_length=1, max_length=32768)
    conversationVersion: int = Field(ge=1)
    branchId: UUID | None = None
    clientTimeZone: str | None = Field(default=None, min_length=1, max_length=128)
    attachments: list[AttachmentInput] | None = Field(default=None, max_length=8)


def _attachment_references(
    values: list[AttachmentInput] | None,
) -> tuple[ConversationAttachmentReference, ...] | None:
    if values is None:
        return None
    return tuple(
        ConversationAttachmentReference(
            item.kind,
            item.documentId if isinstance(item, DocumentAttachmentInput) else item.attachmentId,
        )
        for item in values
    )


class UpdateConversationMetadataRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str | None = Field(default=None, min_length=1, max_length=255)
    archived: bool | None = None
    pinned: bool | None = None
    version: int = Field(ge=1)

    @field_validator("title", mode="before")
    @classmethod
    def trim_title_for_transport(cls, value: object) -> object:
        if not isinstance(value, str):
            return value
        if any(
            ord(character) < 0x20
            or 0x7F <= ord(character) <= 0x9F
            or ord(character) in {0x2028, 0x2029}
            for character in value
        ):
            return value
        return value.strip()

    @model_validator(mode="after")
    def validate_mutation(self) -> UpdateConversationMetadataRequest:
        if self.title is None and self.archived is None and self.pinned is None:
            raise ValueError("title, archived or pinned is required")
        return self


def state(request: Request) -> AppState:
    return request.app.state.aura


async def _branch_session(request: Request) -> Session:
    trace_id, root_span_id = _branch_request_trace(request)
    try:
        return await require_session(request)
    except HTTPException as exc:
        _record_branch_outcome(
            request,
            _path_uuid(request, 1),
            "conversation.branch.list",
            "denied",
            0.0,
            error_class="authorization" if exc.status_code in {401, 403} else "persistence",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise


async def _branch_csrf(request: Request) -> Session:
    trace_id, root_span_id = _branch_request_trace(request)
    try:
        session = await require_session(request)
        return await require_csrf(request, session, request.headers.get("x-csrf-token"))
    except HTTPException as exc:
        _record_branch_outcome(
            request,
            _path_uuid(request, 1),
            "conversation.branch.create",
            "denied",
            0.0,
            error_class="authorization" if exc.status_code in {401, 403} else "persistence",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise


def _path_uuid(request: Request, index: int) -> UUID:
    parts = request.url.path.rstrip("/").split("/")
    del index
    for part in parts:
        try:
            return UUID(part)
        except ValueError:
            continue
    return UUID(int=0)


def _branch_request_trace(request: Request) -> tuple[str, str]:
    """Create one trace and root span shared by a branch request."""

    trace_id = getattr(request.state, "conversation_branch_trace_id", None)
    root_span_id = getattr(request.state, "conversation_branch_root_span_id", None)
    if not isinstance(trace_id, str):
        trace_id = uuid4().hex
        request.state.conversation_branch_trace_id = trace_id
    if not isinstance(root_span_id, str):
        root_span_id = new_span_id()
        request.state.conversation_branch_root_span_id = root_span_id
    return trace_id, root_span_id


def _record_branch_outcome(
    request: Request,
    conversation_id: UUID,
    operation: str,
    outcome: str,
    duration_ms: float,
    *,
    error_class: str | None = None,
    result_count: int | None = None,
    trace_id: str | None = None,
    root_span_id: str | None = None,
    branch_id: UUID | None = None,
    run_id: UUID | None = None,
    regenerated_from_run_id: UUID | None = None,
) -> None:
    trace_id = trace_id or uuid4().hex
    lineage_attributes = {
        "conversation_id": str(conversation_id),
        **({"branch_id": str(branch_id)} if branch_id is not None else {}),
        **({"run_id": str(run_id)} if run_id is not None else {}),
        **(
            {"regenerated_from_run_id": str(regenerated_from_run_id)}
            if regenerated_from_run_id is not None
            else {}
        ),
    }
    trace_attributes: dict[str, str] = dict(lineage_attributes)
    if result_count is not None:
        trace_attributes["result_count"] = str(result_count)
    state(request).metrics.record_span(
        "aura.interaction.conversation_persistence",
        operation,
        duration_ms,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency="conversation_store",
        outcome=outcome,
        error_class=error_class,
        **trace_attributes,
    )
    metric_attributes: dict[str, str] = {}
    if result_count is not None:
        metric_attributes["result_count"] = str(result_count)
    state(request).metrics.increment(
        "aura.interaction.conversation_persistence",
        "conversation_branch_creation_outcome"
        if operation == "conversation.branch.create"
        else "conversation_branch_load_outcome",
        trace_id=trace_id,
        outcome=outcome,
        **lineage_attributes,
        **metric_attributes,
    )


async def model_descriptors(request: Request) -> list[ModelDescriptor]:
    models, _ = await state(request).models()
    return models


@router.get("")
async def list_conversations(
    request: Request,
    session: Session = Depends(require_session),
    cursor: str | None = Query(default=None, min_length=1, max_length=1024),
    limit: int = Query(default=30, ge=1, le=100),
    q: str | None = Query(default=None, max_length=200),
    agent_profile_id: UUID | None = Query(default=None, alias="agentProfileId"),
    model_id: str | None = Query(default=None, alias="modelId", max_length=255),
    run_status: RunStatus | None = Query(default=None, alias="runStatus"),
    archive_state: ConversationArchiveState = Query(
        default=ConversationArchiveState.ACTIVE, alias="archiveState"
    ),
    activity_from: datetime | None = Query(default=None, alias="activityFrom"),
    activity_to: datetime | None = Query(default=None, alias="activityTo"),
    pinned: bool | None = Query(default=None),
) -> dict[str, object]:
    trace_id = uuid4().hex
    root_span_id = new_span_id()
    started = perf_counter()
    filters = ConversationListFilters(
        q=q,
        agent_profile_id=agent_profile_id,
        model_id=model_id,
        run_status=run_status,
        archive_state=archive_state,
        activity_from=activity_from,
        activity_to=activity_to,
        pinned=pinned,
    ).normalized()
    try:
        if filters == ConversationListFilters():
            items, next_cursor = await state(request).store.list(
                session.principal.subject,
                limit,
                cursor,
                session.principal.issuer,
                trace_id=trace_id,
                parent_span_id=root_span_id,
            )
        else:
            items, next_cursor = await state(request).store.list(
                session.principal.subject,
                limit,
                cursor,
                session.principal.issuer,
                filters=filters,
                trace_id=trace_id,
                parent_span_id=root_span_id,
            )
    except InvalidConversationCursor as exc:
        state(request).metrics.record_span(
            "aura.interaction.conversation_persistence",
            "conversation.list.request",
            (perf_counter() - started) * 1000,
            trace_id=trace_id,
            span_id=root_span_id,
            parent_span_id=None,
            dependency="conversation_store",
            outcome="error",
            error_class="validation",
        )
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        state(request).metrics.record_span(
            "aura.interaction.conversation_persistence",
            "conversation.list.request",
            (perf_counter() - started) * 1000,
            trace_id=trace_id,
            span_id=root_span_id,
            parent_span_id=None,
            dependency="conversation_store",
            outcome="error",
            error_class="persistence",
        )
        raise
    state(request).metrics.record_span(
        "aura.interaction.conversation_persistence",
        "conversation.list.request",
        (perf_counter() - started) * 1000,
        trace_id=trace_id,
        span_id=root_span_id,
        parent_span_id=None,
        dependency="conversation_store",
        outcome="ok",
    )
    return {
        "items": [
            conversation_payload(item, state(request).agents, state(request).personas)
            for item in items
        ],
        "nextCursor": next_cursor,
    }


@router.post("", status_code=status.HTTP_202_ACCEPTED)
async def create_conversation(
    request: Request,
    body: CreateConversationRequest,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    routing_timer = Stopwatch()
    models = await model_descriptors(request)
    if body.modelId is None:
        raise HTTPException(status_code=422, detail="modelId is required")
    _ = next((model for model in models if model.id == body.modelId), None)
    routing_duration_ms = routing_timer.elapsed_ms()
    persistence_timer = Stopwatch()
    try:
        conversation, message, run = await state(request).store.create(
            session.principal.issuer,
            session.principal.subject,
            body.message,
            body.modelId,
            models,
            idempotency_key,
            body.agentRevisionId,
            body.personaRevisionId,
            body.clientTimeZone,
            _attachment_references(body.attachments),
        )
    except IdempotencyConflict as exc:
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except ModelUnavailable as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except ModelVisionRequiredError as exc:
        raise HTTPException(status_code=409, detail=exc.code) from exc
    except AttachmentAdmissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except AgentUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except PersonaUnavailable as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except InvalidConversationMetadata as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    _record_model_persistence(request, run, persistence_timer.elapsed_ms(), routing_duration_ms)
    await state(request).coordinator.enqueue(run)
    return {
        "conversation": conversation_payload(
            conversation, state(request).agents, state(request).personas
        ),
        "userMessage": message_payload(message),
        "run": run_payload(run),
    }


@router.get("/{conversation_id}")
async def get_conversation(
    request: Request, conversation_id: UUID, session: Session = Depends(require_session)
) -> dict[str, object]:
    try:
        conversation = await state(request).store.get(
            conversation_id, session.principal.subject, session.principal.issuer
        )
    except ConversationNotFound as exc:
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    return detail_payload(conversation, state(request).agents, state(request).personas)


@router.get("/{conversation_id}/branches")
async def list_branches(
    request: Request,
    conversation_id: UUID,
    session: Session = Depends(_branch_session),
    cursor: str | None = Query(default=None, min_length=1, max_length=1024),
    limit: int = Query(default=30, ge=1, le=100),
) -> dict[str, object]:
    trace_id, root_span_id = _branch_request_trace(request)
    timer = Stopwatch()
    try:
        branches = await state(request).store.list_branches(
            conversation_id, session.principal.subject, session.principal.issuer
        )
    except ConversationNotFound as exc:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.list", "not_found", timer.elapsed_ms(),
            error_class="not_found",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    except Exception:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.list", "error", timer.elapsed_ms(),
            error_class="persistence",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise
    branches.sort(key=lambda item: (item.created_at, item.id))
    if cursor is not None:
        try:
            cursor_id = UUID(cursor)
            index = next(index for index, item in enumerate(branches) if item.id == cursor_id)
            branches = branches[index + 1 :]
        except (ValueError, StopIteration) as exc:
            _record_branch_outcome(
                request, conversation_id, "conversation.branch.list", "error",
                timer.elapsed_ms(), error_class="invalid_cursor",
                trace_id=trace_id,
                root_span_id=root_span_id,
            )
            raise HTTPException(status_code=400, detail="invalid branch cursor") from exc
    page = branches[:limit]
    next_cursor = str(page[-1].id) if len(branches) > limit and page else None
    _record_branch_outcome(
        request, conversation_id, "conversation.branch.list", "ok", timer.elapsed_ms(),
        result_count=len(page),
        trace_id=trace_id,
        root_span_id=root_span_id,
    )
    return {"items": [branch_payload(branch) for branch in page], "nextCursor": next_cursor}


@router.get("/{conversation_id}/branches/{branch_id}")
async def get_branch(
    request: Request,
    conversation_id: UUID,
    branch_id: UUID,
    session: Session = Depends(_branch_session),
) -> dict[str, object]:
    trace_id, root_span_id = _branch_request_trace(request)
    timer = Stopwatch()
    try:
        branches = await state(request).store.list_branches(
            conversation_id, session.principal.subject, session.principal.issuer
        )
        branch = next(item for item in branches if item.id == branch_id)
        messages = await state(request).store.branch_path(
            conversation_id, branch_id, session.principal.subject, session.principal.issuer
        )
    except (ConversationNotFound, StopIteration) as exc:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.get", "not_found", timer.elapsed_ms(),
            error_class="not_found",
            trace_id=trace_id,
            root_span_id=root_span_id,
            branch_id=branch_id,
        )
        raise HTTPException(status_code=404, detail="branch not found") from exc
    except Exception:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.get", "error", timer.elapsed_ms(),
            error_class="persistence",
            trace_id=trace_id,
            root_span_id=root_span_id,
            branch_id=branch_id,
        )
        raise
    try:
        recent_runs = [
            run_payload(run)
            for run in await state(request).store.branch_runs(
                conversation_id, branch_id, session.principal.subject, session.principal.issuer
            )
        ]
    except ConversationNotFound as exc:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.get", "not_found", timer.elapsed_ms(),
            error_class="not_found",
            trace_id=trace_id,
            root_span_id=root_span_id,
            branch_id=branch_id,
        )
        raise HTTPException(status_code=404, detail="branch not found") from exc
    except Exception:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.get", "error", timer.elapsed_ms(),
            error_class="persistence",
            trace_id=trace_id,
            root_span_id=root_span_id,
            branch_id=branch_id,
        )
        raise
    _record_branch_outcome(
        request, conversation_id, "conversation.branch.get", "ok", timer.elapsed_ms(),
        result_count=len(messages),
        trace_id=trace_id,
        root_span_id=root_span_id,
        branch_id=branch_id,
    )
    return {
        "branch": branch_payload(branch),
        "messages": [message_payload(item) for item in messages],
        "recentRuns": recent_runs,
    }


@router.post("/{conversation_id}/branches", status_code=status.HTTP_202_ACCEPTED)
async def create_branch(
    request: Request,
    conversation_id: UUID,
    body: CreateBranchRequest,
    session: Session = Depends(_branch_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    trace_id, root_span_id = _branch_request_trace(request)
    timer = Stopwatch()
    try:
        conversation, message, run, branch = await state(request).store.create_branch(
            conversation_id,
            body.sourceUserMessageId,
            body.message,
            body.conversationVersion,
            idempotency_key,
            session.principal.subject,
            session.principal.issuer,
            body.clientTimeZone,
            body.branchId,
            _attachment_references(body.attachments),
        )
    except ConversationNotFound as exc:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.create", "not_found", timer.elapsed_ms(),
            error_class="not_found",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    except (VersionConflict, ActiveRunConflict, ArchivedConversationConflict) as exc:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.create", "conflict", timer.elapsed_ms(),
            error_class="conflict",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise HTTPException(status_code=409, detail="conversation version conflict") from exc
    except ModelVisionRequiredError as exc:
        raise HTTPException(status_code=409, detail=exc.code) from exc
    except AttachmentAdmissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except IdempotencyConflict as exc:
        _record_branch_outcome(
            request,
            conversation_id,
            "conversation.branch.create",
            "idempotent",
            timer.elapsed_ms(),
            error_class="idempotency",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except Exception:
        _record_branch_outcome(
            request, conversation_id, "conversation.branch.create", "error", timer.elapsed_ms(),
            error_class="persistence",
            trace_id=trace_id,
            root_span_id=root_span_id,
        )
        raise
    _record_branch_outcome(
        request, conversation_id, "conversation.branch.create", "ok", timer.elapsed_ms(),
        trace_id=trace_id,
        root_span_id=root_span_id,
        branch_id=branch.id,
        run_id=run.id,
    )
    await state(request).coordinator.enqueue(run)
    return {
        "conversation": conversation_payload(
            conversation, state(request).agents, state(request).personas
        ),
        "branch": branch_payload(branch),
        "userMessage": message_payload(message),
        "run": run_payload(run),
    }


@router.patch("/{conversation_id}")
async def update_conversation(
    request: Request,
    conversation_id: UUID,
    body: UpdateConversationRequest,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    routing_timer = Stopwatch()
    models = await model_descriptors(request)
    if (
        body.modelId is None
        and body.agentRevisionId is None
        and body.personaRevisionId is None
        and not body.useAgentDefaultPersona
    ):
        raise HTTPException(
            status_code=422,
            detail=(
                "modelId, agentRevisionId, personaRevisionId, or useAgentDefaultPersona is required"
            ),
        )
    if body.personaRevisionId is not None and body.useAgentDefaultPersona:
        raise HTTPException(
            status_code=422, detail="persona override options are mutually exclusive"
        )
    current = await state(request).store.get(
        conversation_id, session.principal.subject, session.principal.issuer
    )
    model_changed = body.modelId is not None and body.modelId != current.model_id
    model_id = body.modelId or current.model_id
    _ = next((model for model in models if model.id == model_id), None)
    routing_duration_ms = routing_timer.elapsed_ms()
    persistence_timer = Stopwatch()
    try:
        conversation = await state(request).store.update_model(
            conversation_id,
            session.principal.subject,
            model_id,
            body.version,
            models,
            idempotency_key,
            session.principal.issuer,
            body.agentRevisionId,
            body.transcriptSharingConfirmed,
            body.personaRevisionId,
            body.useAgentDefaultPersona,
        )
    except ConversationNotFound as exc:
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    except (VersionConflict, ActiveRunConflict, ArchivedConversationConflict) as exc:
        raise HTTPException(status_code=409, detail="conversation version conflict") from exc
    except IdempotencyConflict as exc:
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except ModelUnavailable as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (AgentUnavailable, AgentSwitchConfirmationRequired, PersonaUnavailable) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if model_changed:
        _record_conversation_model_persistence(
            request,
            conversation,
            persistence_timer.elapsed_ms(),
            routing_duration_ms,
        )
    if body.agentRevisionId is not None and conversation.assignments:
        assignment = conversation.assignments[-1]
        await state(request).store.record_auth_audit(
            "conversation.agent.revision_upgrade"
            if assignment.reason.value == "revision_upgrade"
            else "conversation.agent.manual_switch",
            "ok",
            issuer=session.principal.issuer,
            subject=session.principal.subject,
            metadata={
                "conversationId": str(conversation.id),
                "agentProfileId": str(assignment.agent_profile_id),
                "agentRevisionId": str(assignment.agent_revision_id),
                "revision": next(
                    (
                        revision.revision
                        for profile in state(request).agents.list_agents()
                        if profile.id == assignment.agent_profile_id
                        for revision in profile.revisions
                        if revision.id == assignment.agent_revision_id
                    ),
                    1,
                ),
            },
        )
    return conversation_payload(conversation, state(request).agents, state(request).personas)


@router.patch("/{conversation_id}/metadata")
async def update_conversation_metadata(
    request: Request,
    conversation_id: UUID,
    body: UpdateConversationMetadataRequest,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    started = perf_counter()
    trace_id = uuid4().hex
    root_span_id = new_span_id()
    try:
        conversation = await state(request).store.update_metadata(
            conversation_id,
            session.principal.subject,
            title=body.title,
            archived=body.archived,
            version=body.version,
            idempotency_key=idempotency_key,
            issuer=session.principal.issuer,
            trace_id=trace_id,
            parent_span_id=root_span_id,
            metrics=state(request).metrics,
            # Only forwarded when set so older store doubles stay compatible.
            **({"pinned": body.pinned} if body.pinned is not None else {}),
        )
    except ConversationNotFound as exc:
        _record_metadata_failure(
            request,
            trace_id,
            root_span_id,
            conversation_id,
            started,
            "not_found",
            body.archived is not None,
        )
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    except InvalidConversationMetadata as exc:
        _record_metadata_failure(
            request,
            trace_id,
            root_span_id,
            conversation_id,
            started,
            "validation",
            body.archived is not None,
        )
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (VersionConflict, ActiveRunConflict, ArchivedConversationConflict) as exc:
        _record_metadata_failure(
            request,
            trace_id,
            root_span_id,
            conversation_id,
            started,
            "conflict",
            body.archived is not None,
        )
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except IdempotencyConflict as exc:
        _record_metadata_failure(
            request,
            trace_id,
            root_span_id,
            conversation_id,
            started,
            "idempotency",
            body.archived is not None,
        )
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except Exception:
        _record_metadata_failure(
            request,
            trace_id,
            root_span_id,
            conversation_id,
            started,
            "persistence",
            body.archived is not None,
        )
        raise
    _record_metadata_mutation(
        request,
        trace_id,
        root_span_id,
        conversation_id,
        started,
        "archived" if conversation.archived_at is not None else "active",
        "ok",
        None,
        body.archived is not None,
        result_count=1,
    )
    return conversation_payload(conversation, state(request).agents, state(request).personas)


@router.post(
    "/{conversation_id}/messages/{message_id}/save-to-library",
    status_code=status.HTTP_201_CREATED,
)
async def save_message_to_library(
    request: Request,
    conversation_id: UUID,
    message_id: UUID,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key", min_length=1, max_length=255),
) -> dict[str, object]:
    try:
        saved = await state(request).conversation_library.save_answer(
            session.principal.issuer,
            session.principal.subject,
            conversation_id,
            message_id,
            idempotency_key,
        )
    except (ConversationNotFound, AnswerNotFound, GeneratedArtifactNotFound) as exc:
        raise HTTPException(status_code=404, detail="assistant answer not found") from exc
    except AnswerStillStreaming as exc:
        raise HTTPException(status_code=409, detail="answer is still streaming") from exc
    except GeneratedArtifactConflict as exc:
        raise HTTPException(status_code=409, detail="idempotency key payload conflict") from exc
    except GeneratedArtifactValidationError as exc:
        raise HTTPException(status_code=422, detail="answer cannot be saved") from exc
    except GeneratedArtifactStorageError as exc:
        raise HTTPException(status_code=503, detail="library storage unavailable") from exc
    return {
        "artifactId": str(saved.artifact_id),
        "title": saved.title,
        "createdAt": saved.created_at.isoformat(),
    }


def _record_metadata_failure(
    request: Request,
    trace_id: str,
    root_span_id: str,
    conversation_id: UUID,
    started: float,
    error_class: str,
    archive_operation: bool,
) -> None:
    _record_metadata_mutation(
        request,
        trace_id,
        root_span_id,
        conversation_id,
        started,
        "unknown",
        "error",
        error_class,
        archive_operation,
    )


def _record_metadata_mutation(
    request: Request,
    trace_id: str,
    root_span_id: str,
    conversation_id: UUID,
    started: float,
    archive_state: str,
    outcome: str,
    error_class: str | None,
    archive_operation: bool,
    *,
    result_count: int = 0,
) -> None:
    duration_ms = (perf_counter() - started) * 1000
    state(request).metrics.record_span(
        "aura.interaction.conversation_persistence",
        "conversation.metadata.request",
        duration_ms,
        trace_id=trace_id,
        span_id=root_span_id,
        parent_span_id=None,
        dependency="conversation_store",
        outcome=outcome,
        error_class=error_class,
        conversation_id=str(conversation_id),
        result_count=str(result_count),
    )
    state(request).metrics.observe(
        "aura.interaction.conversation_persistence",
        "conversation_metadata_mutation_duration_ms",
        (perf_counter() - started) * 1000,
        trace_id=trace_id,
        conversation_id=str(conversation_id),
        archive_state=archive_state,
        result_count=str(result_count),
        outcome=outcome,
    )
    if archive_operation:
        state(request).metrics.increment(
            "aura.interaction.conversation_persistence",
            "conversation_archive_outcome",
            trace_id=trace_id,
            conversation_id=str(conversation_id),
            archive_state=archive_state,
            result_count=str(result_count),
            outcome=outcome,
        )


@router.post("/{conversation_id}/runs", status_code=status.HTTP_202_ACCEPTED)
async def create_run(
    request: Request,
    conversation_id: UUID,
    body: CreateRunRequest,
    session: Session = Depends(require_csrf),
    idempotency_key: str = Header(alias="Idempotency-Key"),
) -> dict[str, object]:
    persistence_timer = Stopwatch()
    timezone_outcome = "omitted" if body.clientTimeZone is None else "valid"
    try:
        conversation, message, run = await state(request).store.add_run(
            conversation_id,
            session.principal.subject,
            body.message,
            body.conversationVersion,
            idempotency_key,
            session.principal.issuer,
            body.clientTimeZone,
            body.branchId,
            _attachment_references(body.attachments),
        )
    except ConversationNotFound as exc:
        raise HTTPException(status_code=404, detail="conversation not found") from exc
    except (
        VersionConflict,
        ActiveRunConflict,
        ArchivedConversationConflict,
        IdempotencyConflict,
        AgentUnavailable,
        InvalidConversationMetadata,
    ) as exc:
        if isinstance(exc, InvalidConversationMetadata):
            timezone_outcome = "invalid"
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ModelVisionRequiredError as exc:
        raise HTTPException(status_code=409, detail=exc.code) from exc
    except AttachmentAdmissionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    finally:
        state(request).metrics.increment(
            "aura.runtime.prompt_compilation",
            "client_timezone_validation_outcome",
            outcome=timezone_outcome,
        )
    _record_model_persistence(request, run, persistence_timer.elapsed_ms())
    await state(request).coordinator.enqueue(run)
    return {
        "conversation": conversation_payload(
            conversation, state(request).agents, state(request).personas
        ),
        "userMessage": message_payload(message),
        "run": run_payload(run),
    }


def _record_model_persistence(
    request: Request,
    run: Run,
    persistence_duration_ms: float,
    routing_duration_ms: float | None = None,
) -> None:
    trace_id = run.id.hex
    root_id = new_span_id()
    persistence_span_id = new_span_id()
    metadata = {
        "trace_id": trace_id,
        "run_id": str(run.id),
        "conversation_id": str(run.conversation_id),
        "provider": run.provider,
        "model_id": run.model_id,
        "agent_revision_id": str(run.agent_revision_id),
        "model_policy_revision_id": str(run.model_policy_revision_id),
    }
    state(request).metrics.record_span(
        "aura.execution.run_coordinator",
        "conversation.command",
        persistence_duration_ms,
        trace_id=trace_id,
        span_id=root_id,
        parent_span_id=None,
        dependency="conversation_store",
        outcome="ok",
        run_id=str(run.id),
        conversation_id=str(run.conversation_id),
    )
    state(request).metrics.record_span(
        "aura.interaction.conversation_persistence",
        "conversation.persist",
        persistence_duration_ms,
        trace_id=trace_id,
        span_id=persistence_span_id,
        parent_span_id=root_id,
        dependency="postgresql",
        outcome="ok",
        run_id=str(run.id),
        conversation_id=str(run.conversation_id),
    )
    state(request).metrics.increment(
        "aura.runtime.model_routing",
        "model_selection_persisted",
        **metadata,
    )
    state(request).metrics.increment(
        "aura.interaction.conversation_persistence",
        "model_selection_persisted",
        **metadata,
    )
    if routing_duration_ms is not None:
        state(request).metrics.record_span(
            "aura.runtime.model_routing",
            "model.route",
            routing_duration_ms,
            trace_id=trace_id,
            span_id=new_span_id(),
            parent_span_id=root_id,
            dependency="model_policy",
            outcome="ok",
            run_id=str(run.id),
            conversation_id=str(run.conversation_id),
            model_id=run.model_id,
            agent_revision_id=str(run.agent_revision_id),
            model_policy_revision_id=str(run.model_policy_revision_id),
        )


def _record_conversation_model_persistence(
    request: Request,
    conversation: Conversation,
    persistence_duration_ms: float,
    routing_duration_ms: float,
) -> None:
    trace_id = conversation.id.hex
    root_id = new_span_id()
    persistence_span_id = new_span_id()
    try:
        revision = state(request).agents.resolve_revision_unchecked(conversation.agent_revision_id)
        model_policy_revision_id = str(revision.model_policy_revision_id)
    except Exception:
        model_policy_revision_id = None
    metadata = {
        "trace_id": trace_id,
        "conversation_id": str(conversation.id),
        "provider": "ollama",
        "model_id": conversation.model_id,
        "agent_revision_id": str(conversation.agent_revision_id),
    }
    if model_policy_revision_id is not None:
        metadata["model_policy_revision_id"] = model_policy_revision_id
    state(request).metrics.record_span(
        "aura.execution.run_coordinator",
        "conversation.command",
        persistence_duration_ms,
        trace_id=trace_id,
        span_id=root_id,
        parent_span_id=None,
        dependency="conversation_store",
        outcome="ok",
        conversation_id=str(conversation.id),
    )
    state(request).metrics.record_span(
        "aura.interaction.conversation_persistence",
        "conversation.persist",
        persistence_duration_ms,
        trace_id=trace_id,
        span_id=persistence_span_id,
        parent_span_id=root_id,
        dependency="postgresql",
        outcome="ok",
        conversation_id=str(conversation.id),
    )
    state(request).metrics.increment(
        "aura.runtime.model_routing", "model_selection_persisted", **metadata
    )
    state(request).metrics.record_span(
        "aura.runtime.model_routing",
        "model.route",
        routing_duration_ms,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=root_id,
        dependency="model_policy",
        outcome="ok",
        conversation_id=str(conversation.id),
        model_id=conversation.model_id,
        agent_revision_id=str(conversation.agent_revision_id),
        **(
            {"model_policy_revision_id": model_policy_revision_id}
            if model_policy_revision_id is not None
            else {}
        ),
    )
    state(request).metrics.increment(
        "aura.interaction.conversation_persistence",
        "model_selection_persisted",
        **metadata,
    )
