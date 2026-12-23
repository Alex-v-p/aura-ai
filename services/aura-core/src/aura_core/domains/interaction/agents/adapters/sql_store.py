"""Durable PostgreSQL application boundary for owner agent configuration."""

# SQL statements and DTO construction are intentionally kept close to their
# transaction boundary; long-line lint is suppressed for this adapter only.
# ruff: noqa: E501

from datetime import UTC, datetime
from uuid import UUID, uuid4, uuid5

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from aura_core.domains.governance.audit.public import SqlAuditRepository
from aura_core.domains.governance.identity.public import SqlIdentityRepository
from aura_core.domains.interaction.agents.adapters.sql_store_support import (
    _is_deterministic_platform_policy,
    _policy_owner_matches,
    _require_memory_policy_id,
    _require_tool_policy_id,
    _tool_policy_owner_matches,
    advisory_xact_lock,
    agent_revision_from_row,
    fingerprint,
    memory_policy_from_row,
    new_agent_revision_row,
    read_idempotency,
    record_idempotency,
    reject_fallback_cycle,
    require_agent_memory_policy,
    require_agent_tool_policy,
    scalars_all,
    tool_policy_from_row,
)
from aura_core.domains.interaction.agents.persistence import (
    AgentProfileRow,
    AgentRevisionRow,
    MemoryPolicyFallbackGrantRow,
    MemoryPolicyRevisionRow,
    PromptBundleRevisionRow,
    PromptComponentRevisionRow,
    ToolPolicyGrantRow,
    ToolPolicyRevisionRow,
)
from aura_core.domains.interaction.agents.public import (
    GENERAL_MEMORY_POLICY_ID,
    GENERAL_TOOL_POLICY_ID,
    NAMESPACE,
    SUPPORTED_TOOL_GRANTS,
    AgentCatalog,
    AgentProfile,
    AgentRevision,
    InitialMemoryPolicy,
    MemoryPolicy,
    ToolGrant,
    ToolPolicy,
    ToolPolicySnapshot,
    platform_memory_policy_id,
)
from aura_core.domains.interaction.personas.public import (
    ConfigurationDisabled,
    ConfigurationIdempotencyConflict,
    ConfigurationNotFound,
    ConfigurationStatus,
    ConfigurationVersionConflict,
    PersonaConfigurationQueryPort,
)
from aura_core.runtime.prompting.public import (
    PromptBundleRevision,
    PromptCompilation,
    PromptComponentRevision,
    PromptMetricsPort,
)

# The ownership rules live in ``sql_store_support``; they stay importable from
# this module for callers and tests that address them here.
__all__ = [
    "SqlAgentStore",
    "_is_deterministic_platform_policy",
    "_policy_owner_matches",
    "_require_memory_policy_id",
    "_require_tool_policy_id",
    "_tool_policy_owner_matches",
]


