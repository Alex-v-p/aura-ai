"""Closed research telemetry vocabulary: components, values and per-metric tuples.

Pure data plus one tuple predicate, used by ``aura_core.platform.telemetry`` to
validate research metric and span attributes. Moved out of ``telemetry.py``
with its behaviour unchanged (size ratchet). ``telemetry.py`` imports every name under its
previous private ``_``-prefixed alias, so existing callers keep working.
"""

from __future__ import annotations

from collections.abc import Mapping

RESEARCH_TELEMETRY_COMPONENTS = frozenset(
    {
        "aura.interaction.research_completion_delivery@1",
        "aura.research.search@1",
        "aura.research.static_fetch@1",
        "aura.research.browser_fetch@1",
        "aura.research.extraction@1",
        "aura.research.coordinator@1",
        "aura.research.cancellation@1",
        "aura.research.planner@1",
        "aura.research.evidence_validation@1",
        "aura.research.citation_validation@1",
        "aura.research.synthesis@1",
        "aura.research.deletion@1",
    }
)
RESEARCH_PROVIDER_VALUES = frozenset(
    {
        "searxng",
        "static_fetcher",
        "browser_fetcher",
        "ollama",
        "postgresql",
        "garage",
        "nats",
        "none",
    }
)
RESEARCH_OPERATION_VALUES = frozenset(
    {
        "research_completion.deliver",
        "research.coordinate",
        "research.cancel_command",
        "research.plan",
        "research.search",
        "research.fetch_static",
        "research.fetch_browser",
        "research.extract",
        "research.evidence_validate",
        "research.citation_validate",
        "research.synthesize",
        "research.delete",
        "research.queue_claim",
        "research.cancel_settlement",
        "research.budget_settle",
        "research.browser_fallback",
    }
)
RESEARCH_OUTCOME_VALUES = frozenset(
    {"success", "rejected", "partial", "canceled", "timeout", "failed", "unknown", "skipped"}
)
RESEARCH_STATUS_VALUES = frozenset(
    {
        "queued",
        "planning",
        "searching",
        "fetching",
        "validating_evidence",
        "synthesizing",
        "persisting",
        "draining",
        "terminal",
        "completed",
        "partial",
        "budget_exhausted",
        "failed",
        "canceled",
        "interrupted",
        "running",
        "active",
        "deletion_pending",
        "deletion_failed",
        "cleanup_unknown",
        "deleted",
        "skipped",
    }
)
RESEARCH_NON_DELETION_STATUSES = RESEARCH_STATUS_VALUES - frozenset(
    {"deletion_pending", "deletion_failed", "cleanup_unknown", "deleted"}
) | frozenset({"running"})
RESEARCH_COMPONENT_STATUSES: dict[str, frozenset[str]] = {
    component: RESEARCH_NON_DELETION_STATUSES
    for component in (
        "aura.interaction.research_completion_delivery@1",
        "aura.research.coordinator@1",
        "aura.research.cancellation@1",
        "aura.research.planner@1",
        "aura.research.evidence_validation@1",
        "aura.research.citation_validation@1",
        "aura.research.synthesis@1",
        "aura.research.search@1",
        "aura.research.static_fetch@1",
        "aura.research.browser_fetch@1",
        "aura.research.extraction@1",
    )
}
RESEARCH_COMPONENT_STATUSES["aura.research.deletion@1"] = RESEARCH_STATUS_VALUES
RESEARCH_METRIC_STATUS_VALUES: dict[str, frozenset[str]] = {
    "research_plan_outcome_count": frozenset({"planning"}),
    "research_plan_latency_ms": frozenset({"planning"}),
    "research_search_outcome_count": frozenset({"searching"}),
    "research_search_latency_ms": frozenset({"searching"}),
    "research_search_candidate_count": frozenset({"searching"}),
    "research_static_fetch_outcome_count": frozenset({"fetching"}),
    "research_static_fetch_latency_ms": frozenset({"fetching"}),
    "research_static_fetch_limit_rejection_count": frozenset({"fetching"}),
    "research_browser_fetch_outcome_count": frozenset({"fetching"}),
    "research_browser_fetch_latency_ms": frozenset({"fetching"}),
    "research_browser_fetch_limit_rejection_count": frozenset({"fetching"}),
    "research_extraction_outcome_count": frozenset({"validating_evidence"}),
    "research_extraction_latency_ms": frozenset({"validating_evidence"}),
    "research_extraction_rejected_count": frozenset({"validating_evidence"}),
}
RESEARCH_DELETION_TUPLES: frozenset[tuple[str | None, str, str | None]] = frozenset(
    {
        (None, "success", None),
        (None, "partial", "cleanup_unknown"),
        (None, "failed", "deletion_failed"),
        (None, "failed", "storage_unavailable"),
        # Manifest round-trips may omit the optional error dimension; runtime
        # failure emissions always use the explicit deletion_failed tuple.
        (None, "failed", None),
        (None, "rejected", "authorization_denied"),
        (None, "rejected", "conflict"),
        (None, "timeout", "timeout"),
        (None, "unknown", "cleanup_unknown"),
        ("active", "failed", "deletion_failed"),
        ("deletion_pending", "partial", "cleanup_unknown"),
        ("deletion_failed", "failed", "deletion_failed"),
        ("cleanup_unknown", "unknown", "cleanup_unknown"),
        ("deleted", "success", None),
    }
)


