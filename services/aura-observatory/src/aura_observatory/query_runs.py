"""Run, trace, and cursor read models for the Observatory query use cases.

Pure functions only: run filters, opaque cursors, run/span projections from
metadata observations, and the read-store protocol the query service needs.
Imported through :mod:`aura_observatory.query`; no storage access here.
"""

from __future__ import annotations

import base64
import json
import math
import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol, cast
from uuid import UUID

from aura_observatory.contract import MetadataObservation
from aura_observatory.ports import DeletionResult

_CURSOR_RE = re.compile(r"^[A-Za-z0-9_-]{16,1024}$")
_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


@dataclass(frozen=True, slots=True)
class RunFilters:
    status: str | None = None
    component: str | None = None
    model: str | None = None
    deployment: str | None = None
    from_time: datetime | None = None
    to_time: datetime | None = None


_RUN_STARTED_NAME = "run_started"
_RUN_STATUS_NAME = "run_status"
_RUN_DURATION_NAME = "run_duration_ms"
_RUN_TERMINAL_STATUSES = frozenset({"succeeded", "failed", "cancelled"})
_RUN_LIFECYCLE_NAMES = frozenset({_RUN_STARTED_NAME, _RUN_STATUS_NAME, _RUN_DURATION_NAME})
_MODEL_EXECUTION_COMPONENTS = frozenset(
    {"aura.runtime.model_routing", "aura.runtime.model_inference"}
)


class ObservatoryReadStore(Protocol):
    async def list_observations(self, *, limit: int | None = None) -> list[MetadataObservation]: ...

    async def components(self) -> list[dict[str, Any]]: ...

    async def deployments(self) -> list[dict[str, Any]]: ...

    async def ingest_overview(self) -> dict[str, Any]: ...

    async def delete_observations(self, cutoff: datetime | None) -> DeletionResult: ...


def encode_cursor(observed_at: datetime, observation_id: str, snapshot: int | None = None) -> str:
    raw = json.dumps(
        {
            "at": observed_at.astimezone(UTC).isoformat(),
            "id": observation_id,
            "snapshot": snapshot,
        },
        separators=(",", ":"),
    ).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(value: str) -> tuple[datetime, str]:
    if _CURSOR_RE.fullmatch(value) is None:
        raise ValueError("invalid cursor")
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        decoded: object = json.loads(raw)
        data = cast(dict[str, object], decoded) if isinstance(decoded, dict) else {}
        when = datetime.fromisoformat(str(data["at"])).astimezone(UTC)
        identifier = str(data["id"])
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("invalid cursor") from exc
    if _UUID_RE.fullmatch(identifier) is None:
        raise ValueError("invalid cursor")
    return when, identifier


def decode_health_cursor(value: str) -> tuple[datetime, str]:
    """Decode the closed health-history cursor shape at the use-case boundary."""

    if _CURSOR_RE.fullmatch(value) is None:
        raise ValueError("invalid cursor")
    try:
        padded = value + "=" * (-len(value) % 4)
        raw = base64.b64decode(padded, altchars=b"-_", validate=True)
        decoded: object = json.loads(raw)
        data: dict[str, object] = (
            cast(dict[str, object], decoded) if isinstance(decoded, dict) else {}
        )
        if set(data) != {"at", "id"}:
            raise ValueError("invalid cursor")
        when = datetime.fromisoformat(str(data["at"]))
        if when.tzinfo is None or when.utcoffset() is None:
            raise ValueError("invalid cursor")
        identifier = str(UUID(str(data["id"])))
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("invalid cursor") from exc
    return when.astimezone(UTC), identifier


