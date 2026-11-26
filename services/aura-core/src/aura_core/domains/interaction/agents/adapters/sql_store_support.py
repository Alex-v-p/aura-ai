"""Row mapping, ownership rules and idempotency helpers for ``SqlAgentStore``.

These helpers are pure or take an explicit session so the store keeps its
transaction boundaries while sharing one implementation of each rule.
"""

from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from hashlib import sha256
from json import dumps
from typing import Any
from uuid import UUID, uuid5

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from aura_core.domains.interaction.agents.persistence import (
    AgentRevisionRow,
    MemoryPolicyFallbackGrantRow,
    MemoryPolicyRevisionRow,
    ToolPolicyGrantRow,
    ToolPolicyRevisionRow,
)
from aura_core.domains.interaction.agents.public import (
    GENERAL_CONVERSATIONAL_TOOL_POLICY_ID,
    GENERAL_DOCUMENT_TOOL_POLICY_ID,
    GENERAL_MEMORY_POLICY_ID,
    GENERAL_PERSONAL_FIRST_MEMORY_POLICY_ID,
    GENERAL_POLICY_ID,
    GENERAL_PROFILE_ID,
    GENERAL_RESEARCH_TOOL_POLICY_ID,
    GENERAL_SUCCESSOR_TOOL_POLICY_ID,
    GENERAL_TOOL_POLICY_ID,
    NAMESPACE,
    NEUTRAL_PERSONA_REVISION_ID,
    PROMPT_BUNDLE_ID,
    AgentRevision,
    MemoryPolicy,
    MemoryRecallMode,
    ToolGrant,
    ToolPolicy,
    is_platform_memory_policy,
)
from aura_core.domains.interaction.personas.public import (
    ConfigurationIdempotencyConflict,
    ConfigurationNotFound,
    ConfigurationVersionConflict,
)


def _require_memory_policy_id(value: UUID | None) -> UUID:
    """Reject pre-0010 rows at the runtime boundary after migration head."""
    if value is None:
        raise ConfigurationNotFound("agent revision has no memory policy revision")
    return value


def _require_tool_policy_id(value: UUID | None, agent_profile_id: UUID) -> UUID:
    """Resolve legacy rows to their deterministic deny policy."""
    if value is not None:
        return value
    if agent_profile_id == GENERAL_PROFILE_ID:
        return GENERAL_TOOL_POLICY_ID
    return uuid5(NAMESPACE, f"agent-tool-policy:{agent_profile_id}:1")


def _is_deterministic_platform_policy(policy_id: UUID, agent_profile_id: UUID) -> bool:
    """Recognize only the blank-principal policies created by Aura migrations."""

    return (
        (policy_id == GENERAL_MEMORY_POLICY_ID and agent_profile_id == GENERAL_PROFILE_ID)
        or (
            policy_id == GENERAL_PERSONAL_FIRST_MEMORY_POLICY_ID
            and agent_profile_id == GENERAL_PROFILE_ID
        )
        or is_platform_memory_policy(policy_id, agent_profile_id)
        or policy_id
        == uuid5(
            NAMESPACE,
            f"agent-memory-recall-policy:{agent_profile_id}:2",
        )
    )


def _policy_owner_matches(row: MemoryPolicyRevisionRow, issuer: str, subject: str) -> bool:
    """Authorize exact owners plus only deterministic migrated defaults.

    Blank-principal rows are legacy or migration artifacts.  Their
    deterministic per-agent IDs make them safe to recognize without turning
    arbitrary UUIDs into globally readable policies.
    """

    return (row.principal_issuer, row.principal_subject) == (issuer, subject) or (
        (row.principal_issuer, row.principal_subject) == ("", "")
        and _is_deterministic_platform_policy(row.id, row.agent_profile_id)
    )


# Every blank-principal tool policy that a migration seeds for the built-in
# Aura profile.  A migration that pins a new platform policy to that profile
# must add its identifier here, or ``get_tool_policy`` rejects the pinned
# revision at conversation start (0033 seeded policy 5 without doing so).
PLATFORM_GENERAL_TOOL_POLICY_IDS: frozenset[UUID] = frozenset(
    {
        GENERAL_TOOL_POLICY_ID,
        GENERAL_SUCCESSOR_TOOL_POLICY_ID,
        GENERAL_CONVERSATIONAL_TOOL_POLICY_ID,
        GENERAL_DOCUMENT_TOOL_POLICY_ID,
        GENERAL_RESEARCH_TOOL_POLICY_ID,
    }
)