def research_metric_tuple_allowed(
    component: str,
    metric: str,
    attributes: Mapping[str, str],
    *,
    is_span: bool = False,
) -> bool:
    """Enforce closed status/outcome/error tuples for research metrics."""
    status = attributes.get("status")
    outcome = attributes.get("outcome")
    error_class = attributes.get("error_class")
    allowed_statuses = RESEARCH_METRIC_STATUS_VALUES.get(metric)
    if status is not None and allowed_statuses is not None and status not in allowed_statuses:
        return False
    if (
        component == "aura.interaction.research_completion_delivery@1"
        and outcome in {"success", "skipped"}
        and error_class is not None
    ):
        return False
    if component == "aura.research.deletion@1":
        if not is_span and status is None and error_class is None:
            return outcome in RESEARCH_COMPONENT_OUTCOMES[component]
        return (status, outcome, error_class) in RESEARCH_DELETION_TUPLES or (
            is_span and status is None and (None, outcome, error_class) in RESEARCH_DELETION_TUPLES
        )
    if (
        component
        in {
            "aura.research.search@1",
            "aura.research.static_fetch@1",
            "aura.research.browser_fetch@1",
            "aura.research.extraction@1",
        }
        and error_class == "resource_exhausted"
    ):
        return outcome in {"failed", "rejected"}
    return True


