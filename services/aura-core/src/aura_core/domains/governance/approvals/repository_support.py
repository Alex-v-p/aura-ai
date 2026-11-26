"""Pure mapping, fingerprint and telemetry helpers shared by approval repositories."""

from __future__ import annotations

import asyncio
import hashlib
import json
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from time import monotonic
from typing import cast
from uuid import UUID

from sqlalchemy import Select, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from aura_core.domains.governance.approvals.persistence import (
    ApprovalEventRow,
    ApprovalIdempotencyRow,
    ApprovalRow,
)
from aura_core.domains.governance.approvals.public import (
    APPROVAL_COMPONENT,
    Approval,
    ApprovalExecutionStatus,
    ApprovalIdempotencyConflict,
    ApprovalNotFound,
    ApprovalReplayEvent,
    ApprovalStatus,
    ApprovalTransitionError,
    ApprovalVersionConflict,
    CreateWorkflowApproval,
    WorkflowApprovalOrigin,
    WorkflowApprovalProposal,
)
from aura_core.platform.outbox import (
    OutboxCommand,
    make_aggregate_command,
    make_approval_event_command,
)
from aura_core.platform.telemetry import MetadataMetrics, new_span_id

WORKFLOW_ORIGIN = "manual_workflow_instance"

# Allowed execution-status transitions after a decision has been recorded.
EXECUTION_TRANSITIONS: dict[ApprovalExecutionStatus, set[ApprovalExecutionStatus]] = {
    ApprovalExecutionStatus.QUEUED: {
        ApprovalExecutionStatus.EXECUTING,
        ApprovalExecutionStatus.DENIED,
    },
    ApprovalExecutionStatus.EXECUTING: {
        ApprovalExecutionStatus.COMPLETED,
        ApprovalExecutionStatus.FAILED,
    },
}


def span(
    metrics: MetadataMetrics | None,
    operation: str,
    started: float,
    *,
    outcome: str,
    approval_id: UUID | None = None,
    dependency: str = "postgresql",
    error_class: str | None = None,
) -> None:
    if metrics is None:
        return
    attributes = {"approval_id": str(approval_id)} if approval_id else {}
    metrics.record_span(
        APPROVAL_COMPONENT,
        operation,
        (monotonic() - started) * 1000.0,
        trace_id=(approval_id or UUID(int=0)).hex,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency=dependency,
        outcome=outcome,
        error_class=error_class,
        **attributes,
    )


def wait_metric(metrics: MetadataMetrics | None, item: Approval, *, outcome: str) -> None:
    if metrics is None:
        return
    wait_ms = max(0.0, (item.updated_at - item.created_at).total_seconds() * 1000.0)
    metrics.observe(APPROVAL_COMPONENT, "approval_wait_duration_ms", wait_ms, outcome=outcome)


def decision_telemetry(
    metrics: MetadataMetrics | None,
    started: float,
    *,
    outcome: str,
    approval_id: UUID | None = None,
    error_class: str | None = None,
    tool_id: str | None = None,
) -> None:
    if metrics is None:
        return
    metrics.increment(APPROVAL_COMPONENT, "approval_decision_outcome", outcome=outcome)
    if tool_id is not None and tool_id != "reminder.create":
        metrics.increment(APPROVAL_COMPONENT, "reminder_command_approval_outcome", outcome=outcome)
    metrics.observe(
        APPROVAL_COMPONENT,
        "approval_decision_duration_ms",
        (monotonic() - started) * 1000.0,
        outcome=outcome,
    )
    span(
        metrics,
        "approval.decide",
        started,
        outcome=outcome,
        approval_id=approval_id,
        error_class=error_class,
    )


def failure_labels(error: Exception, *, lifecycle: bool = True) -> tuple[str, str]:
    """Map a decision failure to its (outcome, error_class) telemetry labels.

    ``lifecycle=False`` keeps transition errors in the generic database bucket
    for operations that never classified them separately.
    """
    if isinstance(error, ApprovalIdempotencyConflict):
        return "conflict", "idempotency"
    if isinstance(error, ApprovalVersionConflict):
        return "conflict", "conflict"
    if isinstance(error, ApprovalNotFound):
        return "not_found", "not_found"
    if lifecycle and isinstance(error, ApprovalTransitionError):
        return "conflict", "lifecycle"
    return "error", "database"


