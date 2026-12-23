"""Closed vocabulary, bounds and error catalogue for Observatory insights (ADR-0021)."""

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import timedelta

CAPTURE_POLICY = "metadata_only"
TOKEN_ESTIMATOR = "chars_div_4_ceil"
MODEL_INFERENCE_COMPONENT = "aura.runtime.model_inference"
USAGE_METRICS = ("input_tokens", "output_tokens")
RUN_LIFECYCLE_METRICS = ("run_started", "run_status", "run_duration_ms")
FIRST_REPLY_METRIC = "time_to_first_token_ms"
BACKGROUND_METRICS = ("backlog", "backlog_depth", "memory_reindex_backlog")
FAILED_OUTCOME_VALUES = ("failed", "error", "failure")
LOCAL_PROVIDERS = frozenset({"ollama", "local", "fake"})
SELF_TELEMETRY_PREFIX = "aura.observatory."

USAGE_MAX_WINDOW = timedelta(days=31)
USAGE_DEFAULT_WINDOW = timedelta(days=7)
USAGE_MAX_ROWS = 10_000
FAILURES_MAX_WINDOW = timedelta(days=7)
FAILURES_DEFAULT_WINDOW = timedelta(hours=24)
FAILURES_MAX_LIMIT = 50
INSIGHT_MAX_SOURCE_ROWS = 20_000
RUN_LOG_DEFAULT_LIMIT = 200
RUN_LOG_MAX_LIMIT = 500
RUN_HEADER_MAX_ROWS = 200
PARTS_WINDOW = timedelta(hours=1)
PARTS_MAX = 64
BACKGROUND_WINDOW = timedelta(hours=1)
BACKGROUND_MAX = 64
STALE_AFTER = timedelta(minutes=15)
STUCK_AFTER = timedelta(hours=1)
PART_FAILING_MIN_FAILURES = 3
PART_FAILING_RATIO = 0.25
NEEDS_LOOK_MAX = 3
PRICE_TABLE_MAX_MODELS = 256
PRICE_MAX_PER_MILLION = 1_000_000.0
WORDS_PER_TOKEN = 0.75

_MODEL_RE = re.compile(r"^[a-z0-9][a-z0-9._+-]{0,127}(?::[a-z0-9._+-]{1,64})?$")
_CURRENCY_RE = re.compile(r"^[A-Z]{3}$")
_RUN_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_LABEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$")

# Fixed, human-readable, content-free explanations for the closed Core
# ``errorClass`` vocabulary.  They are the only error text this API returns;
# unknown classes fall back to a generic sentence rather than echoing input.
ERROR_SUMMARIES: Mapping[str, str] = {
    "authorization": "The request was not allowed for this account.",
    "authorization_denied": "The request was not allowed for this account.",
    "budget": "The step ran out of its allowed budget.",
    "budget_exhausted": "The step ran out of its allowed budget.",
    "cancel": "The run was stopped before it finished.",
    "cancellation": "The run was stopped before it finished.",
    "cancel_dispatch_failed": "Aura could not deliver the stop request.",
    "capability": "The chosen model cannot do what this step needed.",
    "citation_invalid": "An answer cited a source that could not be verified.",
    "cleanup_unknown": "Aura could not confirm that cleanup finished.",
    "conflict": "Another change happened at the same time; nothing was overwritten.",
    "cursor_expired": "A page of results expired; reloading fixes this.",
    "database": "Aura could not read or save its data.",
    "database_programming": "Aura hit an internal data error.",
    "deadline": "The step took longer than its time limit.",
    "delete_retryable": "Deleting did not finish; it can be retried.",
    "deletion_failed": "Deleting did not finish.",
    "delivery": "The result could not be delivered.",
    "delivery_failed": "The result could not be delivered.",
    "dependency_unavailable": "A service Aura depends on was not reachable.",
    "destination_blocked": "A web address was blocked by the safety rules.",
    "dimension": "A measurement was rejected as malformed.",
    "disabled": "This feature is turned off.",
    "embedding_unavailable": "The search index service was not reachable.",
    "execution": "The step failed while running.",
    "generation": "The model could not produce an answer.",
    "identity": "Aura could not confirm who made the request.",
    "identity_mismatch": "The request did not match the signed-in account.",
    "idempotency": "A repeated request was ignored to avoid doing it twice.",
    "internal": "An unexpected problem stopped this step.",
    "invalid_cursor": "A page of results was requested incorrectly.",
    "lifecycle": "The item was not in a state that allows this action.",
    "not_found": "Something this step needed no longer exists.",
    "object_storage_failed": "A file could not be stored or read.",
    "parse_failed": "A file or reply could not be read.",
    "persistence": "Aura could not save the result.",
    "policy": "A safety or tool rule stopped this step.",
    "processing_failed": "A file could not be processed.",
    "prompt_injection_detected": "Unsafe instructions were found in a source and ignored.",
    "provider": "The model service returned an error.",
    "provider_auth": "The model service rejected Aura's sign-in.",
    "provider_disabled": "The model service is turned off.",
    "provider_protocol": "The model service sent a reply Aura could not understand.",
    "provider_rate_limit": "The model service asked Aura to slow down.",
    "provider_unavailable": "The model service was not reachable.",
    "purged": "The data was deleted on purpose.",
    "query_embedding": "The search could not prepare the question.",
    "queue": "Background work could not be queued.",
    "queue_pressure": "Too much background work was waiting.",
    "queue_unavailable": "The background work queue was not reachable.",
    "redirect_blocked": "A web redirect was blocked by the safety rules.",
    "resource_exhausted": "Aura ran out of a limited resource.",
    "run_not_found": "The run no longer exists.",
    "scope": "The request reached outside what it is allowed to see.",
    "serialization": "Data could not be packaged correctly.",
    "serialization_rejected": "Data was rejected because it was not in the expected shape.",
    "settlement_unknown": "Aura could not confirm how the step ended.",
    "size_exceeded": "Something was larger than the allowed size.",
    "snapshot_unavailable": "A consistent view of the data was not available.",
    "storage_unavailable": "Storage was not reachable.",
    "stream_error": "The live answer stream was interrupted.",
    "telemetry": "Monitoring data could not be recorded.",
    "timeout": "The step took too long and was stopped.",
    "transport_unavailable": "A connection between Aura's parts was not available.",
    "type_rejected": "A file type is not allowed.",
    "unknown": "Something went wrong, but the cause was not recorded.",
    "upload_cleanup_retryable": "Cleaning up an upload did not finish; it can be retried.",
    "validation": "Some input was not valid.",
    "validation_failed": "Some input was not valid.",
    "version_gap": "Some updates were missed; reloading fixes this.",
}
GENERIC_ERROR_SUMMARY = "Something went wrong in this step."


def error_summary(error_class: str | None) -> str | None:
    """Return the fixed sanitized sentence for one closed error class."""

    if not error_class:
        return None
    return ERROR_SUMMARIES.get(error_class, GENERIC_ERROR_SUMMARY)
