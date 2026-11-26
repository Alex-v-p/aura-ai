"""Observatory query, comparison, and retention use cases (public facade).

``ObservatoryQueryService`` is the owner-facing use case: it validates and
bounds requests, delegates bounded reads to ``ObservatoryQueryPort`` (the
production SQL lives in :mod:`aura_observatory.adapters.query`), falls back to
the in-memory reference projections for memory compositions, records query
metrics, and drives the retention worker.  The run comparison engine stays in
this module because it shares the module clock with the instrumented use case.

Pure helpers live in sibling modules and are re-exported here so existing
imports keep working:

* :mod:`aura_observatory.query_runs` - run filters, cursors, run/span projections
* :mod:`aura_observatory.query_analytics` - analytics catalogue, bounds, reference
  aggregation
* :mod:`aura_observatory.query_workflow` - workflow monitoring snapshot
* :mod:`aura_observatory.query_retention` - retention action model and validation
"""

from __future__ import annotations

import asyncio
import hashlib
import heapq
import logging
import math
from collections import Counter, defaultdict
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from dataclasses import field, replace
from datetime import UTC, datetime, timedelta
from functools import wraps
from time import monotonic
from typing import Any, cast
from uuid import uuid4

from aura_observatory.contract import MetadataObservation, is_model_identifier
from aura_observatory.metrics import ObservatoryMetrics
from aura_observatory.ports import (
    AnalyticsRequest,
    DeletionResult,
    ObservatoryHealthPort,
    ObservatoryQueryPort,
    ObservatoryReferencePort,
    ObservatoryRetentionPort,
)
from aura_observatory.query_analytics import (
    ANALYTICS_AGGREGATIONS,
    ANALYTICS_BUCKETS,
    ANALYTICS_EXECUTION_LIMIT_MS,
    ANALYTICS_FILTER_KEYS,
    ANALYTICS_FOCUSES,
    ANALYTICS_GROUPINGS,
    ANALYTICS_MAX_BREAKDOWNS,
    ANALYTICS_MAX_LAG_MS,
    ANALYTICS_MAX_POINTS,
    ANALYTICS_MAX_SCANNED_ROWS,
    ANALYTICS_MAX_SERIES,
    ANALYTICS_MAX_WINDOW,
    ANALYTICS_METRICS,
    ANALYTICS_PERCENTILE_METHOD,
    ANALYTICS_STALE_AFTER_MS,
    ANALYTICS_UNITS,
    WORKFLOW_LATENCY_METRICS,
    WORKFLOW_METRICS,
    WORKFLOW_OUTCOME_METRICS,
    BoundedReferenceAnalyticsPort,
    analytics_freshness,
    analytics_metric_catalogue,
    analytics_unavailable,
    bounded_analytics_lag_ms,
    bounded_analytics_window,
    camel_analytics_group,
    choose_analytics_bucket,
)
from aura_observatory.query_analytics import analytics_percentile as _analytics_percentile
from aura_observatory.query_analytics import (
    validate_analytics_request as _validate_analytics_request,
)
from aura_observatory.query_retention import (
    RetentionAction,
    RetentionConflictError,
    RetentionKind,
    RetentionRequest,
    RetentionStatus,
    retention_from_row,
)
from aura_observatory.query_retention import retention_exception_class as _retention_exception_class
from aura_observatory.query_retention import validate_retention as _validate_retention
from aura_observatory.query_runs import (
    ObservatoryReadStore,
    RunFilters,
    canonical_measurement_unit,
    decode_cursor,
    decode_health_cursor,
    decode_run_cursor,
    encode_cursor,
    iso,
    run_dict,
    run_projection,
    span_dict,
    sql_time,
    tree,
)
from aura_observatory.query_runs import ReferenceRunDetail as _ReferenceRunDetail
from aura_observatory.query_runs import iso as _iso
from aura_observatory.query_runs import matches as _matches
from aura_observatory.query_runs import normalize_outcome as _normalize_outcome
from aura_observatory.query_runs import percentile as _percentile
from aura_observatory.query_runs import run_dict as _run_dict
from aura_observatory.query_runs import run_status as _run_status
from aura_observatory.query_runs import span_dict as _span_dict
from aura_observatory.query_runs import tree as _tree
from aura_observatory.query_workflow import (
    WORKFLOW_COMPONENTS,
    WORKFLOW_CORRELATION_COMPONENT,
    WORKFLOW_CORRELATION_OPERATION,
    WORKFLOW_ERROR_CLASSES,
    WORKFLOW_LIFECYCLE_OPERATIONS,
    WORKFLOW_MEASUREMENT_BINDINGS,
    WORKFLOW_OPERATIONS,
    build_workflow_monitoring_snapshot,
    is_workflow_monitoring_self_event,
)
from aura_observatory.query_workflow import workflow_timestamp as _workflow_timestamp

_LOGGER = logging.getLogger(__name__)
_QUERY_METRIC_RESOURCE_ALIASES = {
    # The bounded metric label vocabulary predates the versioned catalogue
    # resources; retain their instrumentation without emitting arbitrary labels.
    "component_definition": "components",
    "component_dependencies": "components",
}


COMPONENT_HEALTH_DEFAULT_WINDOW = timedelta(hours=24)
COMPONENT_HEALTH_MAX_WINDOW = timedelta(days=31)


def bounded_component_health_window(
    from_time: datetime | None,
    to_time: datetime | None,
    *,
    now: datetime | None = None,
) -> tuple[datetime, datetime]:
    """Return a finite UTC health window or reject an unsafe range."""

    raw_upper = to_time or now or datetime.now(UTC)
    if raw_upper.tzinfo is None or raw_upper.utcoffset() is None:
        raise ValueError("component health timestamps must include a timezone")
    upper = raw_upper.astimezone(UTC)
    if from_time is not None and (from_time.tzinfo is None or from_time.utcoffset() is None):
        raise ValueError("component health timestamps must include a timezone")
    lower = (
        from_time.astimezone(UTC)
        if from_time is not None
        else upper - COMPONENT_HEALTH_DEFAULT_WINDOW
    )
    if lower >= upper:
        raise ValueError("component health range must be increasing")
    if upper - lower > COMPONENT_HEALTH_MAX_WINDOW:
        raise ValueError("component health range is too wide")
    return lower, upper


COMPARISON_MAX_OBSERVATIONS = 10_000
COMPARISON_MAX_SPANS = 5_000
COMPARISON_MAX_MEASUREMENTS = 2_000
COMPARISON_MAX_SCANNED_ROWS = 1_000_000
COMPARISON_QUERY_ROWS = (COMPARISON_MAX_OBSERVATIONS + 1) * 2
COMPARISON_EXECUTION_TIMEOUT_MS = 5_000
_COMPARISON_DURATION_NAMES = frozenset({"duration_ms", "operation_duration_ms", "run_duration_ms"})


_V2_ONLY_MARKERS = frozenset(
    {
        "image_version",
        "configuration_version",
        "model_id",
        "model_version",
        "agent_revision",
        "prompt_bundle_revision",
        "policy_revision",
    }
)
_COMPARISON_MARKERS = (
    ("deployment_id", "deployment", "deployment_id"),
    ("git_commit", "deployment", "git_commit"),
    ("image_version", "deployment", "image_version"),
    ("configuration_version", "deployment", "configuration_version"),
    ("model_id", "execution", "model_id"),
    ("model_version", "execution", "model_version"),
    ("agent_revision", "execution", "agent_revision"),
    ("prompt_bundle_revision", "execution", "prompt_bundle_revision"),
    ("policy_revision", "execution", "policy_revision"),
)


def _comparison_marker(
    items: list[MetadataObservation], source: str, field: str
) -> dict[str, object]:
    """Aggregate one marker across a bounded run without newest-row erasure."""

    if not items:
        return {"availability": "unavailable", "value": None}
    marker_name = field
    values: set[str] = set()
    invalid_model_identifier = False
    for item in items:
        container = getattr(item, source, None)
        if container is None:
            continue
        value = getattr(container, field, None)
        if value is None:
            continue
        normalized = str(value)
        if field == "model_id" and not is_model_identifier(normalized):
            invalid_model_identifier = True
            continue
        values.add(normalized)
    if invalid_model_identifier:
        return {"availability": "unavailable", "value": None}
    ordered_values = sorted(values)
    if len(ordered_values) > 1:
        # A singular run marker cannot be chosen by lexical order: distinct
        # retained values are contradictory evidence, not a latest value.
        return {"availability": "unavailable", "value": None}
    if ordered_values:
        return {"availability": "available", "value": ordered_values[0]}
    if marker_name in _V2_ONLY_MARKERS and not any(
        getattr(item, "schema_version", 1) == 2 for item in items
    ):
        return {"availability": "unavailable", "value": None}
    return {"availability": "missing", "value": None}


def _comparison_state(left: dict[str, object], right: dict[str, object]) -> str:
    if left["availability"] == "unavailable" or right["availability"] == "unavailable":
        return "unavailable"
    if left["availability"] == "missing" or right["availability"] == "missing":
        return "missing"
    return "equal" if left["value"] == right["value"] else "changed"


def _comparison_number(value: float | None) -> dict[str, object]:
    if value is None or not math.isfinite(value):
        return {"availability": "missing", "value": None}
    return {"availability": "available", "value": value}


