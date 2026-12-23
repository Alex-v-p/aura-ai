"""Bounded component-span vocabulary for Observatory metrics.

The finite component, operation, dependency, outcome and error-class sets that
:class:`aura_observatory.metrics.ObservatoryMetrics` accepts for metadata-only
component spans.  They are re-exported from :mod:`aura_observatory.metrics`.
"""

from __future__ import annotations

COMPONENT_SPAN_COMPONENTS = frozenset(
    {
        "aura.observatory.evaluation_api",
        "aura.observatory.evaluation_experiments",
        "aura.observatory.evaluation_baselines",
        "aura.observatory.evaluation_regressions",
        "aura.observatory.evaluation_artifact_storage",
        "aura.observatory.evaluation_deletion",
        "aura.observatory.live_updates",
        "aura.observatory.evaluation_orchestration",
        "aura.observatory.evaluation_scheduler",
        "aura.observatory.evaluation_definitions",
        "aura.observatory.deterministic_evaluators",
        "aura.observatory.local_judges",
        "aura.observatory.calibration",
        "aura.observatory.dashboards",
        "aura.observatory.saved_queries",
        "aura.observatory.alerting",
        "aura.observatory.incidents",
        "aura.observatory.annotations",
        "aura.observatory.telemetry_ingestion",
        "aura.observatory.telemetry_storage",
        "aura.observatory.run_evidence_ingestion",
        "aura.observatory.run_evidence_storage",
        "aura.observatory.run_inspection_query",
        # Query API storage spans are bounded metadata-only diagnostics for
        # ClickHouse reads; they never carry query text or caller attributes.
        "aura.observatory.query_api",
    }
)
# The legacy duration metric is an evaluation-specific compatibility surface.
# Keep it for evaluation workers while ensuring operational spans cannot be
# rejected by its narrower label vocabulary or accidentally appear as judge
# measurements.
EVALUATION_SPAN_COMPONENTS = frozenset(
    component
    for component in COMPONENT_SPAN_COMPONENTS
    if component.startswith("aura.observatory.evaluation")
    or component
    in {
        "aura.observatory.local_judges",
        "aura.observatory.deterministic_evaluators",
        "aura.observatory.calibration",
    }
)
COMPONENT_SPAN_OPERATIONS = frozenset(
    {
        "dispatch",
        "publish",
        "result_apply",
        "recover",
        "schedule_materialize",
        "heartbeat",
        "admit",
        "evaluate",
        "judge",
        "label",
        "calibrate",
        "qualify",
        "review",
        "revoke",
        "read",
        "write",
        "validate",
        "verify_model",
        "read_artifacts",
        "generate",
        "write_score",
        "definition_get",
        "definition_read",
        "execution_get",
        "execution_claim",
        "execution_complete",
        "execution_fail",
        "query",
        "workflow_monitoring",
        "collection",
        "history",
        "live_publish",
        "live_page",
        "live_replay",
        "live",
        "live_poll",
        "live_wait",
        "live_heartbeat",
        "live_disconnect",
        "artifact",
        "deletion",
        "cli",
        "definition_claim",
        "definition_takeover",
        "definition_renewal",
        "definition_replay",
        "definition_completion",
        "definition_binding_validation",
        "evidence_read",
        "evidence_reference_read",
        "fact_projection_write",
        "capture_authorization_admission",
        "artifact_admission",
        "local_judge_admission",
        "run_evidence.ingest_validate",
        "run_evidence.ingest_deduplicate",
        "run_evidence.manifest_write",
        "run_evidence.object_write",
        "run_evidence.object_delete",
        "run_evidence.deletion_finalize",
        "run_inspection.metadata_query",
        "run_inspection.manifest_query",
        "run_inspection.merge",
        "run_evidence.object_stream",
    }
)
COMPONENT_SPAN_DEPENDENCIES = frozenset(
    {
        "postgresql",
        "clickhouse",
        "evaluation_definition_state",
        "evaluation_nats",
        "ollama",
        "garage",
        "session_store",
        "oidc_provider",
        "evaluation_live",
    }
)
COMPONENT_SPAN_OUTCOMES = frozenset(
    {
        "success", "complete", "partial", "stale", "incompatible", "no_data",
        "failure", "duplicate", "timeout", "unavailable", "rejected",
    }
)
COMPONENT_SPAN_ERRORS = frozenset(
    {
        # ADR-0017 run-evidence error classes.
        "queue_pressure",
        "serialization_rejected",
        "ingest_rejected",
        "manifest_store_unavailable",
        "object_store_unavailable",
        "digest_mismatch",
        "deletion_failed",
        "database_failure",
        "storage_failure",
        "transport_unavailable",
        "timeout",
        "validation",
        "provider_failure",
        "provider_timeout",
        "provider_unavailable",
        "database_timeout",
        "database_unavailable",
        "malformed_evidence",
        "provider_redirect",
        "provider_resource_limit",
        "model_not_found",
        "model_digest_drift",
        "provider_malformed",
        "provider_oversized",
        "artifact_unauthorized",
        "artifact_revoked",
        "artifact_integrity",
        "artifact_storage_failure",
        "metadata_storage_failure",
        "definition_storage_failure",
        "execution_storage_failure",
        "qualification_denied",
        "authorization_required",
        "authorization_mismatch",
        "unsupported_media",
        "artifact_limit",
        "artifact_limit_exceeded",
        "artifact_state_conflict",
        "artifact_deleting",
        "integrity_mismatch",
        "integrity_invalid",
        "malformed_stream",
        "storage_authentication",
        "storage_integrity",
        "storage_timeout",
        "conflict",
        "duplicate",
        "insufficient",
        "rejected",
        "not_found",
        "incompatible",
        "lease_lost",
        "idempotency_conflict",
        "dependency_unavailable",
        "evidence_rejected",
        "duplicate_collision",
        "object_delete_failed",
        "unknown_capture_gap",
    }
)

__all__ = [
    "COMPONENT_SPAN_COMPONENTS",
    "COMPONENT_SPAN_DEPENDENCIES",
    "COMPONENT_SPAN_ERRORS",
    "COMPONENT_SPAN_OPERATIONS",
    "COMPONENT_SPAN_OUTCOMES",
    "EVALUATION_SPAN_COMPONENTS",
]