def record_expiry_metrics(
    metrics: MetadataMetrics | None, expired: tuple[Approval, ...] | list[Approval]
) -> None:
    if metrics is None or not expired:
        return
    metrics.observe(
        APPROVAL_COMPONENT, "approval_expiry_count", float(len(expired)), outcome="expired"
    )
    for item in expired:
        wait_metric(metrics, item, outcome="expired")
        if item.tool_id != "reminder.create":
            metrics.increment(
                APPROVAL_COMPONENT,
                "reminder_command_approval_outcome",
                outcome="expired",
            )


def utc_now() -> datetime:
    return datetime.now(UTC)


def as_utc(value: datetime) -> datetime:
    """Normalize a clock reading; naive values are treated as UTC."""
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


def owner(issuer: str, subject: str) -> tuple[str, str]:
    if not issuer or not subject:
        raise ValueError("authenticated owner is required")
    return issuer, subject


def _row_origin(optional_value: Callable[[str], object]) -> WorkflowApprovalOrigin:
    return WorkflowApprovalOrigin(
        WORKFLOW_ORIGIN,
        UUID(str(optional_value("workflow_id"))),
        UUID(str(optional_value("workflow_revision_id"))),
        UUID(str(optional_value("workflow_instance_id"))),
        int(str(optional_value("workflow_step_ordinal"))),
        UUID(str(optional_value("workflow_step_execution_id"))),
    )


def approval_from_row(row: ApprovalRow | dict[str, object]) -> Approval:
    def value(name: str) -> object:
        return row[name] if isinstance(row, dict) else getattr(row, name)

    def stamp(name: str) -> datetime:
        return value(name).astimezone(UTC)  # type: ignore[union-attr]

    def optional_value(name: str) -> object:
        return row.get(name) if isinstance(row, dict) else getattr(row, name, None)

    decided = value("decided_at")
    origin = None
    if optional_value("origin") == WORKFLOW_ORIGIN:
        required = (
            "workflow_id",
            "workflow_revision_id",
            "workflow_instance_id",
            "workflow_step_ordinal",
            "workflow_step_execution_id",
        )
        if any(optional_value(name) is None for name in required):
            raise ValueError("workflow approval origin is incomplete")
        origin = _row_origin(optional_value)
    run_id = value("run_id")
    conversation_id = value("conversation_id")
    tool_call_id = value("tool_call_id")
    return Approval(
        UUID(str(value("id"))),
        str(value("principal_issuer")),
        str(value("principal_subject")),
        UUID(str(value("proposal_id"))),
        UUID(str(run_id)) if run_id is not None else None,
        UUID(str(conversation_id)) if conversation_id is not None else None,
        UUID(str(tool_call_id)) if tool_call_id is not None else None,
        str(value("tool_id")),
        int(str(value("tool_version"))),
        ApprovalStatus(str(value("status"))),
        ApprovalExecutionStatus(str(value("execution_status"))),
        int(str(value("version"))),
        stamp("created_at"),
        stamp("updated_at"),
        stamp("expires_at"),
        decided.astimezone(UTC) if isinstance(decided, datetime) else None,
        origin,
    )


def event_from_row(row: ApprovalEventRow | dict[str, object]) -> ApprovalReplayEvent:
    def value(name: str) -> object:
        return row[name] if isinstance(row, dict) else getattr(row, name)

    def optional_value(name: str) -> object:
        return row.get(name) if isinstance(row, dict) else getattr(row, name, None)

    occurred = value("occurred_at")
    origin = None
    if optional_value("origin") == WORKFLOW_ORIGIN:
        origin = _row_origin(optional_value)
    run_id = value("run_id")
    conversation_id = value("conversation_id")
    return ApprovalReplayEvent(
        UUID(str(value("id"))),
        UUID(str(value("approval_id"))),
        UUID(str(value("proposal_id"))),
        UUID(str(run_id)) if run_id is not None else None,
        UUID(str(conversation_id)) if conversation_id is not None else None,
        str(value("tool_id")),
        int(str(value("tool_version"))),
        ApprovalStatus(str(value("status"))),
        ApprovalExecutionStatus(str(value("execution_status"))),
        int(str(value("version"))),
        occurred.astimezone(UTC),  # type: ignore[union-attr]
        origin,
    )