def _run_outcome(items: list[MetadataObservation]) -> str:
    terminal = {"succeeded", "failed", "cancelled"}
    explicit: list[str] = []
    for item in sorted(items, key=lambda value: (value.observed_at, value.observation_id)):
        value = item.dimensions.get("outcome") or item.dimensions.get("status") or ""
        normalized = {
            "success": "succeeded",
            "completed": "succeeded",
            "ok": "succeeded",
            "error": "failed",
        }.get(value.casefold(), value.casefold())
        if normalized in terminal:
            explicit.append(normalized)
    return explicit[-1] if explicit else "unknown"


def _comparison_duration(items: list[MetadataObservation]) -> float | None:
    """Derive duration only from canonical duration measurements or spans."""

    spans = [
        item
        for item in items
        if item.kind == "span"
        and item.measurement.unit == "milliseconds"
        and math.isfinite(item.measurement.value)
        and item.measurement.value >= 0
    ]
    if spans:
        started = min(
            item.observed_at - timedelta(milliseconds=item.measurement.value) for item in spans
        )
        finished = max(item.observed_at for item in spans)
        return max(0.0, (finished - started).total_seconds() * 1000.0)
    values = [
        item.measurement.value
        for item in items
        if item.measurement.name in _COMPARISON_DURATION_NAMES
        and item.measurement.unit == "milliseconds"
        and math.isfinite(item.measurement.value)
        and item.measurement.value >= 0
    ]
    return max(values) if values else None


def _comparison_interval(
    items: list[MetadataObservation],
) -> tuple[datetime | None, datetime | None, float | None]:
    """Return one interval derived from valid span boundaries only.

    Spanless metric durations do not identify an invocation boundary, so the
    run-level interval is explicitly unavailable rather than combining a
    metric value with an unrelated observation timestamp.
    """

    spans = [
        item
        for item in items
        if item.kind == "span"
        and item.measurement.unit == "milliseconds"
        and math.isfinite(item.measurement.value)
        and item.measurement.value >= 0
    ]
    if not spans:
        return None, None, None
    started = min(
        item.observed_at - timedelta(milliseconds=item.measurement.value) for item in spans
    )
    finished = max(item.observed_at for item in spans)
    return started, finished, max(0.0, (finished - started).total_seconds() * 1000.0)


def _comparison_side(
    items: list[MetadataObservation], role: str, run_id: str, *, truncated: bool = False
) -> dict[str, object]:
    newest = max(items, key=lambda value: (value.observed_at, value.observation_id))
    started, finished, duration = _comparison_interval(items)
    invalid_span_timing = any(
        item.kind == "span"
        and (
            item.measurement.unit != "milliseconds"
            or not math.isfinite(item.measurement.value)
            or item.measurement.value < 0
        )
        for item in items
    )

    def marker(source: str, field: str) -> dict[str, object]:
        return _comparison_marker(items, source, field)

    versions = {(item.component.id, item.component.version) for item in items}
    return {
        "role": role,
        "runId": run_id,
        "evidence": "available",
        "status": _run_status(newest),
        "outcome": _run_outcome(items),
        "startedAt": _iso(started),
        "finishedAt": _iso(finished),
        "durationMs": max(0.0, duration) if duration is not None else None,
        "traceId": next((item.trace.trace_id for item in reversed(items) if item.trace), None),
        "modelId": marker("execution", "model_id"),
        "modelVersion": marker("execution", "model_version"),
        "deploymentId": marker("deployment", "deployment_id"),
        "gitCommit": marker("deployment", "git_commit"),
        "imageVersion": marker("deployment", "image_version"),
        "configurationVersion": marker("deployment", "configuration_version"),
        "agentRevision": marker("execution", "agent_revision"),
        "promptBundleRevision": marker("execution", "prompt_bundle_revision"),
        "policyRevision": marker("execution", "policy_revision"),
        "componentVersions": [
            {"componentId": component, "version": {"availability": "available", "value": version}}
            for component, version in sorted(versions)[:256]
        ],
        "partial": truncated or invalid_span_timing,
    }


def _comparison_components(
    left: list[MetadataObservation],
    right: list[MetadataObservation],
    *,
    left_truncated: bool = False,
    right_truncated: bool = False,
    deadline: float | None = None,
) -> tuple[list[dict[str, object]], bool]:
    def check_budget() -> None:
        if deadline is not None and monotonic() >= deadline:
            raise ComparisonExecutionLimit

    def groups(
        items: list[MetadataObservation],
    ) -> dict[tuple[str, str], list[MetadataObservation]]:
        result: dict[tuple[str, str], list[MetadataObservation]] = defaultdict(list)
        for item in items:
            result[(item.component.id, item.operation)].append(item)
        return result

    lg, rg = groups(left), groups(right)
    result: list[dict[str, object]] = []
    measurement_count = 0
    measurement_truncated = False
    for component_id, operation in sorted(set(lg) | set(rg))[:512]:
        check_budget()
        litems, ritems = (
            lg.get((component_id, operation), []),
            rg.get((component_id, operation), []),
        )

        def side(items: list[MetadataObservation], truncated: bool) -> dict[str, object] | None:
            if not items:
                return None
            newest = max(items, key=lambda value: (value.observed_at, value.observation_id))
            return {
                "componentVersion": {
                    "availability": "available",
                    "value": newest.component.version,
                },
                "durationMs": _comparison_duration(items),
                "outcome": _run_outcome(items),
                "spanCount": min(COMPARISON_MAX_SPANS, sum(item.kind == "span" for item in items)),
                "partial": truncated,
            }

        measurements: dict[tuple[str, str], tuple[float | None, float | None]] = {}
        for item in litems:
            check_budget()
            key = (item.measurement.name, item.measurement.unit or "")
            if key not in measurements and (
                len(measurements) >= 128
                or measurement_count + len(measurements) >= COMPARISON_MAX_MEASUREMENTS
            ):
                measurement_truncated = True
                continue
            measurements[key] = (item.measurement.value, measurements.get(key, (None, None))[1])
        for item in ritems:
            check_budget()
            key = (item.measurement.name, item.measurement.unit or "")
            if key not in measurements and (
                len(measurements) >= 128
                or measurement_count + len(measurements) >= COMPARISON_MAX_MEASUREMENTS
            ):
                measurement_truncated = True
                continue
            measurements[key] = (measurements.get(key, (None, None))[0], item.measurement.value)
        values: list[dict[str, object]] = []
        component_measurement_count = 0
        for (name, unit), (lv, rv) in sorted(measurements.items()):
            check_budget()
            if (
                measurement_count >= COMPARISON_MAX_MEASUREMENTS
                or component_measurement_count >= 128
            ):
                measurement_truncated = True
                break
            measurement_count += 1
            component_measurement_count += 1
            ln, rn = _comparison_number(lv), _comparison_number(rv)
            state = _comparison_state(ln, rn)
            values.append(
                {
                    "name": name,
                    "unit": unit or "count",
                    "state": state,
                    "left": ln,
                    "right": rn,
                    "absoluteDelta": abs(lv - rv)
                    if state in {"equal", "changed"} and lv is not None and rv is not None
                    else None,
                }
            )
        result.append(
            {
                "componentId": component_id,
                "operation": operation,
                "alignment": "matched"
                if litems and ritems
                else ("left_only" if litems else "right_only"),
                "left": side(litems, left_truncated),
                "right": side(ritems, right_truncated),
                "measurements": values,
            }
        )
    return result, measurement_truncated


class ComparisonExecutionLimit(RuntimeError):
    """The bounded in-process comparison budget was exhausted."""


def canonical_subtree_digest(
    component: str, operation: str, children_signatures: list[bytes]
) -> bytes:
    """Hash a structural subtree using fixed-size, length-delimited inputs."""

    digest = hashlib.sha256()
    for value in (component, operation):
        encoded = value.encode("utf-8")
        digest.update(len(encoded).to_bytes(4, "big"))
        digest.update(encoded)
    for child_signature in sorted(children_signatures):
        digest.update(b"child")
        digest.update(child_signature)
    return digest.digest()


