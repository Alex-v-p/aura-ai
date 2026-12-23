"""Run-owned SQLAlchemy mappings."""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from aura_core.platform.database.base import Base


class RunRow(Base):
    __tablename__ = "runs"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    user_message_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    assistant_message_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    agent_revision_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    model_policy_revision_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    persona_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    prompt_bundle_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    prompt_hash: Mapped[str | None] = mapped_column(String(64))
    memory_policy_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    memory_embedding_generation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    memory_recall_metadata: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    tool_policy_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    tool_call_limit: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    tool_calls_used: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    tool_timeout_ms: Mapped[int] = mapped_column(
        Integer, nullable=False, default=30_000, server_default="30000"
    )
    tool_retry_limit: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    client_time_zone: Mapped[str | None] = mapped_column(String(128))
    approval_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    pending_tool_call_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    tool_lifecycle_status: Mapped[str | None] = mapped_column(String(32))
    citations: Mapped[list[dict[str, object]] | None] = mapped_column(JSONB)
    web_citations: Mapped[list[dict[str, object]] | None] = mapped_column(JSONB)
    research_origin: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    research_activity: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    artifact_refs: Mapped[list[dict[str, object]] | None] = mapped_column(JSONB)
    document_search_used: Mapped[bool] = mapped_column(
        default=False, nullable=False, server_default=text("false")
    )
    provider: Mapped[str] = mapped_column(String(64), nullable=False)
    model_id: Mapped[str] = mapped_column(String(255), nullable=False)
    retry_of_run_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    error: Mapped[dict[str, object] | None] = mapped_column(JSONB)
    attempt_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    attempt_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    lease_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    branch_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    regenerated_from_run_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), index=True
    )
    attachments: Mapped[list[dict[str, object]] | None] = mapped_column(JSONB)
    workflow_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    workflow_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    workflow_instance_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    workflow_step_ordinal: Mapped[int | None] = mapped_column(Integer)
    workflow_step_execution_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    __table_args__ = (
        CheckConstraint(
            "((conversation_id IS NOT NULL AND user_message_id IS NOT NULL "
            "AND workflow_id IS NULL AND workflow_revision_id IS NULL "
            "AND workflow_instance_id IS NULL AND workflow_step_ordinal IS NULL "
            "AND workflow_step_execution_id IS NULL) OR "
            "(conversation_id IS NULL AND user_message_id IS NULL "
            "AND workflow_id IS NOT NULL AND workflow_revision_id IS NOT NULL "
            "AND workflow_instance_id IS NOT NULL "
            "AND workflow_step_ordinal BETWEEN 1 AND 8 "
            "AND workflow_step_execution_id IS NOT NULL))",
            name="ck_runs_closed_lineage",
        ),
    )


class RunEventRow(Base):
    __tablename__ = "run_events"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("runs.id"), nullable=False, index=True)
    conversation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    sequence: Mapped[int] = mapped_column(Integer, nullable=False)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False)
    payload: Mapped[dict[str, object]] = mapped_column(JSONB, nullable=False)
    occurred_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    workflow_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    workflow_revision_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    workflow_instance_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    workflow_step_ordinal: Mapped[int | None] = mapped_column(Integer)
    workflow_step_execution_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    __table_args__ = (
        UniqueConstraint("run_id", "sequence", name="uq_run_event_sequence"),
        CheckConstraint(
            "((conversation_id IS NOT NULL AND workflow_id IS NULL "
            "AND workflow_revision_id IS NULL AND workflow_instance_id IS NULL "
            "AND workflow_step_ordinal IS NULL "
            "AND workflow_step_execution_id IS NULL) OR "
            "(conversation_id IS NULL AND workflow_id IS NOT NULL "
            "AND workflow_revision_id IS NOT NULL AND workflow_instance_id IS NOT NULL "
            "AND workflow_step_ordinal BETWEEN 1 AND 8 "
            "AND workflow_step_execution_id IS NOT NULL))",
            name="ck_run_events_closed_lineage",
        ),
    )
