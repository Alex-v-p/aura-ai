"""Conversation application service and an in-memory repository seam.

The in-memory implementation is deterministic and useful for unit/system tests. The
SQLAlchemy repository can implement the same public methods without changing routes.
"""

import asyncio
import base64
import binascii
import copy
import hashlib
import inspect
import json
import logging
from collections.abc import Awaitable, Callable, Iterable, Sequence
from datetime import UTC, datetime
from time import perf_counter
from typing import Any, cast
from uuid import UUID, uuid4, uuid5
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from aura_core.domains.artifacts.attachments.ports import AttachmentReadPort
from aura_core.domains.artifacts.attachments.public import (
    MAX_ATTACHMENTS_PER_MESSAGE,
    MAX_IMAGES_PER_MESSAGE,
    AttachmentAdmissionError,
    AttachmentNotFound,
    AttachmentStatus,
)
from aura_core.domains.execution.runs.dto import Run, RunClaim, RunClaimLost, RunError, RunStatus
from aura_core.domains.interaction.agents.public import (
    GENERAL_DOCUMENT_REVISION_ID,
    GENERAL_POLICY_ID,
    GENERAL_PROFILE_ID,
    AgentCatalog,
    AgentRevision,
    ConfigurationDisabled,
    ConfigurationNotFound,
)
from aura_core.domains.interaction.conversations.context import (
    build_context_with_admission,
    normalize_memory_evidence,
    record_memory_context_admission,
    serialize_memory_recall_metadata,
)
from aura_core.domains.interaction.conversations.dto import (
    AgentAssignment,
    AssignmentReason,
    AttachmentSummary,
    Conversation,
    ConversationArchiveState,
    ConversationAttachmentReference,
    ConversationBranch,
    ConversationBranchOrigin,
    ConversationListFilters,
    DeletedResearchCitation,
    DocumentCitation,
    Message,
    MessageRole,
    MessageState,
    PendingTitle,
    PersonaAssignment,
    PersonaAssignmentReason,
    PersonaAssignmentSource,
    ResearchActivityReference,
    SeededAgent,
    TitleState,
    WebCitation,
    now,
)
from aura_core.domains.interaction.conversations.library import (
    LibraryAnswer,
    answer_for_library,
)
from aura_core.domains.interaction.conversations.titles import (
    pending_title_for,
    validate_manual_title,
)
from aura_core.domains.interaction.personas.public import (
    ConfigurationStatus,
    PersonaCatalog,
    PersonaRevisionQueryPort,
)
from aura_core.domains.knowledge.documents.ports import DocumentReadPort
from aura_core.domains.knowledge.documents.public import DocumentStatus
from aura_core.domains.knowledge.memory.recall import MemoryRecallRequest, MemoryRecallResult
from aura_core.domains.knowledge.research.public import (
    ResearchCitationLifecycleQueryPort,
    ResearchContentState,
)
from aura_core.platform.logging import log_swallowed
from aura_core.platform.outbox import OutboxCommand
from aura_core.platform.telemetry import new_span_id
from aura_core.runtime.models.capacity import DEFAULT_CONTEXT_TOKENS
from aura_core.runtime.models.ports import ModelDescriptor, ModelSelectionPort
from aura_core.runtime.prompting.public import PromptCompilation, PromptMetricsPort

LOGGER = logging.getLogger(__name__)
NAMESPACE = UUID("a8a6b450-20fb-4c6a-b0af-e7cb0f9c7b8a")
type CommandResult = tuple[Conversation, Message, Run]
GENERAL_AGENT = SeededAgent(
    profile_id=GENERAL_PROFILE_ID,
    revision_id=GENERAL_DOCUMENT_REVISION_ID,
    policy_revision_id=GENERAL_POLICY_ID,
    system_prompt="You are Aura, a helpful local-first household assistant.",
)


class ConversationNotFound(LookupError):
    pass


class ModelVisionRequiredError(RuntimeError):
    """The selected model has no fresh, provider-verified vision capability."""

    code = "model_vision_required"
    status_code = 409

    def __init__(self, model_id: str) -> None:
        super().__init__("the selected model does not provide verified vision capability")
        self.model_id = model_id


class InvalidConversationCursor(ValueError):
    """Raised only when an opaque conversation pagination cursor is invalid."""


class ActiveRunConflict(RuntimeError):
    pass


class VersionConflict(RuntimeError):
    pass


class IdempotencyConflict(RuntimeError):
    pass


class ModelUnavailable(ValueError):
    pass


class AgentUnavailable(ValueError):
    pass


class PersonaUnavailable(ValueError):
    pass


class InvalidConversationMetadata(ValueError):
    pass


class ArchivedConversationConflict(RuntimeError):
    pass


class AgentSwitchConfirmationRequired(ValueError):
    pass


LEGACY_TIME_CLARIFICATION = (
    "When a reminder time is ambiguous or no timezone is pinned, ask the owner "
    "for an explicit RFC3339 timestamp with a numeric UTC offset before creating it."
)


def validate_client_time_zone(value: str | None) -> str | None:
    """Validate and canonicalize an optional browser IANA zone identifier."""

    if value is None:
        return None
    candidate = value.strip()
    if not candidate or len(candidate) > 128 or candidate != value:
        raise InvalidConversationMetadata("clientTimeZone must be an IANA timezone")
    try:
        zone = ZoneInfo(candidate)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise InvalidConversationMetadata("clientTimeZone must be an IANA timezone") from exc
    if zone.key != candidate:
        raise InvalidConversationMetadata("clientTimeZone must be an IANA timezone")
    return candidate


def server_local_time(value: datetime, client_time_zone: str | None) -> str | None:
    """Render the server clock in a pinned zone for prompt context."""

    if client_time_zone is None:
        return None
    return value.astimezone(ZoneInfo(client_time_zone)).isoformat()


def needs_legacy_time_clarification(message: str) -> bool:
    """Detect deterministic natural-language time requests without guessing a zone."""

    lowered = message.casefold()
    return any(
        token in lowered
        for token in (
            "remind",
            "reminder",
            "tomorrow",
            "today",
            "tonight",
            "next week",
            "next month",
            " at ",
        )
    )