def workflow_proposal_from_row(row: ApprovalRow) -> WorkflowApprovalProposal:
    return WorkflowApprovalProposal(
        UUID(str(row.id)),
        UUID(str(row.workflow_id)),
        UUID(str(row.workflow_revision_id)),
        UUID(str(row.workflow_instance_id)),
        int(str(row.workflow_step_ordinal)),
        UUID(str(row.workflow_step_execution_id)),
        str(row.workflow_display_name),
        str(row.next_step_kind),
        str(row.consequence),
        str(row.consequence_copy),
        str(row.owner_scope_id),
        str(row.workspace_scope_id),
        row.expires_at.astimezone(UTC),
    )


def workflow_origin(command: CreateWorkflowApproval) -> WorkflowApprovalOrigin:
    return WorkflowApprovalOrigin(
        WORKFLOW_ORIGIN,
        command.workflow_id,
        command.workflow_revision_id,
        command.workflow_instance_id,
        command.workflow_step_ordinal,
        command.workflow_step_execution_id,
    )


def workflow_proposal(
    proposal_id: UUID, command: CreateWorkflowApproval
) -> WorkflowApprovalProposal:
    return WorkflowApprovalProposal(
        proposal_id,
        command.workflow_id,
        command.workflow_revision_id,
        command.workflow_instance_id,
        command.workflow_step_ordinal,
        command.workflow_step_execution_id,
        command.workflow_display_name,
        command.next_step_kind,
        command.consequence,
        command.consequence_copy,
        command.owner_scope_id,
        command.workspace_scope_id,
        command.expires_at.astimezone(UTC),
    )


