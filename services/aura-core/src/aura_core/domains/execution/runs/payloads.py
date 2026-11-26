"""HTTP/SSE payload serializers for runs and messages.

Pure mappings from the run and conversation DTOs to the camelCase JSON shape of the
Aura API (`contracts/openapi/aura-v1.yaml`). Moved out of ``service.py`` unchanged
(size ratchet); ``service.py`` and ``public.py`` re-export them.
"""

from __future__ import annotations

from aura_core.domains.execution.runs.dto import Run
from aura_core.domains.interaction.conversations.public import (
    AttachmentSummary,
    DeletedResearchCitation,
    DocumentCitation,
    Message,
    WebCitation,
)

__all__ = ["message_payload", "run_payload"]


def message_payload(message: Message) -> dict[str, object]:
    payload: dict[str, object] = {
        "id": str(message.id),
        "conversationId": str(message.conversation_id),
        "role": message.role.value,
        "content": message.content,
        "state": message.state.value,
        "runId": str(message.run_id) if message.run_id else None,
        "createdAt": message.created_at.isoformat(),
        "updatedAt": message.updated_at.isoformat(),
    }
    if message.branch_id is not None:
        payload["branchId"] = str(message.branch_id)
    if message.parent_message_id is not None:
        payload["parentMessageId"] = str(message.parent_message_id)
    if message.citations:
        payload["citations"] = [_citation_payload(item) for item in message.citations]
    if message.attachments:
        payload["attachments"] = [_attachment_payload(item) for item in message.attachments]
    if message.web_citations:
        payload["webCitations"] = [_web_citation_payload(item) for item in message.web_citations]
    if message.research_activity is not None:
        payload["researchActivity"] = {
            "taskRef": {"taskId": str(message.research_activity.task_id)},
            "mode": message.research_activity.mode,
            "admissionState": message.research_activity.admission_state,
        }
    if message.artifact_refs:
        payload["artifactRefs"] = [{"artifactId": str(item)} for item in message.artifact_refs]
    return payload


def run_payload(run: Run, *, include_attachments: bool = True) -> dict[str, object]:
    payload: dict[str, object] = {
        "id": str(run.id),
        "conversationId": str(run.conversation_id) if run.conversation_id else None,
        "userMessageId": str(run.user_message_id) if run.user_message_id else None,
        "assistantMessageId": str(run.assistant_message_id) if run.assistant_message_id else None,
        "status": run.status.value,
        "agentRevisionId": str(run.agent_revision_id),
        "modelPolicyRevisionId": str(run.model_policy_revision_id),
        "toolPolicyRevisionId": str(run.tool_policy_revision_id)
        if run.tool_policy_revision_id
        else None,
        "toolCallLimit": run.tool_call_limit,
        "toolCallsUsed": run.tool_calls_used,
        "toolLifecycleStatus": run.tool_lifecycle_status,
        "approvalId": str(run.approval_id) if run.approval_id else None,
        "pendingToolCallId": str(run.pending_tool_call_id) if run.pending_tool_call_id else None,
        "clientTimeZone": run.client_time_zone,
        "provider": run.provider,
        "modelId": run.model_id,
        "retryOfRunId": str(run.retry_of_run_id) if run.retry_of_run_id else None,
        "branchId": str(run.branch_id) if run.branch_id else None,
        "regeneratedFromRunId": str(run.regenerated_from_run_id)
        if run.regenerated_from_run_id
        else None,
        "createdAt": run.created_at.isoformat(),
        "startedAt": run.started_at.isoformat() if run.started_at else None,
        "finishedAt": run.finished_at.isoformat() if run.finished_at else None,
        "error": {
            "code": run.error.code,
            "message": run.error.message,
            "retryable": run.error.retryable,
            "traceId": run.error.trace_id,
        }
        if run.error
        else None,
    }
    # These fields were added after the original run schema.  Omitting them
    # for legacy rows preserves the backward-compatible response shape and
    # avoids presenting a false null provenance value as a resolved reference.
    if run.persona_revision_id is not None:
        payload["personaRevisionId"] = str(run.persona_revision_id)
    if run.prompt_bundle_revision_id is not None:
        payload["promptBundleRevisionId"] = str(run.prompt_bundle_revision_id)
    if run.prompt_hash is not None:
        payload["promptHash"] = run.prompt_hash
    if run.workflow_revision_id is not None:
        payload["workflowOrigin"] = {
            "workflowRevisionId": str(run.workflow_revision_id),
            "workflowInstanceId": str(run.workflow_instance_id),
            "workflowStepExecutionId": str(run.workflow_step_execution_id),
        }
    if run.citations:
        payload["citations"] = [_citation_payload(item) for item in run.citations]
    if run.web_citations:
        payload["webCitations"] = [_web_citation_payload(item) for item in run.web_citations]
    if run.research_origin is not None:
        payload["researchOrigin"] = {
            "researchId": str(run.research_origin.research_id),
            "taskId": str(run.research_origin.task_id),
        }
    if run.artifact_refs:
        payload["artifactRefs"] = [{"artifactId": str(item)} for item in run.artifact_refs]
    if include_attachments and run.attachments:
        payload["attachments"] = [_attachment_payload(item) for item in run.attachments]
    return payload


def _attachment_payload(attachment: AttachmentSummary) -> dict[str, object]:
    payload: dict[str, object] = {
        "linkId": str(attachment.link_id),
        "kind": attachment.kind,
        "sourceId": str(attachment.source_id),
        "displayFilename": attachment.display_filename,
        "mediaType": attachment.media_type,
        "byteCount": attachment.byte_count,
        "availability": attachment.availability,
    }
    if attachment.width is not None:
        payload["width"] = attachment.width
    if attachment.height is not None:
        payload["height"] = attachment.height
    return payload


def _web_citation_payload(
    citation: WebCitation | DeletedResearchCitation,
) -> dict[str, object]:
    if isinstance(citation, DeletedResearchCitation):
        return {
            "kind": citation.kind,
            "sourceId": str(citation.source_id),
            "label": citation.label,
        }
    return {
        "kind": "web",
        "sourceId": str(citation.source_id),
        "label": citation.label,
        "url": citation.url,
        "retrievedAt": citation.retrieved_at.isoformat(),
        "locator": citation.locator,
    }


def _citation_payload(citation: DocumentCitation) -> dict[str, str]:
    return {
        "documentId": str(citation.document_id),
        "displayLabel": citation.display_label,
        "locator": citation.locator,
    }
