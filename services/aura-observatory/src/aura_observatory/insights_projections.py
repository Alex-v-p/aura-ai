"""Source port, row normalization and pure projections for Observatory insights.

Every projection is bounded, content-free and derived only from closed
metadata fields (ADR-0021).
"""

from __future__ import annotations

import math
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Protocol, cast

from aura_observatory.contract import MetadataObservation, MetadataObservationV2
from aura_observatory.insights_pricing import (
    ModelPrice,
    ModelPriceTable,
)
from aura_observatory.insights_vocabulary import (
    _LABEL_RE,
    _MODEL_RE,
    BACKGROUND_MAX,
    BACKGROUND_METRICS,
    CAPTURE_POLICY,
    FIRST_REPLY_METRIC,
    MODEL_INFERENCE_COMPONENT,
    NEEDS_LOOK_MAX,
    PART_FAILING_MIN_FAILURES,
    PART_FAILING_RATIO,
    PARTS_MAX,
    RUN_LIFECYCLE_METRICS,
    STALE_AFTER,
    STUCK_AFTER,
    TOKEN_ESTIMATOR,
    USAGE_MAX_ROWS,
    USAGE_METRICS,
    WORDS_PER_TOKEN,
    error_summary,
)
from aura_observatory.query import (
    _normalize_outcome,
    run_projection,
)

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

    async def insight_conversation_runs(
        self, conversation_id: str, *, limit: int
    ) -> tuple[dict[str, Any], bool]:
        """Return ``{"summary": row | None, "runs": rows}`` (first-seen run order)."""
        ...

    async def insight_conversation_run_observations(
        self, run_ids: Sequence[str], *, per_run_limit: int
    ) -> tuple[list[MetadataObservation], bool]:
        """Earliest rows of each run plus its lifecycle rows and first error row."""
        ...

    async def insight_conversation_run_rollups(
        self, run_ids: Sequence[str], *, limit: int
    ) -> tuple[list[dict[str, object]], bool]:
        """Per (run, model, provider) tokens, failures, duration and row counts."""
        ...

    async def insight_recent_conversations(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> tuple[list[dict[str, object]], bool]: ...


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
    conversation_id = next(
        (
            item.correlation.conversation_id
            for item in sorted(
                merged.values(), key=lambda item: (item.observed_at, item.observation_id)
            )
            if item.correlation and item.correlation.conversation_id
        ),
        None,
    )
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
        "conversationId": conversation_id,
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