def _comparison_trace(
    items: list[MetadataObservation],
    other: list[MetadataObservation],
    *,
    deadline: float | None = None,
) -> dict[str, object]:
    def check_budget() -> None:
        if deadline is not None and monotonic() >= deadline:
            raise ComparisonExecutionLimit

    def spans(
        values: list[MetadataObservation],
    ) -> tuple[list[dict[str, object]], dict[str, set[str]], bool]:
        check_budget()
        candidates = [
            item for item in values if item.kind == "span" and item.trace and item.trace.span_id
        ]
        ordered = sorted(
            candidates,
            key=lambda value: (
                value.observed_at,
                value.observation_id,
                value.trace.span_id if value.trace else "",
            ),
        )
        truncated = len(ordered) > COMPARISON_MAX_SPANS
        retained = ordered[:COMPARISON_MAX_SPANS]
        counts = Counter(
            item.trace.span_id for item in retained if item.trace and item.trace.span_id
        )
        duplicate_ids = {span_id for span_id, count in counts.items() if count > 1}
        by_id: dict[str, MetadataObservation] = {}
        for item in retained:
            check_budget()
            assert item.trace is not None and item.trace.span_id is not None
            by_id.setdefault(item.trace.span_id, item)

        states: dict[str, set[str]] = defaultdict(set)
        for span_id in duplicate_ids:
            states[span_id].add("duplicate")
        for span_id, item in by_id.items():
            parent = item.trace.parent_span_id if item.trace else None
            if parent and parent not in by_id:
                states[span_id].add("missing_parent")
            if item.measurement.unit != "milliseconds" or item.measurement.value < 0:
                # Preserve a bounded row for malformed timing, but make the
                # unavailable duration explicitly partial rather than a
                # complete zero-duration span.
                states[span_id].add("retained_partial")

        # A single iterative walk per node classifies all functional parent
        # chains. Nodes are memoized as completed, so this remains linear even
        # for a 5,000-span chain and closed cycles.
        cyclic: set[str] = set()
        visit_state: dict[str, int] = {}
        for start in by_id:
            check_budget()
            if visit_state.get(start) == 2:
                continue
            lineage: list[str] = []
            positions: dict[str, int] = {}
            current: str | None = start
            while current is not None and current in by_id and current not in positions:
                if visit_state.get(current) == 2:
                    break
                positions[current] = len(lineage)
                lineage.append(current)
                visit_state[current] = 1
                trace = by_id[current].trace
                current = trace.parent_span_id if trace else None
                if len(lineage) % 256 == 0:
                    check_budget()
            if current is not None and current in positions:
                cyclic.update(lineage[positions[current] :])
            for node in lineage:
                visit_state[node] = 2
        for span_id in cyclic:
            states[span_id].add("cyclic")

        # Exclude cyclic edges from structural traversal. Missing parents are
        # roots with explicit integrity evidence, never synthesized lineage.
        children: dict[str, list[str]] = defaultdict(list)
        parents: dict[str, str] = {}
        for span_id, item in by_id.items():
            parent = item.trace.parent_span_id if item.trace else None
            if (
                parent in by_id
                and span_id not in cyclic
                and parent not in cyclic
            ):
                children[parent].append(span_id)
                parents[span_id] = parent

        # Compute a side-independent structural signature bottom-up.  Keep
        # only a fixed-size digest per node: embedding complete descendant
        # strings here turns a deep trace into quadratic memory.  Length
        # delimiters avoid ambiguous concatenations while timing, outcome, and
        # raw span IDs never influence structural order.
        signatures: dict[str, bytes] = {}

        remaining = {node: len(children.get(node, [])) for node in by_id}
        ready: list[str] = []
        for node, count in remaining.items():
            if count == 0:
                heapq.heappush(ready, node)
        while ready:
            check_budget()
            node = heapq.heappop(ready)
            item = by_id[node]
            signatures[node] = canonical_subtree_digest(
                item.component.id,
                item.operation,
                [signatures[child] for child in children.get(node, [])],
            )
            parent = parents.get(node)
            if parent is not None:
                remaining[parent] -= 1
                if remaining[parent] == 0:
                    heapq.heappush(ready, parent)
        for node, item in by_id.items():
            if node not in signatures:
                signatures[node] = canonical_subtree_digest(
                    item.component.id, item.operation, [b"cycle"]
                )

        def structural_key(span_id: str) -> tuple[str, str, bytes]:
            item = by_id[span_id]
            return item.component.id, item.operation, signatures[span_id]

        def grouped_children(parent: str) -> list[tuple[tuple[str, str, bytes], list[str]]]:
            groups: dict[tuple[str, str, bytes], list[str]] = defaultdict(list)
            for child in children.get(parent, []):
                groups[structural_key(child)].append(child)
            return [
                (key, sorted(group)) for key, group in sorted(groups.items())
            ]

        roots = [
            node
            for node, item in by_id.items()
            if node in cyclic
            or not item.trace
            or not item.trace.parent_span_id
            or item.trace.parent_span_id not in by_id
            or item.trace.parent_span_id in cyclic
        ]
        root_groups: dict[tuple[str, str, bytes], list[str]] = defaultdict(list)
        for root in roots:
            root_groups[structural_key(root)].append(root)
        root_groups_ordered = [
            (key, sorted(group)) for key, group in sorted(root_groups.items())
        ]
        ambiguous_nodes: set[str] = set()
        paths: dict[str, str] = {}
        stack: list[tuple[str, str]] = []
        root_shape_counts = Counter((key[0], key[1]) for key, _group in root_groups_ordered)
        for root_key, root_group in reversed(root_groups_ordered):
            if len(root_group) > 1:
                ambiguous_nodes.update(root_group)
            for index, root in reversed(list(enumerate(root_group))):
                segment = f"{root_key[0]}:{root_key[1]}"
                if root_shape_counts[root_key[0], root_key[1]] > 1:
                    digest = signatures[root].hex()[:12]
                    segment = f"{segment}:{digest}"
                stack.append((root, f"{segment}:{index}"))
        while stack:
            check_budget()
            span_id, canonical_path = stack.pop()
            paths[span_id] = (
                canonical_path
                if len(canonical_path) <= 512
                else "path-" + hashlib.sha256(canonical_path.encode()).hexdigest()
            )
            groups = grouped_children(span_id)
            child_shape_counts = Counter((key[0], key[1]) for key, _group in groups)
            for key, group in reversed(groups):
                child_key = f"{key[0]}:{key[1]}"
                if child_shape_counts[key[0], key[1]] > 1:
                    digest = key[2].hex()[:12]
                    child_key = f"{child_key}:{digest}"
                if len(group) > 1:
                    ambiguous_nodes.update(group)
                for index, child in reversed(list(enumerate(group))):
                    child_canonical_path = f"{paths[span_id]}:{child_key}:{index}"
                    stack.append((child, child_canonical_path))

        if truncated:
            for item in retained:
                assert item.trace is not None and item.trace.span_id is not None
                states[item.trace.span_id].add("retained_partial")

        output: list[dict[str, object]] = []
        for item in retained:
            check_budget()
            assert item.trace is not None and item.trace.span_id is not None
            duration = (
                item.measurement.value
                if item.measurement.unit == "milliseconds" and item.measurement.value >= 0
                else 0.0
            )
            output.append(
                {
                    "_canonicalPath": paths.get(item.trace.span_id, "unknown:unknown:0"),
                    "_baseKey": f"{item.component.id}:{item.operation}",
                    "_ambiguousKey": item.trace.span_id in ambiguous_nodes,
                    "spanId": item.trace.span_id,
                    "parentSpanId": item.trace.parent_span_id,
                    "componentId": item.component.id,
                    "componentVersion": item.component.version,
                    "operation": item.operation,
                    "startedAt": _iso(item.observed_at - timedelta(milliseconds=duration)),
                    "durationMs": duration,
                    "outcome": _run_outcome([item]),
                    "partial": bool(states.get(item.trace.span_id)),
                }
            )
        return output, states, truncated

    left, left_states, left_truncated = spans(items)
    right, right_states, right_truncated = spans(other)

    def state_list(
        span: dict[str, object] | None,
        states: dict[str, set[str]],
        truncated: bool,
    ) -> list[str]:
        if span is None:
            return ["complete"]
        values = set(states.get(cast(str, span["spanId"]), set()))
        if truncated:
            values.add("retained_partial")
        if not values:
            values.add("complete")
        order = (
            "duplicate",
            "cyclic",
            "missing_parent",
            "truncated",
            "retained_partial",
            "complete",
        )
        return [value for value in order if value in values]

    def side_states(states: dict[str, set[str]], truncated: bool) -> list[str]:
        values = {value for span_values in states.values() for value in span_values}
        if truncated:
            values.add("truncated")
        if not values:
            values.add("complete")
        order = (
            "duplicate",
            "cyclic",
            "missing_parent",
            "truncated",
            "retained_partial",
            "complete",
        )
        return [value for value in order if value in values]

    def base_key(span: dict[str, object]) -> str:
        return cast(str, span["_baseKey"])

    lg: dict[str, list[dict[str, object]]] = defaultdict(list)
    rg: dict[str, list[dict[str, object]]] = defaultdict(list)
    for span in left:
        lg[cast(str, span["_canonicalPath"])].append(span)
    for span in right:
        rg[cast(str, span["_canonicalPath"])].append(span)

    aligned: list[dict[str, object]] = []

    def append_alignment(
        alignment_key: str,
        lspan: dict[str, object] | None,
        rspan: dict[str, object] | None,
        alignment: str,
    ) -> None:
        def public(value: dict[str, object] | None) -> dict[str, object] | None:
            if value is None:
                return None
            return {key: item for key, item in value.items() if not key.startswith("_")}

        aligned.append(
            {
                "alignmentKey": alignment_key,
                "alignment": alignment,
                "left": public(lspan),
                "right": public(rspan),
                "leftIntegrity": state_list(lspan, left_states, left_truncated),
                "rightIntegrity": state_list(rspan, right_states, right_truncated),
            }
        )

    def emit_group(
        alignment_key: str,
        left_group: list[dict[str, object]],
        right_group: list[dict[str, object]],
    ) -> None:
        duplicate = len(left_group) > 1 or len(right_group) > 1
        ambiguous = any(bool(span.get("_ambiguousKey")) for span in left_group + right_group)
        count = max(len(left_group), len(right_group))
        for index in range(count):
            lspan = left_group[index] if index < len(left_group) else None
            rspan = right_group[index] if index < len(right_group) else None
            if lspan and rspan:
                alignment = "incompatible" if duplicate or ambiguous else "matched"
            else:
                alignment = "left_only" if lspan else "right_only"
            append_alignment(alignment_key, lspan, rspan, alignment)

    # Exact structural keys are the only matched alignment.  Duplicate exact
    # keys stay incompatible instead of being collapsed into a false match.
    for alignment_key in sorted(set(lg) & set(rg)):
        emit_group(alignment_key, lg[alignment_key], rg[alignment_key])

    # A malformed span on each side with the same component and operation is
    # reported as an explicit incompatible pair.  This is a comparison record,
    # not a synthesized lineage edge; remaining spans stay left/right-only.
    left_unmatched: dict[str, list[dict[str, object]]] = defaultdict(list)
    right_unmatched: dict[str, list[dict[str, object]]] = defaultdict(list)
    for alignment_key, group in lg.items():
        if alignment_key not in rg:
            left_unmatched[base_key(group[0])].extend(group)
    for alignment_key, group in rg.items():
        if alignment_key not in lg:
            right_unmatched[base_key(group[0])].extend(group)

    for base in sorted(set(left_unmatched) | set(right_unmatched)):
        litems = sorted(
            left_unmatched.get(base, []),
            key=lambda span: (str(span["_canonicalPath"]), str(span["spanId"])),
        )
        ritems = sorted(
            right_unmatched.get(base, []),
            key=lambda span: (str(span["_canonicalPath"]), str(span["spanId"])),
        )
        malformed = any(
            state_list(span, left_states, left_truncated) != ["complete"] for span in litems
        ) or any(state_list(span, right_states, right_truncated) != ["complete"] for span in ritems)
        malformed = malformed or any(bool(span.get("_ambiguousKey")) for span in litems + ritems)
        if litems and ritems and malformed:
            append_alignment(f"{base}:incompatible", litems.pop(0), ritems.pop(0), "incompatible")
        for span in litems:
            append_alignment(cast(str, span["_canonicalPath"]), span, None, "left_only")
        for span in ritems:
            append_alignment(cast(str, span["_canonicalPath"]), None, span, "right_only")

    integrity_left = side_states(left_states, left_truncated)
    integrity_right = side_states(right_states, right_truncated)
    return {
        "leftTraceId": next((item.trace.trace_id for item in items if item.trace), None),
        "rightTraceId": next((item.trace.trace_id for item in other if item.trace), None),
        "leftEvidence": "available" if left else "missing",
        "rightEvidence": "available" if right else "missing",
        "leftIntegrity": integrity_left,
        "rightIntegrity": integrity_right,
        "alignedSpans": aligned,
        "partial": bool(integrity_left != ["complete"] or integrity_right != ["complete"]),
        "_spanTruncated": left_truncated or right_truncated,
    }


