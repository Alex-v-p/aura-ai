"""Conversation response payload shaping for the conversation HTTP routes."""

from uuid import UUID

from aura_core.domains.execution.runs.public import RunStatus, message_payload, run_payload
from aura_core.domains.interaction.agents.public import AgentCatalog
from aura_core.domains.interaction.conversations.public import (
    Conversation,
    ConversationBranch,
    branch_message_ids,
)
from aura_core.domains.interaction.personas.public import PersonaRevisionQueryPort


def _agent_reference(
    agents: AgentCatalog | None, profile_id: UUID, revision_id: UUID
) -> dict[str, object] | None:
    profile = (
        next((item for item in agents.list_agents() if item.id == profile_id), None)
        if agents
        else None
    )
    revision = (
        next(
            (item for item in profile.revisions if item.id == revision_id),
            None,
        )
        if profile
        else None
    )
    if revision is None:
        # Never turn an unresolved identifier into a trusted reference.
        return None
    return {
        "profileId": str(profile_id),
        "revisionId": str(revision_id),
        "displayName": revision.display_name,
        "revision": revision.revision,
        "status": profile.status.value if profile else "active",
        "newerRevisionAvailable": bool(
            profile and any(item.revision > revision.revision for item in profile.revisions)
        ),
    }


def _persona_reference(
    personas: PersonaRevisionQueryPort | None, identifier: UUID
) -> dict[str, object] | None:
    profiles = personas.list_personas() if personas else []
    profile = next(
        (
            item
            for item in profiles
            if any(revision.id == identifier for revision in item.revisions)
        ),
        None,
    )
    if profile is None:
        return None
    revision = next(item for item in profile.revisions if item.id == identifier)
    return {
        "profileId": str(profile.id),
        "revisionId": str(revision.id),
        "displayName": revision.display_name,
        "revision": revision.revision,
        "status": profile.status.value,
        "newerRevisionAvailable": any(
            item.revision > revision.revision for item in profile.revisions
        ),
    }


def conversation_payload(
    conversation: Conversation,
    agents: AgentCatalog | None = None,
    personas: PersonaRevisionQueryPort | None = None,
) -> dict[str, object]:
    current = conversation.current_run
    current_reference = _agent_reference(
        agents, conversation.agent_profile_id, conversation.agent_revision_id
    )
    effective_persona_id = conversation.persona_override_revision_id
    if effective_persona_id is None:
        try:
            effective_persona_id = (
                agents.resolve_revision_unchecked(
                    conversation.agent_revision_id
                ).persona_revision_id
                if agents
                else None
            )
        except Exception:
            effective_persona_id = None
    current_persona = (
        _persona_reference(personas, effective_persona_id)
        if effective_persona_id is not None
        else None
    )
    payload: dict[str, object] = {
        "id": str(conversation.id),
        "title": conversation.title,
        "agentProfileId": str(conversation.agent_profile_id),
        "agentRevisionId": str(conversation.agent_revision_id),
        "modelId": conversation.model_id,
        "clientTimeZone": conversation.client_time_zone,
        "version": conversation.version,
        "createdAt": conversation.created_at.isoformat(),
        "updatedAt": conversation.updated_at.isoformat(),
        "archivedAt": conversation.archived_at.isoformat()
        if conversation.archived_at is not None
        else None,
        "pinnedAt": conversation.pinned_at.isoformat()
        if conversation.pinned_at is not None
        else None,
        "pinned": conversation.pinned_at is not None,
        "currentRun": run_payload(current) if current else None,
        "agentAssignments": [
            {
                "id": str(item.id),
                "agent": reference,
                "reason": item.reason.value,
                "effectiveAfterMessageId": str(item.effective_after_message_id)
                if item.effective_after_message_id
                else None,
                "createdAt": item.created_at.isoformat(),
            }
            for item in conversation.assignments
            for reference in [
                _agent_reference(agents, item.agent_profile_id, item.agent_revision_id)
            ]
            if reference is not None
        ],
        "personaOverride": conversation.persona_override_revision_id is not None,
        "personaAssignments": [
            {
                "id": str(item.id),
                "persona": _persona_reference(personas, item.persona_revision_id),
                "source": item.source.value,
                "reason": item.reason.value,
                "effectiveAfterMessageId": str(item.effective_after_message_id)
                if item.effective_after_message_id
                else None,
                "createdAt": item.created_at.isoformat(),
            }
            for item in conversation.persona_assignments
            if _persona_reference(personas, item.persona_revision_id) is not None
        ],
    }
    if current_reference is not None:
        payload["agent"] = current_reference
    if current_persona is not None:
        payload["persona"] = current_persona
    return payload


def detail_payload(
    conversation: Conversation,
    agents: AgentCatalog | None = None,
    personas: PersonaRevisionQueryPort | None = None,
) -> dict[str, object]:
    result = conversation_payload(conversation, agents, personas)
    # Keep the legacy response deterministic: it exposes only the immutable
    # root lineage. Alternative branches use the branch-specific endpoint.
    root = next(
        (branch for branch in conversation.branches if branch.parent_branch_id is None), None
    )
    if root is None:
        visible_messages = conversation.messages
        visible_message_ids = {message.id for message in visible_messages}
    else:
        visible_message_ids = branch_message_ids(conversation, root.id) or set()
        visible_messages = [
            message for message in conversation.messages if message.id in visible_message_ids
        ]
    result["messages"] = [message_payload(message) for message in visible_messages]
    # Retry lineage is durable history.  Do not truncate the summary and make
    # an older retry target disappear from the client-visible conversation.
    root_runs = [
        run
        for run in conversation.runs
        if root is None
        or run.branch_id == root.id
        or (run.branch_id is None and run.user_message_id in visible_message_ids)
    ]
    result["recentRuns"] = [run_payload(run) for run in root_runs]
    # ``conversation_payload`` is also used by branch-aware reads and derives
    # currentRun from the full aggregate.  Legacy detail must not expose an
    # active sibling regeneration through that field.
    current_root_run = next(
        (
            run
            for run in reversed(root_runs)
            if run.status
            in {
                RunStatus.QUEUED,
                RunStatus.RUNNING,
                RunStatus.CANCEL_REQUESTED,
            }
        ),
        None,
    )
    result["currentRun"] = run_payload(current_root_run) if current_root_run else None
    result["branches"] = [branch_payload(branch) for branch in conversation.branches]
    return result


def branch_payload(branch: ConversationBranch) -> dict[str, object]:
    return {
        "id": str(branch.id),
        "conversationId": str(branch.conversation_id),
        "parentBranchId": str(branch.parent_branch_id) if branch.parent_branch_id else None,
        "forkedFromMessageId": str(branch.forked_from_message_id)
        if branch.forked_from_message_id
        else None,
        "headMessageId": str(branch.head_message_id) if branch.head_message_id else None,
        "origin": branch.origin.value,
        "createdAt": branch.created_at.isoformat(),
    }
