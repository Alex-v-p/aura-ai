# ruff: noqa: E501

"""Shared state, live publishing and bounded telemetry for the evaluation service."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from time import monotonic
from typing import Any

from aura_observatory.evaluation_api_validation import (
    _ADMISSION_ERROR_CODES,
    _ADMISSION_OPERATION_NAMES,
)
from aura_observatory.evaluation_definitions import EvaluationDefinitionService
from aura_observatory.evaluation_experiments import EvaluationExperimentService
from aura_observatory.evaluation_live import EvaluationLiveEventPort, EvaluationLiveEventStore
from aura_observatory.evaluation_query import EvaluationQueryError, EvaluationQueryService
from aura_observatory.ports import (
    EvaluationArtifactMetadataPort,
    EvaluationArtifactStoragePort,
    EvaluationDefinitionCommandPort,
    LocalJudgeDefinitionPort,
)


class EvaluationServiceCore:
    """Service state plus telemetry recorders shared by every command group."""

    def __init__(
        self,
        *,
        query: EvaluationQueryService | None = None,
        definition_service: EvaluationDefinitionService | None = None,
        artifact_storage: EvaluationArtifactStoragePort | None = None,
        artifact_metadata: EvaluationArtifactMetadataPort | None = None,
        definition_commands: EvaluationDefinitionCommandPort | None = None,
        judge_definitions: LocalJudgeDefinitionPort | None = None,
        orchestration: Any | None = None,
        calibration_service: Any | None = None,
        deletion_service: Any | None = None,
        live: EvaluationLiveEventPort | None = None,
        metrics: Any | None = None,
        experiment_service: EvaluationExperimentService | None = None,
    ) -> None:
        self.query = query or EvaluationQueryService()
        self.definition_service = definition_service
        self.artifact_storage = artifact_storage
        self.artifact_metadata = artifact_metadata
        self.definition_commands = definition_commands
        self.judge_definitions = judge_definitions
        self._command_replays: dict[str, tuple[str, dict[str, object]]] = {}
        self.orchestration = orchestration
        self.calibration_service = calibration_service
        self.deletion_service = deletion_service
        self.metrics = metrics
        self.experiment_service = experiment_service or EvaluationExperimentService()
        if live is None and self.query.backend is not None:
            raise EvaluationQueryError("durable evaluation live-event port is required")
        self.live: EvaluationLiveEventPort = live or EvaluationLiveEventStore()

    async def _publish(
        self,
        resource_type: str,
        resource_id: object,
        change: str,
        state: object,
        resource_version: str | None = None,
    ) -> None:
        started = monotonic()
        try:
            await self.live.publish(
                resource_type,
                str(resource_id),
                change,
                str(state),
                resource_version,
            )
        except Exception:
            self._record_span(
                operation="live_publish",
                started=started,
                outcome="failure",
                dependency="evaluation_live",
                error_code="metadata_storage_failure",
                component_id="aura.observatory.live_updates",
            )
            self._record_metric(
                "observatory_evaluation_live_event_count",
                labels={"operation": "publish", "outcome": "failure"},
            )
            # Evaluation state remains authoritative even when notifications
            # are temporarily unavailable; the next REST snapshot reconciles.
            return
        self._record_span(
            operation="live_publish",
            started=started,
            outcome="success",
            dependency="evaluation_live",
            component_id="aura.observatory.live_updates",
        )
        self._record_metric(
            "observatory_evaluation_live_event_count",
            labels={"operation": "publish", "outcome": "success"},
        )

    def _record_metric(
        self, name: str, *, value: float = 1.0, labels: Mapping[str, str] | None = None
    ) -> None:
        """Keep observability bounded and independent from request outcomes."""

        recorder = getattr(self.metrics, "record", None)
        if not callable(recorder):
            return
        try:
            recorder(name, value, labels or {})
        except Exception:
            # A telemetry sink must never change the API's authorization or
            # provider-failure behavior.
            return

    def _record_span(
        self,
        *,
        operation: str,
        started: float,
        outcome: str,
        dependency: str | None = None,
        error_code: str | None = None,
        component_id: str = "aura.observatory.evaluation_api",
    ) -> None:
        recorder = getattr(self.metrics, "record_component_span", None)
        if not callable(recorder):
            return
        try:
            recorder(
                component_id=component_id,
                component_version="1.0.0",
                deployment_id="observatory-api",
                operation=operation,
                duration_ms=(monotonic() - started) * 1000.0,
                outcome=outcome,
                dependency=dependency,
                error_code=error_code,
            )
        except Exception:
            return

    def _record_admission_span(
        self,
        *,
        operation: str,
        started: float,
        outcome: str,
        dependency: str,
        error_code: str | None = None,
    ) -> None:
        if operation not in _ADMISSION_OPERATION_NAMES:
            return
        bounded_error = error_code if error_code in _ADMISSION_ERROR_CODES else "rejected"
        self._record_span(
            operation=operation,
            started=started,
            outcome=outcome,
            dependency=dependency,
            error_code=bounded_error,
            component_id="aura.observatory.evaluation_api",
        )

    def record_api_metric(self, outcome: str, *, operation: str = "read") -> None:
        self._record_metric(
            "observatory_evaluation_api_operation_count",
            labels={"operation": operation, "outcome": outcome},
        )

    def record_definition_command_ledger(
        self,
        started: float,
        outcome: str,
        *,
        phase: str = "definition_completion",
        error_code: str | None = None,
    ) -> None:
        """Record one bounded durable definition-command ledger operation."""

        labels: dict[str, str] = {
            "operation": "evaluation_definition_state",
            "phase": phase,
            "outcome": outcome,
        }
        if error_code is not None:
            labels["failure_code"] = error_code
        self._record_metric(
            "observatory_evaluation_dependency_outcome_count",
            labels=labels,
        )
        self._record_span(
            operation=phase,
            started=started,
            outcome=outcome,
            dependency="postgresql",
            error_code=error_code,
            component_id="aura.observatory.evaluation_definitions",
        )

    def record_binding_validation(
        self,
        outcome: str,
        *,
        started: float | None = None,
        error_code: str | None = None,
    ) -> None:
        """Record one closed job-binding validation outcome."""

        labels: dict[str, str] = {"resource_type": "job", "outcome": outcome}
        if error_code is not None:
            labels["failure_code"] = error_code
        self._record_metric(
            "observatory_evaluation_definition_validation_count", labels=labels
        )
        span_outcome = {
            "accepted": "success",
            "invalid": "failure",
            "not_found": "failure",
            "unavailable": "unavailable",
        }.get(outcome, "failure")
        self._record_span(
            operation="definition_binding_validation",
            started=monotonic() if started is None else started,
            outcome=span_outcome,
            dependency="postgresql",
            error_code=error_code,
            component_id="aura.observatory.evaluation_definitions",
        )

    def record_live_metric(self, operation: str, outcome: str) -> None:
        self._record_metric(
            "observatory_evaluation_live_event_count",
            labels={"operation": operation, "outcome": outcome},
        )

    def record_live_span(
        self,
        operation: str,
        started: float,
        outcome: str,
        *,
        error_code: str | None = None,
    ) -> None:
        self._record_span(
            operation=operation,
            started=started,
            outcome=outcome,
            dependency="evaluation_live",
            error_code=error_code,
            component_id="aura.observatory.live_updates",
        )

    def record_live_replay_metric(self, occurred_at: str) -> None:
        self.record_live_metric("replay", "success")
        try:
            occurred = datetime.fromisoformat(occurred_at.replace("Z", "+00:00"))
            if occurred.tzinfo is None:
                return
            lag = max(0.0, (datetime.now(UTC) - occurred.astimezone(UTC)).total_seconds())
        except (TypeError, ValueError):
            return
        self._record_metric("observatory_evaluation_live_replay_lag_seconds", value=lag)
