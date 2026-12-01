"""Closed public payload mapping and definition parsing for workflow routes."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from datetime import UTC, datetime
from enum import Enum
from typing import Any, cast
from uuid import UUID

from aura_core.domains.automation.workflows.public import (
    AgentRunStep,
    InputField,
    OwnerApprovalStep,
    OwnerNotificationStep,
    Selector,
    WaitUntilStep,
    WorkflowDeletionScope,
    WorkflowStep,
    WorkflowStepKind,
    WorkflowValidationError,
    WorkflowValueType,
)


def json_safe(value: object) -> object:
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, datetime):
        return value.astimezone(UTC).isoformat()
    if isinstance(value, Mapping):
        mapping = cast(Mapping[object, object], value)
        return {str(key): json_safe(item) for key, item in mapping.items()}
    if isinstance(value, (tuple, list)):
        return [json_safe(item) for item in cast(Sequence[object], value)]
    return value


def camel(value: object) -> object:
    rendered = json_safe(value)
    if isinstance(rendered, Mapping):
        mapping = cast(Mapping[object, object], rendered)
        result: dict[str, object] = {}
        for raw_key, item in mapping.items():
            key = str(raw_key)
            parts = key.split("_")
            result[parts[0] + "".join(part.title() for part in parts[1:])] = camel(item)
        return result
    if isinstance(rendered, list):
        return [camel(item) for item in cast(list[object], rendered)]
    return rendered


_PUBLIC_ATTRIBUTES = frozenset(
    {
        "id",
        "workflow_id",
        "revision_id",
        "status",
        "version",
        "current_ordinal",
        "terminal_outcome",
        "admitted_at",
        "deadline",
        "input_values",
        "replay_count",
        "valid",
        "issues",
        "validated_version",
        "display_name",
        "latest_revision_id",
        "created_at",
        "updated_at",
        "retired_at",
        "revision_number",
        "published_at",
        "limits",
        "input_fields",
        "steps",
        "workflow_revision_id",
        "terminal_at",
        "completed_effects",
        "checkpoints",
        "result",
    }
)


def public(value: object) -> dict[str, object]:
    if isinstance(value, dict):
        source = cast(dict[str, object], value)
    elif callable(getattr(value, "as_dict", None)):
        source = cast(dict[str, object], cast(Any, value).as_dict())
    else:
        source = {
            name: getattr(value, name)
            for name in dir(value)
            if not name.startswith("_") and name in _PUBLIC_ATTRIBUTES
        }
    source.pop("issuer", None)
    source.pop("subject", None)
    return cast(dict[str, object], camel(source))


def _select(source: Mapping[str, object], keys: Sequence[str]) -> dict[str, object]:
    return {key: source[key] for key in keys if key in source}


def workflow_fields(source: Mapping[str, object]) -> list[dict[str, object]]:
    """Normalize Core's value-type spelling to the public workflow contract."""

    fields: list[dict[str, object]] = []
    for raw in cast(Sequence[object], source.get("inputFields", [])):
        if not isinstance(raw, Mapping):
            continue
        raw_mapping = cast(Mapping[object, object], raw)
        field: dict[str, object] = {str(key): item for key, item in raw_mapping.items()}
        if "type" in field and "valueType" not in field:
            field["valueType"] = field.pop("type")
        fields.append(field)
    return fields


def draft_public(value: object) -> dict[str, object]:
    source = public(value)
    return _select(
        source,
        (
            "id",
            "workflowId",
            "displayName",
            "inputFields",
            "steps",
            "version",
            "createdAt",
            "updatedAt",
        ),
    ) | {
        "inputFields": workflow_fields(source),
        "createdAt": source.get("createdAt"),
        "updatedAt": source.get("updatedAt"),
    }


def revision_public(value: object) -> dict[str, object]:
    source = public(value)
    return _select(
        source,
        (
            "id",
            "workflowId",
            "revision",
            "displayName",
            "inputFields",
            "steps",
            "limits",
            "status",
            "version",
            "publishedAt",
            "retiredAt",
        ),
    ) | {"inputFields": workflow_fields(source)}


def definition_public(value: object) -> dict[str, object]:
    return _select(
        public(value),
        (
            "id",
            "displayName",
            "status",
            "latestRevisionId",
            "version",
            "createdAt",
            "updatedAt",
            "retiredAt",
            "latestDraftId",
        ),
    )


def step_state_public(value: Mapping[str, object]) -> dict[str, object]:
    """Map the domain's closed step snapshot to the OpenAPI step state."""

    # Domain snapshots deliberately use private/Python spellings.  The HTTP
    # envelope is assembled here so no runtime payload can leak across the
    # boundary and the response remains an exact closed contract shape.
    capabilities = value.get("recoveryCapabilities", value.get("recovery_capabilities", ()))
    if not isinstance(capabilities, (tuple, list)):
        capabilities = ()
    result: dict[str, object] = {
        "ordinal": value.get("ordinal"),
        "kind": value.get("kind"),
        "status": value.get("status"),
        "effectOutcome": value.get("effectOutcome", value.get("effect_outcome")),
        "recoveryCapabilities": list(cast(Sequence[object], capabilities)),
        "replayUsed": bool(value.get("replayUsed", value.get("replay_used", False))),
        "result": value.get("result", value.get("output")),
        "startedAt": value.get("startedAt", value.get("started_at")),
        "settledAt": value.get("settledAt", value.get("settled_at")),
    }
    execution_id = value.get("stepExecutionId", value.get("execution_id", value.get("executionId")))
    if execution_id is not None:
        result["stepExecutionId"] = execution_id
    return cast(dict[str, object], camel(result))


