"""Owner-facing operational insights over Observatory-owned metadata (ADR-0021).

This module answers the redesigned Observatory's landing questions -- is Aura
healthy right now, what is it using and what does it cost, and what went
wrong -- from the metadata observations Observatory already owns.  Every
projection is bounded, content-free and derived only from closed metadata
fields: component, operation, measurement, closed dimensions, correlation and
execution markers.  Error summaries come from a fixed catalogue keyed by the
closed ``errorClass`` vocabulary, so no producer text can ever reach them.

Storage adapters supply narrow inputs through :class:`InsightsSourcePort`; the
in-memory reference store is projected through the same pure builders so both
paths share one implementation of the semantics.
"""

from __future__ import annotations

import json
import math
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from functools import wraps
from pathlib import Path
from time import monotonic
from typing import Any, Protocol, cast

from aura_observatory.contract import MetadataObservation, MetadataObservationV2
from aura_observatory.query import (
    ObservatoryQueryService,
    _normalize_outcome,
    run_projection,
)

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


# ---------------------------------------------------------------------------
# Price table
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class ModelPrice:
    input_per_million: float
    output_per_million: float


@dataclass(frozen=True, slots=True)
class ModelPriceTable:
    """Owner-configured prices per model per one million estimated tokens."""

    currency: str = "USD"
    models: Mapping[str, ModelPrice] | None = None
    source: str = "default"

    def classify(self, model: str, provider: str) -> tuple[str, ModelPrice | None]:
        """Return ``priced``, ``local`` (zero cost) or ``unpriced`` for a model."""

        entry = (self.models or {}).get(model)
        if entry is not None:
            return "priced", entry
        # An unknown provider is never assumed free: only an explicit local
        # provider label earns the zero-cost "local" default.
        if provider in LOCAL_PROVIDERS:
            return "local", ModelPrice(0.0, 0.0)
        return "unpriced", None

    def to_payload(self) -> dict[str, object]:
        return {
            "currency": self.currency,
            "unit": "per_million_estimated_tokens",
            "source": self.source,
            "localDefault": {
                "pricing": "local",
                "inputPerMillion": 0.0,
                "outputPerMillion": 0.0,
                "providers": sorted(LOCAL_PROVIDERS),
            },
            "models": [
                {
                    "model": model,
                    "inputPerMillion": price.input_per_million,
                    "outputPerMillion": price.output_per_million,
                }
                for model, price in sorted((self.models or {}).items())
            ],
            "estimator": TOKEN_ESTIMATOR,
            "capturePolicy": CAPTURE_POLICY,
        }


def _price_value(value: object, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"price table {field} must be a number")
    number = float(value)
    if not math.isfinite(number) or number < 0 or number > PRICE_MAX_PER_MILLION:
        raise ValueError(f"price table {field} is out of range")
    return number


def parse_price_table(document: object, *, source: str = "configured") -> ModelPriceTable:
    """Validate one closed price-table document; reject anything else."""

    if not isinstance(document, Mapping):
        raise ValueError("price table must be an object")
    mapping = cast(Mapping[str, object], document)
    if set(mapping) - {"currency", "models"}:
        raise ValueError("price table has unsupported fields")
    currency = mapping.get("currency", "USD")
    if not isinstance(currency, str) or _CURRENCY_RE.fullmatch(currency) is None:
        raise ValueError("price table currency must be a three-letter code")
    raw_models = mapping.get("models", {})
    if not isinstance(raw_models, Mapping):
        raise ValueError("price table models must be an object")
    models_mapping = cast(Mapping[str, object], raw_models)
    if len(models_mapping) > PRICE_TABLE_MAX_MODELS:
        raise ValueError("price table has too many models")
    models: dict[str, ModelPrice] = {}
    for model, entry in models_mapping.items():
        if not isinstance(model, str) or _MODEL_RE.fullmatch(model) is None:
            raise ValueError("price table model identifier is invalid")
        if not isinstance(entry, Mapping):
            raise ValueError("price table entry must be an object")
        entry_mapping = cast(Mapping[str, object], entry)
        if set(entry_mapping) != {"inputPerMillion", "outputPerMillion"}:
            raise ValueError("price table entry must set inputPerMillion and outputPerMillion")
        models[model] = ModelPrice(
            _price_value(entry_mapping["inputPerMillion"], "inputPerMillion"),
            _price_value(entry_mapping["outputPerMillion"], "outputPerMillion"),
        )
    return ModelPriceTable(currency=currency, models=models, source=source)