def decode_run_cursor(value: str) -> tuple[int | None, datetime, str]:
    """Decode a run cursor and retain its immutable ingestion fence."""

    if _CURSOR_RE.fullmatch(value) is None:
        raise ValueError("invalid cursor")
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        data = json.loads(raw)
        snapshot = data.get("snapshot")
        if snapshot is not None and (not isinstance(snapshot, int) or snapshot < 0):
            raise ValueError("invalid cursor")
        when = datetime.fromisoformat(str(data["at"])).astimezone(UTC)
        identifier = str(data["id"])
    except (ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        raise ValueError("invalid cursor") from exc
    if _UUID_RE.fullmatch(identifier) is None:
        raise ValueError("invalid cursor")
    return snapshot, when, identifier


def _iso(value: datetime | None) -> str | None:
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z") if value else None


def _sql_time(value: datetime) -> str:
    return "'" + value.astimezone(UTC).isoformat().replace("+00:00", "Z") + "'"


def _matches(
    item: MetadataObservation, filters: RunFilters, *, include_status: bool = True
) -> bool:
    if filters.component and item.component.id != filters.component:
        return False
    if filters.deployment and item.deployment.deployment_id != filters.deployment:
        return False
    if include_status and filters.status and _run_status(item) != filters.status:
        return False
    if filters.model and item.dimensions.get("provider") != filters.model:
        return False
    when = item.observed_at.astimezone(UTC)
    return not (
        (filters.from_time and when < filters.from_time.astimezone(UTC))
        or (filters.to_time and when >= filters.to_time.astimezone(UTC))
    )


def _run_dict(
    run_id: str,
    items: list[MetadataObservation],
    newest: MetadataObservation,
    *,
    include_spans: bool = False,
    projection: dict[str, Any] | None = None,
) -> dict[str, Any]:
    projection = projection or run_projection(run_id, items, newest)
    result: dict[str, Any] = {
        "runId": run_id,
        **projection,
        "componentIds": sorted({item.component.id for item in items}),
    }
    if include_spans:
        result["observations"] = [_observation_dict(item) for item in items]
    return result


def _lifecycle_status(
    items: list[MetadataObservation],
) -> tuple[str | None, MetadataObservation | None]:
    """Return the authoritative run status, ignoring correlated background rows.

    Core emits ``run_status`` for the run lifecycle.  A terminal lifecycle
    state is sticky: a late retry/delivery row, or an inconsistent nonterminal
    retry, must not make a completed run appear active again.  Equal timestamp
    duplicates remain deterministic through the observation id.
    """

    lifecycle = [item for item in items if item.measurement.name == _RUN_STATUS_NAME]
    if not lifecycle:
        return None, None
    normalized = [(item, _run_status(item)) for item in lifecycle if _run_status(item) != "unknown"]
    if not normalized:
        return "unknown", max(lifecycle, key=lambda item: (item.observed_at, item.observation_id))
    terminal = [(item, status) for item, status in normalized if status in _RUN_TERMINAL_STATUSES]
    selected = max(
        terminal or normalized,
        key=lambda pair: (pair[0].observed_at, pair[0].observation_id),
    )
    return selected[1], selected[0]


def _lifecycle_duration(
    items: list[MetadataObservation],
) -> tuple[float | None, MetadataObservation | None]:
    """Return the latest valid Core run duration measurement, if present."""

    candidates = [
        item
        for item in items
        if item.measurement.name == _RUN_DURATION_NAME
        and canonical_measurement_unit(item.measurement.name, item.measurement.unit)
        == "milliseconds"
        and math.isfinite(item.measurement.value)
        and item.measurement.value >= 0
    ]
    if not candidates:
        return None, None
    selected = max(candidates, key=lambda item: (item.observed_at, item.observation_id))
    return selected.measurement.value, selected


def canonical_measurement_unit(name: str, unit: str | None) -> str | None:
    """Apply the one compatibility default permitted for run lifecycle data.

    Core's canonical ``run_duration_ms`` measurement is milliseconds even for
    older observations whose optional unit was omitted.  No other measurement
    name gets a guessed unit, and an explicitly supplied unit is preserved.
    """

    if name == _RUN_DURATION_NAME and not unit:
        return "milliseconds"
    return unit


def _primary_trace_id(run_id: str, items: list[MetadataObservation]) -> str | None:
    """Choose the execution lineage before considering arbitrary trace rows."""

    traced = [item for item in items if item.trace is not None and item.trace.trace_id]
    if not traced:
        return None
    normalized_run = run_id.replace("-", "").casefold()
    run_lineage = [
        item
        for item in traced
        if item.trace is not None
        and item.trace.trace_id.replace("-", "").casefold() == normalized_run
    ]
    lifecycle_traced = [item for item in traced if item.measurement.name in _RUN_LIFECYCLE_NAMES]
    if lifecycle_traced:
        selected = min(lifecycle_traced, key=lambda item: (item.observed_at, item.observation_id))
        return selected.trace.trace_id if selected.trace else None
    # Legacy rows have no lifecycle marker to identify the execution root;
    # retain their established newest-lineage behavior for compatibility.
    if not any(
        item.measurement.name in {_RUN_STARTED_NAME, _RUN_STATUS_NAME, _RUN_DURATION_NAME}
        for item in items
    ):
        selected = max(traced, key=lambda item: (item.observed_at, item.observation_id))
        return selected.trace.trace_id if selected.trace else None
    selected = min(
        run_lineage or traced,
        key=lambda item: (item.observed_at, item.observation_id),
    )
    return selected.trace.trace_id if selected.trace else None


def _run_model(run_id: str, items: list[MetadataObservation]) -> str | None:
    """Keep the model header on execution evidence, not late background rows."""

    candidates = [item for item in items if item.dimensions.get("provider")]
    if not candidates:
        return None
    normalized_run = run_id.replace("-", "").casefold()
    run_lineage = [
        item
        for item in candidates
        if item.trace is not None
        and item.trace.trace_id.replace("-", "").casefold() == normalized_run
    ]
    execution = [item for item in candidates if item.component.id in _MODEL_EXECUTION_COMPONENTS]
    has_lifecycle = any(item.measurement.name in _RUN_LIFECYCLE_NAMES for item in items)
    selected_pool = run_lineage or execution
    if not selected_pool:
        if has_lifecycle:
            return None
        selected_pool = candidates
    selected = max(selected_pool, key=lambda item: (item.observed_at, item.observation_id))
    return selected.dimensions.get("provider")


def run_projection(
    run_id: str,
    items: list[MetadataObservation],
    newest: MetadataObservation,
) -> dict[str, Any]:
    """Build an immutable run header from lifecycle evidence when available."""

    started_items = [item for item in items if item.measurement.name == _RUN_STARTED_NAME]
    started_item = min(
        started_items, key=lambda item: (item.observed_at, item.observation_id), default=None
    )
    status, status_item = _lifecycle_status(items)
    duration, duration_item = _lifecycle_duration(items)

    started_at = started_item.observed_at if started_item else None
    finished_at: datetime | None = None
    if duration_item is not None:
        finished_at = duration_item.observed_at
        if started_at is None:
            started_at = finished_at - timedelta(milliseconds=duration or 0.0)
    elif status_item is not None and status in _RUN_TERMINAL_STATUSES:
        finished_at = status_item.observed_at

    # Legacy runs predate the lifecycle measurements.  Preserve their useful
    # metadata projection, but only use the fallback when no authoritative
    # boundary exists; late correlated rows cannot change a lifecycle header.
    if started_at is None:
        started_at = min(item.observed_at for item in items)
    if finished_at is None and duration is None and not started_items and status_item is None:
        finished_at = max(item.observed_at for item in items)
    if duration is None and started_item is None and status_item is None:
        assert started_at is not None
        assert finished_at is not None
        duration = (finished_at - started_at).total_seconds() * 1000
    return {
        "status": status if status is not None else _run_status(newest),
        "deploymentId": newest.deployment.deployment_id,
        "startedAt": _iso(started_at),
        "finishedAt": _iso(finished_at),
        "durationMs": duration,
        "model": _run_model(run_id, items),
        "traceId": _primary_trace_id(run_id, items),
    }


class _ReferenceRunDetail(dict[str, Any]):
    """Keep legacy in-memory assertions virtual, never serialized publicly.

    The observatory-v1 payload is closed.  The reference store historically
    exposed aggregate/tree keys to unit callers; virtual accessors preserve
    that local compatibility while ``keys()`` and JSON serialization retain
    only the contract fields.
    """

    def __init__(self, value: dict[str, Any], items: list[MetadataObservation]) -> None:
        super().__init__(value)
        self._items = items

    def __getitem__(self, key: str) -> Any:
        if key == "observationCount":
            return len(self._items)
        if key == "componentCount":
            return len({item.component.id for item in self._items})
        if key == "lastSeenAt":
            return _iso(max(item.observed_at for item in self._items))
        if key == "spans":
            spans = [
                _span_dict(item)
                for item in sorted(
                    self._items, key=lambda item: (item.observed_at, item.observation_id)
                )
                if item.trace and item.trace.span_id
            ]
            return _tree(spans)
        return super().__getitem__(key)


def _run_status(observation: MetadataObservation) -> str:
    value = observation.dimensions.get("status", observation.dimensions.get("outcome", "unknown"))
    return {
        "completed": "succeeded",
        "success": "succeeded",
        "error": "failed",
        "canceled": "cancelled",
    }.get(
        value,
        value
        if value in {"queued", "running", "succeeded", "failed", "cancelled"}
        else _normalize_outcome(observation),
    )


def _normalize_outcome(observation: MetadataObservation) -> str:
    # Prefer the explicit outcome dimension and fall back to legacy status.
    # This exact alias map is shared by grouping, filtering, and the in-memory
    # reference adapter.
    value = (
        observation.dimensions.get("outcome") or observation.dimensions.get("status") or "unknown"
    ).casefold()
    return {
        "success": "succeeded",
        "completed": "succeeded",
        "ok": "succeeded",
        "error": "failed",
        "canceled": "cancelled",
    }.get(value, value if value in {"succeeded", "failed", "cancelled"} else "unknown")


def _percentile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    index = (len(values) - 1) * fraction
    lower = int(index)
    upper = min(lower + 1, len(values) - 1)
    weight = index - lower
    return values[lower] + (values[upper] - values[lower]) * weight


def _span_dict(item: MetadataObservation) -> dict[str, Any]:
    trace = item.trace
    assert trace is not None and trace.span_id is not None
    return {
        "spanId": trace.span_id,
        "parentSpanId": trace.parent_span_id,
        "componentId": item.component.id,
        "operation": item.operation,
        "durationMs": (
            item.measurement.value
            if canonical_measurement_unit(item.measurement.name, item.measurement.unit)
            == "milliseconds"
            else None
        ),
        "outcome": _normalize_outcome(item),
        "startedAt": _iso(item.observed_at),
        "children": [],
        "partial": False,
    }


def _observation_dict(item: MetadataObservation) -> dict[str, Any]:
    return {
        "observationId": item.observation_id,
        "observedAt": _iso(item.observed_at),
        "componentId": item.component.id,
        "componentVersion": item.component.version,
        "operation": item.operation,
        "measurement": {
            "name": item.measurement.name,
            "value": item.measurement.value,
            "unit": canonical_measurement_unit(
                item.measurement.name, item.measurement.unit
            ),
        },
        "outcome": _normalize_outcome(item),
        "deploymentId": item.deployment.deployment_id,
        "serviceRole": item.service_role,
        "capturePolicy": item.capture_policy,
    }


def _tree(spans: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Build a deterministic forest without dropping invalid lineage.

    Telemetry can arrive out of order or with malformed parent references. A
    cyclic parent chain must not make the affected nodes unreachable, so edges
    within a detected cycle are detached and each cycle member becomes a root.
    Orphan and cyclic traces are marked partial on every returned span.
    """

    ordered = sorted(
        spans,
        key=lambda item: (str(item.get("startedAt") or ""), str(item["spanId"])),
    )
    by_id = {str(item["spanId"]): item for item in ordered}
    for span in ordered:
        span["children"] = []
        span["partial"] = False

    orphan_nodes: set[str] = set()
    cycle_nodes: set[str] = set()
    complete: set[str] = set()
    for start in by_id:
        if start in complete:
            continue
        path: list[str] = []
        path_index: dict[str, int] = {}
        current = start
        while current in by_id and current not in complete:
            if current in path_index:
                cycle_nodes.update(path[path_index[current] :])
                break
            path_index[current] = len(path)
            path.append(current)
            parent = by_id[current].get("parentSpanId")
            if not parent:
                break
            parent_id = str(parent)
            if parent_id not in by_id:
                orphan_nodes.add(current)
                break
            if parent_id == current:
                cycle_nodes.add(current)
                break
            current = parent_id
        complete.update(path)

    partial = bool(orphan_nodes or cycle_nodes)
    roots: list[dict[str, Any]] = []
    for span in ordered:
        span_id = str(span["spanId"])
        parent = span.get("parentSpanId")
        parent_id = str(parent) if parent else None
        in_cycle_edge = span_id in cycle_nodes and parent_id in cycle_nodes
        if parent_id in by_id and parent_id != span_id and not in_cycle_edge:
            cast(list[dict[str, Any]], by_id[parent_id]["children"]).append(span)
        else:
            roots.append(span)

    for span in ordered:
        children = cast(list[dict[str, Any]], span["children"])
        children.sort(key=lambda item: (str(item.get("startedAt") or ""), str(item["spanId"])))
        span["partial"] = partial
    roots.sort(key=lambda item: (str(item.get("startedAt") or ""), str(item["spanId"])))
    return roots


# Public aliases for sibling query modules; the implementation names stay
# private so the moved code is unchanged.
ReferenceRunDetail = _ReferenceRunDetail
UUID_RE = _UUID_RE
iso = _iso
matches = _matches
normalize_outcome = _normalize_outcome
percentile = _percentile
run_dict = _run_dict
run_status = _run_status
span_dict = _span_dict
sql_time = _sql_time
tree = _tree