class ConversationStore:
    def __init__(
        self,
        default_model: str | None = None,
        agents: AgentCatalog | None = None,
        personas: PersonaRevisionQueryPort | None = None,
        memory_recall: object | None = None,
        attachment_service: AttachmentReadPort | None = None,
        document_service: DocumentReadPort | None = None,
        research_query: ResearchCitationLifecycleQueryPort | None = None,
    ) -> None:
        self.default_model = default_model
        self.agents = agents or AgentCatalog()
        self.personas = personas or PersonaCatalog()
        self._conversations: dict[UUID, Conversation] = {}
        self._idempotency: dict[tuple[str, str, str], object] = {}
        self._idempotency_fingerprints: dict[tuple[str, str, str], str] = {}
        self._locks: dict[UUID, asyncio.Lock] = {}
        self._global_lock = asyncio.Lock()
        self.auth_audit: list[dict[str, object]] = []
        self.prompt_metrics: PromptMetricsPort | None = None
        self.memory_command_factory: (
            Callable[[Conversation, Run, Message], OutboxCommand] | None
        ) = None
        self.memory_outbox: object | None = None
        self.memory_recall = memory_recall
        self.attachment_service = attachment_service
        self.document_service = document_service
        self.research_query = research_query
        self.model_selection: ModelSelectionPort | None = None

    def set_model_selection(self, model_selection: ModelSelectionPort | None) -> None:
        self.model_selection = model_selection

    def set_research_query(self, query: ResearchCitationLifecycleQueryPort | None) -> None:
        self.research_query = query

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
            if self.prompt_metrics is not None:
                cast(Any, self.prompt_metrics).increment(
                    "aura.models.inference",
                    "model_vision_verification_outcome",
                    outcome="rejected",
                    dependency="model_provider",
                )
            raise ModelVisionRequiredError(model_id)
        if self.prompt_metrics is not None:
            cast(Any, self.prompt_metrics).increment(
                "aura.models.inference",
                "model_vision_verification_outcome",
                outcome="verified",
                dependency="model_provider",
            )

    def set_attachment_services(
        self,
        attachment_service: AttachmentReadPort | None,
        document_service: DocumentReadPort | None,
    ) -> None:
        """Attach public owner-scoped resource query ports at composition time."""

        self.attachment_service = attachment_service
        self.document_service = document_service

    async def _admit_attachments(
        self,
        issuer: str,
        subject: str,
        attachments: Sequence[ConversationAttachmentReference] | None,
    ) -> tuple[AttachmentSummary, ...]:
        refs = tuple(attachments or ())
        if len(refs) > MAX_ATTACHMENTS_PER_MESSAGE:
            raise AttachmentAdmissionError("attachment limit exceeded")
        if len({(ref.kind, ref.source_id) for ref in refs}) != len(refs):
            raise AttachmentAdmissionError("duplicate attachment")
        if sum(ref.kind == "image" for ref in refs) > MAX_IMAGES_PER_MESSAGE:
            raise AttachmentAdmissionError("image attachment limit exceeded")
        result: list[AttachmentSummary] = []
        image_service = self.attachment_service
        document_service = self.document_service
        for ref in refs:
            # Link identity is unique to this admitted message; source IDs are
            # intentionally reusable across messages and branches.
            link_id = uuid4()
            if ref.kind == "image":
                if image_service is None:
                    raise AttachmentAdmissionError("image attachment service unavailable")
                try:
                    value = await image_service.get(issuer, subject, ref.source_id)
                except AttachmentNotFound:
                    raise AttachmentAdmissionError("image attachment is unavailable") from None
                if value.status is not AttachmentStatus.READY:
                    raise AttachmentAdmissionError("image attachment is not ready")
                result.append(
                    AttachmentSummary(
                        link_id,
                        "image",
                        ref.source_id,
                        value.filename,
                        value.media_type,
                        value.byte_count,
                        "available",
                        value.width,
                        value.height,
                    )
                )
                continue
            if document_service is None:
                raise AttachmentAdmissionError("document attachment service unavailable")
            value = await document_service.get(issuer, subject, ref.source_id)
            if value is None or value.status is not DocumentStatus.READY:
                raise AttachmentAdmissionError("document attachment is not ready")
            result.append(
                AttachmentSummary(
                    link_id,
                    "document",
                    ref.source_id,
                    value.filename,
                    value.media_type,
                    value.byte_count,
                    "available",
                )
            )
        if self.prompt_metrics is not None:
            cast(Any, self.prompt_metrics).increment(
                "aura.interaction.conversation_persistence",
                "conversation_attachment_admission_outcome",
                outcome="accepted",
                dependency="attachment_store",
            )
        return tuple(result)

    def set_memory_command_factory(
        self,
        factory: Callable[[Conversation, Run, Message], OutboxCommand],
        publisher: object,
    ) -> None:
        """Attach the knowledge.memory-owned generic command seam."""

        self.memory_command_factory = factory
        self.memory_outbox = publisher

    def set_prompt_metrics(self, metrics: PromptMetricsPort) -> None:
        """Attach the application metadata-only prompt telemetry sink."""

        self.prompt_metrics = metrics

    def set_memory_recall(self, recall: object | None) -> None:
        """Attach the knowledge.memory public recall port at composition time."""

        self.memory_recall = recall

    @staticmethod
    def _memory_policy_revision(revision: AgentRevision) -> UUID | None:
        value = getattr(revision, "memory_policy_revision_id", None)
        return value if isinstance(value, UUID) else None

    def _tool_policy_snapshot(self, revision: AgentRevision) -> tuple[UUID | None, int, int, int]:
        """Snapshot the immutable tool policy at in-memory run admission."""

        policy_id = getattr(revision, "tool_policy_revision_id", None)
        if not isinstance(policy_id, UUID):
            return None, 0, 30_000, 0
        policy = self.agents.get_tool_policy(policy_id)
        return (
            policy_id,
            int(policy.max_calls_per_run),
            int(policy.timeout_ms),
            int(policy.retry_limit),
        )

    async def tool_policy_for_run(self, run: Run) -> object | None:
        """Resolve the immutable tool-policy snapshot through the public catalog."""

        if run.tool_policy_revision_id is None:
            return None
        return self.agents.get_tool_policy(run.tool_policy_revision_id)

    async def _recall_context(
        self,
        conversation: Conversation,
        run: Run,
        query: str,
        budget: int,
        trace_id: str | None = None,
        parent_span_id: str | None = None,
    ) -> tuple[Sequence[object], float]:
        """Call memory only through its public recall seam.

        Recall is advisory to a conversation.  A provider outage, malformed
        result, or stale authorization snapshot therefore degrades to the
        ordinary conversation context and never fails the response.
        """

        recall = self.memory_recall
        if recall is None or run.memory_policy_revision_id is None:
            return [], 0.2
        method = getattr(recall, "recall", None)
        if not callable(method):
            return [], 0.2
        try:
            pinned_revision = self._revision_unchecked(run.agent_revision_id)
            agent_profile_id = pinned_revision.profile_id
            policy = self.agents.get_memory_policy(run.memory_policy_revision_id)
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
                    )
                ),
            )
            raw_items: Sequence[object] = tuple(result.memories)
            items = normalize_memory_evidence(raw_items, limit=policy.max_memories)
            run.memory_embedding_generation_id = result.embedding_generation_id
            # Metadata is explicitly identifier/score-only.  The in-memory
            # repository is the durable run seam used by unit/system tests.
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
            run.memory_recall_metadata = serialize_memory_recall_metadata(
                items,
                policy_revision_id=run.memory_policy_revision_id,
                embedding_generation_id=result.embedding_generation_id,
                retrieval_version=str(getattr(result, "retrieval_version", "memory-retrieval-v2")),
                outcome=recall_outcome,
                fallback_used=bool(getattr(result, "fallback_used", False)),
                degradation_reason=degradation_reason,
                recall_mode=getattr(getattr(policy, "recall_mode", None), "value", None),
                gate_outcome=gate_outcome,
            )
            return items, policy.context_budget_fraction
        except Exception as exc:
            log_swallowed(LOGGER, "conversations.memory_recall", exc)
            run.memory_recall_metadata = serialize_memory_recall_metadata(
                (),
                policy_revision_id=run.memory_policy_revision_id,
                embedding_generation_id=None,
                retrieval_version="memory-retrieval-v2",
                outcome="degraded",
                fallback_used=False,
                degradation_reason="recall_failed",
            )
            return [], 0.2

    async def record_auth_audit(
        self,
        action: str,
        outcome: str,
        *,
        issuer: str | None = None,
        subject: str | None = None,
        metadata: dict[str, object] | None = None,
    ) -> None:
        self.auth_audit.append(
            {
                "action": action,
                "outcome": outcome,
                "issuer": issuer,
                "subject": subject,
                "metadata": dict(metadata or {}),
            }
        )

    async def _lock_for(self, conversation_id: UUID) -> asyncio.Lock:
        async with self._global_lock:
            return self._locks.setdefault(conversation_id, asyncio.Lock())

    async def _get_raw(
        self, conversation_id: UUID, subject: str, issuer: str | None = None
    ) -> Conversation:
        if issuer is None:
            raise ValueError("issuer is required")
        conversation = self._conversations.get(conversation_id)
        if (
            conversation is None
            or conversation.principal_subject != subject
            or conversation.principal_issuer != issuer
        ):
            raise ConversationNotFound
        return conversation

    async def library_answer(
        self, conversation_id: UUID, message_id: UUID, subject: str, issuer: str
    ) -> LibraryAnswer:
        """Read one owner-scoped stored assistant answer on any branch."""

        conversation = await self._get_raw(conversation_id, subject, issuer)
        return answer_for_library(conversation, message_id)

    async def resolve_attachment_availability(self, conversation: Conversation) -> Conversation:
        """Resolve current resource state without mutating conversation history.

        Lifecycle deletion is owned by the source domain.  Conversation reads
        project deleted or non-ready sources to content-free link tombstones;
        the durable message row remains immutable.
        """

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

        changed = False
        messages: list[Message] = []
        for message in conversation.messages:
            attachments = list(await resolve_summaries(message.attachments))
            changed = changed or tuple(attachments) != message.attachments
            if attachments != list(message.attachments):
                copied = copy.copy(message)
                copied.attachments = tuple(attachments)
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
            return await self.resolve_research_citations(conversation)
        projection = copy.copy(conversation)
        projection.messages = messages
        projection.runs = runs
        return await self.resolve_research_citations(projection)

    async def resolve_research_citations(self, conversation: Conversation) -> Conversation:
        """Project deleted research citations to content-free tombstones."""

        query = self.research_query
        if query is None:
            return conversation

        async def deleted(owner: tuple[str, str], research_id: UUID) -> bool:
            try:
                state = await query.citation_lifecycle(
                    owner[0], owner[1], research_id
                )
            except Exception as exc:
                # An unreadable owner-scoped source is treated as deleted (no stale locators).
                log_swallowed(LOGGER, "conversations.citation_lifecycle", exc)
                return True
            return state is not ResearchContentState.ACTIVE

        owner = (conversation.principal_issuer, conversation.principal_subject)
        messages: list[Message] = []
        changed = False
        for message in conversation.messages:
            research = message.research_activity
            if (
                research is None
                or not message.web_citations
                or not await deleted(owner, research.task_id)
            ):
                messages.append(message)
                continue
            copied = copy.copy(message)
            copied.web_citations = tuple(
                DeletedResearchCitation(item.source_id)
                for item in message.web_citations
            )
            messages.append(copied)
            changed = True
        runs: list[Run] = []
        for run in conversation.runs:
            origin = run.research_origin
            if (
                origin is None
                or not run.web_citations
                or not await deleted(owner, origin.research_id)
            ):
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
        projection = copy.copy(conversation)
        projection.messages = messages
        projection.runs = runs
        return projection

    async def get(
        self, conversation_id: UUID, subject: str, issuer: str | None = None
    ) -> Conversation:
        """Return the deterministic legacy/root conversation projection.

        Alternative branches remain durable and are exposed through the
        branch-specific query.  Mutation and worker paths use ``_get_raw`` so
        they always operate on the complete aggregate.
        """

        conversation = await self._get_raw(conversation_id, subject, issuer)
        root = next(
            (branch for branch in conversation.branches if branch.parent_branch_id is None),
            None,
        )
        if root is None:
            return await self.resolve_attachment_availability(conversation)
        from aura_core.domains.interaction.conversations.context import branch_message_ids

        visible_ids = branch_message_ids(conversation, root.id) or set()
        if all(run.branch_id in {None, root.id} for run in conversation.runs):
            return await self.resolve_attachment_availability(conversation)
        projection = copy.copy(conversation)
        projection.messages = [
            message for message in conversation.messages if message.id in visible_ids
        ]
        projection.runs = [
            run for run in conversation.runs if run.branch_id is None or run.branch_id == root.id
        ]
        projection.active_branch_id = root.id
        return await self.resolve_attachment_availability(projection)

    @staticmethod
    def _activity_key(item: Conversation) -> tuple[datetime, UUID]:
        accepted_user_messages = [
            message
            for message in item.messages
            if message.role is MessageRole.USER and message.state is MessageState.COMPLETE
        ]
        activity_at = max(
            (message.created_at for message in accepted_user_messages),
            default=item.created_at,
        )
        return activity_at, item.id

    @staticmethod
    def _latest_run_status(item: Conversation) -> RunStatus | None:
        return item.runs[-1].status if item.runs else None

    @classmethod
    def _matches_filters(cls, item: Conversation, filters: ConversationListFilters) -> bool:
        filters = filters.normalized()
        activity_at, _ = cls._activity_key(item)
        if (
            filters.archive_state is ConversationArchiveState.ACTIVE
            and item.archived_at is not None
        ):
            return False
        if filters.archive_state is ConversationArchiveState.ARCHIVED and item.archived_at is None:
            return False
        if filters.pinned is True and item.pinned_at is None:
            return False
        if filters.pinned is False and item.pinned_at is not None:
            return False
        if filters.q is not None and filters.q.casefold() not in item.title.casefold():
            return False
        if (
            filters.agent_profile_id is not None
            and item.agent_profile_id != filters.agent_profile_id
        ):
            return False
        if filters.model_id is not None and item.model_id != filters.model_id:
            return False
        if (
            filters.run_status is not None
            and cls._latest_run_status(item) is not filters.run_status
        ):
            return False
        if filters.activity_from is not None and activity_at < filters.activity_from:
            return False
        if filters.activity_to is not None and activity_at >= filters.activity_to:
            return False
        return True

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
        started = perf_counter()
        if issuer is None:
            raise ValueError("issuer is required")
        normalized_filters = (filters or ConversationListFilters()).normalized()
        values = [
            item
            for item in self._conversations.values()
            if item.principal_subject == subject
            and item.principal_issuer == issuer
            and self._matches_filters(item, normalized_filters)
        ]
        # Recent order is based only on durably accepted user messages.  Run
        # output, title settlement, configuration, and other metadata updates
        # must not move an existing conversation in the persisted list.
        values.sort(key=self._activity_key, reverse=True)
        if cursor:
            try:
                cursor_time, cursor_id, fingerprint = decode_cursor(cursor)
                if fingerprint != filters_fingerprint(normalized_filters):
                    raise InvalidConversationCursor("cursor does not match filters")
                values = [
                    item for item in values if self._activity_key(item) < (cursor_time, cursor_id)
                ]
            except ValueError, binascii.Error, UnicodeDecodeError:
                self._record_conversation_list(
                    trace_id,
                    parent_span_id,
                    started,
                    "error",
                    "validation",
                    0,
                    normalized_filters.archive_state.value,
                )
                raise InvalidConversationCursor("invalid cursor") from None
        page = values[:limit]
        next_cursor = None
        if len(values) > limit:
            last = page[-1]
            activity_at, _ = self._activity_key(last)
            next_cursor = encode_cursor(
                activity_at, last.id, filters_fingerprint(normalized_filters)
            )
        self._record_conversation_list(
            trace_id,
            parent_span_id,
            started,
            "ok",
            None,
            len(page),
            normalized_filters.archive_state.value,
        )
        return page, next_cursor

    def _record_conversation_list(
        self,
        trace_id: str | None,
        parent_span_id: str | None,
        started: float,
        outcome: str,
        error_class: str | None,
        result_count: int,
        archive_state: str,
    ) -> None:
        if self.prompt_metrics is None:
            return
        try:
            trace_id = trace_id or uuid4().hex
            self.prompt_metrics.record_span(
                "aura.interaction.conversation_persistence",
                "conversation.list",
                max(0.0, (perf_counter() - started) * 1000),
                trace_id=trace_id,
                span_id=new_span_id(),
                parent_span_id=parent_span_id,
                dependency="conversation_store",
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
        except Exception as exc:
            log_swallowed(LOGGER, "conversations.list_telemetry", exc)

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
        key = (issuer, subject, idempotency_key)
        fingerprint = _fingerprint(
            "create",
            message,
            model_id,
            agent_revision_id,
            persona_revision_id,
            client_time_zone,
            tuple((item.kind, item.source_id) for item in attachments or ()),
        )
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            if not isinstance(existing, tuple) or len(cast(tuple[object, ...], existing)) != 3:
                raise IdempotencyConflict
            return cast(CommandResult, existing)
        self._validate_model(model_id, models)
        await self._require_vision(model_id, attachments, models)
        revision = self._resolve_agent(agent_revision_id)
        client_time_zone = validate_client_time_zone(client_time_zone)
        admitted_attachments = await self._admit_attachments(issuer, subject, attachments)
        effective_persona = persona_revision_id or revision.persona_revision_id
        if persona_revision_id is not None:
            self._resolve_active_persona(persona_revision_id)
        (
            tool_policy_id,
            tool_call_limit,
            tool_timeout_ms,
            tool_retry_limit,
        ) = self._tool_policy_snapshot(revision)
        conversation = Conversation(
            principal_issuer=issuer,
            principal_subject=subject,
            title=make_title(message),
            agent_profile_id=revision.profile_id,
            agent_revision_id=revision.id,
            model_id=model_id,
            persona_override_revision_id=persona_revision_id,
            client_time_zone=client_time_zone,
            title_state=TitleState.PENDING,
        )
        root_branch = ConversationBranch(conversation.id)
        conversation.branches.append(root_branch)
        conversation.active_branch_id = root_branch.id
        user_message = Message(
            conversation.id,
            MessageRole.USER,
            message,
            branch_id=root_branch.id,
            attachments=admitted_attachments,
        )
        run = Run(
            conversation_id=conversation.id,
            user_message_id=user_message.id,
            agent_revision_id=revision.id,
            model_policy_revision_id=revision.model_policy_revision_id,
            provider="ollama",
            model_id=model_id,
            persona_revision_id=effective_persona,
            prompt_bundle_revision_id=revision.prompt_bundle_revision_id,
            prompt_hash=self.agents.compilation(revision.id, effective_persona).prompt_hash,
            memory_policy_revision_id=self._memory_policy_revision(revision),
            tool_policy_revision_id=tool_policy_id,
            tool_call_limit=tool_call_limit,
            tool_timeout_ms=tool_timeout_ms,
            tool_retry_limit=tool_retry_limit,
            client_time_zone=client_time_zone,
            branch_id=root_branch.id,
            attachments=admitted_attachments,
        )
        user_message.run_id = run.id
        conversation.messages.append(user_message)
        conversation.runs.append(run)
        conversation.assignments.append(
            AgentAssignment(revision.profile_id, revision.id, AssignmentReason.INITIAL, None, now())
        )
        conversation.persona_assignments.append(
            PersonaAssignment(
                effective_persona,
                PersonaAssignmentSource.CONVERSATION_OVERRIDE
                if persona_revision_id is not None
                else PersonaAssignmentSource.AGENT_DEFAULT,
                PersonaAssignmentReason.INITIAL,
                None,
                now(),
            )
        )
        self._conversations[conversation.id] = conversation
        result = (conversation, user_message, run)
        self._idempotency[key] = result
        self._idempotency_fingerprints[key] = fingerprint
        return result

    async def list_branches(
        self, conversation_id: UUID, subject: str, issuer: str | None = None
    ) -> list[ConversationBranch]:
        conversation = await self._get_raw(conversation_id, subject, issuer)
        return list(conversation.branches)

    async def branch_path(
        self, conversation_id: UUID, branch_id: UUID, subject: str, issuer: str | None = None
    ) -> list[Message]:
        conversation = await self._get_raw(conversation_id, subject, issuer)
        from aura_core.domains.interaction.conversations.context import branch_message_ids

        allowed = branch_message_ids(conversation, branch_id) or set()
        projected = await self.resolve_attachment_availability(conversation)
        return [message for message in projected.messages if message.id in allowed]

    async def branch_runs(
        self, conversation_id: UUID, branch_id: UUID, subject: str, issuer: str | None = None
    ) -> list[Run]:
        """Return runs owned by one branch without applying the legacy projection."""

        conversation = await self._get_raw(conversation_id, subject, issuer)
        if not any(branch.id == branch_id for branch in conversation.branches):
            raise ConversationNotFound
        projected = await self.resolve_attachment_availability(conversation)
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
        key = (issuer, subject, idempotency_key)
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
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            return cast(tuple[Conversation, Message, Run, ConversationBranch], existing)
        conversation = await self._get_raw(conversation_id, subject, issuer)
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        if conversation.version != expected_version:
            raise VersionConflict
        source = next(
            (item for item in conversation.messages if item.id == source_user_message_id), None
        )
        if (
            source is None
            or source.role is not MessageRole.USER
            or source.state is not MessageState.COMPLETE
        ):
            raise ConversationNotFound
        from aura_core.domains.interaction.conversations.context import branch_message_ids

        selected_branch_id = source_branch_id or conversation.active_branch_id or source.branch_id
        allowed = branch_message_ids(conversation, selected_branch_id) or set()
        if source.id not in allowed:
            raise ConversationNotFound
        source_path = list(conversation.messages)
        source_path = [item for item in source_path if item.id in allowed]
        position = next(
            (index for index, item in enumerate(source_path) if item.id == source.id), 0
        )
        parent_message = source_path[position - 1] if position else None
        # A fork before the first local message cannot encode an empty
        # boundary with a nullable locator. Anchor it to the source's owning
        # branch so inherited sibling messages are not carried forward.
        parent_branch_id = (
            parent_message.branch_id if parent_message is not None else source.branch_id
        )
        admitted_attachments = await self._admit_attachments(
            subject=subject, issuer=issuer, attachments=attachments
        )
        await self._require_vision(conversation.model_id, attachments)
        branch = ConversationBranch(
            conversation_id,
            parent_branch_id=parent_branch_id,
            forked_from_message_id=parent_message.id if parent_message else source.id,
            origin=ConversationBranchOrigin.EDITED_MESSAGE,
        )
        revision = self._resolve_agent(conversation.agent_revision_id)
        effective_persona = (
            conversation.persona_override_revision_id or revision.persona_revision_id
        )
        tool_policy_id, call_limit, timeout_ms, retry_limit = self._tool_policy_snapshot(revision)
        created = now()
        user = Message(
            conversation.id,
            MessageRole.USER,
            corrected_message,
            run_id=None,
            created_at=created,
            updated_at=created,
            branch_id=branch.id,
            parent_message_id=parent_message.id if parent_message else None,
            attachments=admitted_attachments,
        )
        run = Run(
            conversation_id=conversation.id,
            user_message_id=user.id,
            agent_revision_id=revision.id,
            model_policy_revision_id=revision.model_policy_revision_id,
            provider="ollama",
            model_id=conversation.model_id,
            persona_revision_id=effective_persona,
            prompt_bundle_revision_id=revision.prompt_bundle_revision_id,
            prompt_hash=self.agents.compilation(revision.id, effective_persona).prompt_hash,
            memory_policy_revision_id=self._memory_policy_revision(revision),
            tool_policy_revision_id=tool_policy_id,
            tool_call_limit=call_limit,
            tool_timeout_ms=timeout_ms,
            tool_retry_limit=retry_limit,
            client_time_zone=validate_client_time_zone(
                client_time_zone or conversation.client_time_zone
            ),
            branch_id=branch.id,
            attachments=admitted_attachments,
        )
        user.run_id = run.id
        branch.head_message_id = user.id
        conversation.branches.append(branch)
        conversation.messages.append(user)
        conversation.runs.append(run)
        conversation.active_branch_id = branch.id
        conversation.version += 1
        conversation.updated_at = created
        result = (conversation, user, run, branch)
        self._idempotency[key] = result
        self._idempotency_fingerprints[key] = fingerprint
        return result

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
        key = (issuer, subject, idempotency_key)
        fingerprint = _fingerprint("regenerate", run_id, expected_version, client_time_zone)
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            return cast(tuple[Conversation, Message, Run, ConversationBranch], existing)
        conversation, source_run = await self._find_run(run_id, subject, issuer)
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        if conversation.version != expected_version:
            raise VersionConflict
        source_user = next(
            item for item in conversation.messages if item.id == source_run.user_message_id
        )
        # Regeneration is a new admission boundary.  Re-authorize every
        # copied source reference before creating the branch/run so a deleted
        # resource can never yield a new run from historical summaries.
        source_refs = tuple(
            ConversationAttachmentReference(item.kind, item.source_id)
            for item in source_user.attachments
        )
        await self._admit_attachments(issuer, subject, source_refs)
        # The source user message owns the immutable link snapshots.  The
        # admission above is authorization only; a regenerated run reuses
        # that explicit set rather than minting new message links.
        admitted_attachments = source_user.attachments
        await self._require_vision(conversation.model_id, admitted_attachments)
        branch = ConversationBranch(
            conversation.id,
            parent_branch_id=source_user.branch_id,
            forked_from_message_id=source_user.id,
            origin=ConversationBranchOrigin.REGENERATED_RESPONSE,
        )
        revision = self._resolve_agent(conversation.agent_revision_id)
        effective_persona = (
            conversation.persona_override_revision_id or revision.persona_revision_id
        )
        tool_policy_id, call_limit, timeout_ms, retry_limit = self._tool_policy_snapshot(revision)
        run = Run(
            conversation_id=conversation.id,
            user_message_id=source_user.id,
            agent_revision_id=revision.id,
            model_policy_revision_id=revision.model_policy_revision_id,
            provider="ollama",
            model_id=conversation.model_id,
            persona_revision_id=effective_persona,
            prompt_bundle_revision_id=revision.prompt_bundle_revision_id,
            prompt_hash=self.agents.compilation(revision.id, effective_persona).prompt_hash,
            memory_policy_revision_id=self._memory_policy_revision(revision),
            tool_policy_revision_id=tool_policy_id,
            tool_call_limit=call_limit,
            tool_timeout_ms=timeout_ms,
            tool_retry_limit=retry_limit,
            client_time_zone=validate_client_time_zone(
                client_time_zone or conversation.client_time_zone
            ),
            branch_id=branch.id,
            regenerated_from_run_id=source_run.id,
            attachments=admitted_attachments,
        )
        branch.head_message_id = source_user.id
        conversation.branches.append(branch)
        conversation.runs.append(run)
        conversation.active_branch_id = branch.id
        conversation.version += 1
        conversation.updated_at = now()
        result = (conversation, source_user, run, branch)
        self._idempotency[key] = result
        self._idempotency_fingerprints[key] = fingerprint
        return result

    async def pending_title(self, run_id: UUID) -> PendingTitle | None:
        """Look up the first completed exchange awaiting title settlement."""

        conversation, run = await self._find_run_any(run_id)
        return pending_title_for(conversation, run)

    async def settle_title(self, run_id: UUID, title: str, state: TitleState) -> bool:
        """Atomically settle a pending derived title without a version bump."""

        conversation, run = await self._find_run_any(run_id)
        async with await self._lock_for(conversation.id):
            if conversation.archived_at is not None:
                return False
            # Re-check under the conversation lock so redelivery cannot
            # overwrite a generated or fallback title.
            if pending_title_for(conversation, run) is None:
                return False
            conversation.title = title
            conversation.title_state = state
            conversation.updated_at = now()
            return True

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
        del trace_id, parent_span_id, metrics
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
        conversation = await self._get_raw(conversation_id, subject, issuer)
        was_archived = conversation.archived_at is not None
        was_pinned = conversation.pinned_at is not None
        fingerprint = metadata_fingerprint(
            conversation_id, normalized_title, archived, version, pinned
        )
        key = (issuer, subject, idempotency_key)
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint or not isinstance(
                existing, Conversation
            ):
                raise IdempotencyConflict
            return existing
        async with await self._lock_for(conversation_id):
            if conversation.version != version:
                raise VersionConflict
            if conversation.archived_at is not None:
                if archived is not False or normalized_title is not None:
                    raise ArchivedConversationConflict
            if archived is True and conversation.current_run is not None:
                raise ActiveRunConflict
            if pinned is True and archived is True:
                raise ArchivedConversationConflict
            if normalized_title is not None:
                conversation.title = normalized_title
                conversation.title_state = TitleState.MANUAL
            if archived is True:
                conversation.archived_at = now()
            elif archived is False:
                conversation.archived_at = None
            if pinned is True and not was_pinned:
                conversation.pinned_at = now()
            elif pinned is False:
                conversation.pinned_at = None
            conversation.version += 1
            conversation.updated_at = now()
        self._idempotency[key] = conversation
        self._idempotency_fingerprints[key] = fingerprint
        audit_metadata: dict[str, object] = {"conversationId": str(conversation.id)}
        if normalized_title is not None:
            await self.record_auth_audit(
                "conversation.rename", "ok", issuer=issuer, subject=subject, metadata=audit_metadata
            )
        if archived is True:
            await self.record_auth_audit(
                "conversation.archive",
                "ok",
                issuer=issuer,
                subject=subject,
                metadata=audit_metadata,
            )
        if was_archived and archived is False:
            await self.record_auth_audit(
                "conversation.restore",
                "ok",
                issuer=issuer,
                subject=subject,
                metadata=audit_metadata,
            )
        if pinned is True and not was_pinned:
            await self.record_auth_audit(
                "conversation.pin", "ok", issuer=issuer, subject=subject, metadata=audit_metadata
            )
        if pinned is False and was_pinned:
            await self.record_auth_audit(
                "conversation.unpin", "ok", issuer=issuer, subject=subject, metadata=audit_metadata
            )
        return conversation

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
        if issuer is None:
            raise ValueError("issuer is required")
        conversation = await self._get_raw(conversation_id, subject, issuer)
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        key = (issuer, subject, idempotency_key)
        fingerprint = _fingerprint(
            "update",
            conversation_id,
            model_id,
            version,
            agent_revision_id,
            confirmation,
            persona_revision_id,
            use_agent_default_persona,
        )
        persona_change = persona_revision_id is not None or use_agent_default_persona is True
        configuration_started = perf_counter() if persona_change else None
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint:
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation,
                        persona_revision_id,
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
            if not isinstance(existing, Conversation):
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation,
                        persona_revision_id,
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
            return existing
        configuration_change = (
            agent_revision_id is not None
            or persona_revision_id is not None
            or use_agent_default_persona is True
        )
        async with await self._lock_for(conversation_id):
            if conversation.version != version:
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation,
                        persona_revision_id,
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
            if configuration_change and conversation.current_run is not None:
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation,
                        persona_revision_id,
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
                        conversation,
                        persona_revision_id,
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
            try:
                self._validate_model(model_id, models)
            except ModelUnavailable:
                if persona_change:
                    self._record_persona_configuration_rejection(
                        conversation,
                        persona_revision_id,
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
                raise
            if agent_revision_id is not None:
                self._assign_agent(
                    conversation,
                    agent_revision_id,
                    AssignmentReason.MANUAL_SWITCH,
                    assign_default_persona=persona_revision_id is None
                    and not use_agent_default_persona,
                )
            if persona_revision_id is not None:
                try:
                    self._resolve_active_persona(persona_revision_id)
                except PersonaUnavailable as exc:
                    self._record_persona_configuration_rejection(
                        conversation,
                        persona_revision_id,
                        "disabled" if "disabled" in str(exc) else "not_found",
                        configuration_started,
                        source=PersonaAssignmentSource.CONVERSATION_OVERRIDE,
                        reason=PersonaAssignmentReason.MANUAL_OVERRIDE,
                    )
                    raise
                self._assign_persona(
                    conversation,
                    persona_revision_id,
                    PersonaAssignmentSource.CONVERSATION_OVERRIDE,
                    PersonaAssignmentReason.MANUAL_OVERRIDE,
                )
            elif use_agent_default_persona:
                revision = self._revision_unchecked(conversation.agent_revision_id)
                self._assign_persona(
                    conversation,
                    revision.persona_revision_id,
                    PersonaAssignmentSource.AGENT_DEFAULT,
                    PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT,
                )
            conversation.model_id = model_id
            conversation.version += 1
            conversation.updated_at = now()
        self._idempotency[key] = conversation
        self._idempotency_fingerprints[key] = fingerprint
        if persona_revision_id is not None or use_agent_default_persona:
            effective = (
                persona_revision_id
                or self._revision_unchecked(conversation.agent_revision_id).persona_revision_id
            )
            self._record_persona_configuration(
                conversation,
                effective,
                PersonaAssignmentSource.CONVERSATION_OVERRIDE
                if persona_revision_id is not None
                else PersonaAssignmentSource.AGENT_DEFAULT,
                PersonaAssignmentReason.MANUAL_OVERRIDE
                if persona_revision_id is not None
                else PersonaAssignmentReason.RESET_TO_AGENT_DEFAULT,
                "ok",
                duration_ms=(perf_counter() - configuration_started) * 1000
                if configuration_started is not None
                else 0.0,
            )
            await self.record_auth_audit(
                "conversation.persona.reset"
                if use_agent_default_persona
                else "conversation.persona.override",
                "ok",
                issuer=issuer,
                subject=subject,
                metadata={
                    "conversationId": str(conversation.id),
                    "personaProfileId": str(self.personas.find_revision(effective)[0].id),
                    "personaRevisionId": str(effective),
                    "revision": self.personas.find_revision(effective)[1].revision,
                    "source": "agent_default"
                    if use_agent_default_persona
                    else "conversation_override",
                    "reason": "reset_to_agent_default"
                    if use_agent_default_persona
                    else "manual_override",
                },
            )
        return conversation

    async def switch_agent(
        self,
        conversation_id: UUID,
        subject: str,
        agent_revision_id: UUID,
        version: int,
        idempotency_key: str,
        issuer: str | None = None,
        *,
        confirmation: bool = False,
        upgrade: bool = False,
    ) -> Conversation:
        if issuer is None:
            raise ValueError("issuer is required")
        if not confirmation:
            raise AgentSwitchConfirmationRequired
        conversation = await self._get_raw(conversation_id, subject, issuer)
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        key = (issuer, subject, idempotency_key)
        fingerprint = hashlib.sha256(
            f"agent:{conversation_id}:{agent_revision_id}:{version}:{upgrade}".encode()
        ).hexdigest()
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint or not isinstance(
                existing, Conversation
            ):
                raise IdempotencyConflict
            return existing
        async with await self._lock_for(conversation_id):
            if conversation.version != version:
                raise VersionConflict
            if conversation.current_run is not None:
                raise ActiveRunConflict
            self._assign_agent(
                conversation,
                agent_revision_id,
                AssignmentReason.REVISION_UPGRADE if upgrade else AssignmentReason.MANUAL_SWITCH,
            )
            conversation.version += 1
            conversation.updated_at = now()
        self._idempotency[key] = conversation
        self._idempotency_fingerprints[key] = fingerprint
        return conversation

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
        if issuer is None:
            raise ValueError("issuer is required")
        conversation = await self._get_raw(conversation_id, subject, issuer)
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        client_time_zone = validate_client_time_zone(client_time_zone)
        pinned_time_zone = client_time_zone or conversation.client_time_zone
        key = (issuer, subject, idempotency_key)
        existing = self._idempotency.get(key)
        if existing is not None:
            fingerprint = hashlib.sha256(
                f"run:{conversation_id}:{message}:{expected_version}:{pinned_time_zone}:{branch_id}:"
                f"{tuple((item.kind, item.source_id) for item in attachments or ())}".encode()
            ).hexdigest()
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            if not isinstance(existing, tuple) or len(cast(tuple[object, ...], existing)) != 3:
                raise IdempotencyConflict
            return cast(CommandResult, existing)
        await self._require_vision(conversation.model_id, attachments)
        async with await self._lock_for(conversation_id):
            if conversation.version != expected_version:
                raise VersionConflict
            if conversation.current_run is not None:
                raise ActiveRunConflict
            current_revision = self._resolve_agent(conversation.agent_revision_id)
            (
                tool_policy_id,
                tool_call_limit,
                tool_timeout_ms,
                tool_retry_limit,
            ) = self._tool_policy_snapshot(current_revision)
            effective_persona = (
                conversation.persona_override_revision_id or current_revision.persona_revision_id
            )
            selected_branch = (
                next((item for item in conversation.branches if item.id == branch_id), None)
                if branch_id
                else next(
                    (item for item in conversation.branches if item.parent_branch_id is None),
                    None,
                )
            )
            if selected_branch is None:
                raise ConversationNotFound
            user_message = Message(
                conversation.id,
                MessageRole.USER,
                message,
                branch_id=selected_branch.id,
                parent_message_id=selected_branch.head_message_id,
                attachments=await self._admit_attachments(issuer, subject, attachments),
            )
            run = Run(
                conversation_id=conversation.id,
                user_message_id=user_message.id,
                agent_revision_id=conversation.agent_revision_id,
                model_policy_revision_id=current_revision.model_policy_revision_id,
                provider="ollama",
                model_id=conversation.model_id,
                persona_revision_id=effective_persona,
                prompt_bundle_revision_id=current_revision.prompt_bundle_revision_id,
                prompt_hash=self.agents.compilation(
                    current_revision.id, effective_persona
                ).prompt_hash,
                memory_policy_revision_id=self._memory_policy_revision(current_revision),
                tool_policy_revision_id=tool_policy_id,
                tool_call_limit=tool_call_limit,
                tool_timeout_ms=tool_timeout_ms,
                tool_retry_limit=tool_retry_limit,
                client_time_zone=pinned_time_zone,
                branch_id=selected_branch.id,
                attachments=user_message.attachments,
            )
            user_message.run_id = run.id
            selected_branch.head_message_id = user_message.id
            conversation.messages.append(user_message)
            conversation.runs.append(run)
            conversation.version += 1
            conversation.updated_at = now()
        result = (conversation, user_message, run)
        self._idempotency[key] = result
        self._idempotency_fingerprints[key] = hashlib.sha256(
            f"run:{conversation_id}:{message}:{expected_version}:{pinned_time_zone}:{branch_id}:"
            f"{tuple((item.kind, item.source_id) for item in attachments or ())}".encode()
        ).hexdigest()
        return result

    async def retry(
        self, run_id: UUID, subject: str, idempotency_key: str, issuer: str | None = None
    ) -> tuple[Conversation, Message, Run]:
        if issuer is None:
            raise ValueError("issuer is required")
        key = (issuer, subject, idempotency_key)
        existing = self._idempotency.get(key)
        if existing is not None:
            fingerprint = hashlib.sha256(f"retry:{run_id}".encode()).hexdigest()
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            if not isinstance(existing, tuple) or len(cast(tuple[object, ...], existing)) != 3:
                raise IdempotencyConflict
            return cast(CommandResult, existing)
        conversation = next(
            (
                item
                for item in self._conversations.values()
                if any(run.id == run_id for run in item.runs)
            ),
            None,
        )
        if (
            conversation is None
            or conversation.principal_subject != subject
            or conversation.principal_issuer != issuer
        ):
            raise ConversationNotFound
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        prior = next(run for run in conversation.runs if run.id == run_id)
        user_message = next(
            item for item in conversation.messages if item.id == prior.user_message_id
        )
        source_refs = tuple(
            ConversationAttachmentReference(item.kind, item.source_id)
            for item in user_message.attachments
        )
        await self._admit_attachments(issuer, subject, source_refs)
        admitted_attachments = user_message.attachments
        await self._require_vision(conversation.model_id, admitted_attachments)
        self._resolve_agent(prior.agent_revision_id)
        # Legacy runs may predate persisted prompt provenance.  Retry remains
        # pinned to the historical revision/model policy, while the new run
        # receives freshly derived provenance for provider verification.
        persona_revision_id = prior.persona_revision_id
        prompt_bundle_revision_id = prior.prompt_bundle_revision_id
        prompt_hash = prior.prompt_hash
        if persona_revision_id is None or prompt_bundle_revision_id is None or prompt_hash is None:
            persona_revision_id, prompt_bundle_revision_id, prompt_hash = self._provenance(
                prior.agent_revision_id, prior.persona_revision_id
            )
        tool_policy_id = prior.tool_policy_revision_id
        tool_call_limit = prior.tool_call_limit
        tool_timeout_ms = prior.tool_timeout_ms
        tool_retry_limit = prior.tool_retry_limit
        if tool_policy_id is None:
            revision = self._revision_unchecked(prior.agent_revision_id)
            (
                tool_policy_id,
                tool_call_limit,
                tool_timeout_ms,
                tool_retry_limit,
            ) = self._tool_policy_snapshot(revision)
        async with await self._lock_for(conversation.id):
            if conversation.current_run is not None:
                raise ActiveRunConflict
            run = Run(
                conversation_id=conversation.id,
                user_message_id=user_message.id,
                agent_revision_id=prior.agent_revision_id,
                model_policy_revision_id=prior.model_policy_revision_id,
                provider="ollama",
                model_id=conversation.model_id,
                persona_revision_id=persona_revision_id,
                prompt_bundle_revision_id=prompt_bundle_revision_id,
                prompt_hash=prompt_hash,
                retry_of_run_id=prior.id,
                memory_policy_revision_id=prior.memory_policy_revision_id,
                tool_policy_revision_id=tool_policy_id,
                tool_call_limit=tool_call_limit,
                tool_timeout_ms=tool_timeout_ms,
                tool_retry_limit=tool_retry_limit,
                client_time_zone=prior.client_time_zone,
                branch_id=prior.branch_id,
                attachments=admitted_attachments,
            )
            conversation.runs.append(run)
            conversation.version += 1
            conversation.updated_at = now()
        result = (conversation, user_message, run)
        self._idempotency[key] = result
        self._idempotency_fingerprints[key] = hashlib.sha256(f"retry:{run_id}".encode()).hexdigest()
        return result

    async def request_cancel(
        self,
        run_id: UUID,
        subject: str,
        idempotency_key: str,
        issuer: str | None = None,
    ) -> Run:
        if issuer is None:
            raise ValueError("issuer is required")
        key = (issuer, subject, idempotency_key)
        fingerprint = hashlib.sha256(f"cancel:{run_id}".encode()).hexdigest()
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            if not isinstance(existing, Run):
                raise IdempotencyConflict
            return existing
        conversation, run = await self._find_run(run_id, subject, issuer)
        if conversation.archived_at is not None:
            raise ArchivedConversationConflict
        if run.status in {RunStatus.QUEUED, RunStatus.RUNNING}:
            run.status = RunStatus.CANCEL_REQUESTED
            conversation.updated_at = now()
        elif run.status is RunStatus.WAITING_FOR_CONFIRMATION:
            run.status = RunStatus.CANCELED
            run.finished_at = now()
            run.lease_expires_at = None
            conversation.updated_at = now()
        self._idempotency[key] = run
        self._idempotency_fingerprints[key] = fingerprint
        return run

    async def _find_run(self, run_id: UUID, subject: str, issuer: str) -> tuple[Conversation, Run]:
        for conversation in self._conversations.values():
            if conversation.principal_subject != subject or conversation.principal_issuer != issuer:
                continue
            for run in conversation.runs:
                if run.id == run_id:
                    return conversation, run
        raise ConversationNotFound

    async def find_run(
        self, run_id: UUID, subject: str, issuer: str | None = None
    ) -> tuple[Conversation, Run]:
        if issuer is None:
            raise ValueError("issuer is required")
        conversation, run = await self._find_run(run_id, subject, issuer)
        projected = await self.resolve_attachment_availability(conversation)
        return projected, next(item for item in projected.runs if item.id == run.id)

    async def start_run(
        self,
        run_id: UUID,
        *,
        worker_id: UUID | None = None,
        lease_seconds: float = 300.0,
    ) -> RunClaim:
        for conversation in self._conversations.values():
            for run in conversation.runs:
                if run.id == run_id:
                    async with await self._lock_for(conversation.id):
                        acquired = False
                        current = now()
                        if run.status == RunStatus.CANCEL_REQUESTED:
                            run.status = RunStatus.CANCELED
                            run.finished_at = current
                        elif run.status == RunStatus.QUEUED:
                            run.status = RunStatus.RUNNING
                            run.started_at = current
                            run.attempt_id = worker_id or uuid5(NAMESPACE, f"attempt:{run.id}")
                            run.attempt_count += 1
                            from datetime import timedelta

                            run.lease_expires_at = current + timedelta(seconds=lease_seconds)
                            acquired = True
                        elif (
                            run.status == RunStatus.RUNNING
                            and run.approval_id is not None
                            and run.tool_lifecycle_status in {"approved", "denied", "executing"}
                            and run.lease_expires_at is not None
                            and run.lease_expires_at <= current
                        ):
                            run.started_at = current
                            run.attempt_id = worker_id or uuid5(
                                NAMESPACE, f"attempt:{run.id}:{run.attempt_count + 1}"
                            )
                            run.attempt_count += 1
                            from datetime import timedelta

                            run.lease_expires_at = current + timedelta(seconds=lease_seconds)
                            acquired = True
                        elif run.status == RunStatus.WAITING_FOR_CONFIRMATION:
                            # Approval resumption changes the durable run back
                            # to queued before redelivery.  Never reacquire a
                            # waiting lease or invoke a provider here.
                            acquired = False
                        elif (
                            run.status == RunStatus.RUNNING
                            and run.lease_expires_at is not None
                            and run.lease_expires_at <= current
                        ):
                            run.status = RunStatus.INTERRUPTED
                            run.finished_at = current
                            run.lease_expires_at = None
                            run.error = RunError(
                                "WORKER_LEASE_EXPIRED",
                                "The worker lease expired before this run completed.",
                                True,
                                run.id.hex,
                            )
                        message = next(
                            item for item in conversation.messages if item.id == run.user_message_id
                        )
                        return RunClaim(conversation, run, message, acquired)
        raise ConversationNotFound

    async def append_assistant(
        self,
        run_id: UUID,
        text: str,
        state: MessageState = MessageState.PARTIAL,
        *,
        attempt_id: UUID | None = None,
    ) -> Message:
        conversation, run = await self._find_run_any(run_id)
        if attempt_id is not None and (
            run.status != RunStatus.RUNNING or run.attempt_id != attempt_id
        ):
            raise RunClaimLost
        if run.assistant_message_id is None:
            assistant = Message(
                conversation.id,
                MessageRole.ASSISTANT,
                text,
                state,
                run.id,
                branch_id=run.branch_id,
                parent_message_id=run.user_message_id,
            )
            run.assistant_message_id = assistant.id
            conversation.messages.append(assistant)
            branch = next(
                (item for item in conversation.branches if item.id == run.branch_id), None
            )
            if branch is not None:
                branch.head_message_id = assistant.id
        else:
            assistant = next(
                item for item in conversation.messages if item.id == run.assistant_message_id
            )
            assistant.content += text
            assistant.state = state
            assistant.updated_at = now()
        conversation.updated_at = now()
        return assistant

    async def append_research_completion(
        self,
        issuer: str,
        subject: str,
        conversation_id: UUID,
        text: str,
        *,
        branch_id: UUID | None,
        idempotency_key: str,
        citations: tuple[WebCitation, ...] = (),
        research_activity: ResearchActivityReference | None = None,
        artifact_refs: tuple[UUID, ...] = (),
    ) -> Message:
        """Append one owner-scoped terminal research message idempotently."""

        conversation = await self._get_raw(conversation_id, subject, issuer)
        fingerprint = hashlib.sha256(
            json.dumps(
                {
                    "conversationId": str(conversation_id),
                    "branchId": str(branch_id) if branch_id else None,
                    "text": text,
                    "citations": [str(item.source_id) for item in citations],
                    "artifacts": [str(item) for item in artifact_refs],
                },
                sort_keys=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()
        key = (issuer, subject, idempotency_key)
        existing = self._idempotency.get(key)
        if existing is not None:
            if self._idempotency_fingerprints.get(key) != fingerprint:
                raise IdempotencyConflict
            existing_payload = cast(dict[str, object], existing)
            message_id = existing_payload.get("messageId")
            if isinstance(message_id, UUID):
                return next(item for item in conversation.messages if item.id == message_id)
            raise IdempotencyConflict
        selected = next(
            (item for item in conversation.branches if item.id == branch_id), None
        ) if branch_id is not None else next(
            (item for item in conversation.branches if item.parent_branch_id is None), None
        )
        if selected is None:
            raise ConversationNotFound
        created = now()
        message = Message(
            conversation.id,
            MessageRole.ASSISTANT,
            text,
            MessageState.COMPLETE,
            None,
            created_at=created,
            updated_at=created,
            web_citations=citations,
            research_activity=research_activity,
            artifact_refs=artifact_refs,
            branch_id=selected.id,
            parent_message_id=selected.head_message_id,
        )
        selected.head_message_id = message.id
        conversation.messages.append(message)
        conversation.updated_at = created
        self._idempotency[key] = {"messageId": message.id}
        self._idempotency_fingerprints[key] = fingerprint
        return message

    async def set_assistant_citations(
        self,
        run_id: UUID,
        citations: tuple[DocumentCitation, ...],
        *,
        content: str | None = None,
        attempt_id: UUID | None = None,
    ) -> None:
        conversation, run = await self._find_run_any(run_id)
        if attempt_id is not None and (
            run.status != RunStatus.RUNNING or run.attempt_id != attempt_id
        ):
            raise RunClaimLost
        run.citations = citations
        run.document_search_used = True
        if run.assistant_message_id is not None:
            assistant = next(
                item for item in conversation.messages if item.id == run.assistant_message_id
            )
            assistant.citations = citations
            if content is not None:
                assistant.content = content
            assistant.updated_at = now()

    async def mark_document_search_used(
        self, run_id: UUID, *, attempt_id: UUID | None = None
    ) -> None:
        conversation, run = await self._find_run_any(run_id)
        del conversation
        if attempt_id is not None and (
            run.status != RunStatus.RUNNING or run.attempt_id != attempt_id
        ):
            raise RunClaimLost
        run.document_search_used = True

    async def set_research_metadata(
        self,
        run_id: UUID,
        origin: object,
        activity: object,
    ) -> None:
        """Persist opaque research lineage on the originating run snapshot."""

        _, run = await self._find_run_any(run_id)
        run.research_origin = origin  # type: ignore[assignment]
        run.research_activity = activity  # type: ignore[assignment]

    async def finish_run(
        self,
        run_id: UUID,
        status: RunStatus,
        error: RunError | None = None,
        *,
        attempt_id: UUID | None = None,
    ) -> tuple[Conversation, Run, Message | None]:
        conversation, run = await self._find_run_any(run_id)
        if attempt_id is not None and (
            run.attempt_id != attempt_id
            or run.status not in {RunStatus.RUNNING, RunStatus.CANCEL_REQUESTED}
        ):
            raise RunClaimLost
        run.status = status
        run.error = error
        run.finished_at = now()
        assistant = next(
            (item for item in conversation.messages if item.id == run.assistant_message_id), None
        )
        if assistant is not None:
            assistant.state = (
                MessageState.COMPLETE
                if status == RunStatus.COMPLETED
                else MessageState.INTERRUPTED
                if status in {RunStatus.CANCELED, RunStatus.INTERRUPTED}
                else MessageState.FAILED
            )
            assistant.updated_at = now()
        conversation.updated_at = now()
        if status == RunStatus.COMPLETED and assistant is not None:
            if (
                self.memory_command_factory is not None
                and run.regenerated_from_run_id is None
                and not run.document_search_used
            ):
                command = self.memory_command_factory(conversation, run, assistant)
                publish = getattr(self.memory_outbox, "publish", None)
                if callable(publish):
                    result = publish(command)
                    if inspect.isawaitable(result):
                        await result
        return conversation, run, assistant

    async def wait_for_confirmation(
        self,
        run_id: UUID,
        attempt_id: UUID,
        approval_id: UUID,
        tool_call_id: UUID,
        *,
        transaction: object | None = None,
    ) -> Run:
        del transaction
        conversation, run = await self._find_run_any(run_id)
        async with await self._lock_for(conversation.id):
            if run.status is not RunStatus.RUNNING or run.attempt_id != attempt_id:
                raise RunClaimLost
            run.status = RunStatus.WAITING_FOR_CONFIRMATION
            run.approval_id = approval_id
            run.pending_tool_call_id = tool_call_id
            run.tool_lifecycle_status = "awaiting_confirmation"
            run.lease_expires_at = None
            run.attempt_id = None
            conversation.updated_at = now()
            return run

    async def lock_waiting_run(
        self, run_id: UUID, approval_id: UUID, *, transaction: object
    ) -> Run:
        del transaction
        conversation, run = await self._find_run_any(run_id)
        async with await self._lock_for(conversation.id):
            if (
                run.approval_id != approval_id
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
        del transaction
        conversation, run = await self._find_run_any(run_id)
        async with await self._lock_for(conversation.id):
            if run.approval_id != approval_id:
                raise RunClaimLost
            if run.status is RunStatus.QUEUED:
                return run
            if run.status is not RunStatus.WAITING_FOR_CONFIRMATION:
                raise RunClaimLost
            run.status = RunStatus.QUEUED
            run.tool_lifecycle_status = "approved" if approved else "denied"
            conversation.updated_at = now()
            return run

    async def cancel_waiting_run(
        self, run_id: UUID, approval_id: UUID, *, transaction: object
    ) -> Run:
        del transaction
        conversation, run = await self._find_run_any(run_id)
        async with await self._lock_for(conversation.id):
            if (
                run.approval_id != approval_id
                or run.status is not RunStatus.WAITING_FOR_CONFIRMATION
            ):
                raise RunClaimLost
            run.status = RunStatus.CANCELED
            run.tool_lifecycle_status = "denied"
            run.finished_at = now()
            run.lease_expires_at = None
            run.attempt_id = None
            conversation.updated_at = now()
            return run

    async def _find_run_any(self, run_id: UUID) -> tuple[Conversation, Run]:
        for conversation in self._conversations.values():
            for run in conversation.runs:
                if run.id == run_id:
                    return conversation, run
        raise ConversationNotFound

    async def find_run_any(self, run_id: UUID) -> tuple[Conversation, Run]:
        conversation, run = await self._find_run_any(run_id)
        projected = await self.resolve_attachment_availability(conversation)
        return projected, next(item for item in projected.runs if item.id == run.id)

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
        conversation = await self._get_raw(conversation_id, subject, issuer)
        run = next(
            (item for item in conversation.runs if item.id.hex == trace_id),
            conversation.current_run,
        )
        # The conversation assignment is mutable.  A queued run is not: its
        # pinned revision is the only authority for provider context.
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
        pinned_zone = run.client_time_zone if run is not None else conversation.client_time_zone
        local_now = server_local_time(now(), pinned_zone)
        if local_now is not None:
            prompt = (
                f"{prompt}\n\nCurrent local date and time (server-derived; zone "
                f"{pinned_zone}): {local_now}"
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
        memory: Sequence[object]
        memory_fraction = 0.2
        if run:
            memory, memory_fraction = await self._recall_context(
                conversation, run, query, budget, trace_id, parent_span_id
            )
        else:
            memory = []
        if local_now is None and needs_legacy_time_clarification(query):
            prompt = f"{prompt}\n\n{LEGACY_TIME_CLARIFICATION}"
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

    def prompt_provenance(
        self, revision_id: UUID, persona_revision_id: UUID | None = None
    ) -> dict[str, str]:
        revision = self._revision_unchecked(revision_id)
        effective_persona = persona_revision_id or revision.persona_revision_id
        compilation = self._compile_prompt(
            revision_id, persona_revision_id=effective_persona, instrument=False
        )
        return {
            "agent_revision_id": str(revision.id),
            "persona_revision_id": str(effective_persona),
            "prompt_bundle_revision_id": str(revision.prompt_bundle_revision_id),
            "prompt_hash": compilation.prompt_hash,
            "prompt_component_count": str(compilation.component_count),
            "compiled_prompt_size": str(len(compilation.text)),
        }

    def _resolve_agent(self, identifier: UUID | None) -> AgentRevision:
        try:
            return self.agents.resolve_revision(identifier or GENERAL_AGENT.revision_id)
        except (ConfigurationDisabled, ConfigurationNotFound) as exc:
            raise AgentUnavailable(str(exc)) from exc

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

    def _provenance(
        self, revision_id: UUID, persona_revision_id: UUID | None = None
    ) -> tuple[UUID, UUID, str]:
        revision = self._revision_unchecked(revision_id)
        effective_persona = persona_revision_id or revision.persona_revision_id
        compilation = self._compile_prompt(
            revision_id, persona_revision_id=effective_persona, instrument=False
        )
        return (
            effective_persona,
            revision.prompt_bundle_revision_id,
            compilation.prompt_hash,
        )

    def _revision_unchecked(self, identifier: UUID) -> AgentRevision:
        try:
            return self.agents.resolve_revision_unchecked(identifier)
        except ConfigurationNotFound as exc:
            raise AgentUnavailable(str(exc)) from exc

    def _assign_agent(
        self,
        conversation: Conversation,
        identifier: UUID,
        reason: AssignmentReason,
        *,
        assign_default_persona: bool = True,
    ) -> None:
        revision = self._resolve_agent(identifier)
        if (
            conversation.agent_profile_id == revision.profile_id
            and conversation.agent_revision_id != revision.id
            and reason in {AssignmentReason.MANUAL_SWITCH}
        ):
            reason = AssignmentReason.REVISION_UPGRADE
        conversation.agent_profile_id = revision.profile_id
        conversation.agent_revision_id = revision.id
        conversation.assignments.append(
            AgentAssignment(
                revision.profile_id,
                revision.id,
                reason,
                self._latest_message_id(conversation),
                now(),
            )
        )
        if assign_default_persona and conversation.persona_override_revision_id is None:
            self._assign_persona(
                conversation,
                revision.persona_revision_id,
                PersonaAssignmentSource.AGENT_DEFAULT,
                PersonaAssignmentReason.AGENT_REVISION_UPGRADE
                if reason == AssignmentReason.REVISION_UPGRADE
                else PersonaAssignmentReason.AGENT_SWITCH,
            )

    def _assign_persona(
        self,
        conversation: Conversation,
        revision_id: UUID,
        source: PersonaAssignmentSource,
        reason: PersonaAssignmentReason,
    ) -> None:
        conversation.persona_override_revision_id = (
            revision_id if source == PersonaAssignmentSource.CONVERSATION_OVERRIDE else None
        )
        if conversation.persona_assignments:
            latest = conversation.persona_assignments[-1]
            if latest.persona_revision_id == revision_id and latest.source == source:
                return
        conversation.persona_assignments.append(
            PersonaAssignment(
                revision_id,
                source,
                reason,
                self._latest_message_id(conversation),
                now(),
            )
        )

    def _resolve_active_persona(self, identifier: UUID):
        try:
            profile, revision = self.personas.find_revision(identifier)
        except Exception as exc:
            raise PersonaUnavailable("persona revision not found") from exc
        if profile.status != ConfigurationStatus.ACTIVE:
            raise PersonaUnavailable("persona is disabled")
        return revision

    def _record_persona_configuration(
        self,
        conversation: Conversation,
        persona_revision_id: UUID,
        source: PersonaAssignmentSource,
        reason: PersonaAssignmentReason,
        outcome: str,
        error_class: str | None = None,
        duration_ms: float = 0.0,
    ) -> None:
        if self.prompt_metrics is None:
            return
        try:
            bounded_error_class = {
                "version_conflict": "conflict",
                "active_run": "conflict",
                "confirmation_required": "validation",
            }.get(error_class or "", error_class)
            attributes = {
                "persona_revision_id": str(persona_revision_id),
                "configuration_source": source.value,
                "configuration_reason": reason.value,
            }
            try:
                profile, revision = self.personas.find_revision(persona_revision_id)
            except Exception:  # optional enrichment of advisory telemetry only
                profile = revision = None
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
                trace_id=conversation.id.hex,
                span_id=new_span_id(),
                parent_span_id=None,
                dependency="configuration_store",
                outcome=outcome,
                error_class=bounded_error_class,
                conversation_id=str(conversation.id),
                **attributes,
            )
            increment = getattr(self.prompt_metrics, "increment", None)
            if callable(increment):
                increment(
                    "aura.interaction.agent_configuration",
                    "configuration_outcome",
                    trace_id=conversation.id.hex,
                    conversation_id=str(conversation.id),
                    outcome=outcome,
                )
        except Exception as exc:
            log_swallowed(LOGGER, "conversations.persona_configuration_telemetry", exc)

    def _record_persona_configuration_rejection(
        self,
        conversation: Conversation,
        persona_revision_id: UUID | None,
        error_class: str,
        started: float | None,
        *,
        source: PersonaAssignmentSource = PersonaAssignmentSource.CONVERSATION_OVERRIDE,
        reason: PersonaAssignmentReason = PersonaAssignmentReason.MANUAL_OVERRIDE,
    ) -> None:
        if started is None:
            return
        effective = persona_revision_id
        if effective is None:
            try:
                effective = self._revision_unchecked(
                    conversation.agent_revision_id
                ).persona_revision_id
            except AgentUnavailable:
                return
        self._record_persona_configuration(
            conversation,
            effective,
            source,
            reason,
            "error",
            error_class,
            duration_ms=(perf_counter() - started) * 1000,
        )

    @staticmethod
    def _latest_message_id(conversation: Conversation) -> UUID | None:
        return conversation.messages[-1].id if conversation.messages else None

    @staticmethod
    def _validate_model(model_id: str, models: Iterable[ModelDescriptor]) -> None:
        for model in models:
            if model.id == model_id:
                if not model.selectable:
                    raise ModelUnavailable(model.disabled_reason or "model is not selectable")
                return
        raise ModelUnavailable("model is unavailable")


def make_title(message: str) -> str:
    normalized = " ".join(message.split())
    return normalized[:252] + "..." if len(normalized) > 255 else normalized


def _fingerprint(*parts: object) -> str:
    """Hash structured command fields without delimiter-collision ambiguity."""

    canonical = json.dumps(
        [str(part) if part is not None else None for part in parts],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def filters_fingerprint(filters: ConversationListFilters) -> str:
    value = filters.normalized()
    return _fingerprint(
        "conversation-list-v1",
        value.q,
        value.agent_profile_id,
        value.model_id,
        value.run_status,
        value.archive_state,
        value.activity_from.isoformat() if value.activity_from else None,
        value.activity_to.isoformat() if value.activity_to else None,
        # Appended only when set so cursors issued before the pinned filter
        # existed keep their fingerprint.
        *(() if value.pinned is None else (f"pinned={str(value.pinned).lower()}",)),
    )


def metadata_fingerprint(
    conversation_id: UUID,
    normalized_title: str | None,
    archived: bool | None,
    version: int,
    pinned: bool | None = None,
) -> str:
    """Fingerprint a metadata command; ``pinned`` is appended only when set."""

    return _fingerprint(
        "metadata",
        conversation_id,
        normalized_title,
        archived,
        version,
        *(() if pinned is None else (f"pinned={str(pinned).lower()}",)),
    )


def encode_cursor(activity_at: datetime, conversation_id: UUID, fingerprint: str) -> str:
    payload = json.dumps(
        {"v": 1, "a": activity_at.isoformat(), "i": str(conversation_id), "f": fingerprint},
        separators=(",", ":"),
    )
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, UUID, str]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode()).decode()
        if decoded.startswith("{"):
            payload = json.loads(decoded)
            if payload.get("v") != 1:
                raise ValueError
            parsed = datetime.fromisoformat(str(payload["a"]))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=UTC)
            return parsed, UUID(str(payload["i"])), str(payload["f"])
        timestamp, identifier = decoded.split("|", 1)
        parsed = datetime.fromisoformat(timestamp)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed, UUID(identifier), filters_fingerprint(ConversationListFilters())
    except (
        ValueError,
        KeyError,
        TypeError,
        binascii.Error,
        UnicodeDecodeError,
        json.JSONDecodeError,
    ):
        raise InvalidConversationCursor("invalid cursor") from None