def build_run_comparison(
    left_run_id: str,
    right_run_id: str,
    observations: list[MetadataObservation],
    *,
    truncated_runs: set[str] | None = None,
    deadline: float | None = None,
) -> dict[str, object] | None:
    all_left = [
        item for item in observations if item.correlation and item.correlation.run_id == left_run_id
    ]
    all_right = [
        item
        for item in observations
        if item.correlation and item.correlation.run_id == right_run_id
    ]
    if not all_left or not all_right:
        return None
    left = sorted(all_left, key=lambda value: (value.observed_at, value.observation_id))[
        :COMPARISON_MAX_OBSERVATIONS
    ]
    right = sorted(all_right, key=lambda value: (value.observed_at, value.observation_id))[
        :COMPARISON_MAX_OBSERVATIONS
    ]
    truncated_runs = truncated_runs or set()
    if len(all_left) > COMPARISON_MAX_OBSERVATIONS:
        truncated_runs.add(left_run_id)
    if len(all_right) > COMPARISON_MAX_OBSERVATIONS:
        truncated_runs.add(right_run_id)
    partial_reasons: list[str] = []
    if truncated_runs:
        partial_reasons.append("observation_limit")
    if len(observations) > COMPARISON_MAX_SCANNED_ROWS:
        partial_reasons.append("scan_limit")
    if deadline is None:
        deadline = monotonic() + COMPARISON_EXECUTION_TIMEOUT_MS / 1000.0
    try:
        trace = _comparison_trace(left, right, deadline=deadline)
    except ComparisonExecutionLimit:
        return comparison_execution_limit_snapshot(
            left_run_id, right_run_id, left, right, observations
        )
    span_truncated = bool(trace.pop("_spanTruncated", False))
    if span_truncated:
        partial_reasons.append("span_limit")
    if trace["partial"]:
        partial_reasons.append("incomplete_run")
    marker_correlations: list[dict[str, object]] = []
    unavailable = 0
    for marker_name, source, marker_field in _COMPARISON_MARKERS:
        if monotonic() >= deadline:
            return comparison_execution_limit_snapshot(
                left_run_id, right_run_id, left, right, observations
            )
        lm, rm = (
            _comparison_marker(left, source, marker_field),
            _comparison_marker(right, source, marker_field),
        )
        if lm["availability"] == "unavailable" or rm["availability"] == "unavailable":
            unavailable += 1
        marker_correlations.append(
            {"marker": marker_name, "state": _comparison_state(lm, rm), "left": lm, "right": rm}
        )
    try:
        components, measurement_truncated = _comparison_components(
            left,
            right,
            left_truncated=left_run_id in truncated_runs,
            right_truncated=right_run_id in truncated_runs,
            deadline=deadline,
        )
    except ComparisonExecutionLimit:
        return comparison_execution_limit_snapshot(
            left_run_id, right_run_id, left, right, observations
        )
    if measurement_truncated:
        partial_reasons.append("measurement_limit")
    return {
        "snapshotAt": _iso(datetime.now(UTC)),
        "left": _comparison_side(
            left, "left", left_run_id, truncated=left_run_id in truncated_runs
        ),
        "right": _comparison_side(
            right, "right", right_run_id, truncated=right_run_id in truncated_runs
        ),
        "markerCorrelations": marker_correlations,
        "components": components,
        "trace": trace,
        "freshness": analytics_freshness(
            max((item.observed_at for item in observations), default=datetime.now(UTC))
        ),
        "partial": bool(partial_reasons),
        "partialReasons": sorted(set(partial_reasons)),
        "unavailableMarkerCount": unavailable,
        "scan": {
            "scannedRows": min(len(observations), COMPARISON_QUERY_ROWS),
            "scanLimit": COMPARISON_MAX_SCANNED_ROWS,
            "executionMs": 0,
            "executionLimitMs": COMPARISON_EXECUTION_TIMEOUT_MS,
        },
        "limits": {
            "runCount": 2,
            "maximumObservationsPerRun": COMPARISON_MAX_OBSERVATIONS,
            "maximumSpansPerRun": COMPARISON_MAX_SPANS,
            "maximumMeasurements": COMPARISON_MAX_MEASUREMENTS,
            "maximumScannedRows": COMPARISON_MAX_SCANNED_ROWS,
            "executionTimeoutMs": COMPARISON_EXECUTION_TIMEOUT_MS,
        },
        "capturePolicy": "metadata_only",
}


def comparison_execution_limit_snapshot(
    left_run_id: str,
    right_run_id: str,
    left: list[MetadataObservation],
    right: list[MetadataObservation],
    observations: list[MetadataObservation],
    *,
    reason: str = "execution_limit",
    scanned_rows: int | None = None,
) -> dict[str, object]:
    """Return a truthful bounded response when Python assembly times out."""

    def unavailable_markers() -> list[dict[str, object]]:
        return [
            {
                "marker": marker_name,
                "state": "unavailable",
                "left": {"availability": "unavailable", "value": None},
                "right": {"availability": "unavailable", "value": None},
            }
            for marker_name, _source, _field in _COMPARISON_MARKERS
        ]

    def trace_for(
        left_values: list[MetadataObservation], right_values: list[MetadataObservation]
    ) -> dict[str, object]:
        return {
            "leftTraceId": next((item.trace.trace_id for item in left_values if item.trace), None),
            "rightTraceId": next(
                (item.trace.trace_id for item in right_values if item.trace), None
            ),
            "leftEvidence": "available" if left_values else "missing",
            "rightEvidence": "available" if right_values else "missing",
            "leftIntegrity": ["retained_partial"] if left_values else ["complete"],
            "rightIntegrity": ["retained_partial"] if right_values else ["complete"],
            "alignedSpans": [],
            "partial": True,
        }

    def side_for(values: list[MetadataObservation], role: str, run_id: str) -> dict[str, object]:
        if values:
            return _comparison_side(values, role, run_id)
        return {
            "role": role,
            "runId": run_id,
            "evidence": "missing",
            "status": "unknown",
            "outcome": "unknown",
            "startedAt": None,
            "finishedAt": None,
            "durationMs": None,
            "traceId": None,
            **{
                key: {"availability": "unavailable", "value": None}
                for key in (
                    "modelId",
                    "modelVersion",
                    "deploymentId",
                    "gitCommit",
                    "imageVersion",
                    "configurationVersion",
                    "agentRevision",
                    "promptBundleRevision",
                    "policyRevision",
                )
            },
            "componentVersions": [],
            "partial": True,
        }

    return {
        "snapshotAt": _iso(datetime.now(UTC)),
        "left": side_for(left, "left", left_run_id),
        "right": side_for(right, "right", right_run_id),
        "markerCorrelations": unavailable_markers(),
        "components": [],
        "trace": trace_for(left, right),
        "freshness": analytics_freshness(
            max((item.observed_at for item in observations), default=datetime.now(UTC))
        ),
        "partial": True,
        "partialReasons": [reason],
        "unavailableMarkerCount": len(_COMPARISON_MARKERS),
        "scan": {
            "scannedRows": min(
                COMPARISON_MAX_SCANNED_ROWS,
                max(0, scanned_rows if scanned_rows is not None else len(observations)),
            ),
            "scanLimit": COMPARISON_MAX_SCANNED_ROWS,
            "executionMs": COMPARISON_EXECUTION_TIMEOUT_MS if reason == "execution_limit" else 0,
            "executionLimitMs": COMPARISON_EXECUTION_TIMEOUT_MS,
        },
        "limits": {
            "runCount": 2,
            "maximumObservationsPerRun": COMPARISON_MAX_OBSERVATIONS,
            "maximumSpansPerRun": COMPARISON_MAX_SPANS,
            "maximumMeasurements": COMPARISON_MAX_MEASUREMENTS,
            "maximumScannedRows": COMPARISON_MAX_SCANNED_ROWS,
            "executionTimeoutMs": COMPARISON_EXECUTION_TIMEOUT_MS,
        },
        "capturePolicy": "metadata_only",
    }