RESEARCH_COMPONENT_DEPENDENCIES: dict[str, frozenset[str]] = {
    "aura.interaction.research_completion_delivery@1": frozenset(
        {"conversation_public_api", "notification_public_api", "core_postgresql"}
    ),
    "aura.research.coordinator@1": frozenset({"core_postgresql", "none"}),
    "aura.research.cancellation@1": frozenset({"core_postgresql"}),
    "aura.research.planner@1": frozenset({"model_gateway"}),
    "aura.research.evidence_validation@1": frozenset({"content_policy"}),
    "aura.research.citation_validation@1": frozenset({"citation_validator"}),
    "aura.research.synthesis@1": frozenset({"model_gateway"}),
    "aura.research.deletion@1": frozenset({"core_postgresql"}),
    "aura.research.search@1": frozenset({"searxng_port"}),
    "aura.research.static_fetch@1": frozenset({"static_fetcher_port"}),
    "aura.research.browser_fetch@1": frozenset({"browser_fetcher_port"}),
    "aura.research.extraction@1": frozenset({"content_policy"}),
}
RESEARCH_ERROR_VALUES = frozenset(
    {
        "authorization_denied",
        "budget_exhausted",
        "cancel_dispatch_failed",
        "citation_invalid",
        "cleanup_unknown",
        "conflict",
        "deletion_failed",
        "destination_blocked",
        "delivery_failed",
        "redirect_blocked",
        "prompt_injection_detected",
        "provider_disabled",
        "provider_unavailable",
        "queue_unavailable",
        "resource_exhausted",
        "settlement_unknown",
        "size_exceeded",
        "storage_unavailable",
        "timeout",
        "type_rejected",
        "validation_failed",
    }
)
RESEARCH_COMPONENT_OUTCOMES: dict[str, frozenset[str]] = {
    "aura.interaction.research_completion_delivery@1": frozenset(
        {"success", "partial", "failed", "unknown", "skipped"}
    ),
    "aura.research.coordinator@1": frozenset(
        {"success", "rejected", "partial", "canceled", "timeout", "failed", "unknown"}
    ),
    "aura.research.cancellation@1": frozenset(
        {"success", "rejected", "timeout", "failed", "unknown"}
    ),
    "aura.research.planner@1": frozenset({"success", "rejected", "timeout", "failed", "unknown"}),
    "aura.research.evidence_validation@1": frozenset(
        {"success", "rejected", "timeout", "failed", "unknown"}
    ),
    "aura.research.citation_validation@1": frozenset(
        {"success", "rejected", "timeout", "failed", "unknown"}
    ),
    "aura.research.synthesis@1": frozenset(
        {"success", "partial", "rejected", "timeout", "failed", "unknown"}
    ),
    "aura.research.deletion@1": frozenset(
        {"success", "rejected", "partial", "timeout", "failed", "unknown"}
    ),
}
RESEARCH_COMPONENT_ERRORS: dict[str, frozenset[str]] = {
    "aura.interaction.research_completion_delivery@1": frozenset(
        {
            "authorization_denied",
            "conflict",
            "delivery_failed",
            "queue_unavailable",
            "settlement_unknown",
            "storage_unavailable",
            "validation_failed",
        }
    ),
    "aura.research.coordinator@1": frozenset(
        {
            "validation_failed",
            "authorization_denied",
            "conflict",
            "budget_exhausted",
            "provider_disabled",
            "provider_unavailable",
            "queue_unavailable",
            "settlement_unknown",
            "timeout",
        }
    ),
    "aura.research.cancellation@1": frozenset(
        {
            "authorization_denied",
            "conflict",
            "cancel_dispatch_failed",
            "provider_unavailable",
            "timeout",
            "settlement_unknown",
        }
    ),
    "aura.research.planner@1": frozenset(
        {
            "validation_failed",
            "budget_exhausted",
            "prompt_injection_detected",
            "provider_unavailable",
            "timeout",
        }
    ),
    "aura.research.evidence_validation@1": frozenset(
        {
            "validation_failed",
            "destination_blocked",
            "redirect_blocked",
            "type_rejected",
            "size_exceeded",
            "prompt_injection_detected",
            "timeout",
        }
    ),
    "aura.research.citation_validation@1": frozenset(
        {"validation_failed", "citation_invalid", "conflict", "timeout"}
    ),
    "aura.research.synthesis@1": frozenset(
        {
            "validation_failed",
            "citation_invalid",
            "budget_exhausted",
            "provider_unavailable",
            "timeout",
        }
    ),
    "aura.research.deletion@1": frozenset(
        {
            "authorization_denied",
            "conflict",
            "deletion_failed",
            "cleanup_unknown",
            "storage_unavailable",
            "timeout",
        }
    ),
}
for _provider_component in (
    "aura.research.search@1",
    "aura.research.static_fetch@1",
    "aura.research.browser_fetch@1",
    "aura.research.extraction@1",
):
    RESEARCH_COMPONENT_OUTCOMES[_provider_component] = frozenset(
        {"success", "rejected", "partial", "canceled", "timeout", "failed", "unknown"}
    )
    RESEARCH_COMPONENT_ERRORS[_provider_component] = frozenset(
        {
            "validation_failed",
            "provider_disabled",
            "provider_unavailable",
            "destination_blocked",
            "redirect_blocked",
            "type_rejected",
            "size_exceeded",
            "resource_exhausted",
            "timeout",
        }
    )
