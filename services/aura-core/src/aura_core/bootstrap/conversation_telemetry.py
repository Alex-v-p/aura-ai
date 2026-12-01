"""Metadata-only telemetry recorders for the conversation unit of work.

Split out of ``conversation_uow`` so the store keeps its transaction and
sequencing logic while these recorders keep span and counter emission. They
never alter a store result: failures are swallowed and logged.
"""

import logging
from time import perf_counter
from uuid import UUID

from aura_core.domains.interaction.conversations.public import (
    ActiveRunConflict,
    ArchivedConversationConflict,
    ConversationNotFound,
    IdempotencyConflict,
    PersonaAssignmentReason,
    PersonaAssignmentSource,
    VersionConflict,
)
from aura_core.domains.interaction.personas.public import PersonaRevisionQueryPort
from aura_core.platform.logging import best_effort, log_swallowed
from aura_core.platform.telemetry import new_span_id
from aura_core.runtime.prompting.public import PromptMetricsPort

# Swallowed telemetry failures keep reporting under the store's logger name.
LOGGER = logging.getLogger("aura_core.bootstrap.conversation_uow")


class ConversationTelemetryRecorder:
    """Mixin for ``SqlConversationStore``: records persistence and configuration telemetry."""

    prompt_metrics: PromptMetricsPort | None
    persona_query: PersonaRevisionQueryPort | None

    def _agent_default_persona_id(self, agent_revision_id: UUID) -> UUID:
        raise NotImplementedError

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