def load_price_table(path: Path | None, inline: str = "") -> ModelPriceTable:
    """Load the configured table from a JSON file or inline JSON setting."""

    if path is not None:
        return parse_price_table(json.loads(path.read_text(encoding="utf-8")))
    if inline.strip():
        return parse_price_table(json.loads(inline))
    return ModelPriceTable(models={}, source="default")


# ---------------------------------------------------------------------------
# Source port and row normalization
# ---------------------------------------------------------------------------


class InsightsSourcePort(Protocol):
    """Narrow, bounded storage reads used by the insights projections.

    Every read returns ``(rows, partial)``.  ``partial`` is true when storage
    stopped early (scan or execution limit), so callers can say so honestly.
    """

    async def insight_observations(
        self,
        lower: datetime,
        upper: datetime,
        *,
        metrics: Sequence[str],
        include_failures: bool,
        limit: int,
    ) -> tuple[list[MetadataObservation], bool]:
        """Return the newest ``limit`` matching rows (any order)."""
        ...

    async def insight_run_observations(
        self, run_id: str, *, limit: int
    ) -> tuple[list[MetadataObservation], bool]:
        """Return the earliest ``limit`` rows of one run."""
        ...

    async def insight_run_header_observations(
        self, run_id: str
    ) -> tuple[list[MetadataObservation], bool]:
        """Return the run's lifecycle rows plus its first error-bearing row."""
        ...

    async def insight_usage_rows(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> tuple[list[dict[str, object]], bool]: ...

    async def insight_component_rows(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> tuple[list[dict[str, object]], bool]: ...

    async def insight_background_rows(
        self, lower: datetime, upper: datetime, *, metrics: Sequence[str], limit: int
    ) -> tuple[list[dict[str, object]], bool]: ...

    async def insight_latest_observed_at(self) -> tuple[datetime | None, bool]:
        """Newest Core observation time, excluding Observatory self-telemetry."""
        ...


def is_failure(item: MetadataObservation) -> bool:
    return bool(item.dimensions.get("errorClass")) or _normalize_outcome(item) == "failed"


def _model_of(item: MetadataObservation) -> str:
    if isinstance(item, MetadataObservationV2) and item.execution and item.execution.model_id:
        return item.execution.model_id
    return item.dimensions.get("provider", "") or "unknown"


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return _utc(value).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _parse_time(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return _utc(value)
    if isinstance(value, str) and value:
        try:
            return _utc(datetime.fromisoformat(value.replace("Z", "+00:00").replace(" ", "T")))
        except ValueError:
            return None
    return None


def _number(value: object) -> float:
    if isinstance(value, bool):
        return 0.0
    try:
        number = float(cast(Any, value))
    except TypeError, ValueError:
        return 0.0
    return number if math.isfinite(number) else 0.0


def _safe_label(value: object, default: str = "unknown") -> str:
    return value if isinstance(value, str) and _LABEL_RE.fullmatch(value) else default


def _safe_model(value: object) -> str:
    if isinstance(value, str) and (_MODEL_RE.fullmatch(value) or _LABEL_RE.fullmatch(value)):
        return value
    return "unknown"


def _percentile(values: Sequence[float], fraction: float) -> float | None:
    ordered = sorted(value for value in values if math.isfinite(value) and value >= 0)
    if not ordered:
        return None
    index = (len(ordered) - 1) * fraction
    lower = int(index)
    upper = min(lower + 1, len(ordered) - 1)
    return round(ordered[lower] + (ordered[upper] - ordered[lower]) * (index - lower), 3)


def bounded_window(
    from_time: datetime | None,
    to_time: datetime | None,
    *,
    default: timedelta,
    maximum: timedelta,
    now: datetime | None = None,
) -> tuple[datetime, datetime]:
    upper = _utc(to_time) if to_time else _utc(now or datetime.now(UTC))
    lower = _utc(from_time) if from_time else upper - default
    if lower >= upper:
        raise ValueError("window start must precede its end")
    if upper - lower > maximum:
        raise ValueError("window is too wide")
    return lower, upper


# ---------------------------------------------------------------------------
# Pure projections
# ---------------------------------------------------------------------------


def usage_rows_from_observations(
    observations: Iterable[MetadataObservation], lower: datetime, upper: datetime
) -> list[dict[str, object]]:
    """Reference aggregation equal to the ClickHouse usage GROUP BY."""

    totals: dict[tuple[str, str, str, str], list[float]] = defaultdict(lambda: [0.0, 0.0])
    for item in observations:
        if item.component.id != MODEL_INFERENCE_COMPONENT:
            continue
        if item.measurement.name not in USAGE_METRICS:
            continue
        when = _utc(item.observed_at)
        if not lower <= when < upper:
            continue
        key = (
            when.date().isoformat(),
            _model_of(item),
            item.dimensions.get("provider", ""),
            item.measurement.name,
        )
        totals[key][0] += max(0.0, item.measurement.value)
        totals[key][1] += 1
    return [
        {
            "day": day,
            "model_id": model,
            "provider": provider,
            "measurement_name": metric,
            "total": values[0],
            "samples": int(values[1]),
        }
        for (day, model, provider, metric), values in sorted(totals.items())
    ]


def _cost(price: ModelPrice | None, input_tokens: float, output_tokens: float) -> float | None:
    if price is None:
        return None
    return round(
        (input_tokens * price.input_per_million + output_tokens * price.output_per_million)
        / 1_000_000,
        6,
    )


def build_usage_report(
    rows: Sequence[Mapping[str, object]],
    prices: ModelPriceTable,
    *,
    lower: datetime,
    upper: datetime,
    truncated: bool = False,
) -> dict[str, object]:
    """Turn aggregate token rows into per-day/per-model usage and cost."""

    cells: dict[tuple[str, str], dict[str, Any]] = {}
    for row in rows[:USAGE_MAX_ROWS]:
        day_value = row.get("day")
        day = (
            day_value.isoformat()
            if isinstance(day_value, date)
            else str(day_value)[:10]
            if day_value
            else ""
        )
        if len(day) != 10:
            continue
        model = _safe_model(row.get("model_id") or row.get("provider"))
        provider = _safe_label(row.get("provider"), "")
        metric = row.get("measurement_name")
        if metric not in USAGE_METRICS:
            continue
        cell = cells.setdefault(
            (day, model),
            {"provider": provider, "input": 0.0, "output": 0.0, "inSamples": 0, "outSamples": 0},
        )
        if provider and not cell["provider"]:
            cell["provider"] = provider
        total = max(0.0, _number(row.get("total")))
        samples = max(0, int(_number(row.get("samples"))))
        if metric == "input_tokens":
            cell["input"] += total
            cell["inSamples"] += samples
        else:
            cell["output"] += total
            cell["outSamples"] += samples

    days: dict[str, dict[str, Any]] = {}
    models: dict[str, dict[str, Any]] = {}
    unpriced: set[str] = set()
    for (day, model), cell in sorted(cells.items()):
        pricing, price = prices.classify(model, cell["provider"])
        cost = _cost(price, cell["input"], cell["output"])
        if cost is None:
            unpriced.add(model)
        entry = {
            "model": model,
            "pricing": pricing,
            "inputTokens": int(round(cell["input"])),
            "outputTokens": int(round(cell["output"])),
            "modelCalls": max(cell["inSamples"], cell["outSamples"]),
            "cost": cost,
        }
        bucket = days.setdefault(
            day,
            {
                "day": day,
                "inputTokens": 0,
                "outputTokens": 0,
                "cost": 0.0,
                "knownCost": 0.0,
                "costComplete": True,
                "models": [],
            },
        )
        bucket["models"].append(entry)
        bucket["inputTokens"] += entry["inputTokens"]
        bucket["outputTokens"] += entry["outputTokens"]
        bucket["knownCost"] = round(bucket["knownCost"] + (cost or 0.0), 6)
        if cost is None:
            # One unpriced model makes the day's total unknown, never "0".
            bucket["costComplete"] = False
        bucket["cost"] = bucket["knownCost"] if bucket["costComplete"] else None
        summary = models.setdefault(
            model,
            {
                "model": model,
                "pricing": pricing,
                "inputTokens": 0,
                "outputTokens": 0,
                "outputWordsEstimate": 0,
                "modelCalls": 0,
                "cost": 0.0,
            },
        )
        summary["inputTokens"] += entry["inputTokens"]
        summary["outputTokens"] += entry["outputTokens"]
        summary["modelCalls"] += entry["modelCalls"]
        summary["cost"] = (
            None if cost is None or summary["cost"] is None else round(summary["cost"] + cost, 6)
        )
    for summary in models.values():
        summary["outputWordsEstimate"] = int(round(summary["outputTokens"] * WORDS_PER_TOKEN))
    ordered_models = sorted(
        models.values(),
        key=lambda item: (-item["inputTokens"] - item["outputTokens"], item["model"]),
    )
    total_input = sum(item["inputTokens"] for item in ordered_models)
    total_output = sum(item["outputTokens"] for item in ordered_models)
    known_cost = round(
        sum(bucket["knownCost"] for bucket in days.values()),
        6,
    )
    return {
        "window": {"from": _iso(lower), "to": _iso(upper)},
        "currency": prices.currency,
        "estimator": TOKEN_ESTIMATOR,
        "days": [days[key] for key in sorted(days)],
        "models": ordered_models,
        "totals": {
            "inputTokens": total_input,
            "outputTokens": total_output,
            "outputWordsEstimate": int(round(total_output * WORDS_PER_TOKEN)),
            "cost": None if unpriced else known_cost,
            "knownCost": known_cost,
            "costComplete": not unpriced,
            "unpricedModels": sorted(unpriced),
        },
        "partial": truncated,
        "capturePolicy": CAPTURE_POLICY,
    }


@dataclass(frozen=True, slots=True)
class RunHeader:
    run_id: str
    status: str
    started_at: datetime | None
    finished_at: datetime | None
    duration_ms: float | None
    model: str | None
    trace_id: str | None
    failure: MetadataObservation | None
    first_reply_ms: float | None


def project_runs(observations: Iterable[MetadataObservation]) -> list[RunHeader]:
    """Group bounded rows by run and reuse the canonical run projection."""

    groups: dict[str, list[MetadataObservation]] = defaultdict(list)
    for item in observations:
        if item.correlation and item.correlation.run_id:
            groups[item.correlation.run_id].append(item)
    headers: list[RunHeader] = []
    for run_id, items in groups.items():
        newest = max(items, key=lambda item: (item.observed_at, item.observation_id))
        projection = run_projection(run_id, items, newest)
        failures = sorted(
            (item for item in items if item.dimensions.get("errorClass")),
            key=lambda item: (item.observed_at, item.observation_id),
        )
        first_reply = [
            item.measurement.value for item in items if item.measurement.name == FIRST_REPLY_METRIC
        ]
        duration = projection.get("durationMs")
        headers.append(
            RunHeader(
                run_id=run_id,
                status=str(projection.get("status") or "unknown"),
                started_at=_parse_time(projection.get("startedAt")),
                finished_at=_parse_time(projection.get("finishedAt")),
                duration_ms=float(duration) if isinstance(duration, (int, float)) else None,
                model=cast(str | None, projection.get("model")),
                trace_id=cast(str | None, projection.get("traceId")),
                failure=failures[0] if failures else None,
                first_reply_ms=min(first_reply) if first_reply else None,
            )
        )
    return headers


def _failure_payload(item: MetadataObservation | None) -> dict[str, object] | None:
    if item is None:
        return None
    error_class = _safe_label(item.dimensions.get("errorClass"))
    return {
        "errorClass": error_class,
        "errorSummary": error_summary(error_class),
        "componentId": item.component.id,
        "operation": item.operation,
        "at": _iso(item.observed_at),
    }


def build_failure_page(
    observations: Sequence[MetadataObservation],
    *,
    lower: datetime,
    upper: datetime,
    limit: int,
    truncated: bool = False,
) -> dict[str, object]:
    """Newest failed runs with a sanitized summary next to the error class."""

    failed = [
        header
        for header in project_runs(observations)
        if header.status == "failed"
        and (header.finished_at or header.started_at) is not None
        and lower <= cast(datetime, header.finished_at or header.started_at) < upper
    ]
    failed.sort(
        key=lambda header: (cast(datetime, header.finished_at or header.started_at), header.run_id),
        reverse=True,
    )
    items: list[dict[str, object]] = []
    for header in failed[:limit]:
        failure = _failure_payload(header.failure)
        items.append(
            {
                "runId": header.run_id,
                "failedAt": _iso(header.finished_at or header.started_at),
                "startedAt": _iso(header.started_at),
                "durationMs": header.duration_ms,
                "model": header.model,
                "traceId": header.trace_id,
                "errorClass": failure["errorClass"] if failure else None,
                "errorSummary": failure["errorSummary"] if failure else error_summary("unknown"),
                "componentId": failure["componentId"] if failure else None,
                "operation": failure["operation"] if failure else None,
            }
        )
    return {
        "window": {"from": _iso(lower), "to": _iso(upper)},
        "items": items,
        "totalFailed": len(failed),
        "partial": truncated or len(failed) > limit,
        "capturePolicy": CAPTURE_POLICY,
    }


def _log_level(item: MetadataObservation) -> str:
    if is_failure(item):
        return "error"
    outcome = _normalize_outcome(item)
    degradation = item.dimensions.get("degradation")
    if outcome == "cancelled" or (degradation and degradation != "none"):
        return "warning"
    return "info"


def build_run_log(
    run_id: str,
    observations: Sequence[MetadataObservation],
    *,
    limit: int,
    header_observations: Sequence[MetadataObservation] = (),
    partial: bool = False,
) -> dict[str, object] | None:
    """Bounded, metadata-only event stream for one run's detail page.

    ``observations`` is the earliest page of the run.  The header (status,
    trace, first failure) is projected from ``header_observations`` -- the
    run's lifecycle rows and first error row -- merged with the page, so a
    long run whose terminal status lies beyond the page is not shown as
    still running.
    """

    def belongs(item: MetadataObservation) -> bool:
        return bool(item.correlation and item.correlation.run_id == run_id)

    items = sorted(
        (item for item in observations if belongs(item)),
        key=lambda item: (item.observed_at, item.observation_id),
    )
    if not items:
        return None
    merged = {item.observation_id: item for item in items}
    merged.update((item.observation_id, item) for item in header_observations if belongs(item))
    headers = project_runs(merged.values())
    header = headers[0] if headers else None
    page = items[:limit]
    events: list[dict[str, object]] = []
    for item in page:
        error_class = item.dimensions.get("errorClass")
        events.append(
            {
                "observationId": item.observation_id,
                "at": _iso(item.observed_at),
                "level": _log_level(item),
                "kind": item.kind,
                "componentId": item.component.id,
                "operation": item.operation,
                "measurement": {
                    "name": item.measurement.name,
                    "value": item.measurement.value,
                    "unit": item.measurement.unit,
                },
                "outcome": _normalize_outcome(item),
                "errorClass": _safe_label(error_class) if error_class else None,
                "errorSummary": error_summary(_safe_label(error_class)) if error_class else None,
                "dependency": (
                    _safe_label(item.dimensions.get("dependency"))
                    if item.dimensions.get("dependency")
                    else None
                ),
                "spanId": item.trace.span_id if item.trace else None,
                "parentSpanId": item.trace.parent_span_id if item.trace else None,
            }
        )
    return {
        "runId": run_id,
        "status": header.status if header else "unknown",
        "traceId": header.trace_id if header else None,
        "failure": _failure_payload(header.failure if header else None),
        "events": events,
        "eventCount": len(events),
        "limit": limit,
        "partial": partial or len(items) > limit,
        "capturePolicy": CAPTURE_POLICY,
    }


def run_header_rows(
    observations: Iterable[MetadataObservation], run_id: str
) -> list[MetadataObservation]:
    """Reference equivalent of the adapter's run-header read."""

    own = sorted(
        (item for item in observations if item.correlation and item.correlation.run_id == run_id),
        key=lambda item: (item.observed_at, item.observation_id),
    )
    lifecycle = [item for item in own if item.measurement.name in RUN_LIFECYCLE_METRICS]
    first_error = next((item for item in own if item.dimensions.get("errorClass")), None)
    return lifecycle + ([first_error] if first_error is not None else [])


def component_rows_from_observations(
    observations: Iterable[MetadataObservation], lower: datetime, upper: datetime
) -> list[dict[str, object]]:
    grouped: dict[str, list[Any]] = {}
    for item in observations:
        when = _utc(item.observed_at)
        if not lower <= when < upper:
            continue
        entry = grouped.setdefault(item.component.id, [0, 0, when])
        entry[0] += 1
        entry[1] += 1 if is_failure(item) else 0
        entry[2] = max(entry[2], when)
    return [
        {
            "component_id": component,
            "observations": values[0],
            "failures": values[1],
            "last_seen_at": values[2],
        }
        for component, values in sorted(grouped.items())
    ]


def background_rows_from_observations(
    observations: Iterable[MetadataObservation],
    lower: datetime,
    upper: datetime,
    metrics: Sequence[str],
) -> list[dict[str, object]]:
    latest: dict[tuple[str, str], MetadataObservation] = {}
    for item in observations:
        when = _utc(item.observed_at)
        if item.measurement.name not in metrics or not lower <= when < upper:
            continue
        key = (item.component.id, item.measurement.name)
        current = latest.get(key)
        if current is None or (item.observed_at, item.observation_id) > (
            current.observed_at,
            current.observation_id,
        ):
            latest[key] = item
    return [
        {
            "component_id": component,
            "measurement_name": metric,
            "value": item.measurement.value,
            "observed_at": item.observed_at,
        }
        for (component, metric), item in sorted(latest.items())
    ]


def _part_state(observations: int, failures: int) -> str:
    if (
        failures >= PART_FAILING_MIN_FAILURES
        and failures / max(1, observations) >= PART_FAILING_RATIO
    ):
        return "failing"
    if failures:
        return "degraded"
    return "ok"


def build_health_summary(
    *,
    now: datetime,
    day_start: datetime,
    run_observations: Sequence[MetadataObservation],
    component_rows: Sequence[Mapping[str, object]],
    background_rows: Sequence[Mapping[str, object]],
    latest_observed_at: datetime | None,
    observatory_health: Mapping[str, object] | None,
    usage: Mapping[str, object],
    truncated: bool = False,
) -> dict[str, object]:
    """Assemble verdict inputs and landing tiles for the Health tab."""

    headers = project_runs(run_observations)
    finished_today = [
        header
        for header in headers
        if header.finished_at is not None and header.finished_at >= day_start
    ]
    answered = [header for header in finished_today if header.status == "succeeded"]
    failed = [header for header in finished_today if header.status == "failed"]
    cancelled = [header for header in finished_today if header.status == "cancelled"]
    waiting = [header for header in headers if header.status == "queued"]
    in_progress = [header for header in headers if header.status == "running"]
    stuck = [
        header
        for header in in_progress + waiting
        if header.started_at is not None and now - header.started_at > STUCK_AFTER
    ]
    durations = [header.duration_ms for header in answered if header.duration_ms is not None]
    first_replies = [
        header.first_reply_ms for header in finished_today if header.first_reply_ms is not None
    ]

    parts: list[dict[str, object]] = []
    for row in list(component_rows)[:PARTS_MAX]:
        component = row.get("component_id")
        if not isinstance(component, str):
            continue
        observations = int(_number(row.get("observations")))
        failures = int(_number(row.get("failures")))
        parts.append(
            {
                "componentId": component,
                "state": _part_state(observations, failures),
                "observations": observations,
                "failures": failures,
                "lastSeenAt": _iso(_parse_time(row.get("last_seen_at"))),
            }
        )
    parts.sort(
        key=lambda part: (
            {"failing": 0, "degraded": 1, "ok": 2}[str(part["state"])],
            str(part["componentId"]),
        )
    )

    background = [
        {
            "componentId": row.get("component_id"),
            "metric": row.get("measurement_name"),
            "value": _number(row.get("value")),
            "observedAt": _iso(_parse_time(row.get("observed_at"))),
        }
        for row in list(background_rows)[:BACKGROUND_MAX]
        if isinstance(row.get("component_id"), str)
        and row.get("measurement_name") in BACKGROUND_METRICS
    ]

    data_age_ms = (
        max(0.0, (now - latest_observed_at).total_seconds() * 1000.0)
        if latest_observed_at is not None
        else None
    )
    stale = latest_observed_at is None or now - latest_observed_at > STALE_AFTER
    observatory_state = (
        str(observatory_health.get("state"))
        if observatory_health and isinstance(observatory_health.get("state"), str)
        else "unavailable"
    )

    reasons: list[str] = []
    if stale:
        reasons.append("stale_data")
    if observatory_state == "unavailable":
        reasons.append("observatory_unavailable")
    failing_parts = [part for part in parts if part["state"] == "failing"]
    if failing_parts:
        reasons.append("part_failing")
    finished_count = len(answered) + len(failed)
    if failed and len(failed) / max(1, finished_count) >= 0.2:
        reasons.append("high_failure_rate")
    if stuck:
        reasons.append("stuck_work")
    if observatory_state in {"delayed", "partial", "degraded"}:
        reasons.append("observatory_degraded")
    if "stale_data" in reasons or "observatory_unavailable" in reasons:
        verdict = "cannot_check"
    elif reasons:
        verdict = "needs_look"
    else:
        verdict = "ok"

    needs_look: list[dict[str, object]] = []
    if failed:
        needs_look.append(
            {"kind": "failed_runs", "count": len(failed), "componentId": None, "runId": None}
        )
    for part in failing_parts:
        needs_look.append(
            {
                "kind": "part_failing",
                "count": part["failures"],
                "componentId": part["componentId"],
                "runId": None,
            }
        )
    if stuck:
        needs_look.append(
            {
                "kind": "stuck_work",
                "count": len(stuck),
                "componentId": None,
                "runId": stuck[0].run_id,
            }
        )

    return {
        "observedAt": _iso(now),
        "dayStartedAt": _iso(day_start),
        "verdict": verdict,
        "reasons": reasons,
        "freshness": {
            "latestObservationAt": _iso(latest_observed_at),
            "dataAgeMs": round(data_age_ms, 3) if data_age_ms is not None else None,
            "staleAfterMs": int(STALE_AFTER.total_seconds() * 1000),
            "stale": stale,
            "observatoryState": observatory_state,
        },
        "today": {
            "answers": len(answered),
            "failures": len(failed),
            "cancelled": len(cancelled),
        },
        "speed": {
            "sampleCount": len(durations),
            "p50Ms": _percentile(durations, 0.5),
            "p95Ms": _percentile(durations, 0.95),
            "firstReplyP50Ms": _percentile(first_replies, 0.5),
            "firstReplyP95Ms": _percentile(first_replies, 0.95),
        },
        "work": {
            "waiting": len(waiting),
            "inProgress": len(in_progress),
            "stuck": len(stuck),
            "background": background,
        },
        "parts": parts,
        "needsLook": needs_look[:NEEDS_LOOK_MAX],
        "usageLast7Days": {
            "window": usage.get("window"),
            "currency": usage.get("currency"),
            "models": usage.get("models"),
            "totals": usage.get("totals"),
            "partial": usage.get("partial"),
        },
        "partial": truncated or bool(usage.get("partial")),
        "capturePolicy": CAPTURE_POLICY,
    }


# ---------------------------------------------------------------------------
# Application service
# ---------------------------------------------------------------------------


def _insight_resource(name: str) -> Any:
    def decorate(function: Any) -> Any:
        @wraps(function)
        async def wrapped(self: ObservatoryInsightsService, *args: Any, **kwargs: Any) -> Any:
            started = monotonic()
            try:
                result = await function(self, *args, **kwargs)
            except Exception:
                self._record(name, started, "failed")
                raise
            self._record(name, started, "succeeded")
            return result

        return wrapped

    return decorate


class ObservatoryInsightsService:
    """Owner-facing health, usage, failure and run-log use cases."""

    def __init__(
        self,
        query: ObservatoryQueryService,
        prices: ModelPriceTable | None = None,
        *,
        source: InsightsSourcePort | None = None,
    ) -> None:
        self.query = query
        self.prices = prices or ModelPriceTable(models={})
        candidate = source if source is not None else query.query_port
        self.source: InsightsSourcePort | None = (
            cast(InsightsSourcePort, candidate)
            if candidate is not None and hasattr(candidate, "insight_observations")
            else None
        )

    def _record(self, resource: str, started: float, outcome: str) -> None:
        metrics = self.query.metrics
        try:
            metrics.record(
                "observatory_query_duration_ms",
                (monotonic() - started) * 1000.0,
                {"resource": resource},
            )
            metrics.record(
                "observatory_query_outcome",
                labels={"resource": resource, "outcome": outcome},
            )
        except Exception:
            # Instrumentation is best effort and never changes a read.
            return

    async def _reference(self) -> list[MetadataObservation]:
        return list(await self.query.store.list_observations())

    async def _observations(
        self,
        lower: datetime,
        upper: datetime,
        *,
        metrics: Sequence[str],
        include_failures: bool,
    ) -> tuple[list[MetadataObservation], bool]:
        limit = INSIGHT_MAX_SOURCE_ROWS
        storage_partial = False
        if self.source is not None:
            rows, storage_partial = await self.source.insight_observations(
                lower, upper, metrics=metrics, include_failures=include_failures, limit=limit + 1
            )
        else:
            rows = [
                item
                for item in await self._reference()
                if lower <= _utc(item.observed_at) < upper
                and (item.measurement.name in metrics or (include_failures and is_failure(item)))
            ]
        # Keep the NEWEST rows when the cap is hit: the landing page and the
        # failure list are about recent activity.  Re-sort ascending after.
        rows = sorted(rows, key=lambda item: (item.observed_at, item.observation_id), reverse=True)
        kept = sorted(rows[:limit], key=lambda item: (item.observed_at, item.observation_id))
        return kept, storage_partial or len(rows) > limit

    async def _usage_rows(
        self, lower: datetime, upper: datetime
    ) -> tuple[list[dict[str, object]], bool]:
        storage_partial = False
        if self.source is not None:
            rows, storage_partial = await self.source.insight_usage_rows(
                lower, upper, limit=USAGE_MAX_ROWS + 1
            )
        else:
            rows = usage_rows_from_observations(await self._reference(), lower, upper)
        return rows[:USAGE_MAX_ROWS], storage_partial or len(rows) > USAGE_MAX_ROWS

    @_insight_resource("usage")
    async def usage(
        self, from_time: datetime | None = None, to_time: datetime | None = None
    ) -> dict[str, object]:
        lower, upper = bounded_window(
            from_time, to_time, default=USAGE_DEFAULT_WINDOW, maximum=USAGE_MAX_WINDOW
        )
        rows, truncated = await self._usage_rows(lower, upper)
        return build_usage_report(rows, self.prices, lower=lower, upper=upper, truncated=truncated)

    @_insight_resource("model_prices")
    async def price_table(self) -> dict[str, object]:
        return self.prices.to_payload()

    @_insight_resource("failures")
    async def failures(
        self,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        *,
        limit: int = 20,
    ) -> dict[str, object]:
        if not 1 <= limit <= FAILURES_MAX_LIMIT:
            raise ValueError("limit is out of range")
        lower, upper = bounded_window(
            from_time, to_time, default=FAILURES_DEFAULT_WINDOW, maximum=FAILURES_MAX_WINDOW
        )
        rows, truncated = await self._observations(
            lower, upper, metrics=RUN_LIFECYCLE_METRICS, include_failures=True
        )
        return build_failure_page(rows, lower=lower, upper=upper, limit=limit, truncated=truncated)

    @_insight_resource("run_log")
    async def run_log(
        self, run_id: str, *, limit: int = RUN_LOG_DEFAULT_LIMIT
    ) -> dict[str, object] | None:
        if _RUN_ID_RE.fullmatch(run_id) is None:
            raise ValueError("run identifier is invalid")
        if not 1 <= limit <= RUN_LOG_MAX_LIMIT:
            raise ValueError("limit is out of range")
        if self.source is not None:
            rows, page_partial = await self.source.insight_run_observations(run_id, limit=limit + 1)
            header_rows, header_partial = await self.source.insight_run_header_observations(run_id)
        else:
            reference = await self._reference()
            rows = [
                item for item in reference if item.correlation and item.correlation.run_id == run_id
            ]
            header_rows = run_header_rows(reference, run_id)
            page_partial = header_partial = False
        return build_run_log(
            run_id,
            rows,
            limit=limit,
            header_observations=header_rows,
            partial=page_partial or header_partial,
        )

    @_insight_resource("health_summary")
    async def health_summary(
        self, *, utc_offset_minutes: int = 0, now: datetime | None = None
    ) -> dict[str, object]:
        if not -840 <= utc_offset_minutes <= 840:
            raise ValueError("utc offset is out of range")
        current = _utc(now or datetime.now(UTC))
        offset = timedelta(minutes=utc_offset_minutes)
        local = current + offset
        day_start = datetime(local.year, local.month, local.day, tzinfo=UTC) - offset
        lower = min(day_start, current - timedelta(hours=24))
        upper = current + timedelta(milliseconds=1)
        run_rows, truncated = await self._observations(
            lower,
            upper,
            metrics=(*RUN_LIFECYCLE_METRICS, FIRST_REPLY_METRIC),
            include_failures=True,
        )
        parts_lower = current - PARTS_WINDOW
        background_lower = current - BACKGROUND_WINDOW
        storage_partial = False
        if self.source is not None:
            component_rows, parts_partial = await self.source.insight_component_rows(
                parts_lower, upper, limit=PARTS_MAX + 1
            )
            background_rows, background_partial = await self.source.insight_background_rows(
                background_lower, upper, metrics=BACKGROUND_METRICS, limit=BACKGROUND_MAX + 1
            )
            latest, latest_partial = await self.source.insight_latest_observed_at()
            storage_partial = parts_partial or background_partial or latest_partial
        else:
            reference = await self._reference()
            component_rows = component_rows_from_observations(reference, parts_lower, upper)
            background_rows = background_rows_from_observations(
                reference, background_lower, upper, BACKGROUND_METRICS
            )
            # Observatory's own self-telemetry must not make Core data look fresh.
            latest = max(
                (
                    _utc(item.observed_at)
                    for item in reference
                    if not item.component.id.startswith(SELF_TELEMETRY_PREFIX)
                ),
                default=None,
            )
        try:
            overview = await self.query.overview()
            health_value = overview.get("health")
            health = (
                cast(Mapping[str, object], health_value)
                if isinstance(health_value, Mapping)
                else None
            )
        except Exception:
            health = None
        usage_lower = current - USAGE_DEFAULT_WINDOW
        usage_rows, usage_truncated = await self._usage_rows(usage_lower, upper)
        usage = build_usage_report(
            usage_rows, self.prices, lower=usage_lower, upper=upper, truncated=usage_truncated
        )
        return build_health_summary(
            now=current,
            day_start=day_start,
            run_observations=run_rows,
            component_rows=component_rows,
            background_rows=background_rows,
            latest_observed_at=latest,
            observatory_health=health,
            usage=usage,
            truncated=truncated or storage_partial or len(component_rows) > PARTS_MAX,
        )


__all__ = [
    "BACKGROUND_METRICS",
    "ERROR_SUMMARIES",
    "InsightsSourcePort",
    "ModelPrice",
    "ModelPriceTable",
    "ObservatoryInsightsService",
    "RUN_LIFECYCLE_METRICS",
    "USAGE_METRICS",
    "build_failure_page",
    "build_health_summary",
    "build_run_log",
    "build_usage_report",
    "error_summary",
    "run_header_rows",
    "load_price_table",
    "parse_price_table",
]
