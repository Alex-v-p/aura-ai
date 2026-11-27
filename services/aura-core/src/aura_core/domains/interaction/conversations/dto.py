"""Public conversation state and read DTOs."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import StrEnum
from uuid import UUID, uuid4

from aura_core.domains.execution.runs.dto import Run, RunStatus
from aura_core.platform.clock import utc_now


@dataclass(frozen=True, slots=True)
class ConversationAttachmentReference:
    """Typed cross-domain source selection owned by conversation admission."""

    kind: str
    source_id: UUID

    def __post_init__(self) -> None:
        if self.kind not in {"document", "image"}:
            raise ValueError("attachment kind must be document or image")


@dataclass(frozen=True, slots=True)
class AttachmentSummary:
    """Cross-kind attachment link DTO owned by the conversation boundary."""

    link_id: UUID
    kind: str
    source_id: UUID
    display_filename: str
    media_type: str
    byte_count: int
    availability: str
    width: int | None = None
    height: int | None = None

    def __post_init__(self) -> None:
        if self.kind not in {"document", "image"}:
            raise ValueError("attachment kind must be document or image")
        if self.availability not in {"available", "unavailable"}:
            raise ValueError("invalid attachment availability")
        if self.byte_count < 0:
            raise ValueError("attachment byte count must be non-negative")

    @property
    def attachment_id(self) -> UUID:
        return self.source_id

    @property
    def available(self) -> bool:
        return self.availability == "available"

    def unavailable(self) -> AttachmentSummary:
        """Return a content-free historical tombstone representation."""

        return AttachmentSummary(
            self.link_id,
            self.kind,
            self.source_id,
            "Attachment unavailable",
            "application/octet-stream",
            0,
            "unavailable",
            None,
            None,
        )


class AssignmentReason(StrEnum):
    """Why an immutable agent assignment became effective."""

    INITIAL = "initial"
    MANUAL_SWITCH = "manual_switch"
    REVISION_UPGRADE = "revision_upgrade"


class PersonaAssignmentSource(StrEnum):
    """Where the effective conversation persona came from."""

    AGENT_DEFAULT = "agent_default"
    CONVERSATION_OVERRIDE = "conversation_override"


class PersonaAssignmentReason(StrEnum):
    INITIAL = "initial"
    AGENT_SWITCH = "agent_switch"
    AGENT_REVISION_UPGRADE = "agent_revision_upgrade"
    MANUAL_OVERRIDE = "manual_override"
    RESET_TO_AGENT_DEFAULT = "reset_to_agent_default"


@dataclass(frozen=True, slots=True)
class AgentAssignment:
    """Conversation-owned assignment history record.

    Assignment history is deliberately owned by conversations.  Agent
    configuration owns revisions, but must not own the user-visible timeline
    that records when a conversation started using one.
    """

    agent_profile_id: UUID
    agent_revision_id: UUID
    reason: AssignmentReason
    effective_after_message_id: UUID | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    id: UUID = field(default_factory=uuid4)


@dataclass(frozen=True, slots=True)
class PersonaAssignment:
    """Immutable effective-persona history owned by a conversation."""

    persona_revision_id: UUID
    source: PersonaAssignmentSource
    reason: PersonaAssignmentReason
    effective_after_message_id: UUID | None = None
    created_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    id: UUID = field(default_factory=uuid4)


class MessageRole(StrEnum):
    USER = "user"
    ASSISTANT = "assistant"


class MessageState(StrEnum):
    COMPLETE = "complete"
    PARTIAL = "partial"
    INTERRUPTED = "interrupted"
    FAILED = "failed"


class ConversationBranchOrigin(StrEnum):
    ROOT = "root"
    EDITED_MESSAGE = "edited_message"
    REGENERATED_RESPONSE = "regenerated_response"


@dataclass(frozen=True, slots=True)
class DocumentCitation:
    """Metadata-only citation persisted from same-run document evidence."""

    document_id: UUID
    display_label: str
    locator: str

    def __post_init__(self) -> None:
        if not 1 <= len(self.display_label) <= 120:
            raise ValueError("citation display label must be bounded")
        if not 1 <= len(self.locator) <= 255:
            raise ValueError("citation locator must be bounded")


@dataclass(frozen=True, slots=True)
class WebCitation:
    """Validated owner-authorized web source metadata for a research result."""

    source_id: UUID
    label: str
    url: str
    retrieved_at: datetime
    locator: str | None = None

    def __post_init__(self) -> None:
        if not 1 <= len(self.label) <= 300:
            raise ValueError("web citation label must be bounded")
        if not self.url.startswith("https://") or len(self.url) > 2048:
            raise ValueError("web citation URL must be public HTTPS")
        if self.locator is not None and len(self.locator) > 255:
            raise ValueError("web citation locator must be bounded")


@dataclass(frozen=True, slots=True)
class DeletedResearchCitation:
    """Content-free read projection for a deleted research source."""

    source_id: UUID
    label: str = "Research source deleted"
    kind: str = "deleted_research"

    def __post_init__(self) -> None:
        if self.kind != "deleted_research" or self.label != "Research source deleted":
            raise ValueError("invalid deleted research citation")


@dataclass(frozen=True, slots=True)
class ResearchActivityReference:
    """Stable admission-only activity shown in run/message snapshots."""

    task_id: UUID
    mode: str
    admission_state: str

    def __post_init__(self) -> None:
        if self.mode not in {"quick", "auto", "deep", "agent_led"}:
            raise ValueError("invalid research mode")
        if self.admission_state not in {"admitted", "rejected"}:
            raise ValueError("invalid research admission state")


@dataclass(frozen=True, slots=True)
class ResearchRunOrigin:
    """Opaque research lineage attached to a run snapshot."""

    research_id: UUID
    task_id: UUID


class TitleState(StrEnum):
    """Internal lifecycle for model-derived conversation titles."""

    LEGACY = "legacy"
    PENDING = "pending"
    GENERATED = "generated"
    FALLBACK = "fallback"
    MANUAL = "manual"


class ConversationArchiveState(StrEnum):
    ACTIVE = "active"
    ARCHIVED = "archived"
    ALL = "all"


@dataclass(frozen=True, slots=True)
class ConversationListFilters:
    """Safe, metadata-only filters for owner-scoped conversation listing."""

    q: str | None = None
    agent_profile_id: UUID | None = None
    model_id: str | None = None
    run_status: RunStatus | None = None
    archive_state: ConversationArchiveState = ConversationArchiveState.ACTIVE
    activity_from: datetime | None = None
    activity_to: datetime | None = None
    pinned: bool | None = None

    def normalized(self) -> ConversationListFilters:
        return ConversationListFilters(
            q=self.q.strip().casefold() if self.q and self.q.strip() else None,
            agent_profile_id=self.agent_profile_id,
            model_id=self.model_id.strip() if self.model_id else None,
            run_status=self.run_status,
            archive_state=self.archive_state,
            activity_from=_utc(self.activity_from),
            activity_to=_utc(self.activity_to),
            pinned=self.pinned,
        )


def _utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    aware = value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    return aware.astimezone(UTC)


def now() -> datetime:
    return utc_now()


@dataclass(slots=True)
class Message:
    conversation_id: UUID
    role: MessageRole
    content: str
    state: MessageState = MessageState.COMPLETE
    run_id: UUID | None = None
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=now)
    updated_at: datetime = field(default_factory=now)
    citations: tuple[DocumentCitation, ...] = ()
    # Branch lineage is additive.  Legacy messages are assigned to the root
    # branch by migration/bootstrap and may still be read by old clients.
    branch_id: UUID | None = None
    parent_message_id: UUID | None = None
    # Immutable, owner-authorized resources explicitly submitted with this
    # message.  Historical rows may omit this additive field.
    attachments: tuple[AttachmentSummary, ...] = ()
    web_citations: tuple[WebCitation | DeletedResearchCitation, ...] = ()
    research_activity: ResearchActivityReference | None = None
    artifact_refs: tuple[UUID, ...] = ()

    def __post_init__(self) -> None:
        if len(self.artifact_refs) > 8:
            raise ValueError("message artifact references exceed the delivery bound")


@dataclass(slots=True)
class ConversationBranch:
    """Immutable owner-scoped branch descriptor.

    ``forked_from_message_id`` is the last source message included in the
    branch's ancestor path.  Local messages are identified by ``branch_id``;
    no content is copied when a branch is created.
    """

    conversation_id: UUID
    parent_branch_id: UUID | None = None
    forked_from_message_id: UUID | None = None
    head_message_id: UUID | None = None
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=now)
    origin: ConversationBranchOrigin = ConversationBranchOrigin.ROOT


@dataclass(frozen=True, slots=True)
class PendingTitle:
    """The first completed exchange eligible for title inference.

    This value object deliberately contains only the bounded inference input
    and the pinned model identifier.  It is never passed to telemetry.
    """

    conversation_id: UUID
    run_id: UUID
    model_id: str
    user_content: str
    assistant_content: str


@dataclass(slots=True)
class Conversation:
    principal_issuer: str
    principal_subject: str
    title: str
    agent_profile_id: UUID
    agent_revision_id: UUID
    model_id: str
    persona_override_revision_id: UUID | None = None
    version: int = 1
    id: UUID = field(default_factory=uuid4)
    created_at: datetime = field(default_factory=now)
    updated_at: datetime = field(default_factory=now)
    title_state: TitleState = TitleState.PENDING
    archived_at: datetime | None = None
    pinned_at: datetime | None = None
    messages: list[Message] = field(default_factory=list[Message])
    runs: list[Run] = field(default_factory=list[Run])
    assignments: list[AgentAssignment] = field(default_factory=list[AgentAssignment])
    persona_assignments: list[PersonaAssignment] = field(default_factory=list[PersonaAssignment])
    client_time_zone: str | None = None
    branches: list[ConversationBranch] = field(default_factory=list[ConversationBranch])
    active_branch_id: UUID | None = None

    @property
    def current_run(self) -> Run | None:
        for run in reversed(self.runs):
            if run.status in {
                RunStatus.QUEUED,
                RunStatus.RUNNING,
                RunStatus.CANCEL_REQUESTED,
            }:
                return run
        return None


@dataclass(frozen=True, slots=True)
class SeededAgent:
    profile_id: UUID
    revision_id: UUID
    policy_revision_id: UUID
    system_prompt: str