def instance_summary_public(value: object) -> dict[str, object]:
    source = public(value)
    admitted = source.get("admittedAt")
    updated = source.get("updatedAt") or admitted
    return {
        "id": source.get("id"),
        "workflowId": source.get("workflowId"),
        "revisionId": source.get("revisionId"),
        "status": source.get("status"),
        "terminalOutcome": source.get("terminalOutcome"),
        "currentStepOrdinal": source.get("currentStepOrdinal", source.get("currentOrdinal")),
        "completedEffects": completed_effects_public(source),
        "version": source.get("version"),
        "admittedAt": admitted,
        "deadlineAt": source.get("deadlineAt", source.get("deadline")),
        "updatedAt": updated,
        "terminalAt": source.get("terminalAt"),
    }


def instance_public(value: object) -> dict[str, object]:
    source = public(value)
    steps_raw = source.get("steps", [])
    steps = [
        step_state_public(cast(Mapping[str, object], step))
        for step in cast(Sequence[object], steps_raw)
        if isinstance(step, Mapping)
    ]
    admitted = source.get("admittedAt")
    return {
        "id": source.get("id"),
        "workflowId": source.get("workflowId"),
        "revisionId": source.get("revisionId"),
        "input": source.get("input", source.get("inputValues", {})),
        "status": source.get("status"),
        "terminalOutcome": source.get("terminalOutcome"),
        "currentStepOrdinal": source.get("currentStepOrdinal", source.get("currentOrdinal")),
        "steps": steps,
        "completedEffects": completed_effects_public(source),
        "checkpoints": source.get("checkpoints", []),
        "result": source.get("result"),
        "version": source.get("version"),
        "admittedAt": admitted,
        "deadlineAt": source.get("deadlineAt", source.get("deadline")),
        "updatedAt": source.get("updatedAt") or admitted,
        "terminalAt": source.get("terminalAt"),
    }


def completed_effects_public(source: Mapping[str, object]) -> list[dict[str, object]]:
    raw = source.get("completedEffects", [])
    if not isinstance(raw, (tuple, list)):
        return []
    steps = source.get("steps", [])
    step_kinds: dict[object, object] = {}
    if isinstance(steps, (tuple, list)):
        for raw_step in cast(Sequence[object], steps):
            step = raw_step
            if not isinstance(step, Mapping):
                continue
            step_mapping = cast(Mapping[object, object], step)
            ordinal = step_mapping.get("ordinal")
            if ordinal is not None:
                step_kinds[ordinal] = step_mapping.get("kind")
    result: list[dict[str, object]] = []
    for raw_item in cast(Sequence[object], raw):
        item = raw_item
        if not isinstance(item, Mapping):
            continue
        mapping = cast(Mapping[object, object], item)
        ordinal = mapping.get("stepOrdinal", mapping.get("step_ordinal"))
        kind = mapping.get("stepKind", mapping.get("step_kind")) or step_kinds.get(ordinal)
        result.append({"stepOrdinal": ordinal, "stepKind": kind})
    return result


def validation_public(value: object) -> dict[str, object]:
    source = public(value)
    issues: list[object] = []
    for issue in cast(Sequence[object], source.get("issues", [])):
        if isinstance(issue, Mapping):
            issues.append(dict(cast(Mapping[object, object], issue)))
        else:
            issues.append({"code": "invalid_value", "path": "/"})
    return {
        "valid": bool(source.get("valid", False)),
        "issues": issues,
        "validatedVersion": source.get("validatedVersion", 1),
    }


_EVENT_ALIASES = {
    "workflowRevisionId": "revisionId",
    "workflowInstanceId": "instanceId",
    "status": "instanceStatus",
}
_HEARTBEAT_FIELDS = frozenset({"schemaVersion", "eventType", "occurredAt"})
_LINEAGE_FIELDS = _HEARTBEAT_FIELDS | {"eventId", "workflowId", "revisionId"}
_REVISION_EVENT_FIELDS = _LINEAGE_FIELDS | {"version"}
_INSTANCE_EVENT_FIELDS = _LINEAGE_FIELDS | {
    "instanceId",
    "instanceStatus",
    "terminalOutcome",
    "currentStepOrdinal",
    "version",
}
_STEP_EVENT_FIELDS = _LINEAGE_FIELDS | {
    "instanceId",
    "stepExecutionId",
    "stepOrdinal",
    "stepKind",
    "stepStatus",
    "effectOutcome",
    "recoveryCapabilities",
    "instanceVersion",
}
_RETENTION_EVENT_FIELDS = _LINEAGE_FIELDS | {
    "instanceId",
    "deletionScope",
    "tombstoneRetained",
    "version",
}
_EVENT_VARIANT_FIELDS: dict[str, frozenset[str]] = {
    "workflow.revision.published": _REVISION_EVENT_FIELDS,
    "workflow.revision.retired": _REVISION_EVENT_FIELDS,
    "workflow.definition.retired": _REVISION_EVENT_FIELDS,
    "workflow.instance.admitted": _INSTANCE_EVENT_FIELDS,
    "workflow.instance.status_changed": _INSTANCE_EVENT_FIELDS,
    "workflow.instance.terminal": _INSTANCE_EVENT_FIELDS,
    "workflow.step.status_changed": _STEP_EVENT_FIELDS,
    "workflow.step.reconciled": _STEP_EVENT_FIELDS,
    "workflow.retention.deleted": _RETENTION_EVENT_FIELDS,
    "heartbeat": _HEARTBEAT_FIELDS,
}


