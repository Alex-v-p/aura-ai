"""Application-level PostgreSQL conversation/run unit of work.

Owner-scoped repositories stage their own rows in one shared SQLAlchemy session.
This coordinator owns the transaction and cross-domain sequencing, but never
imports or manipulates another domain's ORM mapping.
"""

import copy
import hashlib
import inspect
import json
import logging
from collections.abc import Awaitable, Callable, Iterable, Sequence
from datetime import timedelta
from time import perf_counter
from typing import Any, cast
from uuid import UUID, uuid4

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from aura_core.domains.artifacts.attachments.ports import AttachmentReadPort
from aura_core.domains.artifacts.attachments.public import (
    MAX_ATTACHMENTS_PER_MESSAGE,
    MAX_IMAGES_PER_MESSAGE,
    AttachmentAdmissionError,
    AttachmentNotFound,
    AttachmentStatus,
)
from aura_core.domains.execution.runs.events import RunEvent
from aura_core.domains.execution.runs.persistence import RunRow
from aura_core.domains.execution.runs.public import (
    Run,
    RunClaim,
    RunClaimLost,
    RunError,
    RunStatus,
    SqlRunRepository,
)
from aura_core.domains.governance.audit.public import SqlAuditRepository
from aura_core.domains.governance.identity.public import SqlIdentityRepository
from aura_core.domains.interaction.agents.public import (
    AgentCatalog,
    ConfigurationDisabled,
    ConfigurationNotFound,
)
from aura_core.domains.interaction.conversations.context import (
    build_context_with_admission,
    normalize_memory_evidence,
    record_memory_context_admission,
    serialize_memory_recall_metadata,
)
from aura_core.domains.interaction.conversations.public import (
    GENERAL_AGENT,
    LEGACY_TIME_CLARIFICATION,
    ActiveRunConflict,
    AgentAssignment,
    AgentSwitchConfirmationRequired,
    AgentUnavailable,
    ArchivedConversationConflict,
    AssignmentReason,
    AttachmentSummary,
    Conversation,
    ConversationAttachmentReference,
    ConversationBranch,
    ConversationBranchOrigin,
    ConversationListFilters,
    ConversationNotFound,
    ConversationRecord,
    DeletedResearchCitation,
    DocumentCitation,
    IdempotencyConflict,
    InvalidConversationCursor,
    InvalidConversationMetadata,
    LibraryAnswer,
    Message,
    MessageRole,
    MessageState,
    ModelUnavailable,
    ModelVisionRequiredError,
    PendingTitle,
    PersonaAssignment,
    PersonaAssignmentReason,
    PersonaAssignmentSource,
    PersonaUnavailable,
    ResearchActivityReference,
    ResearchRunOrigin,
    SqlConversationRepository,
    TitleState,
    VersionConflict,
    answer_for_library,
    decode_cursor,
    encode_cursor,
    filters_fingerprint,
    metadata_fingerprint,
    needs_legacy_time_clarification,
    now,
    pending_title_for,
    server_local_time,
    validate_client_time_zone,
    validate_manual_title,
)
from aura_core.domains.interaction.personas.public import (
    ConfigurationDisabled as PersonaConfigurationDisabled,
)
from aura_core.domains.interaction.personas.public import (
    ConfigurationNotFound as PersonaConfigurationNotFound,
)
from aura_core.domains.interaction.personas.public import (
    ConfigurationStatus,
    PersonaConfigurationQueryPort,
    PersonaRevisionQueryPort,
)
from aura_core.domains.knowledge.documents.ports import DocumentReadPort
from aura_core.domains.knowledge.documents.public import DocumentStatus
from aura_core.domains.knowledge.memory.recall import (
    MemoryRecallPurpose,
    MemoryRecallRequest,
    MemoryRecallResult,
)
from aura_core.domains.knowledge.research.public import (
    ResearchCitationLifecycleQueryPort,
    ResearchContentState,
)
from aura_core.platform.logging import best_effort, log_swallowed
from aura_core.platform.outbox import OutboxCommand, SqlOutboxRepository
from aura_core.platform.telemetry import new_span_id
from aura_core.runtime.models.capacity import DEFAULT_CONTEXT_TOKENS
from aura_core.runtime.models.ports import ModelDescriptor, ModelSelectionPort
from aura_core.runtime.prompting.public import PromptCompilation, PromptMetricsPort

LOGGER = logging.getLogger(__name__)