def _is_deterministic_platform_tool_policy(policy_id: UUID, agent_profile_id: UUID) -> bool:
    """Recognize only the blank-principal tool policies created by Aura migrations.

    Built-in policies are readable only for the built-in profile they were
    seeded for, so a copied identifier can never lend its grants to another
    agent.
    """

    return (
        policy_id in PLATFORM_GENERAL_TOOL_POLICY_IDS and agent_profile_id == GENERAL_PROFILE_ID
    ) or policy_id == uuid5(NAMESPACE, f"agent-tool-policy:{agent_profile_id}:1")


def _tool_policy_owner_matches(row: ToolPolicyRevisionRow, issuer: str, subject: str) -> bool:
    return (row.principal_issuer, row.principal_subject) == (issuer, subject) or (
        (row.principal_issuer, row.principal_subject) == ("", "")
        and _is_deterministic_platform_tool_policy(row.id, row.agent_profile_id)
    )


def require_agent_memory_policy(
    row: MemoryPolicyRevisionRow | None, agent_profile_id: UUID, issuer: str, subject: str
) -> None:
    """Admit only a memory policy of this agent that the caller may read."""

    if (
        row is None
        or row.agent_profile_id != agent_profile_id
        or (not _policy_owner_matches(row, issuer, subject))
    ):
        raise ConfigurationNotFound("memory policy revision not found")


def require_agent_tool_policy(
    row: ToolPolicyRevisionRow | None, agent_profile_id: UUID, issuer: str, subject: str
) -> None:
    """Admit only a tool policy of this agent that the caller may read."""

    if (
        row is None
        or row.agent_profile_id != agent_profile_id
        or not _tool_policy_owner_matches(row, issuer, subject)
    ):
        raise ConfigurationNotFound("tool policy revision not found")


async def advisory_xact_lock(session: AsyncSession, param: str, value: str) -> None:
    """Take a transaction-scoped advisory lock keyed by ``value``."""

    await session.execute(
        text(f"SELECT pg_advisory_xact_lock(hashtextextended(:{param}, 0))"),
        {param: value},
    )


async def scalars_all(session: AsyncSession, statement: Any) -> Sequence[Any]:
    """Execute a select and return every scalar row."""

    return (await session.execute(statement)).scalars().all()


def agent_revision_from_row(item: AgentRevisionRow, profile_display_name: str) -> AgentRevision:
    """Map a persisted revision, applying legacy-row defaults."""

    return AgentRevision(
        id=item.id,
        profile_id=item.agent_profile_id,
        revision=item.revision,
        display_name=item.display_name or profile_display_name,
        purpose=item.purpose,
        instructions=item.instructions,
        persona_revision_id=item.persona_revision_id or NEUTRAL_PERSONA_REVISION_ID,
        prompt_bundle_revision_id=item.prompt_bundle_revision_id or PROMPT_BUNDLE_ID,
        model_policy_revision_id=item.model_policy_revision_id,
        memory_policy_revision_id=_require_memory_policy_id(item.memory_policy_revision_id),
        tool_policy_revision_id=_require_tool_policy_id(
            item.tool_policy_revision_id, item.agent_profile_id
        ),
        system_prompt=item.system_prompt,
        created_at=item.created_at or datetime.now(UTC),
    )


def new_agent_revision_row(
    revision_id: UUID,
    agent_profile_id: UUID,
    revision: int,
    display_name: str,
    purpose: str,
    instructions: str,
    persona_revision_id: UUID,
    memory_policy_revision_id: UUID | None,
    tool_policy_revision_id: UUID | None,
    created_at: datetime,
) -> AgentRevisionRow:
    """Build an agent revision row pinned to the platform prompt and model policy."""

    return AgentRevisionRow(
        id=revision_id,
        agent_profile_id=agent_profile_id,
        revision=revision,
        display_name=display_name,
        system_prompt=instructions,
        purpose=purpose,
        instructions=instructions,
        persona_revision_id=persona_revision_id,
        prompt_bundle_revision_id=PROMPT_BUNDLE_ID,
        model_policy_revision_id=GENERAL_POLICY_ID,
        memory_policy_revision_id=memory_policy_revision_id,
        tool_policy_revision_id=tool_policy_revision_id,
        created_at=created_at,
    )