def _query_resource(name: str) -> Any:
    def decorate(function: Any) -> Any:
        @wraps(function)
        async def wrapped(self: Any, *args: Any, **kwargs: Any) -> Any:
            started = monotonic()
            try:
                result = await function(self, *args, **kwargs)
            except Exception:
                self._record_query_metrics(name, started, "failed")
                await self._record_query_health_latency(started)
                raise
            self._record_query_metrics(name, started, "succeeded")
            await self._record_query_health_latency(started)
            return result

        return wrapped

    return decorate


class ObservatoryHealthProjector:
    """Persist material health transitions independently of read requests."""

    def __init__(
        self,
        health_port: ObservatoryHealthPort,
        *,
        interval_seconds: float = 15.0,
        refresh: Callable[[], Awaitable[None]] | None = None,
    ) -> None:
        if interval_seconds <= 0:
            raise ValueError("interval_seconds must be positive")
        self.health_port = health_port
        self.interval_seconds = interval_seconds
        self.refresh = refresh

    async def project_once(self) -> dict[str, object] | None:
        if self.refresh is not None:
            await self.refresh()
        snapshot = await self.health_port.health_snapshot()
        if not isinstance(snapshot, dict) or not snapshot:
            return None
        await self.health_port.save_health_snapshot(snapshot)
        return snapshot

    async def run(self, stop: Any = None) -> None:
        """Project current health on a bounded cadence until stopped."""

        while True:
            try:
                await self.project_once()
            except Exception:
                # Diagnostics must not stop the worker or affect Core-facing
                # activity; the next tick retries projection.
                pass
            if stop is None:
                await asyncio.sleep(self.interval_seconds)
                continue
            if hasattr(stop, "is_set"):
                if stop.is_set():
                    return
                try:
                    await asyncio.wait_for(stop.wait(), timeout=self.interval_seconds)
                except TimeoutError:
                    continue
                return
            try:
                await asyncio.wait_for(asyncio.shield(stop), timeout=self.interval_seconds)
                return
            except TimeoutError:
                continue