class SqlAgentStore:
    """SQL-authoritative agent store with a public persona port."""

    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        catalog: AgentCatalog,
        persona_port: PersonaConfigurationQueryPort | None = None,
    ) -> None:
        self.sessions = sessions
        self.catalog = catalog
        self.persona_port = persona_port
        self.audit = SqlAuditRepository()
        self.identities = SqlIdentityRepository()

    async def refresh(self) -> None:
        personas = (
            await self.persona_port.list_personas()
            if self.persona_port is not None
            else self.catalog.persona_query.list_personas()
        )
        self.catalog.persona_query.replace(personas)
        async with self.sessions() as session:
            profiles = await scalars_all(session, select(AgentProfileRow))
            revisions = await scalars_all(session, select(AgentRevisionRow))
            memory_policies = await scalars_all(session, select(MemoryPolicyRevisionRow))
            fallback_grants = await scalars_all(session, select(MemoryPolicyFallbackGrantRow))
            tool_policies = await scalars_all(session, select(ToolPolicyRevisionRow))
            tool_grants = await scalars_all(session, select(ToolPolicyGrantRow))
            components = await scalars_all(session, select(PromptComponentRevisionRow))
            bundles = await scalars_all(session, select(PromptBundleRevisionRow))
        if not profiles:
            self.catalog.agents = {}
            return
        component_map = {
            row.id: PromptComponentRevision(row.id, row.component, row.revision, row.content)
            for row in components
        }
        hydrated_bundles: dict[UUID, PromptBundleRevision] = {}
        for bundle in bundles:
            platform = component_map.get(bundle.platform_component_revision_id)
            governance = component_map.get(bundle.governance_component_revision_id)
            if platform is None or governance is None:
                continue
            hydrated_bundles[bundle.id] = PromptBundleRevision(
                bundle.id, bundle.revision, platform, governance
            )
        if hydrated_bundles:
            self.catalog.replace_bundles(hydrated_bundles)
        self.catalog.agents = {
            row.id: AgentProfile(
                id=row.id,
                slug=row.slug,
                display_name=row.display_name,
                status=ConfigurationStatus(row.status),
                version=row.version,
                current_revision_id=row.current_revision_id,
                revisions=[
                    agent_revision_from_row(item, row.display_name)
                    for item in revisions
                    if item.agent_profile_id == row.id
                ],
                created_at=row.created_at or datetime.now(UTC),
                updated_at=row.updated_at or datetime.now(UTC),
            )
            for row in profiles
        }
        self.catalog.memory_policies = {
            item.id: memory_policy_from_row(
                item,
                (
                    grant.foreign_agent_profile_id
                    for grant in fallback_grants
                    if grant.policy_id == item.id
                ),
            )
            for item in memory_policies
        }
        self.catalog.tool_policies = {
            item.id: tool_policy_from_row(
                item, (grant for grant in tool_grants if grant.policy_id == item.id)
            )
            for item in tool_policies
        }

    async def list_agents(self) -> list[AgentProfile]:
        await self.refresh()
        return self.catalog.list_agents()

    async def get_agent(self, identifier: UUID) -> AgentProfile:
        await self.refresh()
        return self.catalog.get_agent(identifier)

    async def create_agent(
        self,
        issuer: str,
        subject: str,
        slug: str,
        display_name: str,
        purpose: str,
        instructions: str,
        persona_revision_id: UUID,
        key: str,
        memory_policy_revision_id: UUID = GENERAL_MEMORY_POLICY_ID,
        tool_policy_revision_id: UUID = GENERAL_TOOL_POLICY_ID,
        initial_memory_policy: InitialMemoryPolicy | None = None,
        initial_tool_grants: tuple[ToolGrant, ...] | None = None,
        initial_tool_policy: ToolPolicySnapshot | None = None,
    ) -> AgentProfile:
        fingerprint = self._fingerprint(
            "agent",
            slug,
            display_name,
            purpose,
            instructions,
            persona_revision_id,
            memory_policy_revision_id,
            tool_policy_revision_id,
            initial_memory_policy,
            initial_tool_grants,
        )
        async with self.sessions() as session, session.begin():
            prior = await self._replay(session, issuer, subject, key, fingerprint)
            if prior is None:
                await self._require_active_persona_in_transaction(session, persona_revision_id)
                identifier, revision_id, created = uuid4(), uuid4(), datetime.now(UTC)
                if (
                    initial_memory_policy is not None
                    and memory_policy_revision_id != GENERAL_MEMORY_POLICY_ID
                ):
                    raise ValueError(
                        "initial memory policy cannot be combined with a policy revision"
                    )
                if (
                    initial_tool_grants is not None
                    and tool_policy_revision_id != GENERAL_TOOL_POLICY_ID
                ):
                    raise ValueError(
                        "initial tool grants cannot be combined with a policy revision"
                    )
                selected_memory_policy = memory_policy_revision_id
                selected_tool_policy = tool_policy_revision_id
                if initial_memory_policy is not None:
                    fallback_ids = tuple(initial_memory_policy.fallback_agent_profile_ids)
                    if len(set(fallback_ids)) != len(fallback_ids) or identifier in fallback_ids:
                        raise ValueError(
                            "fallback grants must be unique and cannot include the new agent"
                        )
                    for fallback_id in fallback_ids:
                        fallback_profile = await session.get(AgentProfileRow, fallback_id)
                        if (
                            fallback_profile is None
                            or fallback_profile.status != ConfigurationStatus.ACTIVE.value
                        ):
                            raise ConfigurationNotFound("fallback agent profile not found")
                        fallback_policy = (
                            await session.execute(
                                select(MemoryPolicyRevisionRow.id)
                                .where(
                                    MemoryPolicyRevisionRow.agent_profile_id == fallback_id,
                                    MemoryPolicyRevisionRow.principal_issuer == issuer,
                                    MemoryPolicyRevisionRow.principal_subject == subject,
                                )
                                .limit(1)
                            )
                        ).scalar_one_or_none()
                        if fallback_policy is None:
                            raise ConfigurationNotFound("fallback agent profile not found")
                    selected_memory_policy = uuid5(NAMESPACE, f"agent-memory-policy:{identifier}:1")
                if (
                    initial_memory_policy is not None
                    or selected_memory_policy == GENERAL_MEMORY_POLICY_ID
                ):
                    policy_values = initial_memory_policy
                    fallback_ids = (
                        tuple(policy_values.fallback_agent_profile_ids) if policy_values else ()
                    )
                    selected_memory_policy = platform_memory_policy_id(identifier)
                    if policy_values is not None:
                        selected_memory_policy = uuid5(
                            NAMESPACE, f"agent-memory-policy:{identifier}:1"
                        )
                    session.add(
                        MemoryPolicyRevisionRow(
                            id=selected_memory_policy,
                            principal_issuer=issuer,
                            principal_subject=subject,
                            agent_profile_id=identifier,
                            revision=1,
                            shared_user_read=policy_values.shared_user_read
                            if policy_values
                            else True,
                            current_agent_read=policy_values.current_agent_read
                            if policy_values
                            else True,
                            allow_shared_user_promotion=policy_values.allow_shared_user_promotion
                            if policy_values
                            else False,
                            fallback_relevance_threshold=policy_values.fallback_relevance_threshold
                            if policy_values
                            else 0.5,
                            max_memories=policy_values.max_memories if policy_values else 2,
                            context_budget_fraction=policy_values.context_budget_fraction
                            if policy_values
                            else 0.05,
                            recall_mode=policy_values.recall_mode.value if policy_values else "off",
                            automatic_recall_threshold=policy_values.automatic_recall_threshold
                            if policy_values
                            else 0.7,
                        )
                    )
                    # The ORM mappings carry no foreign keys for policy ids, so
                    # its unit of work cannot order these inserts. Flush each
                    # parent before rows that the database says reference it.
                    await session.flush()
                    for fallback_id in fallback_ids:
                        session.add(
                            MemoryPolicyFallbackGrantRow(
                                policy_id=selected_memory_policy,
                                foreign_agent_profile_id=fallback_id,
                            )
                        )
                else:
                    policy_row = await session.get(MemoryPolicyRevisionRow, selected_memory_policy)
                    require_agent_memory_policy(policy_row, identifier, issuer, subject)
                if initial_tool_grants is not None:
                    if len(set(initial_tool_grants)) != len(initial_tool_grants):
                        raise ValueError("tool grants must be unique")
                    if initial_tool_policy is None:
                        raise ValueError("server-derived tool policy is required")
                    if (
                        tuple(item.grant for item in initial_tool_policy.grants)
                        != initial_tool_grants
                    ):
                        raise ValueError("tool policy grant snapshot does not match request")
                    selected_tool_policy = uuid5(NAMESPACE, f"agent-tool-policy:{identifier}:1")
                    session.add(
                        ToolPolicyRevisionRow(
                            id=selected_tool_policy,
                            principal_issuer=issuer,
                            principal_subject=subject,
                            agent_profile_id=identifier,
                            revision=1,
                            max_calls_per_run=initial_tool_policy.max_calls_per_run,
                            timeout_ms=initial_tool_policy.timeout_ms,
                            retry_limit=initial_tool_policy.retry_limit,
                            permission_scopes=sorted(initial_tool_policy.permission_scopes),
                        )
                    )
                    await session.flush()
                    for grant in initial_tool_grants:
                        session.add(
                            ToolPolicyGrantRow(
                                policy_id=selected_tool_policy,
                                tool_id=grant.tool_id,
                                tool_version=grant.tool_version,
                            )
                        )
                elif selected_tool_policy == GENERAL_TOOL_POLICY_ID:
                    selected_tool_policy = uuid5(NAMESPACE, f"agent-tool-policy:{identifier}:1")
                    session.add(
                        ToolPolicyRevisionRow(
                            id=selected_tool_policy,
                            principal_issuer=issuer,
                            principal_subject=subject,
                            agent_profile_id=identifier,
                            revision=1,
                            max_calls_per_run=0,
                            timeout_ms=30000,
                            retry_limit=0,
                        )
                    )
                else:
                    tool_policy_row = await session.get(ToolPolicyRevisionRow, selected_tool_policy)
                    require_agent_tool_policy(tool_policy_row, identifier, issuer, subject)
                # agent_revisions references the policy rows staged above
                # (agent_revision_memory_policy_fkey); the unit of work would
                # otherwise insert agent_revisions first.
                await session.flush()
                session.add(
                    AgentProfileRow(
                        id=identifier,
                        slug=slug,
                        display_name=display_name,
                        current_revision_id=revision_id,
                        created_at=created,
                        updated_at=created,
                    )
                )
                session.add(
                    new_agent_revision_row(
                        revision_id,
                        identifier,
                        1,
                        display_name,
                        purpose,
                        instructions,
                        persona_revision_id,
                        selected_memory_policy,
                        selected_tool_policy,
                        created,
                    )
                )
                await self._record(session, issuer, subject, key, fingerprint, identifier)
                await self._stage_audit(session, issuer, subject, "agent.create", identifier, 1)
            else:
                identifier = UUID(prior["profileId"])
        await self.refresh()
        return self.catalog.get_agent(identifier)

    async def revise_agent(
        self,
        issuer: str,
        subject: str,
        identifier: UUID,
        expected: int,
        display_name: str,
        purpose: str,
        instructions: str,
        persona_revision_id: UUID,
        key: str,
        memory_policy_revision_id: UUID | None = None,
        tool_policy_revision_id: UUID | None = None,
    ) -> AgentProfile:
        fingerprint = self._fingerprint(
            "agent-revision",
            identifier,
            expected,
            display_name,
            purpose,
            instructions,
            persona_revision_id,
            memory_policy_revision_id,
            tool_policy_revision_id,
        )
        async with self.sessions() as session, session.begin():
            prior = await self._replay(session, issuer, subject, key, fingerprint)
            if prior is None:
                row = await session.get(AgentProfileRow, identifier, with_for_update=True)
                if row is None:
                    raise ConfigurationNotFound("agent not found")
                if row.version != expected:
                    raise ConfigurationVersionConflict("configuration version conflict")
                await self._require_active_persona_in_transaction(session, persona_revision_id)
                current_revision = await session.get(AgentRevisionRow, row.current_revision_id)
                if current_revision is None:
                    raise ConfigurationNotFound("agent revision not found")
                selected_memory_policy = memory_policy_revision_id
                if selected_memory_policy is None:
                    selected_memory_policy = current_revision.memory_policy_revision_id
                selected_tool_policy = tool_policy_revision_id
                if selected_tool_policy is None:
                    selected_tool_policy = current_revision.tool_policy_revision_id
                policy_row = await session.get(MemoryPolicyRevisionRow, selected_memory_policy)
                require_agent_memory_policy(policy_row, identifier, issuer, subject)
                tool_policy_row = await session.get(ToolPolicyRevisionRow, selected_tool_policy)
                require_agent_tool_policy(tool_policy_row, identifier, issuer, subject)
                number = (
                    await session.execute(
                        select(AgentRevisionRow.revision)
                        .where(AgentRevisionRow.agent_profile_id == identifier)
                        .order_by(AgentRevisionRow.revision.desc())
                        .limit(1)
                    )
                ).scalar_one() + 1
                revision_id, now = uuid4(), datetime.now(UTC)
                session.add(
                    new_agent_revision_row(
                        revision_id,
                        identifier,
                        number,
                        display_name,
                        purpose,
                        instructions,
                        persona_revision_id,
                        selected_memory_policy,
                        selected_tool_policy,
                        now,
                    )
                )
                row.current_revision_id, row.version, row.updated_at = (
                    revision_id,
                    row.version + 1,
                    now,
                )
                await self._record(session, issuer, subject, key, fingerprint, identifier)
                await self._stage_audit(
                    session, issuer, subject, "agent.revise", identifier, number
                )
            else:
                identifier = UUID(prior["profileId"])
        await self.refresh()
        return self.catalog.get_agent(identifier)

    async def set_status(
        self,
        issuer: str,
        subject: str,
        identifier: UUID,
        expected: int,
        status: ConfigurationStatus,
        key: str,
    ) -> AgentProfile:
        fingerprint = self._fingerprint("agent-status", identifier, expected, status.value)
        async with self.sessions() as session, session.begin():
            prior = await self._replay(session, issuer, subject, key, fingerprint)
            row = await session.get(AgentProfileRow, identifier, with_for_update=True)
            if row is None:
                raise ConfigurationNotFound("agent not found")
            if prior is None:
                if row.version != expected:
                    raise ConfigurationVersionConflict("configuration version conflict")
                row.status, row.version, row.updated_at = (
                    status.value,
                    row.version + 1,
                    datetime.now(UTC),
                )
                await self._record(session, issuer, subject, key, fingerprint, identifier)
                await self._stage_audit(session, issuer, subject, "agent.status", identifier, None)
        await self.refresh()
        return self.catalog.get_agent(identifier)

    async def _require_active_persona_in_transaction(
        self, session: AsyncSession, revision_id: UUID
    ) -> None:
        if self.persona_port is not None:
            await self.persona_port.require_active_revision_in_transaction(session, revision_id)
            return
        for profile in self.catalog.persona_query.list_personas():
            if any(revision.id == revision_id for revision in profile.revisions):
                if profile.status != ConfigurationStatus.ACTIVE:
                    raise ConfigurationVersionConflict("persona is disabled")
                return
        raise ConfigurationNotFound("persona revision not found")

    async def require_active_revision_in_transaction(
        self, session: AsyncSession, identifier: UUID
    ) -> AgentRevision:
        """Lock an agent profile and admit only active pinned revisions."""

        revision = await session.get(AgentRevisionRow, identifier)
        if revision is None:
            raise ConfigurationNotFound("agent revision not found")
        profile = await session.get(
            AgentProfileRow, revision.agent_profile_id, with_for_update=True
        )
        if profile is None:
            raise ConfigurationNotFound("agent profile not found")
        if profile.status != ConfigurationStatus.ACTIVE.value:
            raise ConfigurationDisabled("agent is disabled")
        return agent_revision_from_row(revision, profile.display_name)

    async def get_memory_policy(self, issuer: str, subject: str, policy_id: UUID) -> MemoryPolicy:
        async with self.sessions() as session:
            row = await session.get(MemoryPolicyRevisionRow, policy_id)
            if row is None or not _policy_owner_matches(row, issuer, subject):
                raise ConfigurationNotFound("memory policy revision not found")
            return await self._policy_from_row(session, row)

    @staticmethod
    async def _policy_from_row(session: AsyncSession, row: MemoryPolicyRevisionRow) -> MemoryPolicy:
        """Hydrate one policy while retaining the caller's transaction/lock."""

        grants = await scalars_all(
            session,
            select(MemoryPolicyFallbackGrantRow.foreign_agent_profile_id).where(
                MemoryPolicyFallbackGrantRow.policy_id == row.id
            ),
        )
        return memory_policy_from_row(row, grants)

    async def create_memory_policy(
        self, issuer: str, subject: str, policy: MemoryPolicy, key: str | None = None
    ) -> MemoryPolicy:
        if not issuer or not subject:
            raise ConfigurationNotFound("memory policy owner is required")
        fingerprint = self._fingerprint(
            "memory-policy",
            policy.agent_profile_id,
            policy.shared_user_read,
            policy.current_agent_read,
            policy.fallback_relevance_threshold,
            policy.max_memories,
            policy.context_budget_fraction,
            policy.allow_shared_user_promotion,
            policy.recall_mode,
            policy.automatic_recall_threshold,
            policy.fallback_agent_profile_ids,
        )
        async with self.sessions() as session, session.begin():
            if key:
                prior_response = await self._replay(session, issuer, subject, key, fingerprint)
                if prior_response is not None:
                    prior_id = UUID(str(prior_response["policyId"]))
                    row = await session.get(MemoryPolicyRevisionRow, prior_id)
                    if row is None or not _policy_owner_matches(row, issuer, subject):
                        raise ConfigurationIdempotencyConflict("idempotency key is unavailable")
                    return await self._policy_from_row(session, row)
            # Serialize revision allocation per owner and agent. Different
            # agents may each start at revision 1; concurrent writes for one
            # agent must instead converge on one next revision.
            await advisory_xact_lock(
                session,
                "lock_key",
                f"memory-policy-revision:{issuer}:{subject}:{policy.agent_profile_id}",
            )
            prior = await session.get(MemoryPolicyRevisionRow, policy.id)
            if prior is not None:
                if not _policy_owner_matches(prior, issuer, subject):
                    raise ConfigurationVersionConflict(
                        "memory policy identifier is owned by another principal"
                    )
                return policy
            owner_policies = await scalars_all(
                session,
                select(MemoryPolicyRevisionRow).where(
                    MemoryPolicyRevisionRow.principal_issuer == issuer,
                    MemoryPolicyRevisionRow.principal_subject == subject,
                ),
            )
            migrated_defaults = await scalars_all(
                session,
                select(MemoryPolicyRevisionRow).where(
                    MemoryPolicyRevisionRow.principal_issuer == "",
                    MemoryPolicyRevisionRow.principal_subject == "",
                ),
            )
            policies = [
                *owner_policies,
                *[
                    item
                    for item in migrated_defaults
                    if _is_deterministic_platform_policy(item.id, item.agent_profile_id)
                ],
            ]
            same_agent_policies = [
                item for item in policies if item.agent_profile_id == policy.agent_profile_id
            ]
            if (
                policy.revision
                != max((item.revision for item in same_agent_policies), default=0) + 1
            ):
                raise ConfigurationVersionConflict("memory policy revision conflict")
            policy_ids = [item.id for item in policies]
            grants = await scalars_all(
                session,
                select(MemoryPolicyFallbackGrantRow).where(
                    MemoryPolicyFallbackGrantRow.policy_id.in_(policy_ids)
                ),
            )
            reject_fallback_cycle(
                policies, grants, policy.agent_profile_id, policy.fallback_agent_profile_ids
            )
            session.add(
                MemoryPolicyRevisionRow(
                    id=policy.id,
                    principal_issuer=issuer,
                    principal_subject=subject,
                    agent_profile_id=policy.agent_profile_id,
                    revision=policy.revision,
                    shared_user_read=policy.shared_user_read,
                    current_agent_read=policy.current_agent_read,
                    fallback_relevance_threshold=policy.fallback_relevance_threshold,
                    max_memories=policy.max_memories,
                    context_budget_fraction=policy.context_budget_fraction,
                    allow_shared_user_promotion=policy.allow_shared_user_promotion,
                    recall_mode=policy.recall_mode,
                    automatic_recall_threshold=policy.automatic_recall_threshold,
                )
            )
            for foreign_agent in policy.fallback_agent_profile_ids:
                if foreign_agent == policy.agent_profile_id:
                    raise ConfigurationVersionConflict("self fallback grant is not allowed")
                if await session.get(AgentProfileRow, foreign_agent) is None:
                    raise ConfigurationNotFound("fallback agent not found")
                foreign_owned = (
                    await session.execute(
                        select(MemoryPolicyRevisionRow.id).where(
                            MemoryPolicyRevisionRow.agent_profile_id == foreign_agent,
                            MemoryPolicyRevisionRow.principal_issuer == issuer,
                            MemoryPolicyRevisionRow.principal_subject == subject,
                        )
                    )
                ).scalar_one_or_none()
                if foreign_owned is None:
                    raise ConfigurationNotFound("fallback agent is not owner-scoped")
                session.add(
                    MemoryPolicyFallbackGrantRow(
                        policy_id=policy.id, foreign_agent_profile_id=foreign_agent
                    )
                )
            if key:
                await self._record_policy(session, issuer, subject, key, fingerprint, policy.id)
            row = await session.get(MemoryPolicyRevisionRow, policy.id)
            if row is None:
                raise ConfigurationNotFound("memory policy revision was not persisted")
            return await self._policy_from_row(session, row)

    async def list_memory_policies(
        self, issuer: str, subject: str, agent_profile_id: UUID
    ) -> list[MemoryPolicy]:
        async with self.sessions() as session:
            rows = await scalars_all(
                session,
                select(MemoryPolicyRevisionRow).where(
                    MemoryPolicyRevisionRow.agent_profile_id == agent_profile_id
                ),
            )
            result = [
                await self._policy_from_row(session, row)
                for row in rows
                if _policy_owner_matches(row, issuer, subject)
            ]
            return sorted(result, key=lambda item: item.revision)

    async def attach_memory_policy(
        self,
        issuer: str,
        subject: str,
        agent_profile_id: UUID,
        policy_revision_id: UUID,
        expected_version: int,
        key: str,
    ) -> AgentProfile:
        policy = await self.get_memory_policy(issuer, subject, policy_revision_id)
        if policy.agent_profile_id != agent_profile_id:
            raise ConfigurationNotFound("memory policy revision not found")
        profile = self.catalog.get_agent(agent_profile_id)
        revision = profile.current_revision
        return await self.revise_agent(
            issuer,
            subject,
            agent_profile_id,
            expected_version,
            revision.display_name,
            revision.purpose,
            revision.instructions,
            revision.persona_revision_id,
            key,
            policy_revision_id,
        )

    async def get_tool_policy(self, issuer: str, subject: str, policy_id: UUID) -> ToolPolicy:
        async with self.sessions() as session:
            row = await session.get(ToolPolicyRevisionRow, policy_id)
            if row is None or not _tool_policy_owner_matches(row, issuer, subject):
                raise ConfigurationNotFound("tool policy revision not found")
            return await self._tool_policy_from_row(session, row)

    @staticmethod
    async def _tool_policy_from_row(
        session: AsyncSession, row: ToolPolicyRevisionRow
    ) -> ToolPolicy:
        grants = await scalars_all(
            session, select(ToolPolicyGrantRow).where(ToolPolicyGrantRow.policy_id == row.id)
        )
        return tool_policy_from_row(row, grants)

    async def create_tool_policy(
        self, issuer: str, subject: str, policy: ToolPolicy, key: str | None = None
    ) -> ToolPolicy:
        if not issuer or not subject:
            raise ConfigurationNotFound("tool policy owner is required")
        if any(item not in SUPPORTED_TOOL_GRANTS for item in policy.grants):
            raise ValueError("unknown tool grant")
        fingerprint = self._fingerprint(
            "tool-policy",
            policy.agent_profile_id,
            tuple((item.tool_id, item.tool_version) for item in policy.grants),
        )
        async with self.sessions() as session, session.begin():
            if key:
                prior_response = await self._replay(session, issuer, subject, key, fingerprint)
                if prior_response is not None:
                    prior_id = UUID(str(prior_response["policyId"]))
                    row = await session.get(ToolPolicyRevisionRow, prior_id)
                    if row is None or not _tool_policy_owner_matches(row, issuer, subject):
                        raise ConfigurationIdempotencyConflict("idempotency key is unavailable")
                    return await self._tool_policy_from_row(session, row)
            await advisory_xact_lock(
                session,
                "lock_key",
                f"tool-policy-revision:{issuer}:{subject}:{policy.agent_profile_id}",
            )
            if await session.get(AgentProfileRow, policy.agent_profile_id) is None:
                raise ConfigurationNotFound("agent not found")
            prior = await scalars_all(
                session,
                select(ToolPolicyRevisionRow).where(
                    ToolPolicyRevisionRow.principal_issuer == issuer,
                    ToolPolicyRevisionRow.principal_subject == subject,
                    ToolPolicyRevisionRow.agent_profile_id == policy.agent_profile_id,
                ),
            )
            if policy.revision != max((item.revision for item in prior), default=0) + 1:
                raise ConfigurationVersionConflict("tool policy revision conflict")
            row = ToolPolicyRevisionRow(
                id=policy.id,
                principal_issuer=issuer,
                principal_subject=subject,
                agent_profile_id=policy.agent_profile_id,
                revision=policy.revision,
                max_calls_per_run=1 if policy.grants else 0,
                timeout_ms=30_000,
                retry_limit=0,
                permission_scopes=sorted(policy.permission_scopes),
            )
            session.add(row)
            # Grants reference the policy row; flush it first (see create_agent).
            await session.flush()
            for grant in policy.grants:
                session.add(
                    ToolPolicyGrantRow(
                        policy_id=policy.id,
                        tool_id=grant.tool_id,
                        tool_version=grant.tool_version,
                    )
                )
            if key:
                await self._record_policy(session, issuer, subject, key, fingerprint, policy.id)
            return await self._tool_policy_from_row(session, row)

    async def list_tool_policies(
        self, issuer: str, subject: str, agent_profile_id: UUID
    ) -> list[ToolPolicy]:
        async with self.sessions() as session:
            rows = await scalars_all(
                session,
                select(ToolPolicyRevisionRow).where(
                    ToolPolicyRevisionRow.agent_profile_id == agent_profile_id
                ),
            )
            result = [
                await self._tool_policy_from_row(session, row)
                for row in rows
                if _tool_policy_owner_matches(row, issuer, subject)
            ]
            return sorted(result, key=lambda item: item.revision)

    async def attach_tool_policy(
        self,
        issuer: str,
        subject: str,
        agent_profile_id: UUID,
        policy_revision_id: UUID,
        expected_version: int,
        key: str,
    ) -> AgentProfile:
        policy = await self.get_tool_policy(issuer, subject, policy_revision_id)
        if policy.agent_profile_id != agent_profile_id:
            raise ConfigurationNotFound("tool policy revision not found")
        profile = self.catalog.get_agent(agent_profile_id)
        revision = profile.current_revision
        return await self.revise_agent(
            issuer,
            subject,
            agent_profile_id,
            expected_version,
            revision.display_name,
            revision.purpose,
            revision.instructions,
            revision.persona_revision_id,
            key,
            revision.memory_policy_revision_id,
            policy_revision_id,
        )

    def resolve_revision_unchecked(self, identifier: UUID) -> AgentRevision:
        """Resolve a pinned revision from the refreshed read model."""

        return self.catalog.resolve_revision_unchecked(identifier)

    def resolve_revision(self, identifier: UUID) -> AgentRevision:
        """Resolve an active pinned revision from the refreshed read model."""

        return self.catalog.resolve_revision(identifier)

    def compilation(
        self, revision_id: UUID, persona_revision_id: UUID | None = None
    ) -> PromptCompilation:
        """Compile a pinned revision using the refreshed prompt read model."""

        return self.catalog.compilation(revision_id, persona_revision_id)

    def compile_prompt(
        self,
        revision_id: UUID,
        *,
        persona_revision_id: UUID | None = None,
        metrics: PromptMetricsPort | None = None,
        trace_id: str | None = None,
        parent_span_id: str | None = None,
        run_id: str | None = None,
        conversation_id: str | None = None,
    ) -> PromptCompilation:
        return self.catalog.compile_prompt(
            revision_id,
            persona_revision_id=persona_revision_id,
            metrics=metrics,
            trace_id=trace_id,
            parent_span_id=parent_span_id,
            run_id=run_id,
            conversation_id=conversation_id,
        )

    async def _stage_audit(
        self,
        session: AsyncSession,
        issuer: str,
        subject: str,
        action: str,
        identifier: UUID,
        revision: int | None,
    ) -> None:
        principal = await self.identities.resolve(session, issuer, subject)
        metadata: dict[str, object] = {"agentId": str(identifier)}
        if revision is not None:
            metadata["revision"] = revision
        self.audit.stage(session, principal.id, action, "ok", metadata)

    _fingerprint = staticmethod(fingerprint)

    async def _replay(
        self, session: AsyncSession, issuer: str, subject: str, key: str, fingerprint: str
    ):
        return await read_idempotency(session, issuer, subject, key, fingerprint)

    async def _record(
        self,
        session: AsyncSession,
        issuer: str,
        subject: str,
        key: str,
        fingerprint: str,
        identifier: UUID,
    ) -> None:
        await record_idempotency(
            session, issuer, subject, key, fingerprint, {"profileId": str(identifier)}
        )

    async def _record_policy(
        self,
        session: AsyncSession,
        issuer: str,
        subject: str,
        key: str,
        fingerprint: str,
        policy_id: UUID,
    ) -> None:
        await record_idempotency(
            session, issuer, subject, key, fingerprint, {"policyId": str(policy_id)}
        )