class SqlConversationStore:
    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        agents: AgentCatalog | None = None,
        *,
        persona_query: PersonaRevisionQueryPort | None = None,
        persona_admission: PersonaConfigurationQueryPort | None = None,
        attachment_service: AttachmentReadPort | None = None,
        document_service: DocumentReadPort | None = None,
        research_query: ResearchCitationLifecycleQueryPort | None = None,
    ) -> None:
        self.sessions = sessions
        self.identities = SqlIdentityRepository()
        self.audit = SqlAuditRepository()
        self.conversations = SqlConversationRepository()
        self.runs = SqlRunRepository()
        self.outbox = SqlOutboxRepository()
        self.agents = agents or AgentCatalog()
        self.persona_query = persona_query
        self.persona_admission = persona_admission
        self.attachment_service = attachment_service
        self.document_service = document_service
        self.research_query = research_query
        self.model_selection: ModelSelectionPort | None = None
        self.agent_store: Any = None
        self.prompt_metrics: PromptMetricsPort | None = None
        self.memory_command_factory: (
            Callable[[Conversation, Run, Message], OutboxCommand] | None
        ) = None
        self.memory_recall: object | None = None
        self.memory_activity_repository: object | None = None

    def set_attachment_services(
        self,
        attachment_service: AttachmentReadPort | None,
        document_service: DocumentReadPort | None,
    ) -> None:
        self.attachment_service = attachment_service
        self.document_service = document_service

    def set_research_query(self, query: ResearchCitationLifecycleQueryPort | None) -> None:
        self.research_query = query

    def set_model_selection(self, model_selection: ModelSelectionPort | None) -> None:
        self.model_selection = model_selection

    async def set_research_metadata(
        self,
        run_id: UUID,
        origin: ResearchRunOrigin,
        activity: ResearchActivityReference,
    ) -> None:
        """Persist admission lineage while holding the originating run lock.

        Research admission is source-owned, but the run snapshot must be
        updated transactionally after the authoritative admission is known.
        This method deliberately stores only opaque identifiers and the
        bounded admission reference; it never copies research content.
        """

        origin_payload: dict[str, object] = {
            "researchId": str(origin.research_id),
            "taskId": str(origin.task_id),
        }
        activity_payload: dict[str, object] = {
            "taskId": str(activity.task_id),
            "mode": activity.mode,
            "admissionState": activity.admission_state,
        }
        async with self.sessions() as session, session.begin():
            row = await session.get(RunRow, run_id, with_for_update=True)
            if row is None:
                raise RunClaimLost("originating run not found")
            row.research_origin = origin_payload
            row.research_activity = activity_payload
            await session.flush()

    async def resolve_attachment_availability(self, conversation: Conversation) -> Conversation:
        """Project source-domain deletions as read-time conversation tombstones."""

        if (
            self.attachment_service is None
            and self.document_service is None
            and self.research_query is None
        ):
            return conversation

        async def resolve_summaries(
            summaries: Sequence[AttachmentSummary],
        ) -> tuple[AttachmentSummary, ...]:
            resolved: list[AttachmentSummary] = []
            for summary in summaries:
                available = summary.availability == "available"
                if available and summary.kind == "image":
                    if self.attachment_service is None:
                        available = False
                    else:
                        try:
                            value = await self.attachment_service.get(
                                conversation.principal_issuer,
                                conversation.principal_subject,
                                summary.source_id,
                            )
                        except AttachmentNotFound:
                            available = False
                        else:
                            available = value.status is AttachmentStatus.READY
                elif available and summary.kind == "document":
                    if self.document_service is None:
                        available = False
                    else:
                        value = await self.document_service.get(
                            conversation.principal_issuer,
                            conversation.principal_subject,
                            summary.source_id,
                        )
                        available = value is not None and value.status is DocumentStatus.READY
                resolved.append(summary if available else summary.unavailable())
            return tuple(resolved)

        messages: list[Message] = []
        changed = False
        for message in conversation.messages:
            resolved: list[AttachmentSummary] = []
            resolved.extend(await resolve_summaries(message.attachments))
            changed = changed or tuple(resolved) != message.attachments
            if tuple(resolved) != message.attachments:
                copied = copy.copy(message)
                copied.attachments = tuple(resolved)
                messages.append(copied)
            else:
                messages.append(message)
        runs: list[Run] = []
        for run in conversation.runs:
            attachments = await resolve_summaries(run.attachments)
            changed = changed or attachments != run.attachments
            if attachments != run.attachments:
                copied_run = copy.copy(run)
                copied_run.attachments = attachments
                runs.append(copied_run)
            else:
                runs.append(run)
        if not changed:
            return await self._resolve_research_citations(conversation)
        projection = copy.copy(conversation)
        projection.messages = messages
        projection.runs = runs
        return await self._resolve_research_citations(projection)

    async def _require_vision(
        self,
        model_id: str,
        refs: Sequence[ConversationAttachmentReference | AttachmentSummary] | None,
        models: Iterable[ModelDescriptor] | None = None,
    ) -> None:
        if not any(item.kind == "image" for item in refs or ()):
            return
        descriptor: ModelDescriptor | None = None
        verifier = self.model_selection
        if verifier is not None:
            descriptor = await verifier.verify_model(model_id, "vision")
        if verifier is None and models is not None:
            descriptor = next((item for item in models if item.id == model_id), None)
        if (
            descriptor is None
            or descriptor.availability != "available"
            or not descriptor.selectable
            or "vision" not in descriptor.capabilities
            or not descriptor.model_digest
            or not descriptor.model_revision
        ):
            raise ModelVisionRequiredError(model_id)

    async def _admit_attachments(
        self, issuer: str, subject: str, refs: Sequence[ConversationAttachmentReference] | None
    ) -> tuple[AttachmentSummary, ...]:
        selected = tuple(refs or ())
        if len(selected) > MAX_ATTACHMENTS_PER_MESSAGE:
            raise AttachmentAdmissionError("attachment limit exceeded")
        if len({(item.kind, item.source_id) for item in selected}) != len(selected):
            raise AttachmentAdmissionError("duplicate attachment")
        if sum(item.kind == "image" for item in selected) > MAX_IMAGES_PER_MESSAGE:
            raise AttachmentAdmissionError("image attachment limit exceeded")
        result: list[AttachmentSummary] = []
        for item in selected:
            link_id = uuid4()
            if item.kind == "image":
                if self.attachment_service is None:
                    raise AttachmentAdmissionError("image attachment service unavailable")
                try:
                    value = await self.attachment_service.get(issuer, subject, item.source_id)
                except AttachmentNotFound:
                    raise AttachmentAdmissionError("image attachment is unavailable") from None
                if value.status is not AttachmentStatus.READY:
                    raise AttachmentAdmissionError("image attachment is not ready")
                result.append(
                    AttachmentSummary(
                        link_id,
                        "image",
                        item.source_id,
                        value.filename,
                        value.media_type,
                        value.byte_count,
                        "available",
                        value.width,
                        value.height,
                    )
                )
            else:
                if self.document_service is None:
                    raise AttachmentAdmissionError("document attachment service unavailable")
                value = await self.document_service.get(issuer, subject, item.source_id)
                if value is None or value.status is not DocumentStatus.READY:
                    raise AttachmentAdmissionError("document attachment is not ready")
                result.append(
                    AttachmentSummary(
                        link_id,
                        "document",
                        item.source_id,
                        value.filename,
                        value.media_type,
                        value.byte_count,
                        "available",
                    )
                )
        return tuple(result)

    def set_memory_command_factory(
        self,
        factory: Callable[[Conversation, Run, Message], OutboxCommand],
    ) -> None:
        """Attach the knowledge.memory-owned completed-turn command builder."""

        self.memory_command_factory = factory

    def set_memory_recall(self, recall: object | None) -> None:
        """Attach the knowledge.memory public recall port at composition time."""

        self.memory_recall = recall

    def set_memory_activity_repository(self, repository: object | None) -> None:
        self.memory_activity_repository = repository

    async def get_run_memory_activity(self, run_id: UUID, issuer: str, subject: str) -> object:
        repository = self.memory_activity_repository
        method = getattr(repository, "get_run_memory_activity", None)
        if not callable(method):
            raise ConversationNotFound("run memory activity not found")
        typed_method = cast(Callable[..., Awaitable[object]], method)
        return await typed_method(run_id, issuer, subject)

    async def get_run_memory_recall_metadata(
        self, run_id: UUID, issuer: str, subject: str
    ) -> tuple[dict[str, object] | None, UUID | None]:
        """Return owner-authorized recall metadata and the durable last event."""

        async with self.sessions() as session:
            row = (
                await session.execute(
                    text(
                        "SELECT r.memory_recall_metadata, "
                        "(SELECT e.id FROM run_events e WHERE e.run_id = r.id "
                        "ORDER BY e.sequence DESC LIMIT 1) AS last_event_id "
                        "FROM runs r JOIN conversations c ON c.id = r.conversation_id "
                        "JOIN principals p ON p.id = c.principal_id "
                        "WHERE r.id = :run_id AND p.issuer = :issuer AND p.subject = :subject"
                    ),
                    {"run_id": run_id, "issuer": issuer, "subject": subject},
                )
            ).first()
            if row is None:
                raise ConversationNotFound("run memory activity not found")
            metadata = cast(dict[str, object] | None, row[0])
            event_id = row[1] if isinstance(row[1], UUID) else None
            return metadata, event_id

    async def save_run(self, run: Run) -> None:
        """Persist a mutable execution counter through the run repository."""

        async with self.sessions() as session, session.begin():
            await self.runs.save(session, run)

    async def increment_tool_calls(self, run_id: UUID, attempt_id: UUID) -> int:
        """Consume a tool budget only while this worker still owns the run."""

        async with self.sessions() as session, session.begin():
            return await self.runs.increment_tool_calls(session, run_id, attempt_id)

    async def memory_context_fraction_for_run(self, run: Run) -> float:
        """Read the pinned memory-policy fraction for explicit tool evidence."""

        if run.memory_policy_revision_id is None:
            return 0.2
        revision = self._revision_unchecked(run.agent_revision_id)
        owner = await self._conversation_owner(run.conversation_id)
        getter = (
            getattr(self.agent_store, "get_memory_policy", None)
            if self.agent_store is not None
            else None
        )
        if callable(getter):
            value = getter(owner[0], owner[1], run.memory_policy_revision_id)
            policy = await value if inspect.isawaitable(value) else value
        else:
            policy = self.agents.get_memory_policy(run.memory_policy_revision_id)
        del revision
        return max(0.0, min(0.2, float(getattr(policy, "context_budget_fraction", 0.2))))

    async def tool_policy_for_run(self, run: Run) -> object | None:
        """Resolve the run-pinned tool policy through the agent public port."""

        policy_id = run.tool_policy_revision_id
        if policy_id is None:
            return None
        revision = self._revision_unchecked(run.agent_revision_id)
        profile = await self._conversation_owner(run.conversation_id)
        getter = (
            getattr(self.agent_store, "get_tool_policy", None)
            if self.agent_store is not None
            else None
        )
        if callable(getter):
            value = getter(profile[0], profile[1], policy_id)
            if inspect.isawaitable(value):
                return await value
            return value
        getter = getattr(self.agents, "get_tool_policy", None)
        if callable(getter):
            return getter(policy_id)
        del revision
        return None

    async def _conversation_owner(self, conversation_id: UUID) -> tuple[str, str]:
        async with self.sessions() as session:
            row = await session.execute(
                text(
                    "SELECT p.issuer, p.subject FROM conversations c "
                    "JOIN principals p ON p.id = c.principal_id WHERE c.id = :id"
                ),
                {"id": conversation_id},
            )
            item = row.first()
            if item is None:
                raise ConversationNotFound("conversation not found")
            return str(item[0]), str(item[1])

    @staticmethod
    def _memory_policy_revision(revision: object) -> UUID | None:
        value = getattr(revision, "memory_policy_revision_id", None)
        return value if isinstance(value, UUID) else None

    @staticmethod
    def _tool_policy_revision(revision: object) -> UUID | None:
        value = getattr(revision, "tool_policy_revision_id", None)
        return value if isinstance(value, UUID) else None

    async def _tool_policy_snapshot(
        self, issuer: str, subject: str, revision: object
    ) -> tuple[UUID | None, int, int, int]:
        policy_id = self._tool_policy_revision(revision)
        if policy_id is None:
            return None, 0, 30_000, 0
        getter = (
            getattr(self.agent_store, "get_tool_policy", None)
            if self.agent_store is not None
            else None
        )
        if callable(getter):
            value = getter(issuer, subject, policy_id)
            policy = await value if inspect.isawaitable(value) else value
        else:
            getter = getattr(self.agents, "get_tool_policy", None)
            policy = getter(policy_id) if callable(getter) else None
        return (
            policy_id,
            int(getattr(policy, "max_calls_per_run", 0)),
            int(getattr(policy, "timeout_ms", 30_000)),
            int(getattr(policy, "retry_limit", 0)),
        )

    async def _recall_context(
        self,
        conversation: Conversation,
        run: Run,
        query: str,
        budget: int,
        trace_id: str | None = None,
        parent_span_id: str | None = None,
        purpose: MemoryRecallPurpose = MemoryRecallPurpose.AUTOMATIC_CONTEXT,
    ) -> tuple[Sequence[object], float]:
        recall = self.memory_recall
        if recall is None or run.memory_policy_revision_id is None:
            return [], 0.2
        method = getattr(recall, "recall", None)
        if not callable(method):
            return [], 0.2
        try:
            pinned_revision = self._revision_unchecked(run.agent_revision_id)
            agent_profile_id = pinned_revision.profile_id
            policy = (
                await self.agent_store.get_memory_policy(
                    conversation.principal_issuer,
                    conversation.principal_subject,
                    run.memory_policy_revision_id,
                )
                if self.agent_store is not None
                else self.agents.get_memory_policy(run.memory_policy_revision_id)
            )
            recall_method = cast(Callable[[MemoryRecallRequest], Awaitable[object]], method)
            result = cast(
                MemoryRecallResult,
                await recall_method(
                    MemoryRecallRequest(
                        issuer=conversation.principal_issuer,
                        subject=conversation.principal_subject,
                        agent_profile_id=agent_profile_id,
                        query=query,
                        policy=policy,
                        context_token_budget=budget,
                        run_id=run.id,
                        conversation_id=conversation.id,
                        trace_id=trace_id or run.id.hex,
                        parent_span_id=parent_span_id,
                        tool_policy_revision_id=run.tool_policy_revision_id,
                        purpose=purpose,
                    )
                ),
            )
            raw_items: Sequence[object] = tuple(result.memories)
            items = normalize_memory_evidence(raw_items, limit=policy.max_memories)
            degraded = bool(getattr(result, "degraded", False))
            degradation_reason = getattr(result, "degradation_reason", None)
            gate_outcome = getattr(result, "gate_outcome", None)
            recall_outcome = (
                "skipped"
                if isinstance(gate_outcome, str) and gate_outcome.startswith("skipped/")
                else "degraded"
                if degraded
                else "ok"
            )
            if purpose is MemoryRecallPurpose.AUTOMATIC_CONTEXT:
                run.memory_recall_metadata = serialize_memory_recall_metadata(
                    items,
                    policy_revision_id=run.memory_policy_revision_id,
                    embedding_generation_id=result.embedding_generation_id,
                    retrieval_version=str(
                        getattr(result, "retrieval_version", "memory-retrieval-v2")
                    ),
                    outcome=recall_outcome,
                    fallback_used=bool(getattr(result, "fallback_used", False)),
                    degradation_reason=degradation_reason,
                    recall_mode=getattr(getattr(policy, "recall_mode", None), "value", None),
                    gate_outcome=gate_outcome,
                )
                run.memory_embedding_generation_id = result.embedding_generation_id
                async with self.sessions() as session, session.begin():
                    persisted = await self.runs.get(session, run.id, lock=True)
                    if persisted is not None:
                        persisted.memory_recall_metadata = run.memory_recall_metadata
                        persisted.memory_embedding_generation_id = (
                            run.memory_embedding_generation_id
                        )
                        await self.runs.save(session, persisted)
            return items, policy.context_budget_fraction
        except Exception as exc:
            if purpose is MemoryRecallPurpose.TOOL_SEARCH:
                raise
            log_swallowed(LOGGER, "conversations.memory_recall", exc)
            if purpose is MemoryRecallPurpose.AUTOMATIC_CONTEXT:
                run.memory_recall_metadata = serialize_memory_recall_metadata(
                    (),
                    policy_revision_id=run.memory_policy_revision_id,
                    embedding_generation_id=None,
                    retrieval_version="memory-retrieval-v2",
                    outcome="degraded",
                    fallback_used=False,
                    degradation_reason="recall_failed",
                )
                with best_effort(LOGGER, "conversations.memory_recall.degraded_metadata"):
                    async with self.sessions() as session, session.begin():
                        persisted = await self.runs.get(session, run.id, lock=True)
                        if persisted is not None:
                            persisted.memory_recall_metadata = run.memory_recall_metadata
                            await self.runs.save(session, persisted)
            return [], 0.2

    async def recall_for_tool(
        self,
        conversation: Conversation,
        run: Run,
        query: str,
        budget: int,
        trace_id: str | None = None,
        parent_span_id: str | None = None,
    ) -> Sequence[object]:
        """Search through the same owner-authorized recall use case."""

        items, _ = await self._recall_context(
            conversation,
            run,
            query,
            budget,
            trace_id,
            parent_span_id,
            purpose=MemoryRecallPurpose.TOOL_SEARCH,
        )
        return items

    def set_prompt_metrics(self, metrics: PromptMetricsPort) -> None:
        """Attach the application metadata-only prompt telemetry sink."""

        self.prompt_metrics = metrics

    def _provenance(
        self, revision_id: UUID, persona_revision_id: UUID | None = None
    ) -> tuple[UUID, UUID, str]:
        revision = self.agents.resolve_revision_unchecked(revision_id)
        effective_persona = persona_revision_id or revision.persona_revision_id
        compilation = self._compile_prompt(
            revision_id, persona_revision_id=effective_persona, instrument=False
        )
        return (
            effective_persona,
            revision.prompt_bundle_revision_id,
            compilation.prompt_hash,
        )

    def prompt_provenance(
        self, revision_id: UUID, persona_revision_id: UUID | None = None
    ) -> dict[str, str]:
        revision = self.agents.resolve_revision_unchecked(revision_id)
        effective_persona = persona_revision_id or revision.persona_revision_id
        compilation = self._compile_prompt(
            revision_id, persona_revision_id=effective_persona, instrument=False
        )
        return {
            "agent_revision_id": str(revision_id),
            "persona_revision_id": str(effective_persona),
            "prompt_bundle_revision_id": str(revision.prompt_bundle_revision_id),
            "prompt_hash": compilation.prompt_hash,
            "prompt_component_count": str(compilation.component_count),
            "compiled_prompt_size": str(len(compilation.text)),
        }

    async def record_audit(
        self,
        issuer: str,
        subject: str,
        action: str,
        resource: str | None = None,
        metadata: dict[str, object] | None = None,
    ) -> None:
        async with self.sessions() as session, session.begin():
            principal = await self.identities.resolve(session, issuer, subject)
            self.audit.stage(session, principal.id, action, resource, metadata)

    async def record_auth_audit(
        self,
        action: str,
        outcome: str,
        *,
        issuer: str | None = None,
        subject: str | None = None,
        metadata: dict[str, object] | None = None,
    ) -> None:
        async with self.sessions() as session, session.begin():
            principal_id = None
            if issuer is not None and subject is not None:
                principal = await self.identities.resolve(session, issuer, subject)
                principal_id = principal.id
            self.audit.stage(
                session,
                principal_id,
                action,
                outcome,
                metadata,
            )

    def _audit(
        self,
        session: AsyncSession,
        principal_id: UUID,
        action: str,
        resource: str,
        metadata: dict[str, object] | None = None,
    ) -> None:
        self.audit.stage(session, principal_id, action, resource, metadata)

    async def append_event(self, event: RunEvent) -> RunEvent:
        async with self.sessions() as session, session.begin():
            return await self.runs.append_event(session, event)

    async def persist_event(self, event: RunEvent) -> RunEvent:
        """Compatibility alias for the atomic run-event append seam."""

        return await self.append_event(event)

    async def event_history(self, run_id: UUID) -> list[RunEvent]:
        async with self.sessions() as session:
            return await self.runs.event_history(session, run_id)

    async def event(self, event_id: UUID, run_id: UUID) -> RunEvent | None:
        """Reload one authoritative event for an identifier-only wakeup."""

        async with self.sessions() as session:
            return await self.runs.event(session, event_id, run_id)

    async def pending_commands(self, limit: int = 100) -> list[OutboxCommand]:
        """Return committed outbox commands for the API dispatcher.

        A publish can be repeated after a crash; JetStream's ``Nats-Msg-Id``
        deduplicates the stable row ID.  PostgreSQL remains the source of
        truth, so rows are marked published only after the broker accepts them.
        """

        async with self.sessions() as session:
            return await self.outbox.pending(session, limit)

    async def mark_published(self, command_id: UUID) -> None:
        async with self.sessions() as session, session.begin():
            await self.outbox.mark_published(session, command_id)

    async def _load(self, session: AsyncSession, row: ConversationRecord | None) -> Conversation:
        if row is None:
            raise ConversationNotFound
        principal = await self.identities.get(session, row.principal_id)
        if principal is None:
            raise ConversationNotFound
        messages = await self.conversations.messages(session, row.id)
        runs = await self.runs.list(session, row.id)
        conversation = Conversation(
            principal_issuer=principal.issuer,
            principal_subject=principal.subject,
            title=row.title,
            agent_profile_id=row.agent_profile_id,
            agent_revision_id=row.agent_revision_id,
            persona_override_revision_id=row.persona_override_revision_id,
            client_time_zone=row.client_time_zone,
            model_id=row.model_id,
            version=row.version,
            title_state=row.title_state,
            id=row.id,
            created_at=row.created_at or now(),
            updated_at=row.updated_at or now(),
            archived_at=row.archived_at,
            # Tolerates record doubles that predate the additive pin column.
            pinned_at=getattr(row, "pinned_at", None),
        )
        conversation.messages = messages
        conversation.runs = runs
        conversation.branches = await self.conversations.branches(session, row.id)
        conversation.active_branch_id = (
            conversation.branches[-1].id if conversation.branches else None
        )
        conversation.assignments = await self.conversations.assignments(session, row.id)
        conversation.persona_assignments = await self.conversations.persona_assignments(
            session, row.id
        )
        return await self._resolve_research_citations(conversation)

    async def _resolve_research_citations(self, conversation: Conversation) -> Conversation:
        query = self.research_query
        if query is None:
            return conversation
        owner = (conversation.principal_issuer, conversation.principal_subject)

        async def deleted(research_id: UUID) -> bool:
            try:
                state = await query.citation_lifecycle(
                    owner[0], owner[1], research_id
                )
            except Exception as exc:  # Fail closed: unknown lifecycle reads as deleted.
                log_swallowed(LOGGER, "conversations.research_citation.lifecycle", exc)
                return True
            return state is not ResearchContentState.ACTIVE

        messages: list[Message] = []
        changed = False
        for message in conversation.messages:
            activity = message.research_activity
            if activity is None or not message.web_citations or not await deleted(activity.task_id):
                messages.append(message)
                continue
            copied = copy.copy(message)
            copied.web_citations = tuple(
                DeletedResearchCitation(item.source_id) for item in message.web_citations
            )
            messages.append(copied)
            changed = True
        runs: list[Run] = []
        for run in conversation.runs:
            origin = run.research_origin
            if origin is None or not run.web_citations or not await deleted(origin.research_id):
                runs.append(run)
                continue
            copied_run = copy.copy(run)
            copied_run.web_citations = tuple(
                DeletedResearchCitation(item.source_id) for item in run.web_citations
            )
            runs.append(copied_run)
            changed = True
        if not changed:
            return conversation
        projected = copy.copy(conversation)
        projected.messages = messages
        projected.runs = runs
        return projected

    async def _row(
        self,
        session: AsyncSession,
        conversation_id: UUID,
        subject: str,
        issuer: str | None = None,
        *,
        lock: bool = False,
    ) -> ConversationRecord:
        if issuer is None:
            raise ValueError("issuer is required")
        principal = await self.identities.find(session, issuer, subject)
        row = await self.conversations.get(
            session, conversation_id, principal.id if principal else UUID(int=0), lock=lock
        )
        if row is None:
            raise ConversationNotFound
        return row

    @staticmethod
    async def _lock_command(session: AsyncSession, issuer: str, subject: str, key: str) -> None:
        digest = int.from_bytes(
            hashlib.sha256(f"{issuer}:{subject}:{key}".encode()).digest()[:8], "big"
        )
        signed = digest - (1 << 64) if digest >= (1 << 63) else digest
        await session.execute(text("SELECT pg_advisory_xact_lock(:lock_key)"), {"lock_key": signed})

    @staticmethod
    def _validate_model(model_id: str, models: Iterable[ModelDescriptor]) -> None:
        for model in models:
            if model.id == model_id:
                if not model.selectable:
                    raise ModelUnavailable(model.disabled_reason or "model is not selectable")
                return
        raise ModelUnavailable("model is unavailable")

    async def create(
        self,
        issuer: str,
        subject: str,
        message: str,
        model_id: str,
        models: Iterable[ModelDescriptor],
        idempotency_key: str,
        agent_revision_id: UUID | None = None,
        persona_revision_id: UUID | None = None,
        client_time_zone: str | None = None,
        attachments: Sequence[ConversationAttachmentReference] | None = None,
    ) -> tuple[Conversation, Message, Run]:
        if not message.strip():
            raise InvalidConversationMetadata("message must not be empty")
        self._validate_model(model_id, models)
        await self._require_vision(model_id, attachments, models)
        client_time_zone = validate_client_time_zone(client_time_zone)
        fingerprint = _fingerprint(
            "create",
            message,
            model_id,
            agent_revision_id,
            persona_revision_id,
            client_time_zone,
            tuple((item.kind, item.source_id) for item in attachments or ()),
        )
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, issuer, subject, idempotency_key)
            prior = await self.conversations.idempotency(session, issuer, subject, idempotency_key)
            if prior is not None:
                if prior.fingerprint != fingerprint:
                    raise IdempotencyConflict
                response = prior.response
                row = await self._row(session, UUID(response["conversationId"]), subject, issuer)
                loaded = await self._load(session, row)
                user = next(
                    item for item in loaded.messages if item.id == UUID(response["messageId"])
                )
                run = next(item for item in loaded.runs if item.id == UUID(response["runId"]))
                return loaded, user, run
            revision = await self._resolve_active_agent_for_run(
                session, agent_revision_id or GENERAL_AGENT.revision_id
            )
            effective_persona = revision.persona_revision_id
            if persona_revision_id is not None:
                await self._resolve_active_persona(session, persona_revision_id)
                effective_persona = persona_revision_id
            principal = await self.identities.resolve(session, issuer, subject)
            admitted_attachments = await self._admit_attachments(issuer, subject, attachments)
            conversation_id = UUID(
                int=UUID(
                    bytes=hashlib.sha256(f"{subject}:{idempotency_key}".encode()).digest()[:16]
                ).int
            )
            # UUIDv4 is used when the deterministic id collides with an existing row.
            if await self.conversations.exists(session, conversation_id):
                conversation_id = uuid4()
            user_id = UUID(
                bytes=hashlib.sha256(f"{conversation_id}:message".encode()).digest()[:16]
            )
            run_id = UUID(bytes=hashlib.sha256(f"{conversation_id}:run".encode()).digest()[:16])
            created = now()
            root_branch = ConversationBranch(conversation_id, created_at=created)
            conversation_row = ConversationRecord(
                id=conversation_id,
                principal_id=principal.id,
                title=" ".join(message.split())[:255],
                agent_profile_id=revision.profile_id,
                agent_revision_id=revision.id,
                persona_override_revision_id=persona_revision_id,
                client_time_zone=client_time_zone,
                model_id=model_id,
                version=1,
                title_state=TitleState.PENDING,
                created_at=created,
                updated_at=created,
            )
            user_message = Message(
                conversation_id=conversation_id,
                role=MessageRole.USER,
                content=message,
                state=MessageState.COMPLETE,
                run_id=run_id,
                id=user_id,
                created_at=created,
                updated_at=created,
                branch_id=root_branch.id,
                attachments=admitted_attachments,
            )
            (
                tool_policy_id,
                tool_call_limit,
                tool_timeout_ms,
                tool_retry_limit,
            ) = await self._tool_policy_snapshot(issuer, subject, revision)
            run = Run(
                conversation_id=conversation_id,
                user_message_id=user_id,
                agent_revision_id=revision.id,
                model_policy_revision_id=revision.model_policy_revision_id,
                provider="ollama",
                model_id=model_id,
                id=run_id,
                created_at=created,
                memory_policy_revision_id=self._memory_policy_revision(revision),
                tool_policy_revision_id=tool_policy_id,
                tool_call_limit=tool_call_limit,
                tool_timeout_ms=tool_timeout_ms,
                tool_retry_limit=tool_retry_limit,
                client_time_zone=client_time_zone,
                branch_id=root_branch.id,
                attachments=admitted_attachments,
            )
            run.persona_revision_id, run.prompt_bundle_revision_id, run.prompt_hash = (
                self._provenance(run.agent_revision_id, effective_persona)
            )
            self.conversations.stage_conversation(session, conversation_row)
            await session.flush()
            self.conversations.stage_branch(session, root_branch)
            await session.flush()
            self.conversations.stage_assignment(
                session,
                AgentAssignment(
                    revision.profile_id,
                    revision.id,
                    AssignmentReason.INITIAL,
                    None,
                    created,
                ),
                conversation_id,
            )
            self.conversations.stage_persona_assignment(
                session,
                PersonaAssignment(
                    effective_persona,
                    PersonaAssignmentSource.CONVERSATION_OVERRIDE
                    if persona_revision_id is not None
                    else PersonaAssignmentSource.AGENT_DEFAULT,
                    PersonaAssignmentReason.INITIAL,
                    None,
                    created,
                ),
                conversation_id,
            )
            self.conversations.stage_message(session, user_message)
            await session.flush()
            self.runs.stage(session, run)
            await session.flush()
            self.outbox.stage(
                session,
                command_id=run_id,
                run_id=run_id,
                conversation_id=conversation_id,
                correlation_id=run_id,
                causation_id=user_id,
            )
            self.conversations.stage_idempotency(
                session,
                issuer,
                subject,
                idempotency_key,
                fingerprint,
                {
                    "conversationId": str(conversation_id),
                    "messageId": str(user_id),
                    "runId": str(run_id),
                },
            )
            self._audit(
                session,
                principal.id,
                "conversation.create",
                str(conversation_id),
                {"runId": str(run_id), "modelId": model_id},
            )
            await session.flush()
            loaded = await self._load(session, conversation_row)
            return loaded, loaded.messages[0], loaded.runs[0]

    async def pending_title(self, run_id: UUID) -> PendingTitle | None:
        """Look up the first completed exchange awaiting title settlement."""

        async with self.sessions() as session:
            run = await self.runs.get(session, run_id)
            if run is None:
                raise ConversationNotFound
            row = await self.conversations.get(session, run.conversation_id)
            if row is None:
                raise ConversationNotFound
            conversation = await self._load(session, row)
            return pending_title_for(conversation, run)

    async def settle_title(self, run_id: UUID, title: str, state: TitleState) -> bool:
        """Conditionally settle a title without incrementing config version."""

        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None:
                raise ConversationNotFound
            row = await self.conversations.get(session, run.conversation_id, lock=True)
            if row is None:
                raise ConversationNotFound
            conversation = await self._load(session, row)
            if conversation.archived_at is not None:
                return False
            if pending_title_for(conversation, run) is None:
                return False
            return await self.conversations.settle_title(session, row.id, title, state)

    async def update_metadata(
        self,
        conversation_id: UUID,
        subject: str,
        *,
        title: str | None,
        archived: bool | None,
        version: int,
        idempotency_key: str,
        issuer: str | None = None,
        trace_id: str | None = None,
        parent_span_id: str | None = None,
        metrics: PromptMetricsPort | None = None,
        pinned: bool | None = None,
    ) -> Conversation:
        if issuer is None:
            raise ValueError("issuer is required")
        if title is None and archived is None and pinned is None:
            raise InvalidConversationMetadata("at least one metadata field is required")
        if title is not None:
            try:
                normalized_title = validate_manual_title(title)
            except ValueError as exc:
                raise InvalidConversationMetadata(str(exc)) from exc
        else:
            normalized_title = None
        fingerprint = metadata_fingerprint(
            conversation_id, normalized_title, archived, version, pinned
        )
        effective_metrics = metrics or self.prompt_metrics
        persistence_started = perf_counter()
        try:
            result = await self._persist_metadata(
                conversation_id,
                subject,
                normalized_title=normalized_title,
                archived=archived,
                pinned=pinned,
                version=version,
                idempotency_key=idempotency_key,
                issuer=issuer,
                fingerprint=fingerprint,
            )
        except Exception as exc:
            self._record_metadata_persistence(
                effective_metrics,
                trace_id,
                parent_span_id,
                conversation_id,
                persistence_started,
                "error",
                self._metadata_error_class(exc),
            )
            raise
        self._record_metadata_persistence(
            effective_metrics,
            trace_id,
            parent_span_id,
            conversation_id,
            persistence_started,
            "ok",
            None,
        )
        return result

    async def _persist_metadata(
        self,
        conversation_id: UUID,
        subject: str,
        *,
        normalized_title: str | None,
        archived: bool | None,
        version: int,
        idempotency_key: str,
        issuer: str,
        fingerprint: str,
        pinned: bool | None = None,
    ) -> Conversation:
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, issuer, subject, idempotency_key)
            prior = await self.conversations.idempotency(session, issuer, subject, idempotency_key)
            if prior is not None:
                if prior.fingerprint != fingerprint:
                    raise IdempotencyConflict
                return await self._load(
                    session, await self._row(session, conversation_id, subject, issuer)
                )
            row = await self._row(session, conversation_id, subject, issuer, lock=True)
            was_archived = row.archived_at is not None
            was_pinned = row.pinned_at is not None
            if row.version != version:
                raise VersionConflict
            if was_archived and (archived is not False or normalized_title is not None):
                raise ArchivedConversationConflict
            if pinned is True and archived is True:
                raise ArchivedConversationConflict
            if archived is True and await self.runs.active(session, row.id, lock=True) is not None:
                raise ActiveRunConflict
            if normalized_title is not None:
                row.title = normalized_title
                row.title_state = TitleState.MANUAL
            if archived is True:
                row.archived_at = now()
            elif archived is False:
                row.archived_at = None
            if pinned is True and not was_pinned:
                row.pinned_at = now()
            elif pinned is False:
                row.pinned_at = None
            row.version += 1
            row.updated_at = now()
            await self.conversations.update(session, row)
            self.conversations.stage_idempotency(
                session,
                issuer,
                subject,
                idempotency_key,
                fingerprint,
                {"conversationId": str(row.id), "version": str(row.version)},
            )
            audit_metadata: dict[str, object] = {"conversationId": str(row.id)}
            if normalized_title is not None:
                self._audit(
                    session,
                    row.principal_id,
                    "conversation.rename",
                    str(row.id),
                    audit_metadata,
                )
            if archived is True:
                self._audit(
                    session,
                    row.principal_id,
                    "conversation.archive",
                    str(row.id),
                    audit_metadata,
                )
            if was_archived and archived is False:
                self._audit(
                    session,
                    row.principal_id,
                    "conversation.restore",
                    str(row.id),
                    audit_metadata,
                )
            if pinned is True and not was_pinned:
                self._audit(
                    session, row.principal_id, "conversation.pin", str(row.id), audit_metadata
                )
            if pinned is False and was_pinned:
                self._audit(
                    session, row.principal_id, "conversation.unpin", str(row.id), audit_metadata
                )
            await session.flush()
            return await self._load(session, row)

    @staticmethod
    def _metadata_error_class(error: Exception) -> str:
        if isinstance(error, ConversationNotFound):
            return "not_found"
        if isinstance(error, (VersionConflict, ActiveRunConflict, ArchivedConversationConflict)):
            return "conflict"
        if isinstance(error, IdempotencyConflict):
            return "idempotency"
        return "persistence"

    @staticmethod
    def _record_metadata_persistence(
        metrics: PromptMetricsPort | None,
        trace_id: str | None,
        parent_span_id: str | None,
        conversation_id: UUID,
        started: float,
        outcome: str,
        error_class: str | None,
    ) -> None:
        if metrics is None or trace_id is None or parent_span_id is None:
            return
        metrics.record_span(
            "aura.interaction.conversation_persistence",
            "conversation.persist",
            (perf_counter() - started) * 1000,
            trace_id=trace_id,
            span_id=new_span_id(),
            parent_span_id=parent_span_id,
            dependency="postgresql",
            outcome=outcome,
            error_class=error_class,
            conversation_id=str(conversation_id),
            result_count="1" if outcome == "ok" else "0",
        )

    async def get(
        self, conversation_id: UUID, subject: str, issuer: str | None = None
    ) -> Conversation:
        if issuer is None:
            raise ValueError("issuer is required")
        async with self.sessions() as session:
            row = await self._row(session, conversation_id, subject, issuer, lock=True)
            conversation = await self._load(session, row)
            return await self.resolve_attachment_availability(conversation)

    async def library_answer(
        self, conversation_id: UUID, message_id: UUID, subject: str, issuer: str
    ) -> LibraryAnswer:
        """Read one owner-scoped stored assistant answer on any branch."""

        async with self.sessions() as session:
            row = await self._row(session, conversation_id, subject, issuer)
            conversation = await self._load(session, row)
            return answer_for_library(conversation, message_id)

    async def list(
        self,
        subject: str,
        limit: int = 30,
        cursor: str | None = None,
        issuer: str | None = None,
        *,
        filters: ConversationListFilters | None = None,
        trace_id: str | None = None,
        parent_span_id: str | None = None,
    ) -> tuple[list[Conversation], str | None]:
        if issuer is None:
            raise ValueError("issuer is required")
        trace_id = trace_id or uuid4().hex
        started = perf_counter()
        normalized_filters = (filters or ConversationListFilters()).normalized()
        try:
            decoded_cursor = decode_cursor(cursor) if cursor else None
            if decoded_cursor and decoded_cursor[2] != filters_fingerprint(normalized_filters):
                raise InvalidConversationCursor("cursor does not match filters")
        except InvalidConversationCursor:
            self._record_conversation_list(trace_id, parent_span_id, started, "error", "validation")
            raise
        try:
            async with self.sessions() as session:
                principal = await self.identities.find(session, issuer, subject)
                if principal is None:
                    result: tuple[list[Conversation], str | None] = ([], None)
                else:
                    # Run status is execution-owned.  Use its public repository
                    # query after conversation-owned metadata filtering instead
                    # of importing execution persistence mappings here.  The
                    # latest_statuses lookup is batched for each scanned page.
                    needs_status_filter = normalized_filters.run_status is not None
                    if needs_status_filter:
                        rows: list[ConversationRecord] = []
                        scan_cursor = decoded_cursor[:2] if decoded_cursor else None
                        batch_size = max(30, limit)
                        while len(rows) < limit + 1:
                            batch = await self.conversations.list(
                                session,
                                principal.id,
                                batch_size,
                                scan_cursor,
                                normalized_filters,
                            )
                            if not batch:
                                break
                            statuses = await self._latest_run_statuses(
                                session, [candidate.id for candidate in batch]
                            )
                            for candidate in batch:
                                if statuses.get(candidate.id) is normalized_filters.run_status:
                                    rows.append(candidate)
                                    if len(rows) >= limit + 1:
                                        break
                            if len(batch) < batch_size or len(rows) >= limit + 1:
                                break
                            last = batch[-1]
                            scan_cursor = (last.activity_at or last.created_at, last.id)
                    else:
                        rows = await self.conversations.list(
                            session,
                            principal.id,
                            limit + 1,
                            decoded_cursor[:2] if decoded_cursor else None,
                            normalized_filters,
                        )
                    has_more = len(rows) > limit
                    rows = rows[:limit]
                    # The cursor mirrors the repository's internal activity
                    # key. It must not use updated_at because metadata is
                    # intentionally excluded from recent ordering.
                    if has_more:
                        activity_at = rows[-1].activity_at or rows[-1].created_at
                        next_cursor = encode_cursor(
                            activity_at, rows[-1].id, filters_fingerprint(normalized_filters)
                        )
                    else:
                        next_cursor = None
                    result = ([await self._load(session, row) for row in rows], next_cursor)
        except ValueError:
            self._record_conversation_list(
                trace_id, parent_span_id, started, "error", "persistence"
            )
            raise
        except Exception:
            self._record_conversation_list(
                trace_id, parent_span_id, started, "error", "persistence"
            )
            raise
        self._record_conversation_list(
            trace_id,
            parent_span_id,
            started,
            "ok",
            None,
            len(result[0]),
            normalized_filters.archive_state.value,
        )
        return result

    async def _latest_run_statuses(
        self, session: AsyncSession, conversation_ids: list[UUID]
    ) -> dict[UUID, RunStatus]:
        """Read latest statuses through the execution repository's public batch port."""

        return await self.runs.latest_statuses(session, conversation_ids)

    async def update_model(
        self,
        conversation_id: UUID,
        subject: str,
        model_id: str,
        version: int,
        models: Iterable[ModelDescriptor],
        idempotency_key: str,
        issuer: str | None = None,
        agent_revision_id: UUID | None = None,
        confirmation: bool = False,
        persona_revision_id: UUID | None = None,
        use_agent_default_persona: bool | None = None,
    ) -> Conversation:
        try:
            self._validate_model(model_id, models)
        except ModelUnavailable:
            if persona_revision_id is not None or use_agent_default_persona is True:
                self._record_persona_configuration(
                    conversation_id,
                    persona_revision_id
                    or self._agent_default_persona_id(
                        agent_revision_id or GENERAL_AGENT.revision_id
                    ),
                    PersonaAssignmentSource.CONVERSATION_OVERRIDE
                    if persona_revision_id is not None
                    else PersonaAssignmentSource.AGENT_DEFAULT,
                    PersonaAssignmentReason.MANUAL_OVERRIDE
                    if persona_revision_id is not None
                    else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT,
                    "error",
                    0.0,
                    "validation",
                )
            raise
        if issuer is None:
            raise ValueError("issuer is required")
        identity_issuer = issuer
        fingerprint = _fingerprint(
            "model",
            conversation_id,
            model_id,
            version,
            agent_revision_id,
            confirmation,
            persona_revision_id,
            use_agent_default_persona,
        )
        configuration_change = (
            agent_revision_id is not None
            or persona_revision_id is not None
            or use_agent_default_persona is True
        )
        persona_change = persona_revision_id is not None or use_agent_default_persona is True
        configuration_started = perf_counter() if persona_change else None
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, identity_issuer, subject, idempotency_key)
            prior = await self.conversations.idempotency(
                session, identity_issuer, subject, idempotency_key
            )
            if prior is not None:
                if prior.fingerprint != fingerprint:
                    if persona_change:
                        prior_row = await self._row(
                            session,
                            UUID(prior.response["conversationId"])
                            if "conversationId" in prior.response
                            else conversation_id,
                            subject,
                            issuer,
                        )
                        self._record_persona_configuration_rejection(
                            conversation_id,
                            persona_revision_id or prior_row.persona_override_revision_id,
                            prior_row.agent_revision_id,
                            "idempotency",
                            configuration_started,
                            source=(
                                PersonaAssignmentSource.CONVERSATION_OVERRIDE
                                if persona_revision_id is not None
                                else PersonaAssignmentSource.AGENT_DEFAULT
                            ),
                            reason=(
                                PersonaAssignmentReason.MANUAL_OVERRIDE
                                if persona_revision_id is not None
                                else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT
                            ),
                        )
                    raise IdempotencyConflict
                response = prior.response
                row = await self._row(session, UUID(response["conversationId"]), subject, issuer)
                return await self._load(session, row)
            row = await self._row(session, conversation_id, subject, issuer, lock=True)
            if row.archived_at is not None:
                raise ArchivedConversationConflict
            if row.version != version:
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation_id,
                        persona_revision_id or row.persona_override_revision_id,
                        row.agent_revision_id,
                        "version_conflict",
                        configuration_started,
                        source=(
                            PersonaAssignmentSource.CONVERSATION_OVERRIDE
                            if persona_revision_id is not None
                            else PersonaAssignmentSource.AGENT_DEFAULT
                        ),
                        reason=(
                            PersonaAssignmentReason.MANUAL_OVERRIDE
                            if persona_revision_id is not None
                            else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT
                        ),
                    )
                raise VersionConflict
            if (
                configuration_change
                and await self.runs.active(session, conversation_id, lock=True) is not None
            ):
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation_id,
                        persona_revision_id or row.persona_override_revision_id,
                        row.agent_revision_id,
                        "active_run",
                        configuration_started,
                        source=(
                            PersonaAssignmentSource.CONVERSATION_OVERRIDE
                            if persona_revision_id is not None
                            else PersonaAssignmentSource.AGENT_DEFAULT
                        ),
                        reason=(
                            PersonaAssignmentReason.MANUAL_OVERRIDE
                            if persona_revision_id is not None
                            else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT
                        ),
                    )
                raise ActiveRunConflict
            if configuration_change and not confirmation:
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation_id,
                        persona_revision_id or row.persona_override_revision_id,
                        row.agent_revision_id,
                        "validation",
                        configuration_started,
                        source=(
                            PersonaAssignmentSource.CONVERSATION_OVERRIDE
                            if persona_revision_id is not None
                            else PersonaAssignmentSource.AGENT_DEFAULT
                        ),
                        reason=(
                            PersonaAssignmentReason.MANUAL_OVERRIDE
                            if persona_revision_id is not None
                            else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT
                        ),
                    )
                raise AgentSwitchConfirmationRequired
            if agent_revision_id is not None:
                revision = await self._resolve_active_agent_for_run(session, agent_revision_id)
                reason = (
                    AssignmentReason.REVISION_UPGRADE
                    if row.agent_profile_id == revision.profile_id
                    else AssignmentReason.MANUAL_SWITCH
                )
                row.agent_profile_id = revision.profile_id
                row.agent_revision_id = revision.id
                self.conversations.stage_assignment(
                    session,
                    AgentAssignment(
                        revision.profile_id,
                        revision.id,
                        reason,
                        await self.conversations.latest_message_id(session, row.id),
                        now(),
                    ),
                    row.id,
                )
                if (
                    row.persona_override_revision_id is None
                    and persona_revision_id is None
                    and not use_agent_default_persona
                ):
                    self.conversations.stage_persona_assignment(
                        session,
                        PersonaAssignment(
                            revision.persona_revision_id,
                            PersonaAssignmentSource.AGENT_DEFAULT,
                            PersonaAssignmentReason.AGENT_REVISION_UPGRADE
                            if reason == AssignmentReason.REVISION_UPGRADE
                            else PersonaAssignmentReason.AGENT_SWITCH,
                            await self.conversations.latest_message_id(session, row.id),
                            now(),
                        ),
                        row.id,
                    )
            if persona_revision_id is not None:
                try:
                    await self._resolve_active_persona(session, persona_revision_id)
                except PersonaUnavailable as exc:
                    self._record_persona_configuration_rejection(
                        conversation_id,
                        persona_revision_id,
                        row.agent_revision_id,
                        "disabled" if "disabled" in str(exc) else "not_found",
                        configuration_started,
                        source=PersonaAssignmentSource.CONVERSATION_OVERRIDE,
                        reason=PersonaAssignmentReason.MANUAL_OVERRIDE,
                    )
                    raise
                row.persona_override_revision_id = persona_revision_id
                self.conversations.stage_persona_assignment(
                    session,
                    PersonaAssignment(
                        persona_revision_id,
                        PersonaAssignmentSource.CONVERSATION_OVERRIDE,
                        PersonaAssignmentReason.MANUAL_OVERRIDE,
                        await self.conversations.latest_message_id(session, row.id),
                        now(),
                    ),
                    row.id,
                )
            elif use_agent_default_persona:
                revision = await self._resolve_active_agent_for_run(session, row.agent_revision_id)
                row.persona_override_revision_id = None
                self.conversations.stage_persona_assignment(
                    session,
                    PersonaAssignment(
                        revision.persona_revision_id,
                        PersonaAssignmentSource.AGENT_DEFAULT,
                        PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT,
                        await self.conversations.latest_message_id(session, row.id),
                        now(),
                    ),
                    row.id,
                )
            row.model_id, row.version, row.updated_at = model_id, version + 1, now()
            await self.conversations.update(session, row)
            self.conversations.stage_idempotency(
                session,
                identity_issuer,
                subject,
                idempotency_key,
                fingerprint,
                {"conversationId": str(row.id)},
            )
            self._audit(
                session,
                row.principal_id,
                "conversation.model.update",
                str(row.id),
                {"modelId": model_id, "version": row.version},
            )
            if persona_revision_id is not None or use_agent_default_persona:
                effective = persona_revision_id or self._agent_default_persona_id(
                    row.agent_revision_id
                )
                source = (
                    PersonaAssignmentSource.CONVERSATION_OVERRIDE
                    if persona_revision_id is not None
                    else PersonaAssignmentSource.AGENT_DEFAULT
                )
                reason = (
                    PersonaAssignmentReason.MANUAL_OVERRIDE
                    if persona_revision_id is not None
                    else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT
                )
                self._record_persona_configuration(
                    row.id,
                    effective,
                    source,
                    reason,
                    "ok",
                    (perf_counter() - configuration_started) * 1000
                    if configuration_started is not None
                    else 0.0,
                )
                self._audit(
                    session,
                    row.principal_id,
                    "conversation.persona.reset"
                    if use_agent_default_persona
                    else "conversation.persona.override",
                    str(row.id),
                    {
                        "conversationId": str(row.id),
                        "personaProfileId": str(self._persona_profile_id(effective)),
                        "personaRevisionId": str(effective),
                        "revision": self._persona_revision_number(effective),
                        "source": source.value,
                        "reason": reason.value,
                    },
                )
            return await self._load(session, row)

    async def add_run(
        self,
        conversation_id: UUID,
        subject: str,
        message: str,
        expected_version: int,
        idempotency_key: str,
        issuer: str | None = None,
        client_time_zone: str | None = None,
        branch_id: UUID | None = None,
        attachments: Sequence[ConversationAttachmentReference] | None = None,
    ) -> tuple[Conversation, Message, Run]:
        if not message.strip():
            raise InvalidConversationMetadata("message must not be empty")
        if self.agent_store is not None:
            await self.agent_store.refresh()
        client_time_zone = validate_client_time_zone(client_time_zone)
        if issuer is None:
            raise ValueError("issuer is required")
        identity_issuer = issuer
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, identity_issuer, subject, idempotency_key)
            prior = await self.conversations.idempotency(
                session, identity_issuer, subject, idempotency_key
            )
            if prior is not None:
                prior_row = await self._row(
                    session, UUID(prior.response["conversationId"]), subject, issuer
                )
                pinned_time_zone = client_time_zone or prior_row.client_time_zone
                fingerprint = hashlib.sha256(
                    f"run:{conversation_id}:{message}:{expected_version}:{pinned_time_zone}:{branch_id}:"
                    f"{tuple((item.kind, item.source_id) for item in attachments or ())}".encode()
                ).hexdigest()
                if prior.fingerprint != fingerprint:
                    raise IdempotencyConflict
                response = prior.response
                loaded = await self._load(session, prior_row)
                user = next(
                    item for item in loaded.messages if item.id == UUID(response["messageId"])
                )
                run = next(item for item in loaded.runs if item.id == UUID(response["runId"]))
                return loaded, user, run
            row = await self._row(session, conversation_id, subject, issuer, lock=True)
            if row.archived_at is not None:
                raise ArchivedConversationConflict
            pinned_time_zone = client_time_zone or row.client_time_zone
            fingerprint = hashlib.sha256(
                f"run:{conversation_id}:{message}:{expected_version}:{pinned_time_zone}:{branch_id}:"
                f"{tuple((item.kind, item.source_id) for item in attachments or ())}".encode()
            ).hexdigest()
            active = await self.runs.active(session, conversation_id, lock=True)
            if row.version != expected_version or active is not None:
                raise VersionConflict if row.version != expected_version else ActiveRunConflict
            await self._require_vision(row.model_id, attachments)
            admitted_attachments = await self._admit_attachments(issuer, subject, attachments)
            # Resolve the assignment while the conversation row is locked.  A
            # SQL-backed configuration port may perform its active-status
            # check in this same transaction; the in-memory fallback keeps the
            # test seam deterministic.
            revision = await self._resolve_active_agent_for_run(session, row.agent_revision_id)
            effective_persona = row.persona_override_revision_id or revision.persona_revision_id
            loaded_before = await self._load(session, row)
            selected_branch = (
                next((item for item in loaded_before.branches if item.id == branch_id), None)
                if branch_id
                else next(
                    (item for item in loaded_before.branches if item.parent_branch_id is None),
                    None,
                )
            )
            if selected_branch is None:
                raise ConversationNotFound
            user_id, run_id = uuid4(), uuid4()
            created = now()
            user_message = Message(
                conversation_id=conversation_id,
                role=MessageRole.USER,
                content=message,
                state=MessageState.COMPLETE,
                run_id=run_id,
                id=user_id,
                created_at=created,
                updated_at=created,
                branch_id=selected_branch.id,
                parent_message_id=selected_branch.head_message_id,
                attachments=admitted_attachments,
            )
            (
                tool_policy_id,
                tool_call_limit,
                tool_timeout_ms,
                tool_retry_limit,
            ) = await self._tool_policy_snapshot(issuer, subject, revision)
            run = Run(
                conversation_id=conversation_id,
                user_message_id=user_id,
                agent_revision_id=row.agent_revision_id,
                model_policy_revision_id=revision.model_policy_revision_id,
                provider="ollama",
                model_id=row.model_id,
                id=run_id,
                created_at=created,
                memory_policy_revision_id=self._memory_policy_revision(revision),
                tool_policy_revision_id=tool_policy_id,
                tool_call_limit=tool_call_limit,
                tool_timeout_ms=tool_timeout_ms,
                tool_retry_limit=tool_retry_limit,
                client_time_zone=pinned_time_zone,
                branch_id=selected_branch.id,
                attachments=admitted_attachments,
            )
            run.persona_revision_id, run.prompt_bundle_revision_id, run.prompt_hash = (
                self._provenance(run.agent_revision_id, effective_persona)
            )
            self.conversations.stage_message(session, user_message)
            await session.flush()
            await self.conversations.update_branch_head(session, selected_branch.id, user_id)
            self.runs.stage(session, run)
            await session.flush()
            self.outbox.stage(
                session,
                command_id=run_id,
                run_id=run_id,
                conversation_id=conversation_id,
                correlation_id=run_id,
                causation_id=user_id,
            )
            self.conversations.stage_idempotency(
                session,
                identity_issuer,
                subject,
                idempotency_key,
                fingerprint,
                {
                    "conversationId": str(conversation_id),
                    "messageId": str(user_id),
                    "runId": str(run_id),
                },
            )
            self._audit(
                session,
                row.principal_id,
                "conversation.run.create",
                str(conversation_id),
                {"runId": str(run_id)},
            )
            row.version, row.updated_at = row.version + 1, now()
            await self.conversations.update(session, row)
            await session.flush()
            loaded = await self._load(session, row)
            return (
                loaded,
                next(item for item in loaded.messages if item.id == user_id),
                next(item for item in loaded.runs if item.id == run_id),
            )

    async def list_branches(
        self, conversation_id: UUID, subject: str, issuer: str | None = None
    ) -> list[ConversationBranch]:
        if issuer is None:
            raise ValueError("issuer is required")
        async with self.sessions() as session:
            row = await self._row(session, conversation_id, subject, issuer)
            loaded = await self._load(session, row)
            return list(loaded.branches)

    async def branch_path(
        self, conversation_id: UUID, branch_id: UUID, subject: str, issuer: str | None = None
    ) -> list[Message]:
        if issuer is None:
            raise ValueError("issuer is required")
        from aura_core.domains.interaction.conversations.context import branch_message_ids

        async with self.sessions() as session:
            row = await self._row(session, conversation_id, subject, issuer)
            loaded = await self._load(session, row)
            allowed = branch_message_ids(loaded, branch_id) or set()
            projected = await self.resolve_attachment_availability(loaded)
            return [message for message in projected.messages if message.id in allowed]

    async def branch_runs(
        self, conversation_id: UUID, branch_id: UUID, subject: str, issuer: str | None = None
    ) -> list[Run]:
        if issuer is None:
            raise ValueError("issuer is required")
        async with self.sessions() as session:
            row = await self._row(session, conversation_id, subject, issuer)
            loaded = await self._load(session, row)
            if not any(branch.id == branch_id for branch in loaded.branches):
                raise ConversationNotFound
            projected = await self.resolve_attachment_availability(loaded)
            return [run for run in projected.runs if run.branch_id == branch_id]

    async def create_branch(
        self,
        conversation_id: UUID,
        source_user_message_id: UUID,
        corrected_message: str,
        expected_version: int,
        idempotency_key: str,
        subject: str,
        issuer: str | None = None,
        client_time_zone: str | None = None,
        source_branch_id: UUID | None = None,
        attachments: Sequence[ConversationAttachmentReference] | None = None,
    ) -> tuple[Conversation, Message, Run, ConversationBranch]:
        if issuer is None:
            raise ValueError("issuer is required")
        if not corrected_message.strip():
            raise InvalidConversationMetadata("message must not be empty")
        fingerprint = _fingerprint(
            "branch",
            conversation_id,
            source_user_message_id,
            corrected_message,
            expected_version,
            client_time_zone,
            source_branch_id,
            tuple((item.kind, item.source_id) for item in attachments or ()),
        )
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, issuer, subject, idempotency_key)
            prior = await self.conversations.idempotency(session, issuer, subject, idempotency_key)
            if prior is not None:
                if prior.fingerprint != fingerprint:
                    raise IdempotencyConflict
                row = await self._row(
                    session, UUID(prior.response["conversationId"]), subject, issuer
                )
                loaded = await self._load(session, row)
                branch = next(
                    item for item in loaded.branches if item.id == UUID(prior.response["branchId"])
                )
                user = next(
                    item for item in loaded.messages if item.id == UUID(prior.response["messageId"])
                )
                run = next(item for item in loaded.runs if item.id == UUID(prior.response["runId"]))
                return loaded, user, run, branch
            row = await self._row(session, conversation_id, subject, issuer, lock=True)
            if row.archived_at is not None:
                raise ArchivedConversationConflict
            if row.version != expected_version:
                raise VersionConflict
            if await self.runs.active(session, conversation_id, lock=True) is not None:
                raise ActiveRunConflict
            source = await self.conversations.message(session, source_user_message_id)
            if (
                source is None
                or source.conversation_id != conversation_id
                or source.role is not MessageRole.USER
                or source.state is not MessageState.COMPLETE
            ):
                raise ConversationNotFound
            loaded = await self._load(session, row)
            selected_branch_id = source_branch_id or loaded.active_branch_id or source.branch_id
            from aura_core.domains.interaction.conversations.context import branch_message_ids

            allowed = branch_message_ids(loaded, selected_branch_id) or set()
            if source.id not in allowed:
                raise ConversationNotFound
            source_path = [item for item in loaded.messages if item.id in allowed]
            index = next((i for i, item in enumerate(source_path) if item.id == source.id), 0)
            parent = source_path[index - 1] if index else None
            admitted_attachments = await self._admit_attachments(issuer, subject, attachments)
            await self._require_vision(row.model_id, attachments)
            branch = ConversationBranch(
                conversation_id,
                parent.branch_id if parent is not None else source.branch_id,
                parent.id if parent else source.id,
                created_at=now(),
                origin=ConversationBranchOrigin.EDITED_MESSAGE,
            )
            revision = await self._resolve_active_agent_for_run(session, row.agent_revision_id)
            effective_persona = row.persona_override_revision_id or revision.persona_revision_id
            user_id, run_id, created = uuid4(), uuid4(), now()
            user = Message(
                conversation_id,
                MessageRole.USER,
                corrected_message,
                state=MessageState.COMPLETE,
                run_id=run_id,
                id=user_id,
                created_at=created,
                updated_at=created,
                branch_id=branch.id,
                parent_message_id=parent.id if parent else None,
                attachments=admitted_attachments,
            )
            tool_policy_id, call_limit, timeout_ms, retry_limit = await self._tool_policy_snapshot(
                issuer, subject, revision
            )
            run = Run(
                conversation_id,
                user_id,
                revision.id,
                revision.model_policy_revision_id,
                "ollama",
                row.model_id,
                id=run_id,
                created_at=created,
                memory_policy_revision_id=self._memory_policy_revision(revision),
                tool_policy_revision_id=tool_policy_id,
                tool_call_limit=call_limit,
                tool_timeout_ms=timeout_ms,
                tool_retry_limit=retry_limit,
                client_time_zone=validate_client_time_zone(
                    client_time_zone or row.client_time_zone
                ),
                branch_id=branch.id,
                attachments=admitted_attachments,
            )
            run.persona_revision_id, run.prompt_bundle_revision_id, run.prompt_hash = (
                self._provenance(run.agent_revision_id, effective_persona)
            )
            user.run_id = run.id
            branch.head_message_id = user.id
            self.conversations.stage_branch(session, branch)
            self.conversations.stage_message(session, user)
            # ``runs.user_message_id`` is an FK to the message row.  Flush
            # the corrected message first; the surrounding transaction keeps
            # branch, message, run, outbox, and idempotency atomic on failure.
            await session.flush()
            self.runs.stage(session, run)
            self.outbox.stage(
                session,
                command_id=run_id,
                run_id=run_id,
                conversation_id=conversation_id,
                correlation_id=run_id,
                causation_id=user_id,
            )
            row.version += 1
            row.updated_at = created
            await self.conversations.update(session, row)
            self.conversations.stage_idempotency(
                session,
                issuer,
                subject,
                idempotency_key,
                fingerprint,
                {
                    "conversationId": str(conversation_id),
                    "messageId": str(user_id),
                    "runId": str(run_id),
                    "branchId": str(branch.id),
                },
            )
            self._audit(
                session,
                row.principal_id,
                "conversation.branch.create",
                str(conversation_id),
                {
                    "conversationId": str(conversation_id),
                    "branchId": str(branch.id),
                    "runId": str(run.id),
                    "sourceUserMessageId": str(source_user_message_id),
                },
            )
            await session.flush()
            loaded = await self._load(session, row)
            return loaded, user, run, branch

    async def regenerate(
        self,
        run_id: UUID,
        expected_version: int,
        idempotency_key: str,
        subject: str,
        issuer: str | None = None,
        client_time_zone: str | None = None,
    ) -> tuple[Conversation, Message, Run, ConversationBranch]:
        if issuer is None:
            raise ValueError("issuer is required")
        fingerprint = _fingerprint("regenerate", run_id, expected_version, client_time_zone)
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, issuer, subject, idempotency_key)
            prior_command = await self.conversations.idempotency(
                session, issuer, subject, idempotency_key
            )
            if prior_command is not None:
                if prior_command.fingerprint != fingerprint:
                    raise IdempotencyConflict
                row = await self._row(
                    session, UUID(prior_command.response["conversationId"]), subject, issuer
                )
                loaded = await self._load(session, row)
                branch = next(
                    item
                    for item in loaded.branches
                    if item.id == UUID(prior_command.response["branchId"])
                )
                user = next(
                    item
                    for item in loaded.messages
                    if item.id == UUID(prior_command.response["messageId"])
                )
                run = next(
                    item for item in loaded.runs if item.id == UUID(prior_command.response["runId"])
                )
                return loaded, user, run, branch
            prior = await self.runs.get(session, run_id)
            if prior is None:
                raise ConversationNotFound
            row = await self._row(session, prior.conversation_id, subject, issuer, lock=True)
            if row.archived_at is not None:
                raise ArchivedConversationConflict
            if row.version != expected_version:
                raise VersionConflict
            if await self.runs.active(session, prior.conversation_id, lock=True) is not None:
                raise ActiveRunConflict
            source_user = await self.conversations.message(session, prior.user_message_id)
            if source_user is None:
                raise ConversationNotFound
            source_refs = tuple(
                ConversationAttachmentReference(item.kind, item.source_id)
                for item in source_user.attachments
            )
            await self._admit_attachments(issuer, subject, source_refs)
            admitted_attachments = source_user.attachments
            await self._require_vision(row.model_id, admitted_attachments)
            branch = ConversationBranch(
                prior.conversation_id,
                source_user.branch_id,
                source_user.id,
                created_at=now(),
                head_message_id=source_user.id,
                origin=ConversationBranchOrigin.REGENERATED_RESPONSE,
            )
            revision = await self._resolve_active_agent_for_run(session, row.agent_revision_id)
            effective_persona = row.persona_override_revision_id or revision.persona_revision_id
            new_id, created = uuid4(), now()
            tool_policy_id, call_limit, timeout_ms, retry_limit = await self._tool_policy_snapshot(
                issuer, subject, revision
            )
            regenerated = Run(
                prior.conversation_id,
                source_user.id,
                revision.id,
                revision.model_policy_revision_id,
                "ollama",
                row.model_id,
                id=new_id,
                created_at=created,
                memory_policy_revision_id=self._memory_policy_revision(revision),
                tool_policy_revision_id=tool_policy_id,
                tool_call_limit=call_limit,
                tool_timeout_ms=timeout_ms,
                tool_retry_limit=retry_limit,
                client_time_zone=validate_client_time_zone(
                    client_time_zone or row.client_time_zone
                ),
                branch_id=branch.id,
                regenerated_from_run_id=prior.id,
                attachments=admitted_attachments,
            )
            (
                regenerated.persona_revision_id,
                regenerated.prompt_bundle_revision_id,
                regenerated.prompt_hash,
            ) = self._provenance(regenerated.agent_revision_id, effective_persona)
            self.conversations.stage_branch(session, branch)
            self.runs.stage(session, regenerated)
            self.outbox.stage(
                session,
                command_id=new_id,
                run_id=new_id,
                conversation_id=prior.conversation_id,
                correlation_id=new_id,
                causation_id=prior.id,
            )
            row.version += 1
            row.updated_at = created
            await self.conversations.update(session, row)
            self.conversations.stage_idempotency(
                session,
                issuer,
                subject,
                idempotency_key,
                fingerprint,
                {
                    "conversationId": str(prior.conversation_id),
                    "messageId": str(source_user.id),
                    "runId": str(new_id),
                    "branchId": str(branch.id),
                },
            )
            self._audit(
                session,
                row.principal_id,
                "conversation.run.regenerate",
                str(prior.conversation_id),
                {
                    "conversationId": str(prior.conversation_id),
                    "branchId": str(branch.id),
                    "runId": str(new_id),
                    "regeneratedFromRunId": str(prior.id),
                    "sourceUserMessageId": str(source_user.id),
                },
            )
            await session.flush()
            loaded = await self._load(session, row)
            return loaded, source_user, regenerated, branch

    async def request_cancel(
        self,
        run_id: UUID,
        subject: str,
        idempotency_key: str,
        issuer: str | None = None,
    ) -> Run:
        if issuer is None:
            raise ValueError("issuer is required")
        fingerprint = hashlib.sha256(f"cancel:{run_id}".encode()).hexdigest()
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, issuer, subject, idempotency_key)
            prior = await self.conversations.idempotency(session, issuer, subject, idempotency_key)
            if prior is not None and prior.fingerprint != fingerprint:
                raise IdempotencyConflict
            # Resolve the run first only to identify its conversation.  Lock
            # acquisition is deliberately conversation then run, matching
            # archive admission and preventing a run/conversation inversion.
            # The first read only resolves ownership.  Use the public getter
            # through a local alias; the lock-bearing call below is the first
            # explicit run lock, after the conversation lock is acquired.
            run = await self.runs.get(session, run_id)
            if run is None:
                raise ConversationNotFound
            conversation_row = await self._row(
                session, run.conversation_id, subject, issuer, lock=True
            )
            if conversation_row.archived_at is not None and prior is None:
                raise ArchivedConversationConflict
            run = await self.runs.get(session, run_id, lock=True)
            if run is None:
                raise ConversationNotFound
            if run.status in {RunStatus.QUEUED, RunStatus.RUNNING}:
                run.status = RunStatus.CANCEL_REQUESTED
                await self.runs.save(session, run)
            elif run.status is RunStatus.WAITING_FOR_CONFIRMATION:
                run.status = RunStatus.CANCELED
                run.finished_at = now()
                run.lease_expires_at = None
                await self.runs.save(session, run)
            if prior is None:
                self.conversations.stage_idempotency(
                    session,
                    issuer,
                    subject,
                    idempotency_key,
                    fingerprint,
                    {"runId": str(run.id)},
                )
                self._audit(
                    session,
                    conversation_row.principal_id,
                    "conversation.run.cancel",
                    str(run.id),
                )
            return run

    async def retry(
        self, run_id: UUID, subject: str, idempotency_key: str, issuer: str | None = None
    ) -> tuple[Conversation, Message, Run]:
        fingerprint = hashlib.sha256(f"retry:{run_id}".encode()).hexdigest()
        if issuer is None:
            raise ValueError("issuer is required")
        identity_issuer = issuer
        async with self.sessions() as session, session.begin():
            await self._lock_command(session, identity_issuer, subject, idempotency_key)
            prior_command = await self.conversations.idempotency(
                session, identity_issuer, subject, idempotency_key
            )
            if prior_command is not None:
                if prior_command.fingerprint != fingerprint:
                    raise IdempotencyConflict
                response = prior_command.response
                row = await self._row(session, UUID(response["conversationId"]), subject, issuer)
                loaded = await self._load(session, row)
                user = next(
                    item for item in loaded.messages if item.id == UUID(response["messageId"])
                )
                run = next(item for item in loaded.runs if item.id == UUID(response["runId"]))
                return loaded, user, run
            prior = await self.runs.get(session, run_id)
            if prior is None:
                raise ConversationNotFound
            conversation_row = await self._row(
                session, prior.conversation_id, subject, issuer, lock=True
            )
            if conversation_row.archived_at is not None:
                raise ArchivedConversationConflict
            active = await self.runs.active(session, prior.conversation_id)
            if active is not None:
                raise ActiveRunConflict
            source_refs = tuple(
                ConversationAttachmentReference(item.kind, item.source_id)
                for item in prior.attachments
            )
            await self._admit_attachments(issuer, subject, source_refs)
            admitted_attachments = prior.attachments
            await self._require_vision(prior.model_id, admitted_attachments)
            # Retry keeps the historical revision and model policy, but the
            # profile must be active at the atomic admission boundary.
            await self._resolve_active_agent_for_run(session, prior.agent_revision_id)
            user_id, new_id = prior.user_message_id, uuid4()
            persona_revision_id = prior.persona_revision_id
            prompt_bundle_revision_id = prior.prompt_bundle_revision_id
            prompt_hash = prior.prompt_hash
            if (
                persona_revision_id is None
                or prompt_bundle_revision_id is None
                or prompt_hash is None
            ):
                persona_revision_id, prompt_bundle_revision_id, prompt_hash = self._provenance(
                    prior.agent_revision_id, prior.persona_revision_id
                )
            retried = Run(
                conversation_id=prior.conversation_id,
                user_message_id=user_id,
                agent_revision_id=prior.agent_revision_id,
                model_policy_revision_id=prior.model_policy_revision_id,
                provider=prior.provider,
                model_id=prior.model_id,
                retry_of_run_id=prior.id,
                id=new_id,
                persona_revision_id=persona_revision_id,
                prompt_bundle_revision_id=prompt_bundle_revision_id,
                prompt_hash=prompt_hash,
                memory_policy_revision_id=prior.memory_policy_revision_id,
                tool_policy_revision_id=prior.tool_policy_revision_id,
                tool_call_limit=prior.tool_call_limit,
                tool_calls_used=0,
                tool_timeout_ms=prior.tool_timeout_ms,
                tool_retry_limit=prior.tool_retry_limit,
                client_time_zone=prior.client_time_zone,
                branch_id=prior.branch_id,
                attachments=admitted_attachments,
            )
            self.runs.stage(session, retried)
            await session.flush()
            conversation_row.version += 1
            conversation_row.updated_at = now()
            await self.conversations.update(session, conversation_row)
            self.outbox.stage(
                session,
                command_id=new_id,
                run_id=new_id,
                conversation_id=prior.conversation_id,
                correlation_id=prior.retry_of_run_id or prior.id,
                causation_id=prior.id,
            )
            self.conversations.stage_idempotency(
                session,
                identity_issuer,
                subject,
                idempotency_key,
                fingerprint,
                {
                    "conversationId": str(prior.conversation_id),
                    "messageId": str(user_id),
                    "runId": str(new_id),
                },
            )
            self._audit(
                session,
                conversation_row.principal_id,
                "conversation.run.retry",
                str(new_id),
                {"retryOfRunId": str(prior.id)},
            )
            await session.flush()
            loaded = await self._load(session, conversation_row)
            return (
                loaded,
                next(item for item in loaded.messages if item.id == user_id),
                next(item for item in loaded.runs if item.id == new_id),
            )

    def _resolve_agent(self, identifier: UUID | None):
        try:
            return self.agents.resolve_revision(identifier or GENERAL_AGENT.revision_id)
        except (ConfigurationDisabled, ConfigurationNotFound) as exc:
            raise AgentUnavailable(str(exc)) from exc

    async def _resolve_active_agent_for_run(self, session: AsyncSession, identifier: UUID):
        """Resolve the pinned revision through the configuration public port.

        The SQL configuration adapter can implement
        ``require_active_revision_in_transaction`` to lock and validate its
        owned profile row using this session.  Keeping this call behind a
        capability check lets the in-memory adapter and older composition
        fixtures continue to use the deterministic catalog seam.
        """

        resolver = getattr(self.agent_store, "require_active_revision_in_transaction", None)
        if resolver is not None:
            try:
                return await resolver(session, identifier)
            except (ConfigurationDisabled, ConfigurationNotFound) as exc:
                raise AgentUnavailable(str(exc)) from exc
        return self._resolve_agent(identifier)

    async def _resolve_active_persona(self, session: AsyncSession, identifier: UUID):
        resolver = (
            self.persona_admission.require_active_revision_in_transaction
            if self.persona_admission is not None
            else None
        )
        if resolver is not None:
            try:
                return await resolver(session, identifier)
            except (PersonaConfigurationDisabled, PersonaConfigurationNotFound) as exc:
                raise PersonaUnavailable(str(exc)) from exc
        try:
            if self.persona_query is None:
                raise PersonaUnavailable("persona query is not configured")
            profile, revision = self.persona_query.find_revision(identifier)
        except PersonaConfigurationNotFound as exc:
            raise PersonaUnavailable("persona revision not found") from exc
        if profile.status != ConfigurationStatus.ACTIVE:
            raise PersonaUnavailable("persona is disabled")
        return revision

    def _agent_default_persona_id(self, agent_revision_id: UUID) -> UUID:
        return self.agents.resolve_revision_unchecked(agent_revision_id).persona_revision_id

    def _persona_profile_id(self, persona_revision_id: UUID) -> UUID:
        if self.persona_query is None:
            raise PersonaUnavailable("persona query is not configured")
        return self.persona_query.find_revision(persona_revision_id)[0].id

    def _persona_revision_number(self, persona_revision_id: UUID) -> int:
        if self.persona_query is None:
            raise PersonaUnavailable("persona query is not configured")
        return self.persona_query.find_revision(persona_revision_id)[1].revision

    def _record_conversation_list(
        self,
        trace_id: str,
        parent_span_id: str | None,
        started: float,
        outcome: str,
        error_class: str | None,
        result_count: int = 0,
        archive_state: str = "active",
    ) -> None:
        """Record list latency without exposing principal or cursor content."""

        if self.prompt_metrics is None:
            return
        # Telemetry must never alter the list result or leak persistence details.
        with best_effort(LOGGER, "conversations.list.telemetry"):
            self.prompt_metrics.record_span(
                "aura.interaction.conversation_persistence",
                "conversation.list",
                max(0.0, (perf_counter() - started) * 1000),
                trace_id=trace_id,
                span_id=new_span_id(),
                parent_span_id=parent_span_id,
                dependency="postgresql",
                outcome=outcome,
                error_class=error_class,
                result_count=str(result_count),
            )
            observe = getattr(self.prompt_metrics, "observe", None)
            if callable(observe):
                observe(
                    "aura.interaction.conversation_persistence",
                    "conversation_list_duration_ms",
                    max(0.0, (perf_counter() - started) * 1000),
                    trace_id=trace_id,
                    archive_state=archive_state,
                    result_count=str(result_count),
                    outcome=outcome,
                )
            increment = getattr(self.prompt_metrics, "increment", None)
            if callable(increment):
                increment(
                    "aura.interaction.conversation_persistence",
                    "conversation_filter_outcome",
                    trace_id=trace_id,
                    archive_state=archive_state,
                    result_count=str(result_count),
                    outcome=outcome,
                )

    def _record_persona_configuration(
        self,
        conversation_id: UUID,
        persona_revision_id: UUID,
        source: PersonaAssignmentSource,
        reason: PersonaAssignmentReason,
        outcome: str,
        duration_ms: float,
        error_class: str | None = None,
    ) -> None:
        if self.prompt_metrics is None:
            return
        with best_effort(LOGGER, "conversations.persona_configuration.telemetry"):
            bounded_error_class = {
                "version_conflict": "conflict",
                "active_run": "conflict",
                "confirmation_required": "validation",
                "persona_unavailable": "disabled",
            }.get(error_class or "", error_class)
            attributes = {
                "persona_revision_id": str(persona_revision_id),
                "configuration_source": source.value,
                "configuration_reason": reason.value,
            }
            if self.persona_query is not None:
                profile = revision = None
                with best_effort(LOGGER, "conversations.persona_configuration.revision_lookup"):
                    profile, revision = self.persona_query.find_revision(persona_revision_id)
                if profile is not None and revision is not None:
                    attributes.update(
                        {
                            "profile_id": str(profile.id),
                            "persona_revision_number": str(revision.revision),
                        }
                    )
            self.prompt_metrics.record_span(
                "aura.interaction.agent_configuration",
                "agent.configure",
                max(0.0, duration_ms),
                trace_id=conversation_id.hex,
                span_id=new_span_id(),
                parent_span_id=None,
                dependency="configuration_store",
                outcome=outcome,
                error_class=bounded_error_class,
                conversation_id=str(conversation_id),
                **attributes,
            )
            increment = getattr(self.prompt_metrics, "increment", None)
            if callable(increment):
                increment(
                    "aura.interaction.agent_configuration",
                    "configuration_outcome",
                    trace_id=conversation_id.hex,
                    conversation_id=str(conversation_id),
                    outcome=outcome,
                )

    def _record_persona_configuration_rejection(
        self,
        conversation_id: UUID,
        persona_revision_id: UUID | None,
        agent_revision_id: UUID,
        error_class: str,
        started: float | None,
        *,
        source: PersonaAssignmentSource = PersonaAssignmentSource.CONVERSATION_OVERRIDE,
        reason: PersonaAssignmentReason = PersonaAssignmentReason.MANUAL_OVERRIDE,
    ) -> None:
        if started is None:
            return
        if persona_revision_id is None:
            try:
                persona_revision_id = self._agent_default_persona_id(agent_revision_id)
            except Exception as exc:
                log_swallowed(LOGGER, "conversations.persona_configuration.default_persona", exc)
                return
        self._record_persona_configuration(
            conversation_id,
            persona_revision_id,
            source,
            reason,
            "error",
            (perf_counter() - started) * 1000,
            error_class,
        )

    async def find_run(
        self, run_id: UUID, subject: str, issuer: str | None = None
    ) -> tuple[Conversation, Run]:
        if issuer is None:
            raise ValueError("issuer is required")
        async with self.sessions() as session:
            run = await self.runs.get(session, run_id)
            if run is None:
                raise ConversationNotFound
            row = await self._row(session, run.conversation_id, subject, issuer)
            loaded = await self._load(session, row)
            projected = await self.resolve_attachment_availability(loaded)
            return projected, next(item for item in projected.runs if item.id == run.id)

    async def find_run_any(self, run_id: UUID) -> tuple[Conversation, Run]:
        async with self.sessions() as session:
            run = await self.runs.get(session, run_id)
            if run is None:
                raise ConversationNotFound
            loaded = await self._load(
                session, await self.conversations.get(session, run.conversation_id)
            )
            projected = await self.resolve_attachment_availability(loaded)
            return projected, next(item for item in projected.runs if item.id == run.id)

    async def start_run(
        self,
        run_id: UUID,
        *,
        worker_id: UUID | None = None,
        lease_seconds: float = 300.0,
    ) -> RunClaim:
        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None:
                raise ConversationNotFound
            current = now()
            acquired = False
            if run.status == RunStatus.CANCEL_REQUESTED:
                run.status, run.finished_at = RunStatus.CANCELED, current
            elif run.status == RunStatus.QUEUED:
                run.status, run.started_at = RunStatus.RUNNING, current
                run.attempt_id = worker_id or uuid4()
                run.attempt_count += 1
                run.lease_expires_at = current + timedelta(seconds=lease_seconds)
                acquired = True
            elif (
                run.status == RunStatus.RUNNING
                and run.approval_id is not None
                and run.tool_lifecycle_status in {"approved", "denied", "executing"}
                and run.lease_expires_at is not None
                and run.lease_expires_at <= current
            ):
                # Recover an interrupted approval-backed mutation. The
                # shared reminder idempotency key makes replay safe if the
                # process died before or after the reminder commit.
                run.started_at = current
                run.attempt_id = worker_id or uuid4()
                run.attempt_count += 1
                run.lease_expires_at = current + timedelta(seconds=lease_seconds)
                acquired = True
            elif (
                run.status == RunStatus.RUNNING
                and run.lease_expires_at is not None
                and run.lease_expires_at <= current
            ):
                run.status, run.finished_at = RunStatus.INTERRUPTED, current
                run.error = RunError(
                    "WORKER_LEASE_EXPIRED",
                    "The worker lease expired before this run completed.",
                    True,
                    run.id.hex,
                )
                run.lease_expires_at = None
                if run.assistant_message_id:
                    await self.conversations.set_message_state(
                        session, run.assistant_message_id, MessageState.INTERRUPTED
                    )
            await self.runs.save(session, run)
            conversation = await self._load(
                session, await self.conversations.get(session, run.conversation_id)
            )
            return RunClaim(
                conversation,
                run,
                next(item for item in conversation.messages if item.id == run.user_message_id),
                acquired,
            )

    async def expire_leases(self) -> list[Run]:
        """Mark abandoned runs interrupted without restarting inference."""

        expired: list[Run] = []
        async with self.sessions() as session, session.begin():
            rows = await self.runs.expired(session, now())
            for run in rows:
                if run.approval_id is not None and run.tool_lifecycle_status in {
                    "approved",
                    "denied",
                    "executing",
                }:
                    # Approval-backed execution is recoverable. Leave the
                    # expired RUNNING row intact so start_run can reclaim it
                    # and replay the approval-derived reminder idempotency.
                    expired.append(run)
                    continue
                run.status, run.finished_at = RunStatus.INTERRUPTED, now()
                run.error = RunError(
                    "WORKER_LEASE_EXPIRED",
                    "The worker lease expired before this run completed.",
                    True,
                    run.id.hex,
                )
                run.lease_expires_at = None
                await self.runs.save(session, run)
                if run.assistant_message_id:
                    await self.conversations.set_message_state(
                        session, run.assistant_message_id, MessageState.INTERRUPTED
                    )
                expired.append(run)
        return expired

    async def append_assistant(
        self,
        run_id: UUID,
        text: str,
        state: MessageState = MessageState.PARTIAL,
        *,
        attempt_id: UUID | None = None,
    ) -> Message:
        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None:
                raise ConversationNotFound
            if attempt_id is not None and (
                run.status != RunStatus.RUNNING or run.attempt_id != attempt_id
            ):
                raise RunClaimLost
            message = (
                await self.conversations.message(session, run.assistant_message_id)
                if run.assistant_message_id
                else None
            )
            if message is None:
                message = Message(
                    conversation_id=run.conversation_id,
                    role=MessageRole.ASSISTANT,
                    content=text,
                    state=state,
                    run_id=run_id,
                    branch_id=run.branch_id,
                    parent_message_id=run.user_message_id,
                )
                self.conversations.stage_message(session, message)
                await session.flush()
                run.assistant_message_id = message.id
                await self.runs.save(session, run)
                if run.branch_id is not None:
                    await self.conversations.update_branch_head(session, run.branch_id, message.id)
            else:
                updated = await self.conversations.append_message(session, message.id, text, state)
                if updated is not None:
                    message = updated
            return message

    async def set_assistant_citations(
        self,
        run_id: UUID,
        citations: tuple[DocumentCitation, ...],
        *,
        content: str | None = None,
        attempt_id: UUID | None = None,
    ) -> None:
        """Persist only validated document identity and locator metadata."""

        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None or (attempt_id is not None and run.attempt_id != attempt_id):
                raise RunClaimLost
            if run.assistant_message_id is None:
                return
            run.citations = citations
            # A document-backed run must never enter the automatic memory
            # extraction path, even when no citation marker survived model
            # validation.
            run.document_search_used = True
            await self.conversations.set_message_citations(
                session, run.assistant_message_id, citations, content=content
            )
            await self.runs.save(session, run)

    async def mark_document_search_used(
        self, run_id: UUID, *, attempt_id: UUID | None = None
    ) -> None:
        """Durably fence document-backed runs out of memory extraction."""

        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None or (attempt_id is not None and run.attempt_id != attempt_id):
                raise RunClaimLost
            run.document_search_used = True
            await self.runs.save(session, run)

    async def finish_run(
        self,
        run_id: UUID,
        status: RunStatus,
        error: RunError | None = None,
        *,
        attempt_id: UUID | None = None,
    ) -> tuple[Conversation, Run, Message | None]:
        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None:
                raise ConversationNotFound
            if attempt_id is not None and (
                run.attempt_id != attempt_id
                or run.status not in {RunStatus.RUNNING, RunStatus.CANCEL_REQUESTED}
            ):
                raise RunClaimLost
            run.status, run.finished_at = status, now()
            run.lease_expires_at = None
            run.error = error
            await self.runs.save(session, run)
            if run.assistant_message_id:
                message_state = (
                    MessageState.COMPLETE
                    if status == RunStatus.COMPLETED
                    else MessageState.INTERRUPTED
                    if status in {RunStatus.CANCELED, RunStatus.INTERRUPTED}
                    else MessageState.FAILED
                )
                await self.conversations.set_message_state(
                    session, run.assistant_message_id, message_state
                )
            conversation = await self._load(
                session, await self.conversations.get(session, run.conversation_id)
            )
            assistant = next(
                (item for item in conversation.messages if item.id == run.assistant_message_id),
                None,
            )
            if status == RunStatus.COMPLETED and assistant is not None:
                if (
                    self.memory_command_factory is not None
                    and run.regenerated_from_run_id is None
                    and not run.document_search_used
                ):
                    command = self.memory_command_factory(conversation, run, assistant)
                    await self.outbox.stage_command(session, command=command)
            return (
                conversation,
                run,
                next(
                    (item for item in conversation.messages if item.id == run.assistant_message_id),
                    None,
                ),
            )

    async def wait_for_confirmation(
        self,
        run_id: UUID,
        attempt_id: UUID,
        approval_id: UUID,
        tool_call_id: UUID,
        *,
        transaction: object | None = None,
    ) -> Run:
        if transaction is not None:
            if not isinstance(transaction, AsyncSession):
                raise TypeError("run transaction must be an async database session")
            run = await self.runs.get(transaction, run_id, lock=True)
            if run is None or run.status is not RunStatus.RUNNING or run.attempt_id != attempt_id:
                raise RunClaimLost
            run.status = RunStatus.WAITING_FOR_CONFIRMATION
            run.approval_id = approval_id
            run.pending_tool_call_id = tool_call_id
            run.tool_lifecycle_status = "awaiting_confirmation"
            run.lease_expires_at = None
            run.attempt_id = None
            await self.runs.save(transaction, run)
            return run

        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None or run.status is not RunStatus.RUNNING or run.attempt_id != attempt_id:
                raise RunClaimLost
            run.status = RunStatus.WAITING_FOR_CONFIRMATION
            run.approval_id = approval_id
            run.pending_tool_call_id = tool_call_id
            run.tool_lifecycle_status = "awaiting_confirmation"
            run.lease_expires_at = None
            run.attempt_id = None
            await self.runs.save(session, run)
            return run

    async def lock_waiting_run(
        self, run_id: UUID, approval_id: UUID, *, transaction: object
    ) -> Run:
        if not isinstance(transaction, AsyncSession):
            raise TypeError("run transaction must be an async database session")
        run = await self.runs.get(transaction, run_id, lock=True)
        if (
            run is None
            or run.approval_id != approval_id
            or run.status is not RunStatus.WAITING_FOR_CONFIRMATION
        ):
            raise RunClaimLost
        return run

    async def resume_waiting_run(
        self,
        run_id: UUID,
        approval_id: UUID,
        *,
        approved: bool,
        transaction: object | None = None,
    ) -> Run:
        if transaction is not None:
            if not isinstance(transaction, AsyncSession):
                raise TypeError("run transaction must be an async database session")
            run = await self.runs.get(transaction, run_id, lock=True)
            if run is None or run.approval_id != approval_id:
                raise RunClaimLost
            if run.status is RunStatus.QUEUED:
                return run
            if run.status is not RunStatus.WAITING_FOR_CONFIRMATION:
                raise RunClaimLost
            run.status = RunStatus.QUEUED
            run.tool_lifecycle_status = "approved" if approved else "denied"
            await self.runs.save(transaction, run)
            return run
        async with self.sessions() as session, session.begin():
            run = await self.runs.get(session, run_id, lock=True)
            if run is None or run.approval_id != approval_id:
                raise RunClaimLost
            if run.status is RunStatus.QUEUED:
                return run
            if run.status is not RunStatus.WAITING_FOR_CONFIRMATION:
                raise RunClaimLost
            run.status = RunStatus.QUEUED
            run.tool_lifecycle_status = "approved" if approved else "denied"
            await self.runs.save(session, run)
            return run

    async def cancel_waiting_run(
        self, run_id: UUID, approval_id: UUID, *, transaction: object
    ) -> Run:
        if not isinstance(transaction, AsyncSession):
            raise TypeError("run transaction must be an async database session")
        run = await self.runs.get(transaction, run_id, lock=True)
        if run is None or run.approval_id != approval_id:
            raise RunClaimLost
        if run.status is not RunStatus.WAITING_FOR_CONFIRMATION:
            raise RunClaimLost
        run.status = RunStatus.CANCELED
        run.tool_lifecycle_status = "denied"
        run.lease_expires_at = None
        run.attempt_id = None
        await self.runs.save(transaction, run)
        return run

    async def context(
        self,
        conversation_id: UUID,
        subject: str,
        issuer: str,
        budget: int = DEFAULT_CONTEXT_TOKENS,
        agent_revision_id: UUID | None = None,
        trace_id: str | None = None,
        persona_revision_id: UUID | None = None,
        parent_span_id: str | None = None,
    ) -> list[tuple[str, str]]:
        if self.agent_store is not None:
            await self.agent_store.refresh()
        conversation = await self.get(conversation_id, subject, issuer)
        run = next(
            (item for item in conversation.runs if item.id.hex == trace_id),
            conversation.current_run,
        )
        # A conversation may have switched since this run was admitted.  The
        # execution worker must compile the immutable revision pinned on the
        # run, never the conversation's current assignment.
        revision = self._revision_unchecked(
            run.agent_revision_id
            if run is not None
            else agent_revision_id or conversation.agent_revision_id
        )
        prompt = self._compile_prompt(
            revision.id,
            persona_revision_id=persona_revision_id,
            trace_id=trace_id,
            parent_span_id=parent_span_id,
            run_id=trace_id,
            conversation_id=str(conversation.id),
        ).text
        local_zone = run.client_time_zone if run is not None else conversation.client_time_zone
        local_now = server_local_time(now(), local_zone)
        if local_now is not None:
            prompt = (
                f"{prompt}\n\nCurrent local date and time (server-derived; zone "
                f"{local_zone}): {local_now}"
            )
        query = ""
        if run is not None:
            query = next(
                (
                    item.content
                    for item in conversation.messages
                    if item.id == run.user_message_id
                    and item.state is MessageState.COMPLETE
                    and item.role is MessageRole.USER
                ),
                "",
            )
        if local_now is None and needs_legacy_time_clarification(query):
            prompt = f"{prompt}\n\n{LEGACY_TIME_CLARIFICATION}"
        memory: Sequence[object]
        memory_fraction = 0.2
        if run:
            memory, memory_fraction = await self._recall_context(
                conversation, run, query, budget, trace_id, parent_span_id
            )
        else:
            memory = []
        render_started = perf_counter()
        context, admitted_memory_count = build_context_with_admission(
            conversation, prompt, budget, memory, memory_fraction
        )
        record_memory_context_admission(
            self.prompt_metrics,
            context=context,
            trace_id=trace_id or (run.id.hex if run is not None else conversation.id.hex),
            parent_span_id=parent_span_id,
            run_id=str(run.id) if run is not None else None,
            conversation_id=str(conversation.id),
            span_id_factory=new_span_id,
            admitted_memory_count=admitted_memory_count,
            duration_ms=(perf_counter() - render_started) * 1000,
        )
        return context

    def _compile_prompt(
        self,
        revision_id: UUID,
        *,
        persona_revision_id: UUID | None = None,
        trace_id: str | None = None,
        run_id: str | None = None,
        conversation_id: str | None = None,
        parent_span_id: str | None = None,
        instrument: bool = True,
    ) -> PromptCompilation:
        metrics = self.prompt_metrics if instrument else None
        return self.agents.compile_prompt(
            revision_id,
            persona_revision_id=persona_revision_id,
            metrics=metrics,
            trace_id=trace_id,
            run_id=run_id,
            conversation_id=conversation_id,
            parent_span_id=parent_span_id,
        )

    def _revision_unchecked(self, identifier: UUID):
        try:
            return self.agents.resolve_revision_unchecked(identifier)
        except Exception as exc:
            raise AgentUnavailable("agent revision not found") from exc


def _fingerprint(*parts: object) -> str:
    """Hash structured command fields without delimiter-collision ambiguity."""

    canonical = json.dumps(
        [str(part) if part is not None else None for part in parts],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).hexdigest()