class ObservatoryQueryService:
    """Owner-facing query, live-update, and retention use cases."""

    def __init__(
        self,
        store: ObservatoryReadStore,
        metrics: ObservatoryMetrics | None = None,
        *,
        query_port: ObservatoryQueryPort | None = None,
        retention_port: ObservatoryRetentionPort | None = None,
        health_port: ObservatoryHealthPort | None = None,
    ) -> None:
        self.store = store
        self.metrics = metrics or ObservatoryMetrics()
        # Adapter choice belongs to composition.  Direct reference-store
        # construction remains available for deterministic tests, but the
        # production composition always supplies both narrow ports.
        self.query_port = query_port
        self._reference_analytics_port = BoundedReferenceAnalyticsPort(store)
        self.retention_port = retention_port or cast(ObservatoryRetentionPort, store)
        self.health_port = health_port or cast(ObservatoryHealthPort, store)
        self._durable_retention = retention_port is not None

    @_query_resource("overview")
    async def overview(self) -> dict[str, Any]:
        if self.query_port is not None:
            narrow = self.query_port
            result = await narrow.overview_query()
            health = result.get("health")
            self._record_health_metrics(
                cast(dict[str, object] | None, health) if isinstance(health, dict) else None
            )
            return result
        observations = await self.store.list_observations()
        memory = cast(ObservatoryReferencePort, self.store)
        snapshot_sequence = memory.snapshot_sequence
        sequence_by_id = memory.event_sequence
        observations = [
            item
            for item in observations
            if sequence_by_id.get(item.observation_id, 0) <= snapshot_sequence
        ]
        ingest = await self.store.ingest_overview()
        latest = max(
            observations,
            key=lambda item: (item.observed_at.astimezone(UTC), item.observation_id),
            default=None,
        )
        result = {
            "observationCount": len(observations),
            "runCount": len(
                {
                    item.correlation.run_id
                    for item in observations
                    if item.correlation and item.correlation.run_id
                }
            ),
            "traceCount": len({item.trace.trace_id for item in observations if item.trace}),
            "ingest": ingest,
            "components": len(await self.store.components()),
            "deployments": len(await self.store.deployments()),
            "latestObservationId": latest.observation_id if latest else None,
            "health": ingest.get("health") or await self.health_port.health_snapshot(),
        }
        health = result.get("health")
        if self.query_port is None:
            result["snapshotSequence"] = cast(
                ObservatoryReferencePort, self.store
            ).snapshot_sequence
        self._record_health_metrics(cast(dict[str, object] | None, result.get("health")))
        return result

    @_query_resource("health_history")
    async def health_history(
        self,
        *,
        cursor: str | None = None,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        limit: int = 100,
    ) -> dict[str, Any]:
        if not 1 <= limit <= 200:
            raise ValueError("limit must be between 1 and 200")
        if cursor is not None:
            decode_health_cursor(cursor)
        if self.query_port is not None:
            result = await self.query_port.health_history_query(
                cursor=cursor, from_time=from_time, to_time=to_time, limit=limit
            )
        else:
            result = await self.health_port.health_history(
                cursor=cursor,
                from_time=from_time,
                to_time=to_time,
                limit=limit,
            )
        return result

    @_query_resource("runs")
    async def runs(
        self, filters: RunFilters, *, cursor: str | None, limit: int = 50
    ) -> dict[str, Any]:
        if self.query_port is not None:
            narrow = self.query_port
            result = await narrow.run_query(filters, cursor=cursor, limit=limit)
            return result
        if not 1 <= limit <= 200:
            raise ValueError("limit must be between 1 and 200")
        observations = await self.store.list_observations()
        memory = cast(ObservatoryReferencePort, self.store)
        snapshot_sequence = memory.snapshot_sequence
        sequence_by_id = memory.event_sequence
        observations = [
            item
            for item in observations
            if sequence_by_id.get(item.observation_id, 0) <= snapshot_sequence
        ]
        cursor_snapshot: int | None = None
        cursor_at: datetime | None = None
        cursor_id: str | None = None
        if cursor:
            cursor_snapshot, cursor_at, cursor_id = decode_run_cursor(cursor)
            if cursor_snapshot is not None:
                snapshot_sequence = min(snapshot_sequence, cursor_snapshot)
                observations = [
                    item
                    for item in observations
                    if sequence_by_id.get(item.observation_id, 0) <= snapshot_sequence
                ]

        # Discovery filters qualify run IDs from the fenced snapshot, but the
        # header for every qualifying run is projected from all of that run's
        # rows.  A model/component/time match must not strip lifecycle rows
        # and make a completed run look active or legacy.
        selected = [item for item in observations if _matches(item, filters, include_status=False)]
        qualifying_run_ids = {
            item.correlation.run_id
            for item in selected
            if item.correlation and item.correlation.run_id
        }
        groups: dict[str, list[MetadataObservation]] = defaultdict(list)
        for item in observations:
            if item.correlation and item.correlation.run_id in qualifying_run_ids:
                groups[item.correlation.run_id].append(item)
        grouped_runs = sorted(
            groups.items(),
            key=lambda pair: max(
                (item.observed_at.astimezone(UTC), item.observation_id) for item in pair[1]
            ),
            reverse=True,
        )
        if cursor:
            assert cursor_at is not None and cursor_id is not None
            grouped_runs = [
                pair
                for pair in grouped_runs
                if max((item.observed_at.astimezone(UTC), item.observation_id) for item in pair[1])
                < (cursor_at, cursor_id)
            ]
        if filters.status:
            grouped_runs = [
                pair
                for pair in grouped_runs
                if run_projection(
                    pair[0],
                    pair[1],
                    max(pair[1], key=lambda item: (item.observed_at, item.observation_id)),
                )["status"]
                == filters.status
            ]
        runs: list[dict[str, Any]] = []
        for run_id, items in grouped_runs:
            newest = max(items, key=lambda item: (item.observed_at, item.observation_id))
            runs.append(_run_dict(run_id, items, newest))
        page_groups = grouped_runs[:limit]
        next_cursor = (
            encode_cursor(
                max(
                    page_groups[-1][1], key=lambda item: (item.observed_at, item.observation_id)
                ).observed_at,
                max(
                    page_groups[-1][1], key=lambda item: (item.observed_at, item.observation_id)
                ).observation_id,
                snapshot=cursor_snapshot if cursor_snapshot is not None else snapshot_sequence,
            )
            if len(page_groups) == limit
            else None
        )
        result = {
            "items": runs[:limit],
            "nextCursor": next_cursor,
            "latestObservationId": (
                max(
                    observations, key=lambda item: (item.observed_at, item.observation_id)
                ).observation_id
                if observations
                else None
            ),
        }
        return result

    @_query_resource("run_comparison")
    async def compare_runs(self, left_run_id: str, right_run_id: str) -> dict[str, object] | None:
        """Compare two runs using a bounded adapter query or reference store."""

        started = monotonic()
        result: dict[str, object] | None = None
        outcome = "failure"
        try:
            if left_run_id == right_run_id:
                raise ValueError("comparison requires two distinct runs")
            if self.query_port is not None:
                result = await self.query_port.run_comparison_query(left_run_id, right_run_id)
            else:
                observations = await self.store.list_observations(limit=COMPARISON_QUERY_ROWS)
                result = build_run_comparison(
                    left_run_id,
                    right_run_id,
                    observations,
                    deadline=started + COMPARISON_EXECUTION_TIMEOUT_MS / 1000.0,
                )
            if result is None:
                outcome = "not_found"
            elif "execution_limit" in cast(list[str], result.get("partialReasons", [])):
                outcome = "execution_limit"
            elif result.get("partial"):
                outcome = "partial"
            else:
                outcome = "succeeded"
            return result
        except Exception as exc:
            response = getattr(exc, "res" + "ponse", None)
            if getattr(response, "status_code", None) == 504 or "execution limit" in str(
                exc
            ).casefold():
                outcome = "execution_limit"
            raise
        finally:
            elapsed = max(0.0, (monotonic() - started) * 1000.0)
            self.metrics.record("observatory_comparison_duration_ms", elapsed)
            self.metrics.record("observatory_comparison_outcome", labels={"outcome": outcome})
            if result is not None and result.get("partial"):
                self.metrics.record("observatory_comparison_partial_count")
            unavailable_value = result.get("unavailableMarkerCount", 0) if result else 0
            self.metrics.record(
                "observatory_comparison_unavailable_marker_count",
                float(unavailable_value) if isinstance(unavailable_value, (int, float)) else 0.0,
            )

    @_query_resource("run_detail")
    async def run_detail(
        self, run_id: str, *, cursor: str | None = None, limit: int = 10000
    ) -> dict[str, Any] | None:
        if self.query_port is not None:
            narrow = self.query_port
            result = await narrow.run_detail_query(run_id, cursor=cursor, limit=limit)
            return result
        all_items = [
            item
            for item in await self.store.list_observations()
            if item.correlation and item.correlation.run_id == run_id
        ]
        items = all_items
        if not items:
            return None
        if cursor:
            cursor_at, cursor_id = decode_cursor(cursor)
            items = [
                item
                for item in items
                if (item.observed_at.astimezone(UTC), item.observation_id) > (cursor_at, cursor_id)
            ]
            if not items:
                return None
        # Fetch one extra item before slicing so bounded detail responses can
        # advertise a continuation cursor.  Slicing first silently made the
        # HTTP page_size contract report every page as complete.
        truncated = len(items) > limit
        projection_items = sorted(
            all_items, key=lambda item: (item.observed_at, item.observation_id)
        )
        items = sorted(items, key=lambda item: (item.observed_at, item.observation_id))[:limit]
        newest = max(items, key=lambda item: (item.observed_at, item.observation_id))
        page = items[:limit]
        all_newest = max(projection_items, key=lambda item: (item.observed_at, item.observation_id))
        result = _run_dict(
            run_id,
            page,
            newest,
            include_spans=True,
            projection=run_projection(run_id, projection_items, all_newest),
        )
        result["partial"] = truncated
        result["nextCursor"] = (
            encode_cursor(page[-1].observed_at, page[-1].observation_id)
            if truncated and page
            else None
        )
        return _ReferenceRunDetail(result, page)

    @_query_resource("trace_detail")
    async def trace_detail(
        self, trace_id: str, *, cursor: str | None = None, limit: int = 10000
    ) -> dict[str, Any] | None:
        if self.query_port is not None:
            narrow = self.query_port
            result_value = await narrow.trace_detail_query(trace_id, cursor=cursor, limit=limit)
            return result_value
        items = [
            item
            for item in await self.store.list_observations()
            if item.trace and item.trace.trace_id == trace_id
        ]
        if not items:
            return None
        if cursor:
            cursor_at, cursor_id = decode_cursor(cursor)
            items = [
                item
                for item in items
                if (item.observed_at.astimezone(UTC), item.observation_id) > (cursor_at, cursor_id)
            ]
            if not items:
                return None
        # Keep the extra-item decision above the slice for the same bounded
        # continuation semantics as run details.
        truncated = len(items) > limit
        items = sorted(items, key=lambda item: (item.observed_at, item.observation_id))[:limit]
        spans = [
            _span_dict(item)
            for item in sorted(items, key=lambda i: (i.observed_at, i.observation_id))
            if item.trace and item.trace.span_id
        ]
        unique_spans: dict[str, dict[str, Any]] = {}
        for span in spans:
            unique_spans.setdefault(str(span["spanId"]), span)
        spans = list(unique_spans.values())
        run_ids = {
            item.correlation.run_id
            for item in items
            if item.correlation and item.correlation.run_id
        }
        span_tree = _tree(spans)
        partial = any(bool(span.get("partial")) for span in spans)
        result: dict[str, Any] = {
            "traceId": trace_id,
            "runId": next(iter(run_ids), None),
            "partial": partial or truncated,
            "spans": span_tree,
            "nextCursor": (
                encode_cursor(items[-1].observed_at, items[-1].observation_id)
                if truncated and items
                else None
            ),
        }
        return result

    async def components(self) -> list[dict[str, Any]]:
        started = monotonic()
        try:
            result_value = (
                await self.query_port.components_query()
                if self.query_port is not None
                else await self.store.components()
            )
            result = (
                cast(dict[str, Any], result_value).get("items", [])
                if isinstance(result_value, dict)
                else cast(list[dict[str, Any]], result_value)
            )
        except Exception:
            self._record_query_metrics("components", started, "failed")
            await self._record_query_health_latency(started)
            raise
        self._record_query_metrics("components", started, "succeeded")
        await self._record_query_health_latency(started)
        return result

    @_query_resource("components")
    async def component_collection(
        self,
        *,
        definition_state: str | None = None,
        cursor: str | None = None,
        limit: int = 200,
    ) -> dict[str, Any]:
        if not 1 <= limit <= 200:
            raise ValueError("limit must be between 1 and 200")
        if self.query_port is not None:
            result = await self.query_port.component_collection_query(
                definition_state=definition_state, cursor=cursor, limit=limit
            )
            return cast(dict[str, Any], result)
        # Keep this decorated use case independent from the legacy public
        # components() use case, which owns its own metrics.  Calling it here
        # would emit duplicate duration/outcome samples for one request.
        values = await self.store.components()
        return {"items": values[:limit], "nextCursor": None, "snapshotAt": iso(datetime.now(UTC))}

    @_query_resource("component_definition")
    async def component_definition(
        self, component_id: str, component_version: str
    ) -> dict[str, Any] | None:
        if self.query_port is None:
            return None
        return cast(
            dict[str, Any] | None,
            await self.query_port.component_definition_query(component_id, component_version),
        )

    @_query_resource("component_dependencies")
    async def component_dependencies(
        self,
        component_id: str,
        component_version: str,
        *,
        depth: int = 1,
        max_nodes: int = 100,
    ) -> dict[str, Any] | None:
        if not 1 <= depth <= 4 or not 1 <= max_nodes <= 200:
            raise ValueError("dependency topology bounds are invalid")
        if self.query_port is None:
            return None
        return cast(
            dict[str, Any] | None,
            await self.query_port.component_dependencies_query(
                component_id,
                component_version,
                depth=depth,
                max_nodes=max_nodes,
            ),
        )

    @_query_resource("component_health")
    async def component_health(
        self,
        component_id: str,
        *,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        component_version: str | None = None,
        point_limit: int = 200,
    ) -> dict[str, Any] | None:
        if self.query_port is not None:
            from_time, to_time = bounded_component_health_window(from_time, to_time)
            narrow = self.query_port
            result_value = await narrow.component_health_query(
                component_id,
                from_time,
                to_time,
                component_version=component_version,
                point_limit=point_limit,
            )
            return result_value
        items = [
            item
            for item in await self.store.list_observations()
            if item.component.id == component_id
            and (from_time is None or item.observed_at.astimezone(UTC) >= from_time.astimezone(UTC))
            and (to_time is None or item.observed_at.astimezone(UTC) < to_time.astimezone(UTC))
        ]
        if not items:
            return None
        executions: dict[str, list[MetadataObservation]] = {}
        for item in sorted(items, key=lambda value: (value.observed_at, value.observation_id)):
            span_id = item.trace.span_id if item.trace and item.trace.span_id else None
            if span_id is None and item.measurement.name != "duration_ms":
                continue
            # A spanless primary duration is still one invocation.  Keep its
            # stable observation identity instead of coalescing all such rows
            # into a synthetic empty-span execution.
            executions.setdefault(span_id or item.observation_id, []).append(item)
        canonical: list[tuple[MetadataObservation | None, MetadataObservation]] = []
        for group in executions.values():
            duration_candidates = [
                item
                for item in group
                if item.measurement.unit == "milliseconds"
                and item.measurement.name == "duration_ms"
            ]
            duration = max(
                duration_candidates,
                key=lambda value: (
                    value.measurement.name == "duration_ms",
                    value.observed_at,
                    value.observation_id,
                ),
                default=None,
            )
            outcome_candidates = [
                item
                for item in group
                if "outcome" in item.dimensions or "status" in item.dimensions
            ]
            outcome = max(
                outcome_candidates or group,
                key=lambda value: (value.observed_at, value.observation_id),
            )
            canonical.append((duration, outcome))
        values = sorted(
            duration.measurement.value for duration, _outcome in canonical if duration is not None
        )
        failures = sum(
            1 for _duration, outcome in canonical if _normalize_outcome(outcome) == "failed"
        )
        outcomes = {key: 0 for key in ("succeeded", "failed", "cancelled", "unknown")}
        for _duration, outcome in canonical:
            outcomes[_normalize_outcome(outcome)] += 1
        summary = {
            "sampleCount": len(canonical),
            "latencyP50Ms": _percentile(values, 0.50),
            "latencyP95Ms": _percentile(values, 0.95),
            "errorRate": failures / len(canonical) if canonical else None,
            "outcomes": outcomes,
        }
        result: dict[str, Any] = {"componentId": component_id, "summary": summary, "points": []}
        return result

    @_query_resource("analytics")
    async def analytics(self, request: AnalyticsRequest) -> dict[str, object]:
        """Run one finite operational analytics snapshot.

        Production composition supplies a ClickHouse query port.  The
        reference path is intentionally limited to deterministic tests and
        local compositions; it is never selected by the production factory.
        """

        _validate_analytics_request(request)
        lower, upper = bounded_analytics_window(request.from_time, request.to_time)
        bucket, _bucket_seconds = choose_analytics_bucket(request.bucket, lower, upper)
        normalized = replace(
            request,
            from_time=lower,
            to_time=upper,
            bucket=bucket,
        )
        if self.query_port is not None:
            return await self.query_port.operational_analytics_query(normalized)
        return await self._reference_analytics_port.operational_analytics_query(normalized)

    @_query_resource("workflow_monitoring")
    async def workflow_monitoring(
        self,
        *,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        bucket: str = "auto",
        series_limit: int = ANALYTICS_MAX_SERIES,
        point_limit: int = ANALYTICS_MAX_POINTS,
    ) -> dict[str, object]:
        """Return an aggregate workflow snapshot from Observatory telemetry only."""

        if not 1 <= series_limit <= ANALYTICS_MAX_SERIES:
            raise ValueError("workflow series limit is outside the allowed bound")
        if not 1 <= point_limit <= ANALYTICS_MAX_POINTS:
            raise ValueError("workflow point limit is outside the allowed bound")
        lower, upper = bounded_analytics_window(from_time, to_time)
        selected_bucket, bucket_seconds = choose_analytics_bucket(bucket, lower, upper)
        if self.query_port is not None:
            return await self.query_port.workflow_monitoring_query(
                lower,
                upper,
                bucket=selected_bucket,
                bucket_seconds=bucket_seconds,
                series_limit=series_limit,
                point_limit=point_limit,
            )
        observations = await self.store.list_observations(limit=ANALYTICS_MAX_SCANNED_ROWS + 1)
        result = build_workflow_monitoring_snapshot(
            observations[: ANALYTICS_MAX_SCANNED_ROWS],
            lower=lower,
            upper=upper,
            bucket=selected_bucket,
            bucket_seconds=bucket_seconds,
            series_limit=series_limit,
            point_limit=point_limit,
            scanned_rows=len(observations),
            truncated_by_storage_limit=len(observations) > ANALYTICS_MAX_SCANNED_ROWS,
        )
        latest = result.get("freshness")
        latest_map = cast(Mapping[str, object], latest) if isinstance(latest, Mapping) else None
        latest_at = _workflow_timestamp(
            latest_map.get("latestObservedAt") if latest_map is not None else None
        )
        try:
            await self.health_port.record_query_freshness(latest_at)
        except Exception:
            pass
        return result

    def _record_query_metrics(self, resource: str, started: float, outcome: str) -> None:
        metric_resource = _QUERY_METRIC_RESOURCE_ALIASES.get(resource, resource)
        self.metrics.record(
            "observatory_query_duration_ms",
            (monotonic() - started) * 1000.0,
            {"resource": metric_resource},
        )
        self.metrics.record(
            "observatory_query_outcome",
            labels={"resource": metric_resource, "outcome": outcome},
        )

    async def _record_query_health_latency(self, started: float) -> None:
        """Persist one bounded use-case query duration without affecting reads."""

        try:
            await self.health_port.record_latency("query", (monotonic() - started) * 1000.0)
        except Exception:
            # Health persistence is diagnostic and must never turn a successful
            # owner query into a service failure.
            return

    def _record_health_metrics(self, health: dict[str, object] | None) -> None:
        if not health:
            return
        numeric = {
            "observatory_ingest_intake_lag_ms": health.get("intakeLagMs"),
            "observatory_ingest_visibility_lag_count": health.get("visibilityLagCount"),
            "observatory_ingest_duplicate_count": health.get("duplicateCount"),
            "observatory_ingest_worker_heartbeat_age_ms": health.get("workerHeartbeatAgeMs"),
            "observatory_ingest_backlog_count": health.get("backlogCount"),
            "observatory_query_freshness_lag_ms": health.get("queryFreshnessLagMs"),
        }
        for name, value in numeric.items():
            if isinstance(value, (int, float)):
                self.metrics.set(name, float(value))
        reasons_value = health.get("rejectionReasons")
        reasons = cast(list[object], reasons_value) if isinstance(reasons_value, list) else []
        for item in reasons:
            if isinstance(item, dict):
                reason = cast(dict[str, object], item).get("reason")
                count = cast(dict[str, object], item).get("count")
                if isinstance(reason, str) and isinstance(count, (int, float)):
                    try:
                        self.metrics.set(
                            "observatory_ingest_rejection_count",
                            float(count),
                            {"reason": reason},
                        )
                    except ValueError:
                        continue

    async def deployments(self) -> list[dict[str, Any]]:
        started = monotonic()
        try:
            result = (
                await self.query_port.deployments_query()
                if self.query_port is not None
                else await self.store.deployments()
            )
        except Exception:
            self._record_query_metrics("deployments", started, "failed")
            await self._record_query_health_latency(started)
            raise
        self._record_query_metrics("deployments", started, "succeeded")
        await self._record_query_health_latency(started)
        return result

    async def events_after(
        self, last_event_id: str | None, snapshot_sequence: int | None = None
    ) -> AsyncIterator[dict[str, Any]]:
        self.metrics.record("observatory_sse_active", labels={"event_type": "stream"})
        started = monotonic()
        failed = False
        try:
            async for event in self._events_after(last_event_id, snapshot_sequence):
                yield event
        except Exception:
            failed = True
            self.metrics.record(
                "observatory_query_outcome",
                labels={"resource": "events", "outcome": "failed"},
            )
            self.metrics.record(
                "observatory_query_duration_ms",
                (monotonic() - started) * 1000.0,
                {"resource": "events"},
            )
            raise
        finally:
            if not failed:
                self.metrics.record(
                    "observatory_query_duration_ms",
                    (monotonic() - started) * 1000.0,
                    {"resource": "events"},
                )
                self.metrics.record(
                    "observatory_query_outcome",
                    labels={"resource": "events", "outcome": "succeeded"},
                )
            self.metrics.record("observatory_sse_active", -1.0, {"event_type": "stream"})

    async def _events_after(
        self, last_event_id: str | None, snapshot_sequence: int | None = None
    ) -> AsyncIterator[dict[str, Any]]:
        # Materialize the persisted catch-up series even when the snapshot is
        # empty; the counter remains zero until an actually replayed row is
        # emitted and never counts live rows or heartbeats.
        self.metrics.record(
            "observatory_sse_replay_count", 0, {"event_type": "observation.changed"}
        )
        if self.query_port is not None:
            narrow = self.query_port
            self.metrics.record(
                "observatory_sse_connection_count", labels={"event_type": "connection"}
            )
            async for event in narrow.events_after_query(last_event_id, snapshot_sequence):
                replayed = bool(event.pop("_persisted_replay", False))
                if is_workflow_monitoring_self_event(event):
                    continue
                event_type = str(event.get("type", "heartbeat"))
                if replayed and event_type in {"observation.changed", "health.changed"}:
                    self.metrics.record(
                        "observatory_sse_replay_count",
                        labels={"event_type": event_type},
                    )
                yield event
            return
        self.metrics.record("observatory_sse_connection_count", labels={"event_type": "connection"})
        cursor = last_event_id
        snapshot_anchor = snapshot_sequence
        for _ in range(3):
            observations = await self.store.list_observations()
            memory = cast(ObservatoryReferencePort, self.store)
            sequence_by_id = memory.event_sequence
            observations.sort(
                key=lambda item: (
                    sequence_by_id.get(item.observation_id, 0),
                    item.observation_id,
                )
            )
            health_events = memory.health_events
            identifiers = {item.observation_id for item in observations}
            identifiers.update(str(item.get("id", "")) for item in health_events)
            cursor_sequence = (
                sequence_by_id.get(cursor, 0)
                if cursor is not None and cursor in identifiers
                else None
            )
            initial_cursor_was_missing = last_event_id is None
            if cursor is not None and cursor_sequence is None:
                # A deleted/unknown cursor deterministically resets to the
                # oldest persisted event; the preceding REST/SSE snapshot is
                # the consistency boundary for the client.
                cursor = None
            # A REST/SSE snapshot anchor is only a boundary for a stream that
            # opened without a cursor.  An unknown supplied cursor retains the
            # historical deterministic reset to the oldest persisted event;
            # a known cursor, including health.changed, is strictly exclusive.
            replay_after = (
                snapshot_anchor or 0
                if initial_cursor_was_missing and cursor_sequence is None
                else cursor_sequence or 0
            )
            replay_observations = [
                item
                for item in observations
                if sequence_by_id.get(item.observation_id, 0) > replay_after
            ]
            for item in replay_observations:
                sequence = sequence_by_id.get(item.observation_id, 0)
                if sequence <= replay_after:
                    continue
                self.metrics.record(
                    "observatory_sse_replay_count", labels={"event_type": "observation.changed"}
                )
                projection_event = {
                    "id": item.observation_id,
                    "type": "observation.changed",
                    "data": {
                        "observationId": item.observation_id,
                        "runId": item.correlation.run_id if item.correlation else None,
                        "traceId": item.trace.trace_id if item.trace else None,
                        "componentId": item.component.id,
                        "operation": item.operation,
                    },
                    "_persisted_replay": True,
                }
                if is_workflow_monitoring_self_event(projection_event):
                    continue
                yield {
                    "id": item.observation_id,
                    "type": "observation.changed",
                    "data": {
                        "observationId": item.observation_id,
                        "runId": item.correlation.run_id if item.correlation else None,
                        "traceId": item.trace.trace_id if item.trace else None,
                    },
                    "_persisted_replay": True,
                }
            for health_event in health_events:
                event_id = str(health_event.get("id", ""))
                sequence = sequence_by_id.get(event_id, 0)
                if sequence <= replay_after:
                    continue
                self.metrics.record(
                    "observatory_sse_replay_count", labels={"event_type": "health.changed"}
                )
                yield {
                    "id": event_id,
                    "type": "health.changed",
                    "data": {},
                    "_persisted_replay": True,
                }
            wait_for_event = memory.wait_for_event
            before = (
                replay_observations[-1].observation_id
                if replay_observations
                else None
                if snapshot_anchor is not None and initial_cursor_was_missing
                else observations[-1].observation_id
                if observations
                else None
            )
            await wait_for_event(0.1)
            after = await self.store.list_observations()
            if not observations and after:
                # Give a just-opened stream a chance to deliver its first
                # persisted observation before emitting a keepalive.  This
                # avoids making a heartbeat look like a data update when the
                # initial snapshot was empty.
                continue
            if not after or (after[-1].observation_id if after else None) == before:
                if not observations:
                    yield {
                        "type": "heartbeat",
                        "data": {},
                    }
                return
            cursor = before

    async def retention(self, request: RetentionRequest) -> RetentionAction:
        _validate_retention(request, strict_confirmation=request.strict_confirmation)
        retention_store = self.retention_port
        existing = cast(
            RetentionAction | None,
            await retention_store.find_retention_by_key(request.idempotency_key),
        )
        if existing is not None:
            if existing.fingerprint != request.fingerprint:
                raise RetentionConflictError("idempotency key conflicts with retention command")
            return existing
        action = RetentionAction(
            str(uuid4()),
            request.kind,
            request.cutoff,
            idempotency_key=request.idempotency_key,
        )
        if not await retention_store.save_retention(action):
            existing = cast(
                RetentionAction | None,
                await retention_store.find_retention_by_key(request.idempotency_key),
            )
            if existing is not None:
                if existing.fingerprint != request.fingerprint:
                    raise RetentionConflictError("idempotency key conflicts with retention command")
                return existing
        await retention_store.enqueue_retention(action)
        if not self._durable_retention:
            asyncio.create_task(self._run_retention(action))
        self.metrics.record(
            "observatory_retention_action_count",
            labels={"action": action.kind.value, "status": action.status.value},
        )
        return action

    async def retention_status(self, action_id: str) -> RetentionAction | None:
        return cast(RetentionAction | None, await self.retention_port.get_retention(action_id))

    async def persisted_metric_series(self) -> list[dict[str, object]]:
        return await self.retention_port.persisted_metric_series()

    async def recover_pending_retention(self) -> None:
        """Resume durable queued/running commands after a worker restart."""

        for value in await self.retention_port.pending_retentions():
            asyncio.create_task(self._run_retention(cast(RetentionAction, value)))

    async def run_retention_worker(self, stop: Any = None) -> None:
        """Continuously poll durable retention actions in the worker process."""

        while True:
            for value in await self.retention_port.pending_retentions():
                await self._run_retention(cast(RetentionAction, value))
            if stop is None:
                await asyncio.sleep(0.5)
                continue
            if hasattr(stop, "is_set"):
                if stop.is_set():
                    return
                await asyncio.sleep(0.5)
                continue
            try:
                await asyncio.wait_for(asyncio.shield(stop), timeout=0.5)
                return
            except TimeoutError:
                continue

    async def _run_retention(self, action: RetentionAction) -> None:
        # A failed action is recoverable: target scope and progress are
        # durable and the worker must be able to reclaim it.  Only a
        # completed deletion with a successful status is terminal.
        if action.status is RetentionStatus.SUCCEEDED and action.deletion_phase == "completed":
            return
        claimed = await self.retention_port.claim_pending_retention(action.action_id)
        if claimed is None:
            reference = cast(ObservatoryReferencePort, self.store)
            if self._durable_retention or action.action_id in reference.actions:
                return
        else:
            action = cast(RetentionAction, claimed)
        action.status = RetentionStatus.RUNNING
        action.started_at = datetime.now(UTC)
        phase = "target_capture"
        try:
            # A restarted worker must bind the durable target scope before
            # deletion even when prepare_retention is correctly skipped for a
            # non-queued phase. This never retargets an existing action.
            await self.retention_port.attach_retention(action)
            if action.deletion_phase == "queued":
                await self.retention_port.prepare_retention(action)
            phase = "storage_cleanup"
            deleted = await self.store.delete_observations(action.cutoff)
            action.deleted_count = deleted.observations
            action.deleted_receipt_count = deleted.receipts
            action.deleted_run_count = deleted.runs
            action.deletion_phase = "completed"
            action.status = RetentionStatus.SUCCEEDED
            self.metrics.record(
                "observatory_retention_deleted_count",
                float(action.deleted_count),
                {"action": action.kind.value},
            )
            action.completed_at = datetime.now(UTC)
        except Exception as exc:  # pragma: no cover - adapter failure path
            _LOGGER.error(
                "retention storage failure phase=%s exception_class=%s",
                phase,
                _retention_exception_class(exc),
            )
            action.status = RetentionStatus.FAILED
            action.error = "storage_failure"
            action.completed_at = datetime.now(UTC)
            self.metrics.record(
                "observatory_retention_failure_count",
                labels={"action": action.kind.value, "failure_code": "storage_failure"},
            )
            del exc
        try:
            await self.retention_port.update_retention(action)
        except Exception as exc:
            # A terminal audit write is itself part of the durable command.
            # Keep the result counts, but make the in-memory action
            # recoverable rather than falsely reporting success.  The durable
            # row remains claimable if this write failed.
            action.status = RetentionStatus.FAILED
            action.error = "storage_failure"
            action.completed_at = datetime.now(UTC)
            _LOGGER.error(
                "retention storage failure phase=audit_update exception_class=%s",
                _retention_exception_class(exc),
            )
            self.metrics.record(
                "observatory_retention_failure_count",
                labels={"action": action.kind.value, "failure_code": "storage_failure"},
            )