RESEARCH_METRIC_OPERATIONS: dict[str, frozenset[str]] = {
    "research_completion_outcome_count": frozenset({"research_completion.deliver"}),
    "research_completion_latency_ms": frozenset({"research_completion.deliver"}),
    "research_coordinate_outcome_count": frozenset({"research.coordinate"}),
    "research_coordinate_latency_ms": frozenset({"research.coordinate"}),
    "research_checkpoint_count": frozenset(
        {
            "research.coordinate",
            "research.plan",
            "research.evidence_validate",
            "research.citation_validate",
            "research.synthesize",
            "research.cancel_command",
            "research.delete",
        }
    ),
    "research_queue_lag_ms": frozenset({"research.queue_claim"}),
    "research_budget_wall_time_consumed_ms": frozenset({"research.budget_settle"}),
    "research_budget_sources_consumed_count": frozenset({"research.budget_settle"}),
    "research_budget_searches_consumed_count": frozenset({"research.budget_settle"}),
    "research_budget_browser_pages_consumed_count": frozenset({"research.budget_settle"}),
    "research_budget_model_calls_consumed_count": frozenset({"research.budget_settle"}),
    "research_budget_exhaustion_count": frozenset({"research.budget_settle"}),
    "research_static_fetch_settled_count": frozenset({"research.fetch_static"}),
    "research_static_fetch_outcome_count": frozenset({"research.fetch_static"}),
    "research_static_to_browser_fallback_count": frozenset({"research.browser_fallback"}),
    "research_static_to_browser_fallback_ratio": frozenset({"research.browser_fallback"}),
    "research_cancel_command_outcome_count": frozenset({"research.cancel_command"}),
    "research_cancel_command_latency_ms": frozenset({"research.cancel_command"}),
    "research_cancel_settlement_lag_ms": frozenset({"research.cancel_settlement"}),
    "research_plan_outcome_count": frozenset({"research.plan"}),
    "research_plan_latency_ms": frozenset({"research.plan"}),
    "research_evidence_validation_outcome_count": frozenset({"research.evidence_validate"}),
    "research_evidence_validation_latency_ms": frozenset({"research.evidence_validate"}),
    "research_evidence_rejected_count": frozenset({"research.evidence_validate"}),
    "research_citation_validation_outcome_count": frozenset({"research.citation_validate"}),
    "research_citation_validation_latency_ms": frozenset({"research.citation_validate"}),
    "research_citation_rejected_count": frozenset({"research.citation_validate"}),
    "research_unsupported_claim_count": frozenset(
        {"research.citation_validate", "research.synthesize"}
    ),
    "research_synthesis_outcome_count": frozenset({"research.synthesize"}),
    "research_synthesis_latency_ms": frozenset({"research.synthesize"}),
    "research_deletion_outcome_count": frozenset({"research.delete"}),
    "research_deletion_latency_ms": frozenset({"research.delete"}),
}
RESEARCH_METRIC_DEPENDENCIES: dict[str, frozenset[str | None]] = {
    metric: frozenset({"core_postgresql"})
    for metric in (
        "research_coordinate_outcome_count",
        "research_coordinate_latency_ms",
        "research_checkpoint_count",
        "research_queue_lag_ms",
        "research_cancel_command_outcome_count",
        "research_cancel_command_latency_ms",
        "research_cancel_settlement_lag_ms",
        "research_deletion_outcome_count",
        "research_deletion_latency_ms",
    )
}
RESEARCH_METRIC_DEPENDENCIES.update(
    {
        "research_completion_outcome_count": frozenset(
            {"conversation_public_api", "notification_public_api", "core_postgresql"}
        ),
        "research_completion_latency_ms": frozenset(
            {"conversation_public_api", "notification_public_api", "core_postgresql"}
        ),
    }
)
RESEARCH_METRIC_DEPENDENCIES.update(
    {
        metric: frozenset({"model_gateway"})
        for metric in (
            "research_plan_outcome_count",
            "research_plan_latency_ms",
            "research_synthesis_outcome_count",
            "research_synthesis_latency_ms",
        )
    }
)
RESEARCH_METRIC_DEPENDENCIES.update(
    {
        metric: frozenset({"content_policy"})
        for metric in (
            "research_evidence_validation_outcome_count",
            "research_evidence_validation_latency_ms",
            "research_evidence_rejected_count",
        )
    }
)
RESEARCH_METRIC_DEPENDENCIES.update(
    {
        metric: frozenset({"citation_validator"})
        for metric in (
            "research_citation_validation_outcome_count",
            "research_citation_validation_latency_ms",
            "research_citation_rejected_count",
        )
    }
)
for _metric in (
    "research_budget_wall_time_consumed_ms",
    "research_budget_sources_consumed_count",
    "research_budget_searches_consumed_count",
    "research_budget_browser_pages_consumed_count",
    "research_budget_model_calls_consumed_count",
    "research_budget_exhaustion_count",
    "research_static_fetch_settled_count",
    "research_static_to_browser_fallback_count",
    "research_static_to_browser_fallback_ratio",
):
    RESEARCH_METRIC_DEPENDENCIES[_metric] = frozenset({None})