def event_public(value: Mapping[str, object]) -> dict[str, object]:
    """Keep SSE output to the closed metadata-only lifecycle envelope."""
    # Repository adapters may use their storage-oriented lineage names.  The
    # transport normalizes those aliases, then selects exactly one closed
    # OpenAPI lifecycle variant.  A union of all variant properties is not
    # safe here: the schemas deliberately use ``additionalProperties: false``
    # to prevent instance/step metadata from crossing the stream boundary.
    canonical: dict[str, object] = {}
    for raw_key, item in value.items():
        key = _EVENT_ALIASES.get(str(raw_key), str(raw_key))
        if key not in canonical:
            canonical[key] = item
    event_type = canonical.get("eventType")
    allowed = _EVENT_VARIANT_FIELDS.get(str(event_type), _HEARTBEAT_FIELDS)
    if event_type == "workflow.definition.retired":
        canonical["revisionId"] = None
    return public({key: item for key, item in canonical.items() if key in allowed})


def page_items(page: object) -> tuple[object, ...]:
    raw: object = getattr(page, "items", None)
    if raw is None and isinstance(page, (tuple, list)):
        raw = cast(Sequence[object], page)
    if not isinstance(raw, Iterable):
        return ()
    return tuple(cast(Iterable[object], raw))


def next_cursor(page: object) -> object:
    return getattr(page, "next_cursor", None)


def selector(value: object) -> Selector:
    if not isinstance(value, dict):
        raise WorkflowValidationError("workflow selector must be an object")
    raw = cast(dict[str, object], value)
    source = str(raw.get("source"))
    field = str(raw.get("field"))
    ordinal = raw.get("stepOrdinal", raw.get("step_ordinal"))
    ordinal_value = int(str(ordinal)) if ordinal is not None else None
    return Selector(source, field, ordinal_value)


def parse_workflow_parts(
    input_fields: Sequence[Mapping[str, str]],
    raw_steps: Sequence[Mapping[str, object]],
) -> tuple[tuple[InputField, ...], tuple[WorkflowStep, ...]]:
    fields = tuple(
        InputField(
            str(item["name"]), WorkflowValueType(str(item.get("valueType", item.get("value_type"))))
        )
        for item in input_fields
    )
    steps: list[WorkflowStep] = []
    for raw in raw_steps:
        kind = WorkflowStepKind(str(raw.get("kind")))
        if kind is WorkflowStepKind.AGENT_RUN:
            steps.append(
                AgentRunStep(
                    str(raw["agentRevisionId"]), str(raw["instructions"]), selector(raw["input"])
                )
            )
        elif kind is WorkflowStepKind.OWNER_APPROVAL:
            steps.append(OwnerApprovalStep())
        elif kind is WorkflowStepKind.OWNER_NOTIFICATION:
            steps.append(OwnerNotificationStep(selector(raw["content"])))
        elif kind is WorkflowStepKind.WAIT_UNTIL:
            steps.append(WaitUntilStep(selector(raw["dueAt"])))
    return fields, tuple(steps)


_DELETION_CONTRACT_SCOPES = {
    WorkflowDeletionScope.TERMINAL_INSTANCE: "terminal_instance_state",
    WorkflowDeletionScope.INSTANCE_HISTORY: "terminal_instance_history",
    WorkflowDeletionScope.INSTANCE_RESULT: "terminal_instance_result",
    WorkflowDeletionScope.INSTANCE_CHECKPOINTS: "terminal_instance_checkpoints",
}


def deletion_contract_scope(scope: WorkflowDeletionScope) -> str:
    """Return the public contract spelling of a domain deletion scope."""
    return _DELETION_CONTRACT_SCOPES.get(scope, scope.value)


def deletion_receipt(scope: WorkflowDeletionScope, receipt: object) -> dict[str, object]:
    deleted = getattr(receipt, "deleted", None)
    deleted_at = getattr(receipt, "deleted_at", None)
    if not isinstance(deleted, bool) or not isinstance(deleted_at, datetime):
        raise WorkflowValidationError("workflow deletion returned an invalid receipt")
    return {
        "scope": deletion_contract_scope(scope),
        "deleted": deleted,
        "tombstoneRetained": True,
        "deletedAt": deleted_at.astimezone(UTC).isoformat(),
    }