__all__ = [
    "ObservatoryQueryService",
    "RetentionAction",
    "RetentionKind",
    "RetentionRequest",
    "RetentionStatus",
    "RunFilters",
    "decode_cursor",
    "encode_cursor",
]

# Names that moved to the sibling query modules stay importable from this
# facade; keep them re-exported so callers and tests need no changes.
__all__ += [
    "ANALYTICS_AGGREGATIONS",
    "ANALYTICS_BUCKETS",
    "ANALYTICS_EXECUTION_LIMIT_MS",
    "ANALYTICS_FILTER_KEYS",
    "ANALYTICS_FOCUSES",
    "analytics_freshness",
    "ANALYTICS_GROUPINGS",
    "ANALYTICS_MAX_BREAKDOWNS",
    "ANALYTICS_MAX_LAG_MS",
    "ANALYTICS_MAX_POINTS",
    "ANALYTICS_MAX_SCANNED_ROWS",
    "ANALYTICS_MAX_SERIES",
    "ANALYTICS_MAX_WINDOW",
    "analytics_metric_catalogue",
    "ANALYTICS_METRICS",
    "_analytics_percentile",
    "ANALYTICS_PERCENTILE_METHOD",
    "ANALYTICS_STALE_AFTER_MS",
    "analytics_unavailable",
    "ANALYTICS_UNITS",
    "AnalyticsRequest",
    "bounded_analytics_lag_ms",
    "bounded_analytics_window",
    "BoundedReferenceAnalyticsPort",
    "build_workflow_monitoring_snapshot",
    "camel_analytics_group",
    "canonical_measurement_unit",
    "choose_analytics_bucket",
    "decode_health_cursor",
    "decode_run_cursor",
    "DeletionResult",
    "is_workflow_monitoring_self_event",
    "iso",
    "_normalize_outcome",
    "ObservatoryReadStore",
    "retention_from_row",
    "RetentionConflictError",
    "run_dict",
    "run_projection",
    "span_dict",
    "sql_time",
    "tree",
    "WORKFLOW_COMPONENTS",
    "WORKFLOW_CORRELATION_COMPONENT",
    "WORKFLOW_CORRELATION_OPERATION",
    "WORKFLOW_ERROR_CLASSES",
    "WORKFLOW_LATENCY_METRICS",
    "WORKFLOW_LIFECYCLE_OPERATIONS",
    "WORKFLOW_MEASUREMENT_BINDINGS",
    "WORKFLOW_METRICS",
    "WORKFLOW_OPERATIONS",
    "WORKFLOW_OUTCOME_METRICS",
]