def fingerprint(operation: str, approval_id: UUID, expected_version: int) -> str:
    payload = {
        "operation": operation,
        "approvalId": str(approval_id),
        "expectedVersion": expected_version,
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def workflow_fingerprint(command: CreateWorkflowApproval) -> str:
    payload = {
        "workflowId": str(command.workflow_id),
        "workflowRevisionId": str(command.workflow_revision_id),
        "workflowInstanceId": str(command.workflow_instance_id),
        "workflowStepOrdinal": command.workflow_step_ordinal,
        "workflowStepExecutionId": str(command.workflow_step_execution_id),
        "workflowDisplayName": command.workflow_display_name,
        "nextStepKind": command.next_step_kind,
        "consequence": command.consequence,
        "consequenceCopy": command.consequence_copy,
        "ownerScopeId": command.owner_scope_id,
        "workspaceScopeId": command.workspace_scope_id,
        "expiresAt": command.expires_at.isoformat(),
        "instanceDeadline": command.instance_deadline.isoformat()
        if command.instance_deadline is not None
        else None,
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def validate_workflow_timing(command: CreateWorkflowApproval, created: datetime) -> None:
    if command.expires_at <= created:
        raise ValueError("workflow approval expiry must be in the future")
    if command.expires_at > created + timedelta(days=7):
        raise ValueError("workflow approval expiry cannot exceed seven days")
    if command.instance_deadline is None or command.expires_at > command.instance_deadline:
        raise ValueError("workflow approval expiry exceeds the instance deadline")


@dataclass(frozen=True, slots=True)
class DecisionResult:
    """Classify a committed SQL decision without overloading one boolean."""

    approval: Approval
    replayed: bool = False
    expired: bool = False


def decided(
    item: Approval,
    status: ApprovalStatus,
    at: datetime,
    *,
    execution_status: ApprovalExecutionStatus = ApprovalExecutionStatus.DENIED,
) -> Approval:
    """Return the in-memory approval moved to a terminal decision."""
    return replace(
        item,
        status=status,
        execution_status=execution_status,
        version=item.version + 1,
        updated_at=at,
        decided_at=at,
    )


def decide_row(
    row: ApprovalRow,
    status: ApprovalStatus,
    at: datetime,
    *,
    execution_status: ApprovalExecutionStatus = ApprovalExecutionStatus.DENIED,
) -> None:
    """Move a locked approval row to a terminal decision in place."""
    row.status = status.value
    row.execution_status = execution_status.value
    row.version += 1
    row.updated_at = row.decided_at = at


def decision_execution_status(decision: ApprovalStatus) -> ApprovalExecutionStatus:
    if decision is ApprovalStatus.APPROVED:
        return ApprovalExecutionStatus.QUEUED
    return ApprovalExecutionStatus.DENIED


def decision_idempotency_row(
    issuer: str,
    subject: str,
    idempotency_key: str,
    fingerprint_value: str,
    item: Approval,
    created_at: datetime,
) -> ApprovalIdempotencyRow:
    return ApprovalIdempotencyRow(
        principal_issuer=issuer,
        principal_subject=subject,
        idempotency_key=idempotency_key,
        fingerprint=fingerprint_value,
        approval_id=item.id,
        response={"id": str(item.id), "version": item.version},
        created_at=created_at,
    )


async def lock_idempotency_key(
    session: AsyncSession, issuer: str, subject: str, idempotency_key: str
) -> None:
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
        {
            "lock_key": json.dumps(
                [issuer, subject, idempotency_key],
                ensure_ascii=True,
                separators=(",", ":"),
            )
        },
    )


def event_row(item: Approval, event_id: UUID, occurred_at: datetime) -> ApprovalEventRow:
    origin = item.origin
    return ApprovalEventRow(
        id=event_id,
        principal_issuer=item.issuer,
        principal_subject=item.subject,
        approval_id=item.id,
        proposal_id=item.proposal_id,
        run_id=item.run_id,
        conversation_id=item.conversation_id,
        tool_id=item.tool_id,
        tool_version=item.tool_version,
        status=item.status.value,
        execution_status=item.execution_status.value,
        version=item.version,
        occurred_at=occurred_at,
        origin=origin.kind if origin else None,
        workflow_id=origin.workflow_id if origin else None,
        workflow_revision_id=origin.workflow_revision_id if origin else None,
        workflow_instance_id=origin.workflow_instance_id if origin else None,
        workflow_step_ordinal=origin.workflow_step_ordinal if origin else None,
        workflow_step_execution_id=origin.workflow_step_execution_id if origin else None,
    )


def event_command(item: Approval, event_id: UUID) -> OutboxCommand:
    """Build the outbox event command for one staged approval event."""
    if item.origin is not None:
        return make_aggregate_command(
            "aura.approvals.events.v1",
            event_id,
            "governance.approval",
            item.id,
            identifiers=(
                ("approvalId", item.id),
                ("eventId", event_id),
                ("eventType", f"approval.{item.status.value}"),
                ("status", item.status.value),
                ("version", item.version),
                ("origin", item.origin.kind),
                ("workflowId", item.origin.workflow_id),
                ("workflowRevisionId", item.origin.workflow_revision_id),
                ("workflowInstanceId", item.origin.workflow_instance_id),
                ("workflowStepOrdinal", item.origin.workflow_step_ordinal),
                ("workflowStepExecutionId", item.origin.workflow_step_execution_id),
            ),
        )
    if item.run_id is None or item.conversation_id is None:
        raise ApprovalTransitionError("legacy approval lineage is incomplete")
    return make_approval_event_command(
        item.id,
        event_id=event_id,
        status=item.status.value,
        version=item.version,
        run_id=item.run_id,
        conversation_id=item.conversation_id,
        event_type=f"approval.{item.status.value}",
        command_id=event_id,
    )


async def call_port(port: object | None, name: str, *args: object, **kwargs: object) -> None:
    """Await an optional execution-port hook when the port provides it."""
    if port is None:
        return
    hook = getattr(port, name, None)
    if callable(hook):
        await cast(Awaitable[object], hook(*args, **kwargs))


def owned_approval_query(
    approval_id: UUID, issuer: str, subject: str
) -> Select[tuple[ApprovalRow]]:
    return select(ApprovalRow).where(
        ApprovalRow.id == approval_id,
        ApprovalRow.principal_issuer == issuer,
        ApprovalRow.principal_subject == subject,
    )


class ApprovalRepositoryBase:
    """Clock normalization and in-process wakeups shared by both repositories."""

    _clock: Callable[[], datetime]
    _wake: asyncio.Event

    def _time(self) -> datetime:
        return as_utc(self._clock())

    def _signal(self) -> None:
        self._wake.set()
        self._wake = asyncio.Event()

    async def wait_for_wakeup(self, timeout: float = 15.0) -> bool:
        wake = self._wake
        try:
            await asyncio.wait_for(wake.wait(), timeout=timeout)
        except TimeoutError:
            return False
        return True

    async def notify_wakeup(self, event_id: UUID) -> None:
        del event_id
        self._signal()

    async def notify_resume_wakeup(self, event_id: UUID) -> None:
        del event_id
        self._signal()