def memory_policy_from_row(
    row: MemoryPolicyRevisionRow, fallback_agent_profile_ids: Iterable[UUID]
) -> MemoryPolicy:
    return MemoryPolicy(
        id=row.id,
        agent_profile_id=row.agent_profile_id,
        revision=row.revision,
        shared_user_read=row.shared_user_read,
        current_agent_read=row.current_agent_read,
        fallback_relevance_threshold=row.fallback_relevance_threshold,
        max_memories=row.max_memories,
        context_budget_fraction=row.context_budget_fraction,
        allow_shared_user_promotion=row.allow_shared_user_promotion,
        recall_mode=MemoryRecallMode(row.recall_mode),
        automatic_recall_threshold=row.automatic_recall_threshold,
        fallback_agent_profile_ids=tuple(fallback_agent_profile_ids),
        created_at=row.created_at or datetime.now(UTC),
    )


def tool_policy_from_row(
    row: ToolPolicyRevisionRow, grants: Iterable[ToolPolicyGrantRow]
) -> ToolPolicy:
    return ToolPolicy(
        id=row.id,
        agent_profile_id=row.agent_profile_id,
        revision=row.revision,
        grants=tuple(ToolGrant(item.tool_id, item.tool_version) for item in grants),
        max_calls_per_run=row.max_calls_per_run,
        timeout_ms=row.timeout_ms,
        retry_limit=row.retry_limit,
        permission_scopes=frozenset(row.permission_scopes or ()),
        created_at=row.created_at or datetime.now(UTC),
    )


def reject_fallback_cycle(
    policies: Sequence[MemoryPolicyRevisionRow],
    grants: Iterable[MemoryPolicyFallbackGrantRow],
    agent_profile_id: UUID,
    fallback_agent_profile_ids: Sequence[UUID],
) -> None:
    """Reject a new fallback set that would reach its own agent again."""

    edges: dict[UUID, set[UUID]] = {item.agent_profile_id: set() for item in policies}
    by_policy = {item.id: item for item in policies}
    for grant in grants:
        owner_policy = by_policy.get(grant.policy_id)
        if owner_policy is not None:
            edges.setdefault(owner_policy.agent_profile_id, set()).add(
                grant.foreign_agent_profile_id
            )
    edges.setdefault(agent_profile_id, set()).update(fallback_agent_profile_ids)
    pending = list(fallback_agent_profile_ids)
    visited: set[UUID] = set()
    while pending:
        current = pending.pop()
        if current == agent_profile_id:
            raise ConfigurationVersionConflict("fallback grants cannot form a cycle")
        if current in visited:
            continue
        visited.add(current)
        pending.extend(edges.get(current, ()))


def fingerprint(*parts: object) -> str:
    canonical = dumps(
        {
            "operation": str(parts[0]) if parts else "configuration",
            "arguments": [str(part) for part in parts[1:]],
        },
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    )
    return sha256(canonical.encode()).hexdigest()


async def read_idempotency(
    session: AsyncSession, issuer: str, subject: str, key: str, fingerprint: str
) -> Any:
    """Lock one owner's idempotency key and return its stored response, if any."""

    await advisory_xact_lock(session, "command_key", f"{issuer}:{subject}:{key}")
    row = (
        (
            await session.execute(
                text(
                    "SELECT fingerprint, response FROM command_idempotency "
                    "WHERE principal_issuer=:issuer AND principal_subject=:subject "
                    "AND idempotency_key=:key FOR UPDATE"
                ),
                {"issuer": issuer, "subject": subject, "key": key},
            )
        )
        .mappings()
        .first()
    )
    if row is None:
        return None
    if row["fingerprint"] != fingerprint:
        raise ConfigurationIdempotencyConflict("idempotency key payload conflict")
    return row["response"]


async def record_idempotency(
    session: AsyncSession,
    issuer: str,
    subject: str,
    key: str,
    fingerprint: str,
    response: dict[str, str],
) -> None:
    await session.execute(
        text(
            "INSERT INTO command_idempotency "
            "(principal_issuer, principal_subject, idempotency_key, fingerprint, response) "
            "VALUES (:issuer,:subject,:key,:fingerprint,CAST(:response AS JSONB))"
        ),
        {
            "issuer": issuer,
            "subject": subject,
            "key": key,
            "fingerprint": fingerprint,
            "response": dumps(response),
        },
    )