RESEARCH_METRIC_DEPENDENCIES["research_static_fetch_outcome_count"] = frozenset(
    {None, "static_fetcher_port"}
)
RESEARCH_METRIC_DEPENDENCIES["research_unsupported_claim_count"] = frozenset(
    {"citation_validator", "model_gateway"}
)
RESEARCH_METRIC_DEPENDENCIES["research_static_fetch_settled_count"] = frozenset(
    {None, "static_fetcher_port"}
)
RESEARCH_METRIC_DIMENSIONS: dict[str, frozenset[str]] = {
    metric: frozenset({"operation", "outcome", "status", "error_class", "dependency"})
    for metric in (
        "research_coordinate_outcome_count",
        "research_coordinate_latency_ms",
        "research_checkpoint_count",
        "research_queue_lag_ms",
        "research_cancel_command_outcome_count",
        "research_cancel_command_latency_ms",
        "research_cancel_settlement_lag_ms",
        "research_plan_outcome_count",
        "research_plan_latency_ms",
        "research_evidence_validation_outcome_count",
        "research_evidence_validation_latency_ms",
        "research_evidence_rejected_count",
        "research_citation_validation_outcome_count",
        "research_citation_validation_latency_ms",
        "research_citation_rejected_count",
        "research_unsupported_claim_count",
        "research_synthesis_outcome_count",
        "research_synthesis_latency_ms",
        "research_deletion_outcome_count",
        "research_deletion_latency_ms",
    )
}
for _metric in (
    "research_completion_outcome_count",
    "research_completion_latency_ms",
):
    RESEARCH_METRIC_DIMENSIONS[_metric] = frozenset(
        {"operation", "outcome", "status", "error_class", "dependency"}
    )
for _metric in (
    "research_budget_wall_time_consumed_ms",
    "research_budget_sources_consumed_count",
    "research_budget_searches_consumed_count",
    "research_budget_browser_pages_consumed_count",
    "research_budget_model_calls_consumed_count",
    "research_budget_exhaustion_count",
):
    RESEARCH_METRIC_DIMENSIONS[_metric] = frozenset(
        {"operation", "outcome", "status", "error_class"}
    )
for _metric in (
    "research_static_fetch_settled_count",
    "research_static_to_browser_fallback_count",
    "research_static_to_browser_fallback_ratio",
):
    RESEARCH_METRIC_DIMENSIONS[_metric] = frozenset(
        {"operation", "outcome", "status", "provider", "degradation", "error_class"}
    )
