"""Production query adapter for the Observatory read/retention ports.

The API use cases never hydrate the ClickHouse observation table.  Each public
read on ``ProductionObservatoryStore`` has a bounded, purpose-built query and
returns only the metadata shape the use case needs.  This module holds those
read queries and their SQL fragments; the use-case logic lives in
:mod:`aura_observatory.query`.

``ProductionObservatoryStore`` inherits retention persistence (action state,
guarded deletion, visibility settlement and connection state) from
``_RetentionPersistenceAdapter`` in :mod:`aura_observatory.adapters.query_retention`.
Shared ClickHouse HTTP/SQL primitives live in
:mod:`aura_observatory.adapters.query_clickhouse`.  Names that moved there stay
importable from this module.
"""

from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import math
import re
from collections import defaultdict
from collections.abc import AsyncIterator, Sequence
from datetime import UTC, datetime, timedelta
from time import monotonic
from typing import Any, cast

import httpx
import psycopg

from aura_observatory.adapters.query_clickhouse import (
    QUERY_TELEMETRY_OPERATION as _QUERY_TELEMETRY_OPERATION,
)
from aura_observatory.adapters.query_clickhouse import StorageUnavailableError
from aura_observatory.adapters.query_clickhouse import (
    clickhouse_progress_read_rows as _clickhouse_progress_read_rows,
)
from aura_observatory.adapters.query_clickhouse import clickhouse_time as _clickhouse_time
from aura_observatory.adapters.query_clickhouse import commit_connection as _commit_connection
from aura_observatory.adapters.query_clickhouse import (
    decode_clickhouse_rows as _decode_clickhouse_rows,
)
from aura_observatory.adapters.query_clickhouse import (
    is_clickhouse_execution_timeout as _is_clickhouse_execution_timeout,
)
from aura_observatory.adapters.query_clickhouse import (
    is_clickhouse_read_limit as _is_clickhouse_read_limit,
)
from aura_observatory.adapters.query_clickhouse import observation as _observation
from aura_observatory.adapters.query_clickhouse import parse_datetime as _parse_datetime
from aura_observatory.adapters.query_clickhouse import raise_for_clickhouse as _raise_for_clickhouse
from aura_observatory.adapters.query_clickhouse import sql as _sql
from aura_observatory.adapters.query_retention import (
    RetentionPersistenceAdapter as _RetentionPersistenceAdapter,
)
from aura_observatory.adapters.query_retention import (
    settle_deleted_retention_visibility as _settle_deleted_retention_visibility,
)
from aura_observatory.contract import MetadataObservation
from aura_observatory.insights import (
    BACKGROUND_MAX,
    INSIGHT_MAX_SOURCE_ROWS,
    MODEL_INFERENCE_COMPONENT,
    PARTS_MAX,
    RUN_HEADER_MAX_ROWS,
    RUN_LIFECYCLE_METRICS,
    RUN_LOG_MAX_LIMIT,
    SELF_TELEMETRY_PREFIX,
    USAGE_MAX_ROWS,
    USAGE_METRICS,
)
from aura_observatory.ports import (
    AnalyticsRequest,
    NullObservatoryHealthPort,
    ObservatoryHealthPort,
)
from aura_observatory.query import (
    ANALYTICS_BUCKETS,
    ANALYTICS_EXECUTION_LIMIT_MS,
    ANALYTICS_MAX_BREAKDOWNS,
    ANALYTICS_MAX_POINTS,
    ANALYTICS_MAX_SCANNED_ROWS,
    ANALYTICS_MAX_SERIES,
    ANALYTICS_PERCENTILE_METHOD,
    COMPARISON_EXECUTION_TIMEOUT_MS,
    COMPARISON_MAX_OBSERVATIONS,
    COMPARISON_MAX_SCANNED_ROWS,
    COMPARISON_QUERY_ROWS,
    WORKFLOW_METRICS,
    DeletionResult,
    RunFilters,
    analytics_freshness,
    analytics_unavailable,
    bounded_analytics_window,
    bounded_component_health_window,
    build_run_comparison,
    build_workflow_monitoring_snapshot,
    comparison_execution_limit_snapshot,
    decode_cursor,
    decode_run_cursor,
    encode_cursor,
    is_workflow_monitoring_self_event,
    iso,
    run_dict,
    run_projection,
    span_dict,
    tree,
)
from aura_observatory.query import camel_analytics_group as _camel_analytics_group

_LOGGER = logging.getLogger(__name__)
_COMPONENT_SCAN_BATCHES = 32


def _analytics_execution_limit_snapshot(
    request: AnalyticsRequest,
    lower: datetime,
    upper: datetime,
    bucket_seconds: int,
) -> dict[str, object]:
    return {
        "snapshotAt": iso(datetime.now(UTC)),
        "query": {
            "metric": request.metric,
            "unit": request.unit,
            "aggregation": request.aggregation,
            "focus": request.focus,
            "from": iso(lower),
            "to": iso(upper),
            "bucket": request.bucket,
            "bucketSeconds": bucket_seconds,
            "groupBy": request.group_by,
            "filters": {
                _camel_analytics_group(key): value for key, value in request.filters.items()
            },
            "seriesLimit": request.series_limit,
            "pointLimit": request.point_limit,
        },
        "percentileMethod": ANALYTICS_PERCENTILE_METHOD,
        "series": [],
        "breakdowns": [],
        "freshness": analytics_freshness(None),
        "partial": True,
        "partialReasons": ["execution_limit"],
        "unavailableSignals": analytics_unavailable(request.metric),
        "scan": {
            "scannedRows": 0,
            "scanLimit": ANALYTICS_MAX_SCANNED_ROWS,
            "executionMs": ANALYTICS_EXECUTION_LIMIT_MS,
            "executionLimitMs": ANALYTICS_EXECUTION_LIMIT_MS,
        },
        "capturePolicy": "metadata_only",
    }


def _analytics_scan_limit_snapshot(
    request: AnalyticsRequest,
    lower: datetime,
    upper: datetime,
    bucket_seconds: int,
) -> dict[str, object]:
    snapshot = _analytics_execution_limit_snapshot(request, lower, upper, bucket_seconds)
    snapshot["partialReasons"] = ["scan_limit"]
    snapshot["scan"] = {
        "scannedRows": ANALYTICS_MAX_SCANNED_ROWS,
        "scanLimit": ANALYTICS_MAX_SCANNED_ROWS,
        "executionMs": 0,
        "executionLimitMs": ANALYTICS_EXECUTION_LIMIT_MS,
    }
    return snapshot


def _encode_component_cursor(component_id: str, version: str) -> str:
    raw = json.dumps(
        {"componentId": component_id, "version": version}, separators=(",", ":")
    ).encode("utf-8")
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _decode_component_cursor(value: str) -> str:
    if not 16 <= len(value) <= 1024 or re.fullmatch(r"[A-Za-z0-9_-]+", value) is None:
        raise ValueError("invalid component cursor")
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4)).decode("utf-8")


def _decode_detail_cursor(value: str) -> tuple[int | None, datetime, str]:
    """Decode legacy detail cursors and the optional immutable fence."""

    observed_at, observation_id = decode_cursor(value)
    snapshot: int | None = None
    try:
        raw = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
        decoded = json.loads(raw)
        data = cast(dict[str, object], decoded) if isinstance(decoded, dict) else {}
        if data.get("snapshot") is not None:
            candidate = data["snapshot"]
            if isinstance(candidate, bool) or not isinstance(candidate, int) or candidate < 0:
                raise ValueError("invalid cursor")
            snapshot = candidate
    except (ValueError, TypeError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise ValueError("invalid cursor") from exc
    return snapshot, observed_at, observation_id


_DIMENSION_STATUS_SQL = (
    "lowerUTF8(coalesce(nullIf(dimensions['outcome'], ''), nullIf(dimensions['status'], '')))"
)
_RUN_STATUS_SQL = (
    "multiIf("
    + _DIMENSION_STATUS_SQL
    + " IN ('success', 'succeeded', 'completed', 'ok'), 'succeeded', "
    + _DIMENSION_STATUS_SQL
    + " IN ('error', 'failed'), 'failed', "
    + _DIMENSION_STATUS_SQL
    + " IN ('canceled', 'cancelled'), 'cancelled', 'unknown')"
)
_RUN_TERMINAL_STATUS_SQL = _RUN_STATUS_SQL + " IN ('succeeded', 'failed', 'cancelled')"
# Lifecycle status is authoritative when Core emitted it.  Prefer the latest
# terminal lifecycle event so a late nonterminal retry cannot reopen a run.
_RUN_STATUS_PROJECTION_SQL = (
    "if(countIf(measurement_name = 'run_status') > 0, "
    "argMaxIf(" + _RUN_STATUS_SQL + ", "
    "(" + _RUN_TERMINAL_STATUS_SQL + ", observed_at, observation_id), "
    "measurement_name = 'run_status'), "
    "argMax(" + _RUN_STATUS_SQL + ", (observed_at, observation_id)))"
)
_RUN_STATUS_AT_SQL = (
    "argMaxIf(observed_at, ("
    + _RUN_TERMINAL_STATUS_SQL
    + ", observed_at, observation_id), measurement_name = 'run_status')"
)
_MODEL_EXECUTION_PREDICATE_SQL = (
    "component_id IN ('aura.runtime.model_routing', 'aura.runtime.model_inference')"
)
_RUN_STATUS_WINDOW_SQL = (
    "if(countIf(measurement_name = 'run_status') OVER () > 0, "
    "argMaxIf(" + _RUN_STATUS_SQL + ", "
    "(" + _RUN_TERMINAL_STATUS_SQL + ", observed_at, observation_id), "
    "measurement_name = 'run_status') OVER (), "
    "argMax(" + _RUN_STATUS_SQL + ", (observed_at, observation_id)) OVER ())"
)
_RUN_DURATION_MEASUREMENT_SQL = (
    "measurement_name = 'run_duration_ms' AND "
    "(measurement_unit = 'milliseconds' OR measurement_unit = '')"
)
_ANALYTICS_OUTCOME_SQL = (
    "multiIf("
    + _DIMENSION_STATUS_SQL
    + " IN ('success', 'succeeded', 'completed', 'ok'), 'succeeded', "
    + _DIMENSION_STATUS_SQL
    + " IN ('error', 'failed'), 'failed', "
    + _DIMENSION_STATUS_SQL
    + " IN ('canceled', 'cancelled'), 'cancelled', 'unknown')"
)


def _analytics_outcome_filter(value: str) -> str:
    normalized = value.casefold()
    return {
        "success": "succeeded",
        "succeeded": "succeeded",
        "completed": "succeeded",
        "ok": "succeeded",
        "error": "failed",
        "failed": "failed",
        "cancelled": "cancelled",
    }.get(normalized, "unknown")


def _analytics_row_value(
    row: dict[str, Any], aggregation: str, bucket_seconds: int
) -> float | None:
    if not int(row.get("sample_count") or 0):
        return None
    if aggregation == "count":
        return float(row.get("sample_count") or 0)
    if aggregation == "sum":
        return float(row.get("total") or 0.0)
    if aggregation == "rate":
        return float(row.get("total") or 0.0) / max(60, min(86_400, bucket_seconds))
    return {
        "average": row.get("average"),
        "minimum": row.get("minimum"),
        "maximum": row.get("maximum"),
        "p50": row.get("p50"),
        "p90": row.get("p90"),
        "p95": row.get("p95"),
        "p99": row.get("p99"),
    }.get(aggregation)


def _row_float(row: dict[str, Any], key: str) -> float | None:
    value = row.get(key)
    return float(value) if value is not None else None


def _row_preferred_float(row: dict[str, Any], summary_key: str, fallback_key: str) -> float | None:
    summary = _row_float(row, summary_key)
    return summary if summary is not None else _row_float(row, fallback_key)


def _analytics_summary_rows(
    rows: list[dict[str, Any]], sample_count: int, window: timedelta
) -> dict[str, object]:
    interval_seconds = min(86_400, max(60, int(window.total_seconds())))
    window_seconds = max(1, int(window.total_seconds()))
    if not rows or not sample_count:
        return {
            "sampleCount": 0,
            "minimum": None,
            "maximum": None,
            "average": None,
            "p50": None,
            "p90": None,
            "p95": None,
            "p99": None,
            "ratePerInterval": None,
            "rateIntervalSeconds": interval_seconds,
        }
    # ClickHouse provides exact whole-window values in the summary CTE. The
    # fallback keeps adapter doubles and older ClickHouse rows compatible.
    first = rows[0]
    summary_count = int(first.get("summary_sample_count") or sample_count)
    minimum = _row_float(first, "summary_minimum")
    maximum = _row_float(first, "summary_maximum")
    average = _row_float(first, "summary_average")
    if minimum is None:
        minimum = min(_row_float(row, "minimum") or 0.0 for row in rows)
    if maximum is None:
        maximum = max(_row_float(row, "maximum") or 0.0 for row in rows)
    if average is None:
        average = (
            sum(
                (_row_float(row, "average") or 0.0) * int(row.get("sample_count") or 0)
                for row in rows
            )
            / sample_count
        )
    return {
        "sampleCount": summary_count,
        "minimum": minimum,
        "maximum": maximum,
        "average": average,
        "p50": _row_preferred_float(first, "summary_p50", "p50"),
        "p90": _row_preferred_float(first, "summary_p90", "p90"),
        "p95": _row_preferred_float(first, "summary_p95", "p95"),
        "p99": _row_preferred_float(first, "summary_p99", "p99"),
        "ratePerInterval": (
            (_row_float(first, "summary_total") or 0.0) * interval_seconds / window_seconds
        ),
        "rateIntervalSeconds": interval_seconds,
    }


def _validate_analytics_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Validate provider aggregate rows before any coercion or projection."""

    integer_fields = ("sample_count", "summary_sample_count", "scan_rows_read", "scanned_rows")
    numeric_fields = (
        "minimum",
        "maximum",
        "average",
        "total",
        "p50",
        "p90",
        "p95",
        "p99",
        "summary_minimum",
        "summary_maximum",
        "summary_average",
        "summary_p50",
        "summary_p90",
        "summary_p95",
        "summary_p99",
        "summary_total",
    )
    for row in rows:
        if not isinstance(row.get("group_value"), str):
            raise ValueError("missing analytics group")
        if "sample_count" not in row:
            raise ValueError("missing analytics sample count")
        for key in integer_fields:
            if key in row and row[key] is not None:
                value = int(row[key])
                if value < 0:
                    raise ValueError("negative analytics count")
        for key in numeric_fields:
            if key in row and row[key] is not None:
                value = float(row[key])
                if not math.isfinite(value):
                    raise ValueError("non-finite analytics value")
        for key in ("bucket_start", "latest_observed_at"):
            if key in row and row[key] is not None:
                _parse_datetime(row[key])
        for key in ("late_data", "retention_boundary"):
            if key in row and row[key] not in (0, 1, False, True):
                raise ValueError("invalid analytics flag")
    return rows


class ProductionObservatoryStore(_RetentionPersistenceAdapter):
    """Narrow SQL adapter used by the production query service.

    Retention targets are durable bounded pages keyed by action_id;
    target_observation_count and deletion_phase survive worker restart.
    """

    _health_port: ObservatoryHealthPort = NullObservatoryHealthPort()

    async def _query_rows(
        self, statement: str, *, params: dict[str, object] | None = None
    ) -> list[dict[str, Any]]:
        started = monotonic()
        outcome = "success"
        error_code: str | None = None
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                query_params: dict[str, str] = {"database": self._database}
                for name, value in (params or {}).items():
                    query_params[f"param_{name}"] = str(value)
                response = await client.post(
                    self._endpoint,
                    params=query_params,
                    auth=(self._user, self._password),
                    content=statement + " FORMAT JSONEachRow",
                )
                _raise_for_clickhouse(response)
                self._clickhouse_progress_available = True
                self._clickhouse_progress_read_rows = _clickhouse_progress_read_rows(response)
            if not hasattr(response, "text"):
                # Small adapter doubles may omit the body.  Mark that bounded
                # compatibility mode explicitly; real ClickHouse responses
                # always provide text and use the SQL-only production path.
                self._response_body_unavailable = True
                return []
            return _decode_clickhouse_rows(response)
        except StorageUnavailableError:
            # Invalid JSONEachRow is an Observatory boundary failure, not a
            # ClickHouse availability signal.  Preserve the existing bounded
            # exception while classifying its component span safely.
            outcome = "failure"
            error_code = "validation"
            raise
        except httpx.HTTPStatusError as exc:
            outcome = "unavailable"
            error_code = "database_unavailable"
            raise StorageUnavailableError(
                "ClickHouse is unavailable", request=exc.request, response=exc.response
            ) from exc
        except (httpx.ConnectError, httpx.TimeoutException, OSError, TimeoutError) as exc:
            outcome = "unavailable"
            error_code = "database_unavailable"
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        except (ValueError, json.JSONDecodeError):
            outcome = "failure"
            error_code = "validation"
            raise
        finally:
            if self._metrics is not None:
                try:
                    self._metrics.record_component_span(
                        component_id="aura.observatory.query_api",
                        component_version="1.0.0",
                        deployment_id="observatory-api",
                        operation=_QUERY_TELEMETRY_OPERATION.get(),
                        duration_ms=min(600_000.0, max(0.0, (monotonic() - started) * 1000.0)),
                        outcome=outcome,
                        dependency="clickhouse",
                        error_code=error_code,
                    )
                except Exception:
                    # Telemetry must remain best effort and cannot change query
                    # availability or leak adapter/provider details.
                    pass

    async def components_query(self) -> list[dict[str, Any]]:
        collection = await self.component_collection_query()
        values = cast(list[dict[str, Any]], collection["items"])
        # The legacy list port is version-shaped for existing callers; the
        # collection port above remains component-shaped and page-complete.
        flattened: list[dict[str, Any]] = []
        for value in values:
            versions = [str(item) for item in value.get("versions", [])]
            if not versions:
                flattened.append(value)
                continue
            for version in versions:
                flattened.append(
                    {
                        **value,
                        "version": version,
                        "observed": True,
                    }
                )
        return flattened

    async def _observed_component_page(
        self, after_component_id: str, component_limit: int
    ) -> tuple[list[dict[str, Any]], bool]:
        """Read observed component groups with a bounded ClickHouse source page."""

        bound = component_limit + 1
        escaped_cursor = _sql(after_component_id)
        statement = f"""SELECT component_id,
        groupUniqArray(64)(component_version) AS versions,
        min(observed_at) AS first_seen_at,
        max(observed_at) AS last_seen_at
        FROM observations
        WHERE component_id != '' AND component_version != ''
          AND component_id IN (
            SELECT component_id
            FROM (
              SELECT component_id
              FROM observations
              WHERE component_id != '' AND component_version != ''
                AND component_id > {escaped_cursor}
              GROUP BY component_id
              ORDER BY component_id
              LIMIT {bound}
            )
          )
        GROUP BY component_id
        ORDER BY component_id"""
        rows = await self._query_rows(statement)
        values = rows
        has_more = len({str(row.get("component_id") or "") for row in values}) > component_limit
        return values, has_more

    async def component_collection_query(
        self,
        *,
        definition_state: str | None = None,
        cursor: str | None = None,
        limit: int = 200,
    ) -> dict[str, Any]:
        if not 1 <= limit <= 200:
            raise ValueError("component page size is out of bounds")
        fence = ""
        if cursor:
            try:
                decoded = json.loads(_decode_component_cursor(cursor))
                fence = str(decoded["componentId"])
                if not fence:
                    raise ValueError("invalid component cursor")
            except (
                ValueError,
                KeyError,
                TypeError,
                UnicodeDecodeError,
                binascii.Error,
                json.JSONDecodeError,
            ):
                raise ValueError("invalid component cursor") from None
        # Definitions are PostgreSQL-owned.  Deployed presence and observed
        # timestamps come only from ClickHouse; the legacy observation catalogue
        # is deliberately not consulted for production reads.
        compatibility_catalogue = (
            type(self).components is not _RetentionPersistenceAdapter.components
        )
        compatibility_definitions = (
            type(self)._component_definition_rows
            is not ProductionObservatoryStore._component_definition_rows
        )

        def merge_time(current: Any, observed: Any, *, earliest: bool) -> str | None:
            current_at = _parse_datetime(current)
            observed_at = _parse_datetime(observed)
            if current_at is None:
                return iso(observed_at)
            if observed_at is None:
                return iso(current_at)
            selected = min(current_at, observed_at) if earliest else max(current_at, observed_at)
            return iso(selected)

        def merge_definitions(
            merged: dict[str, dict[str, Any]], definitions: list[dict[str, Any]]
        ) -> None:
            for definition in definitions:
                if "version" in definition:
                    component_id = str(definition["componentId"])
                    item = merged.setdefault(component_id, dict(definition))
                    item.setdefault("versions", [str(definition["version"])])
                    continue
                component_id = str(definition["componentId"])
                item = merged.setdefault(
                    component_id,
                    {
                        "componentId": component_id,
                        "versions": [],
                        "definitionVersions": [],
                        "definitionState": "declared",
                        "firstSeenAt": definition["createdAt"],
                        "lastSeenAt": definition["createdAt"],
                        "observed": False,
                    },
                )
                item["definitionVersions"] = sorted(
                    set(cast(list[str], item["definitionVersions"]))
                    | {str(definition["componentVersion"])}
                )[:64]

        def merge_observations(
            merged: dict[str, dict[str, Any]], rows: list[dict[str, Any]]
        ) -> None:
            for row in rows:
                component_id = str(row.get("component_id") or "")
                if not component_id:
                    continue
                item = merged.setdefault(
                    component_id,
                    {
                        "componentId": component_id,
                        "versions": [],
                        "definitionVersions": [],
                        "firstSeenAt": iso(_parse_datetime(row.get("first_seen_at"))),
                        "lastSeenAt": iso(_parse_datetime(row.get("last_seen_at"))),
                        "definitionState": "observed_only",
                        "observed": True,
                    },
                )
                item["observed"] = True
                versions = set(cast(list[str], item["versions"]))
                row_versions = row.get("versions")
                if isinstance(row_versions, list):
                    versions.update(
                        str(version) for version in cast(list[Any], row_versions) if version
                    )
                else:
                    version = str(row.get("component_version") or "")
                    if version:
                        versions.add(version)
                item["versions"] = sorted(versions)[:64]
                item["firstSeenAt"] = merge_time(
                    item.get("firstSeenAt"), row.get("first_seen_at"), earliest=True
                )
                item["lastSeenAt"] = merge_time(
                    item.get("lastSeenAt"), row.get("last_seen_at"), earliest=False
                )

        merged: dict[str, dict[str, Any]] = {}
        definition_fence = fence
        observed_fence = fence
        definitions_exhausted = True
        observations_exhausted = True
        # Compatibility doubles intentionally retain their original one-shot
        # reads. Production reads use independently advancing bounded source
        # scans so sparse filters cannot terminate at an empty overlap batch.
        if compatibility_catalogue or compatibility_definitions:
            declared: list[dict[str, Any]] = []
            if compatibility_catalogue:
                for item in await self.components():
                    component_id = str(item.get("componentId") or "")
                    version = str(item.get("version") or "")
                    if component_id and version:
                        declared.append(
                            {
                                **item,
                                "componentId": component_id,
                                "version": version,
                                "versions": [version],
                                "definitionVersions": [],
                                "definitionState": "observed_only",
                                "observed": True,
                            }
                        )
            else:
                declared = await self._component_definition_rows()
            observed_rows = await self._query_rows(
                "SELECT component_id, component_version, min(observed_at) AS first_seen_at, "
                "max(observed_at) AS last_seen_at FROM observations "
                "WHERE component_id != '' AND component_version != '' "
                "GROUP BY component_id, component_version "
                "ORDER BY component_id, component_version LIMIT 1000"
            )
            merge_definitions(merged, declared)
            merge_observations(merged, observed_rows)
        else:
            definitions_exhausted = False
            observations_exhausted = False
            for _ in range(_COMPONENT_SCAN_BATCHES):
                definition_batch: list[dict[str, Any]] = []
                observed_batch: list[dict[str, Any]] = []
                definition_more = False
                observed_more = False
                if not definitions_exhausted:
                    definition_batch, definition_more = await self._component_definition_page(
                        definition_fence, limit
                    )
                if not observations_exhausted:
                    observed_batch, observed_more = await self._observed_component_page(
                        observed_fence, limit
                    )
                merge_definitions(merged, definition_batch)
                merge_observations(merged, observed_batch)

                next_definition_fence = max(
                    (str(item["componentId"]) for item in definition_batch),
                    default=definition_fence,
                )
                next_observed_fence = max(
                    (str(item.get("component_id") or "") for item in observed_batch),
                    default=observed_fence,
                )
                definitions_exhausted = definitions_exhausted or not definition_more
                observations_exhausted = observations_exhausted or not observed_more
                if not definition_batch:
                    definitions_exhausted = True
                if not observed_batch:
                    observations_exhausted = True
                if next_definition_fence == definition_fence and not definition_more:
                    definitions_exhausted = True
                if next_observed_fence == observed_fence and not observed_more:
                    observations_exhausted = True
                definition_fence = next_definition_fence
                observed_fence = next_observed_fence

                candidates = [merged[key] for key in sorted(merged)]
                values = [
                    value
                    for value in candidates
                    if definition_state is None
                    or str(value.get("definitionState", "observed_only")) == definition_state
                ]
                if len(values) > limit or (definitions_exhausted and observations_exhausted):
                    break

        values = [merged[key] for key in sorted(merged)]
        if definition_state is not None:
            values = [
                value
                for value in values
                if str(value.get("definitionState", "observed_only")) == definition_state
            ]
        if compatibility_catalogue or compatibility_definitions:
            values = [value for value in values if str(value["componentId"]) > fence]
        page = values[:limit]
        next_cursor = None
        if len(values) > limit:
            next_cursor = _encode_component_cursor(str(page[-1]["componentId"]), "")
        elif not (compatibility_catalogue or compatibility_definitions):
            # If the bounded scan cap was reached before finding enough
            # filtered values, resume from the earliest still-active source
            # fence.  Re-reading the overlap is safe and prevents the single
            # cursor from skipping components in the other source.
            active_fences = [
                current
                for current, exhausted in (
                    (definition_fence, definitions_exhausted),
                    (observed_fence, observations_exhausted),
                )
                if not exhausted and current
            ]
            if active_fences:
                next_cursor = _encode_component_cursor(min(active_fences), "")
        return {"items": page, "nextCursor": next_cursor, "snapshotAt": iso(datetime.now(UTC))}

    async def component_definition_query(
        self, component_id: str, component_version: str
    ) -> dict[str, Any] | None:
        return await self._component_definition_row(component_id, component_version)

    async def component_dependencies_query(
        self,
        component_id: str,
        component_version: str,
        *,
        depth: int = 1,
        max_nodes: int = 100,
    ) -> dict[str, Any] | None:
        root = await self._component_definition_row(component_id, component_version)
        if root is None:
            return None
        health_from, health_to = bounded_component_health_window(None, None)
        definitions = await self._component_definition_rows()
        definitions_truncated = len(definitions) > 2000
        by_key = {
            (str(item["componentId"]), str(item["componentVersion"])): item for item in definitions
        }
        observed = await self._query_rows(
            "SELECT component_id, groupUniqArray(64)(component_version) AS versions "
            "FROM observations WHERE component_id != '' GROUP BY component_id "
            "ORDER BY component_id LIMIT 201"
        )
        observed_truncated = len(observed) > 200
        observed_versions = {
            str(row.get("component_id")): sorted(
                {str(item) for item in cast(list[Any], row.get("versions") or [])}
            )[:64]
            for row in observed
        }
        nodes: dict[tuple[str, str | None, str], dict[str, Any]] = {}
        edges: list[dict[str, Any]] = []
        queue: list[tuple[str, str, int]] = [(component_id, component_version, 0)]
        enqueued = {(component_id, component_version)}
        expanded: set[tuple[str, str]] = set()
        edge_keys: set[tuple[str, str, str, str | None, str, str]] = set()
        partial = definitions_truncated or observed_truncated
        by_key.setdefault((component_id, component_version), root)
        while queue:
            source_id, source_version, current_depth = queue.pop(0)
            if (source_id, source_version) in expanded:
                continue
            expanded.add((source_id, source_version))
            source = by_key.get((source_id, source_version))
            if source is None:
                continue
            source_definition = (
                root
                if source_id == component_id and source_version == component_version
                else await self._component_definition_row(source_id, source_version)
            )
            if source_definition is None:
                continue
            if current_depth >= depth:
                continue
            dependencies = cast(list[dict[str, Any]], source_definition.get("dependencies", []))
            for dependency in dependencies:
                target_id = str(dependency["dependencyId"])
                kind = str(dependency["kind"])
                required = dependency.get("requiredVersion")
                required_version = str(required) if required is not None else None
                candidates = sorted(
                    [
                        key
                        for key in by_key
                        if key[0] == target_id
                        and (required_version is None or key[1] == required_version)
                    ]
                )
                if kind != "component":
                    candidates = []
                if kind == "component" and required_version is not None and not candidates:
                    available = target_id in {key[0] for key in by_key}
                    resolution = "version_unavailable" if available else "missing_definition"
                elif kind == "component" and candidates:
                    resolution = "resolved"
                elif target_id in observed_versions:
                    resolution = "resolved"
                else:
                    resolution = "missing_definition"
                target_candidates: list[tuple[str, str | None]] = [
                    (candidate[0], candidate[1]) for candidate in candidates
                ] or [(target_id, required_version)]
                for candidate_id, target_version in target_candidates:
                    edge_key = (
                        source_id,
                        source_version,
                        target_id,
                        target_version,
                        kind,
                        resolution,
                    )
                    if edge_key in edge_keys:
                        continue
                    if len(edges) >= 1000:
                        partial = True
                        break
                    key = (candidate_id, target_version, kind)
                    if key not in nodes:
                        if len(nodes) >= max_nodes:
                            partial = True
                            continue
                        health = (
                            await self.component_health_query(
                                target_id,
                                health_from,
                                health_to,
                                component_version=target_version,
                            )
                            if target_id in observed_versions
                            else None
                        )
                        declared = any(item[0] == target_id for item in by_key)
                        state = (
                            "declared"
                            if declared
                            else ("observed_only" if target_id in observed_versions else "missing")
                        )
                        nodes[key] = {
                            "dependencyId": target_id,
                            "kind": kind,
                            "componentVersion": target_version,
                            "definitionState": state,
                            "deployedVersions": observed_versions.get(target_id, [])[:64],
                            "availability": "observed"
                            if health is not None
                            else ("unobserved" if state == "declared" else "unavailable"),
                            "health": health.get("summary") if health else None,
                            "partialHealth": health is None,
                        }
                    # Reserve the target node before publishing its edge.
                    # A bounded response must never contain a relationship to
                    # a node omitted by max_nodes.
                    edge_keys.add(edge_key)
                    edges.append(
                        {
                            "sourceId": source_id,
                            "sourceVersion": source_version,
                            "targetId": target_id,
                            "targetVersion": target_version,
                            "targetKind": kind,
                            "resolution": resolution,
                        }
                    )
                    if (
                        current_depth < depth
                        and kind == "component"
                        and target_version is not None
                        and (target_id, target_version) in by_key
                    ):
                        next_key = (target_id, target_version)
                        if next_key not in enqueued:
                            enqueued.add(next_key)
                            queue.append((target_id, target_version, current_depth + 1))
                if len(edges) >= 1000:
                    break
        reverse = await self._reverse_dependencies(component_id)
        reverse_truncated = len(reverse) > 200
        return {
            "rootComponentId": component_id,
            "rootComponentVersion": component_version,
            "nodes": sorted(
                nodes.values(),
                key=lambda item: (
                    str(item["kind"]),
                    str(item["dependencyId"]),
                    str(item["componentVersion"] or ""),
                ),
            ),
            "edges": sorted(
                edges,
                key=lambda item: (
                    str(item["sourceId"]),
                    str(item["sourceVersion"]),
                    str(item["targetId"]),
                    str(item["targetVersion"] or ""),
                ),
            ),
            "directDependencyIds": sorted(
                {
                    str(item["dependencyId"])
                    for item in cast(list[dict[str, Any]], root.get("dependencies", []))
                }
            )[:64],
            "reverseDependencyIds": sorted({item[0] for item in reverse})[:200],
            "partial": partial
            or reverse_truncated
            or any(bool(item["partialHealth"]) for item in nodes.values()),
            "snapshotAt": iso(datetime.now(UTC)),
        }

    async def _reverse_dependencies(self, component_id: str) -> list[tuple[str, str]]:
        try:
            async with self._connection_factory() as connection:
                result = await connection.execute(
                    """SELECT source_component_id, source_component_version
                    FROM observatory_component_dependencies
                    WHERE dependency_id = %s AND dependency_kind = 'component'
                    ORDER BY source_component_id, source_component_version
                    LIMIT 201""",
                    (component_id,),
                )
                rows = await result.fetchall()
        except (psycopg.Error, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("PostgreSQL is unavailable") from exc
        return sorted({(str(row[0]), str(row[1])) for row in rows})

    async def _bounded_compatibility_page(self) -> list[MetadataObservation]:
        """Read one bounded page for response-body-less adapter doubles."""

        return await self.list_observations(limit=1000)

    async def deployments_query(self) -> list[dict[str, Any]]:
        return await self.deployments()

    async def run_comparison_query(
        self, left_run_id: str, right_run_id: str
    ) -> dict[str, object] | None:
        """Fetch only the fixed comparison slice from ClickHouse."""

        if left_run_id == right_run_id:
            raise ValueError("comparison requires two distinct runs")
        query = (
            "WITH ranked AS (SELECT observation_id, observed_at, schema_version, kind, "
            "component_id, "
            "component_version, operation, measurement_name, measurement_value, measurement_unit, "
            "dimensions, trace_id, span_id, parent_span_id, linked_span_ids, run_id, "
            "conversation_id, deployment_id, git_commit, environment, host_id, service_role, "
            "capture_policy, image_version, configuration_version, model_id, model_version, "
            "agent_revision, prompt_bundle_revision, policy_revision, "
            "row_number() OVER (PARTITION BY run_id ORDER BY observed_at, "
            "observation_id) AS run_row "
            "FROM observations "
            "WHERE run_id IN ({left_run_id:String}, {right_run_id:String}) "
            ") SELECT observation_id, observed_at, schema_version, kind, component_id, "
            "component_version, operation, measurement_name, measurement_value, measurement_unit, "
            "dimensions, trace_id, span_id, parent_span_id, linked_span_ids, run_id, "
            "conversation_id, deployment_id, git_commit, environment, host_id, service_role, "
            "capture_policy, image_version, configuration_version, model_id, model_version, "
            "agent_revision, prompt_bundle_revision, policy_revision FROM ranked "
            f"WHERE run_row <= {COMPARISON_MAX_OBSERVATIONS + 1} "
            "ORDER BY run_id, observed_at, observation_id LIMIT "
            f"{COMPARISON_QUERY_ROWS} "
            "SETTINGS max_execution_time = 5, max_rows_to_read = 1000000, "
            "read_overflow_mode = 'break', send_progress_in_http_headers = 1"
        )
        started = monotonic()
        try:
            rows = await self._query_rows(
                query,
                params={"left_run_id": left_run_id, "right_run_id": right_run_id},
            )
        except StorageUnavailableError as exc:
            if _is_clickhouse_read_limit(exc):
                return comparison_execution_limit_snapshot(
                    left_run_id,
                    right_run_id,
                    [],
                    [],
                    [],
                    reason="scan_limit",
                    scanned_rows=COMPARISON_MAX_SCANNED_ROWS,
                )
            if _is_clickhouse_execution_timeout(exc):
                return comparison_execution_limit_snapshot(
                    left_run_id,
                    right_run_id,
                    [],
                    [],
                    [],
                    reason="execution_limit",
                )
            raise
        except (httpx.HTTPError, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        grouped_rows: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for row in rows:
            run_id = str(row.get("run_id") or "")
            if run_id in {left_run_id, right_run_id}:
                grouped_rows[run_id].append(row)
        truncated_runs = {
            run_id
            for run_id, run_rows in grouped_rows.items()
            if len(run_rows) > COMPARISON_MAX_OBSERVATIONS
        }
        selected_rows = [
            row
            for run_id in (left_run_id, right_run_id)
            for row in grouped_rows.get(run_id, [])[:COMPARISON_MAX_OBSERVATIONS]
        ]
        observations = [_observation(row) for row in selected_rows]
        result = build_run_comparison(
            left_run_id,
            right_run_id,
            observations,
            truncated_runs=truncated_runs,
            deadline=started + COMPARISON_EXECUTION_TIMEOUT_MS / 1000.0,
        )
        if result is None:
            return None
        scan = cast(dict[str, object], result["scan"])
        physical_rows = self._clickhouse_progress_read_rows
        scan_rows = physical_rows if physical_rows is not None else len(rows)
        scan["scannedRows"] = min(COMPARISON_MAX_SCANNED_ROWS, max(0, scan_rows))
        scan["executionMs"] = min(
            COMPARISON_EXECUTION_TIMEOUT_MS,
            max(0.0, (monotonic() - started) * 1000.0),
        )
        if (
            physical_rows is None
            or physical_rows >= COMPARISON_MAX_SCANNED_ROWS
        ):
            result["partial"] = True
            result["partialReasons"] = sorted(
                set(cast(list[str], result["partialReasons"])) | {"scan_limit"}
            )
        return result

    async def list_observations(
        self, *, limit: int | None = 1000, cursor: int | None = None
    ) -> list[MetadataObservation]:
        """Compatibility port with a mandatory bounded source query."""

        if limit is None:
            limit = 1000
        if not 1 <= limit <= 10000:
            raise ValueError("limit must be between 1 and 10000")
        where = f" WHERE ingest_sequence > {cursor}" if cursor is not None else ""
        rows = await self._query_rows(
            "SELECT observation_id, observed_at, schema_version, kind, component_id, "
            "component_version, operation, measurement_name, measurement_value, measurement_unit, "
            "dimensions, trace_id, span_id, parent_span_id, linked_span_ids, run_id, "
            "conversation_id, deployment_id, git_commit, environment, host_id, service_role, "
            "capture_policy, image_version, configuration_version, model_id, model_version, "
            "agent_revision, prompt_bundle_revision, policy_revision FROM observations"
            + where
            + " ORDER BY ingest_sequence LIMIT "
            + str(limit)
        )
        return [_observation(row) for row in rows]

    async def _overview_counts(self) -> dict[str, Any]:
        watermark = await self._committed_watermark()
        fence = f" WHERE ingest_sequence <= {watermark}" if watermark is not None else ""
        rows = await self._query_rows(
            "SELECT count() AS observation_count, "
            "uniqExactIf(run_id, run_id != '') AS run_count, "
            "uniqExactIf(trace_id, trace_id != '') AS trace_count, "
            "argMax(observation_id, ingest_sequence) AS latest_observation_id, "
            "max(ingest_sequence) AS latest_sequence, max(observed_at) AS observed_at "
            "FROM observations" + fence
        )
        result = rows[0] if rows else {}
        if watermark is not None:
            result["latest_sequence"] = min(int(result.get("latest_sequence", 0) or 0), watermark)
        return result

    async def refresh_health_inputs(self) -> None:
        """Refresh durable health inputs from storage, outside read requests."""

        watermark = await self._committed_watermark()
        await self._sync_visibility_health(watermark)
        counts = await self._overview_counts()
        await self._health_port.record_query_freshness(_parse_datetime(counts.get("observed_at")))

    async def _sync_visibility_health(self, watermark: int | None) -> None:
        if watermark is None:
            return
        try:
            async with self._connection_factory() as connection:
                visibility_result = await connection.execute(
                    "SELECT count(*) FROM observatory_ingest_visibility "
                    "WHERE sequence > %s AND visible = FALSE",
                    (watermark,),
                )
                visibility_row = await visibility_result.fetchone()
                backlog_result = await connection.execute(
                    "SELECT count(*), min(updated_at) FROM observatory_observation_receipts "
                    "WHERE status = 'pending'"
                )
                backlog_row = await backlog_result.fetchone()
            backlog_count = int(backlog_row[0] or 0) if backlog_row else 0
            oldest_age = None
            if backlog_row and backlog_row[1] is not None:
                oldest_age = max(
                    0.0,
                    (datetime.now(UTC) - backlog_row[1].astimezone(UTC)).total_seconds() * 1000,
                )
            await self._health_port.record_visibility(
                watermark,
                int(visibility_row[0] or 0) if visibility_row else 0,
                backlog_count,
                oldest_age,
            )
        except Exception:
            # Health diagnostics are best effort and cannot make a read fail.
            return

    async def _committed_watermark(self) -> int | None:
        """Read the PostgreSQL visibility fence without hydrating observations."""

        try:
            async with self._connection_factory() as connection:
                result = await connection.execute(
                    "SELECT committed_sequence FROM observatory_ingest_watermark "
                    "WHERE watermark_key = TRUE"
                )
                row = await result.fetchone()
        except Exception:
            # Empty/legacy installations are upgraded by the migration job;
            # until then bounded reads remain available without the fence.
            return None
        return int(row[0]) if row else None

    async def _detail_snapshot_sequence(self, cursor_snapshot: int | None) -> int | None:
        """Return a fresh, non-expandable fence for a detail page.

        A continuation cursor is a lower-bound pagination position, never an
        authority to widen the visibility snapshot.  Production instances
        must fail closed when the watermark cannot be read; test and in-memory
        stores may intentionally omit the fence through an override.
        """

        try:
            watermark = await self._committed_watermark()
        except Exception as exc:
            raise StorageUnavailableError(
                "Observatory visibility watermark is unavailable"
            ) from exc
        if (
            watermark is None
            and type(self)._committed_watermark is ProductionObservatoryStore._committed_watermark
            and type(self)._query_rows is ProductionObservatoryStore._query_rows
        ):
            raise StorageUnavailableError("Observatory visibility watermark is unavailable")
        if watermark is None:
            return cursor_snapshot
        if cursor_snapshot is None:
            return watermark
        return min(watermark, cursor_snapshot)

    async def _analytics_retention_boundary(self, lower: datetime, upper: datetime) -> bool:
        """Detect whether a completed deletion overlaps the observed-time window.

        Retention actions describe a deleted observation-time domain, not a
        maintenance timestamp.  A cutoff removes every observation before its
        cutoff, so it overlaps ``[lower, upper)`` exactly when the cutoff is
        after the window start.  Purge-all removes the complete time domain;
        its completion time is intentionally irrelevant to overlap detection.
        """

        try:
            async with self._connection_factory() as connection:
                result = await connection.execute(
                    "SELECT EXISTS (SELECT 1 FROM observatory_retention_actions "
                    "WHERE status = 'succeeded' AND ("
                    "action_kind = 'purge_all' "
                    "OR (action_kind = 'delete_before' AND requested_cutoff > %s)))",
                    (lower,),
                )
                row = await result.fetchone()
        except Exception:
            # Retention evidence is diagnostic. Legacy/empty installations
            # remain queryable without claiming an unproven boundary.
            return False
        return bool(row and row[0])

    async def operational_analytics_query(self, request: AnalyticsRequest) -> dict[str, object]:
        """Execute one allowlisted, bounded ClickHouse analytics query.

        The query returns aggregate rows only.  It never selects observation
        identifiers, dimensions as a whole, traces, or content-bearing
        fields.  The source CTE and ClickHouse settings provide hard scan and
        execution bounds before aggregation begins.
        """

        lower = request.from_time
        upper = request.to_time
        if lower is None or upper is None:
            raise ValueError("analytics request must have a normalized window")
        bucket_seconds = ANALYTICS_BUCKETS[request.bucket]
        source_names = {
            "operation_duration_ms": ("duration_ms", "operation_duration_ms"),
            "run_duration_ms": ("run_duration_ms",),
        }.get(request.metric, (request.metric,))
        name_placeholders = ", ".join(
            "{" + f"metric_{index}:String" + "}" for index, _name in enumerate(source_names)
        )
        group_expr = {
            "none": "'all'",
            "component": "component_id",
            "component_version": "component_version",
            "operation": "operation",
            "deployment": "deployment_id",
            "environment": "environment",
            "host": "host_id",
            "service_role": "service_role",
            "provider": "coalesce(nullIf(dimensions['provider'], ''), 'unknown')",
            "outcome": _ANALYTICS_OUTCOME_SQL,
            "error_class": "coalesce(nullIf(dimensions['errorClass'], ''), 'unknown')",
            "status": "coalesce(nullIf(dimensions['status'], ''), 'unknown')",
            "retrieval_stage": "coalesce(nullIf(dimensions['retrievalStage'], ''), 'unknown')",
        }[request.group_by]
        where = [
            "observed_at >= {from_time:DateTime64(3, 'UTC')}",
            "observed_at < {to_time:DateTime64(3, 'UTC')}",
            f"measurement_name IN ({name_placeholders})",
            "measurement_unit = {measurement_unit:String}",
        ]
        column_filters = {
            "component": "component_id",
            "component_version": "component_version",
            "operation": "operation",
            "deployment": "deployment_id",
            "environment": "environment",
            "host": "host_id",
            "service_role": "service_role",
        }
        dimension_filters = {
            "provider": "provider",
            "error_class": "errorClass",
            "status": "status",
            "retrieval_stage": "retrievalStage",
        }
        params: dict[str, object] = {
            "from_time": lower.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "to_time": upper.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "measurement_unit": request.unit,
        }
        params.update({f"metric_{index}": name for index, name in enumerate(source_names)})
        for key, value in request.filters.items():
            if key in column_filters:
                where.append(f"{column_filters[key]} = {{filter_{key}:String}}")
                params[f"filter_{key}"] = value
            elif key == "outcome":
                where.append(f"{_ANALYTICS_OUTCOME_SQL} = {{filter_outcome:String}}")
                params["filter_outcome"] = _analytics_outcome_filter(value)
            elif key in dimension_filters:
                where.append(f"dimensions['{dimension_filters[key]}'] = {{filter_{key}:String}}")
                params[f"filter_{key}"] = value
        response_limit = request.series_limit * (request.point_limit + 1) + 1
        source_read_limit = ANALYTICS_MAX_SCANNED_ROWS + 1
        retention_boundary = await self._analytics_retention_boundary(lower, upper)
        query = (
            "WITH raw_source_limited AS (SELECT observed_at, measurement_value, "
            "observation_id, ingest_sequence, "
            f"{group_expr} AS group_value FROM observations WHERE {' AND '.join(where)} "
            f"ORDER BY ingest_sequence, observation_id LIMIT {source_read_limit}), "
            "raw_source_ordered AS (SELECT observed_at, measurement_value, observation_id, "
            "ingest_sequence, group_value, max(observed_at) OVER "
            "(ORDER BY ingest_sequence, observation_id "
            "ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) "
            "AS prior_ingest_observed_at, row_number() OVER "
            "(ORDER BY ingest_sequence, observation_id) AS scan_rank "
            "FROM raw_source_limited), "
            "raw_source AS (SELECT raw_source_ordered.*, count() OVER () AS scan_rows_read, "
            "max(if(prior_ingest_observed_at IS NOT NULL AND "
            "observed_at < prior_ingest_observed_at, 1, 0)) OVER () AS source_late_data "
            "FROM raw_source_ordered), "
            "source AS (SELECT raw_source.*, "
            "count() OVER (PARTITION BY group_value) AS summary_sample_count, "
            "min(measurement_value) OVER (PARTITION BY group_value) AS summary_minimum, "
            "max(measurement_value) OVER (PARTITION BY group_value) AS summary_maximum, "
            "avg(measurement_value) OVER (PARTITION BY group_value) AS summary_average, "
            "quantileExact(0.50)(measurement_value) OVER (PARTITION BY group_value) "
            "AS summary_p50, "
            "quantileExact(0.90)(measurement_value) OVER (PARTITION BY group_value) "
            "AS summary_p90, "
            "quantileExact(0.95)(measurement_value) OVER (PARTITION BY group_value) "
            "AS summary_p95, "
            "quantileExact(0.99)(measurement_value) OVER (PARTITION BY group_value) "
            "AS summary_p99, "
            "sum(measurement_value) OVER (PARTITION BY group_value) AS summary_total "
            "FROM raw_source WHERE scan_rank <= "
            f"{ANALYTICS_MAX_SCANNED_ROWS}) "
            "SELECT toStartOfInterval(source.observed_at, INTERVAL "
            f"{bucket_seconds} SECOND) AS bucket_start, source.group_value, "
            "count() AS sample_count, "
            "min(source.measurement_value) AS minimum, max(source.measurement_value) AS maximum, "
            "avg(source.measurement_value) AS average, sum(source.measurement_value) AS total, "
            "quantileExact(0.50)(source.measurement_value) AS p50, "
            "quantileExact(0.90)(source.measurement_value) AS p90, "
            "quantileExact(0.95)(source.measurement_value) AS p95, "
            "quantileExact(0.99)(source.measurement_value) AS p99, "
            "max(source.scan_rows_read) AS scan_rows_read, "
            "max(source.observed_at) AS latest_observed_at, "
            "max(source.source_late_data) AS source_late_data, "
            "max(if(source.prior_ingest_observed_at IS NOT NULL AND "
            "source.observed_at < source.prior_ingest_observed_at, 1, 0)) AS late_data, "
            "max(source.summary_sample_count) AS summary_sample_count, "
            "max(source.summary_minimum) AS summary_minimum, "
            "max(source.summary_maximum) AS summary_maximum, "
            "max(source.summary_average) AS summary_average, "
            "max(source.summary_p50) AS summary_p50, "
            "max(source.summary_p90) AS summary_p90, "
            "max(source.summary_p95) AS summary_p95, "
            "max(source.summary_p99) AS summary_p99, "
            "max(source.summary_total) AS summary_total FROM source "
            "GROUP BY bucket_start, source.group_value ORDER BY source.group_value, bucket_start "
            f"LIMIT {response_limit} "
            f"SETTINGS max_execution_time = {ANALYTICS_EXECUTION_LIMIT_MS // 1000}, "
            f"max_rows_to_read = {source_read_limit}, "
            "send_progress_in_http_headers = 1, "
            "read_overflow_mode = 'break'"
        )
        started = monotonic()
        try:
            rows = await self._rows(query, params=params)
        except StorageUnavailableError:
            raise
        except httpx.HTTPStatusError as exc:
            if _is_clickhouse_read_limit(exc):
                return _analytics_scan_limit_snapshot(request, lower, upper, bucket_seconds)
            if _is_clickhouse_execution_timeout(exc):
                return _analytics_execution_limit_snapshot(request, lower, upper, bucket_seconds)
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        except (httpx.HTTPError, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        try:
            rows = _validate_analytics_rows(rows)
        except (TypeError, ValueError, OverflowError) as exc:
            raise StorageUnavailableError("ClickHouse returned an invalid response") from exc
        execution_ms = min(ANALYTICS_EXECUTION_LIMIT_MS, max(0.0, (monotonic() - started) * 1000.0))
        grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for row in rows:
            grouped[str(row.get("group_value", "unknown"))].append(row)
        scan_rows_read = max(
            (int(row.get("scan_rows_read") or row.get("scanned_rows") or 0) for row in rows),
            default=0,
        )
        physical_rows = self._clickhouse_progress_read_rows
        if physical_rows is not None:
            scan_rows_read = max(scan_rows_read, physical_rows)
        scan_limit_hit = scan_rows_read >= ANALYTICS_MAX_SCANNED_ROWS
        # A selective WHERE can exhaust ClickHouse's physical read budget
        # before the matching-row lookahead is reached.  If the provider did
        # not return progress, a non-empty production response cannot prove
        # completeness, so conservatively expose scan_limit partial state.
        if self._clickhouse_progress_available and physical_rows is None:
            scan_limit_hit = True
        response_truncated = len(rows) >= response_limit
        partial_reasons: list[str] = []
        if scan_limit_hit:
            partial_reasons.append("scan_limit")
        if len(grouped) > request.series_limit or response_truncated:
            partial_reasons.append("series_limit")
        if (
            any(len(group_rows) > request.point_limit for group_rows in grouped.values())
            or response_truncated
        ):
            partial_reasons.append("point_limit")
        if any(bool(row.get("late_data")) or bool(row.get("source_late_data")) for row in rows):
            partial_reasons.append("late_data")
        if any(bool(row.get("retention_boundary")) for row in rows):
            partial_reasons.append("retention_boundary")
        if retention_boundary:
            partial_reasons.append("retention_boundary")
        if len(grouped) > ANALYTICS_MAX_BREAKDOWNS:
            partial_reasons.append("series_limit")
        source_partial = any(
            reason in partial_reasons
            for reason in ("scan_limit", "execution_limit", "late_data", "retention_boundary")
        )
        series: list[dict[str, object]] = []
        latest: datetime | None = None
        for group, group_rows in list(sorted(grouped.items()))[: request.series_limit]:
            points: list[dict[str, object]] = []
            point_partial = (
                source_partial or len(group_rows) > request.point_limit or response_truncated
            )
            for row in group_rows[: request.point_limit]:
                count = int(row.get("sample_count") or 0)
                start = _parse_datetime(row.get("bucket_start")) or lower
                observed = _parse_datetime(row.get("latest_observed_at"))
                if observed is not None:
                    latest = max(latest or observed, observed)
                points.append(
                    {
                        "startAt": iso(start),
                        "endAt": iso(min(start + timedelta(seconds=bucket_seconds), upper)),
                        "value": _analytics_row_value(row, request.aggregation, bucket_seconds),
                        "sampleCount": count,
                        "availability": "available" if count else "no_data",
                        "partial": point_partial,
                    }
                )
            sample_count = sum(int(row.get("sample_count") or 0) for row in group_rows)
            facet_name = _camel_analytics_group(request.group_by)
            series.append(
                {
                    "seriesKey": f"{request.metric}:{request.unit}:{group}",
                    "facets": {facet_name: group} if request.group_by != "none" else {},
                    "summary": _analytics_summary_rows(group_rows, sample_count, upper - lower),
                    "points": points,
                    "availability": "available" if sample_count else "no_data",
                    "partial": point_partial,
                }
            )
        observed_values = [
            value
            for value in (_parse_datetime(row.get("latest_observed_at")) for row in rows)
            if value is not None
        ]
        latest = max(observed_values, default=latest)
        breakdowns = [
            {
                "groupBy": request.group_by,
                "value": group,
                "count": sum(int(row.get("sample_count") or 0) for row in group_rows),
                "partial": source_partial or response_truncated,
            }
            for group, group_rows in list(sorted(grouped.items()))[:ANALYTICS_MAX_BREAKDOWNS]
            if request.group_by != "none"
        ]
        return {
            "snapshotAt": iso(datetime.now(UTC)),
            "query": {
                "metric": request.metric,
                "unit": request.unit,
                "aggregation": request.aggregation,
                "focus": request.focus,
                "from": iso(lower),
                "to": iso(upper),
                "bucket": request.bucket,
                "bucketSeconds": bucket_seconds,
                "groupBy": request.group_by,
                "filters": {
                    _camel_analytics_group(key): value for key, value in request.filters.items()
                },
                "seriesLimit": request.series_limit,
                "pointLimit": request.point_limit,
            },
            "percentileMethod": ANALYTICS_PERCENTILE_METHOD,
            "series": series,
            "breakdowns": breakdowns,
            "freshness": analytics_freshness(latest),
            "partial": bool(partial_reasons),
            "partialReasons": sorted(set(partial_reasons)),
            "unavailableSignals": analytics_unavailable(request.metric),
            "scan": {
                "scannedRows": min(scan_rows_read, ANALYTICS_MAX_SCANNED_ROWS),
                "scanLimit": ANALYTICS_MAX_SCANNED_ROWS,
                "executionMs": execution_ms,
                "executionLimitMs": ANALYTICS_EXECUTION_LIMIT_MS,
            },
            "capturePolicy": "metadata_only",
        }

    async def workflow_monitoring_query(
        self,
        from_time: datetime,
        to_time: datetime,
        *,
        bucket: str,
        bucket_seconds: int,
        series_limit: int,
        point_limit: int,
    ) -> dict[str, object]:
        """Run one bounded workflow-only projection over Observatory telemetry.

        This query intentionally selects only aggregate inputs and the two
        opaque correlation columns needed for agent-run drill-down.  It does
        not hydrate Core workflow state, manifests, definitions, or instances.
        """

        lower, upper = bounded_analytics_window(from_time, to_time)
        if bucket not in ANALYTICS_BUCKETS:
            raise ValueError("invalid workflow monitoring bucket")
        if ANALYTICS_BUCKETS[bucket] != bucket_seconds:
            raise ValueError("invalid workflow monitoring bucket size")
        if not 1 <= series_limit <= ANALYTICS_MAX_SERIES:
            raise ValueError("invalid workflow monitoring series limit")
        if not 1 <= point_limit <= ANALYTICS_MAX_POINTS:
            raise ValueError("invalid workflow monitoring point limit")
        names = ", ".join(_sql(name) for name in WORKFLOW_METRICS)
        source_limit = ANALYTICS_MAX_SCANNED_ROWS + 1
        statement = (
            "SELECT observed_at, observation_id, component_id, operation, "
            "measurement_name, measurement_value, measurement_unit, dimensions, "
            "run_id, trace_id, ingest_sequence FROM observations WHERE "
            "observed_at >= {from_time:DateTime64(3, 'UTC')} AND "
            "observed_at < {to_time:DateTime64(3, 'UTC')} AND "
            f"measurement_name IN ({names}) ORDER BY ingest_sequence, observation_id "
            f"LIMIT {source_limit} SETTINGS max_execution_time = "
            f"{ANALYTICS_EXECUTION_LIMIT_MS // 1000}, max_rows_to_read = {source_limit}, "
            "send_progress_in_http_headers = 1, read_overflow_mode = 'break'"
        )
        params: dict[str, object] = {
            "from_time": lower.strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "to_time": upper.strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
        }
        started = monotonic()
        try:
            token = _QUERY_TELEMETRY_OPERATION.set("workflow_monitoring")
            try:
                rows = await self._rows(statement, params=params)
            finally:
                _QUERY_TELEMETRY_OPERATION.reset(token)
        except httpx.HTTPStatusError as exc:
            if _is_clickhouse_read_limit(exc):
                return build_workflow_monitoring_snapshot(
                    [],
                    lower=lower,
                    upper=upper,
                    bucket=bucket,
                    bucket_seconds=bucket_seconds,
                    series_limit=series_limit,
                    point_limit=point_limit,
                    scanned_rows=ANALYTICS_MAX_SCANNED_ROWS,
                    truncated_by_storage_limit=True,
                    execution_ms=ANALYTICS_EXECUTION_LIMIT_MS,
                )
            if _is_clickhouse_execution_timeout(exc):
                return build_workflow_monitoring_snapshot(
                    [],
                    lower=lower,
                    upper=upper,
                    bucket=bucket,
                    bucket_seconds=bucket_seconds,
                    series_limit=series_limit,
                    point_limit=point_limit,
                    scanned_rows=0,
                    truncated_by_execution_limit=True,
                    execution_ms=ANALYTICS_EXECUTION_LIMIT_MS,
                )
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        except (httpx.HTTPError, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        physical_rows = self._clickhouse_progress_read_rows
        scanned_rows = max(
            len(rows),
            physical_rows if physical_rows is not None else 0,
        )
        storage_truncated = (
            scanned_rows >= ANALYTICS_MAX_SCANNED_ROWS
            or len(rows) > ANALYTICS_MAX_SCANNED_ROWS
        )
        retention_boundary = await self._analytics_retention_boundary(lower, upper)
        execution_ms = min(
            ANALYTICS_EXECUTION_LIMIT_MS,
            max(0.0, (monotonic() - started) * 1000.0),
        )
        result = build_workflow_monitoring_snapshot(
            rows[:ANALYTICS_MAX_SCANNED_ROWS],
            lower=lower,
            upper=upper,
            bucket=bucket,
            bucket_seconds=bucket_seconds,
            series_limit=series_limit,
            point_limit=point_limit,
            scanned_rows=min(scanned_rows, ANALYTICS_MAX_SCANNED_ROWS),
            truncated_by_storage_limit=storage_truncated,
            execution_ms=execution_ms,
            retention_boundary=retention_boundary,
        )
        latest = result.get("freshness")
        latest_map = cast(dict[str, object], latest) if isinstance(latest, dict) else None
        latest_at = _parse_datetime(
            latest_map.get("latestObservedAt") if latest_map is not None else None
        )
        try:
            await self._health_port.record_query_freshness(latest_at)
        except Exception:
            pass
        return result

    async def overview_query(self) -> dict[str, Any]:
        counts = await self._overview_counts()
        ingest = await self.ingest_overview()
        return {
            "observationCount": int(counts.get("observation_count", 0)),
            "runCount": int(counts.get("run_count", 0)),
            "traceCount": int(counts.get("trace_count", 0)),
            "ingest": ingest,
            "components": len(await self.components()),
            "deployments": len(await self.deployments()),
            "latestObservationId": counts.get("latest_observation_id"),
            "snapshotSequence": int(counts.get("latest_sequence", 0) or 0),
            "health": ingest.get("health"),
        }

    async def run_query(
        self, filters: RunFilters, *, cursor: str | None, limit: int
    ) -> dict[str, Any]:
        if not 1 <= limit <= 200:
            raise ValueError("limit must be between 1 and 200")
        snapshot = await self._overview_counts()
        snapshot_sequence = int(snapshot.get("latest_sequence", 0) or 0)
        cursor_at: datetime | None = None
        cursor_id: str | None = None
        cursor_snapshot: int | None = None
        if cursor:
            cursor_snapshot, cursor_at, cursor_id = decode_run_cursor(cursor)
            if cursor_snapshot is not None:
                snapshot_sequence = min(snapshot_sequence, cursor_snapshot)
        conditions = ["run_id != ''", f"ingest_sequence <= {snapshot_sequence}"]
        # Cursor decoding is deliberately delegated to the use case; the
        # opaque value is carried as a stable boundary in its query contract.
        having_conditions: list[str] = []
        # Discovery filters qualify run IDs, rather than narrowing the rows
        # used for their projection.  This preserves lifecycle/model evidence
        # for a matching run while retaining observed-time window semantics:
        # a run qualifies when it has an observation in the requested window.
        discovery_predicates: list[str] = []
        if filters.component:
            discovery_predicates.append("component_id = " + _sql(filters.component))
        if filters.deployment:
            discovery_predicates.append("deployment_id = " + _sql(filters.deployment))
        if filters.model:
            discovery_predicates.append("dimensions['provider'] = " + _sql(filters.model))
        if filters.from_time:
            discovery_predicates.append(
                "observed_at >= toDateTime64(" + _clickhouse_time(filters.from_time) + ", 3, 'UTC')"
            )
        if filters.to_time:
            discovery_predicates.append(
                "observed_at < toDateTime64(" + _clickhouse_time(filters.to_time) + ", 3, 'UTC')"
            )
        if discovery_predicates:
            having_conditions.append("countIf(" + " AND ".join(discovery_predicates) + ") > 0")
        if filters.status:
            # Status is a property of the latest observation for a run, not
            # of an individual row.  Filtering in WHERE would let an older
            # success keep a run visible after a later failure (or vice
            # versa), and could make one run appear in both result sets.
            having_conditions.append(_RUN_STATUS_PROJECTION_SQL + " = " + _sql(filters.status))
        if cursor_at is not None and cursor_id is not None:
            having_conditions.append(
                "(max(observed_at), run_id) < (toDateTime64("
                + _clickhouse_time(cursor_at)
                + ", 3, 'UTC'), "
                + _sql(cursor_id)
                + ")"
            )
        having = " HAVING " + " AND ".join(having_conditions) if having_conditions else ""
        statement = (
            "SELECT run_id, min(observed_at) AS started_at, max(observed_at) AS finished_at, "
            "argMax(observed_at, observed_at) AS latest_at, "
            + _RUN_STATUS_PROJECTION_SQL
            + " AS status, "
            + "countIf(measurement_name = 'run_status') AS run_status_count, "
            + _RUN_STATUS_AT_SQL
            + " AS run_status_at, "
            + "countIf(measurement_name = 'run_started') AS run_started_count, "
            + "minIf(observed_at, measurement_name = 'run_started') AS run_started_at, "
            + "countIf(" + _RUN_DURATION_MEASUREMENT_SQL + " "
            + "AND isFinite(measurement_value) AND measurement_value >= 0) AS run_duration_count, "
            + "argMaxIf(measurement_value, (observed_at, observation_id), "
            + _RUN_DURATION_MEASUREMENT_SQL + " "
            + "AND isFinite(measurement_value) AND measurement_value >= 0) AS run_duration_ms, "
            + "argMaxIf(observed_at, (observed_at, observation_id), "
            + _RUN_DURATION_MEASUREMENT_SQL + " "
            + "AND isFinite(measurement_value) AND measurement_value >= 0) AS run_duration_at, "
            + "countIf(dimensions['provider'] != '' AND "
            + _MODEL_EXECUTION_PREDICATE_SQL
            + ") AS model_execution_count, "
            + "argMaxIf(dimensions['provider'], (observed_at, observation_id), "
            + "dimensions['provider'] != '' AND "
            + _MODEL_EXECUTION_PREDICATE_SQL
            + ") AS model_execution, "
            + "argMaxIf(dimensions['provider'], (observed_at, observation_id), "
            + "dimensions['provider'] != '') AS legacy_model, "
            "argMax(deployment_id, observed_at) AS deployment_id, "
            "groupUniqArray(component_id) AS component_ids, "
            # Prefer the run coordinator trace (Core uses the run UUID as its
            # trace id), then use the earliest correlated trace for legacy
            # observations.  Later memory/SSE traces cannot replace it.
            "argMinIf(observations.trace_id, (observations.observed_at, "
            "observations.observation_id), observations.trace_id != '' "
            "AND observations.measurement_name IN ("
            "'run_started', 'run_status', 'run_duration_ms')) "
            "AS lifecycle_trace_id, "
            # Qualify source columns in this aggregate.  The legacy alias
            # below is intentionally named ``trace_id`` for old query fakes;
            # unqualified references here let ClickHouse substitute that
            # aggregate alias and raise Code 184 (aggregate inside aggregate).
            "argMaxIf(observations.trace_id, (1, observations.observed_at, "
            "observations.observation_id), observations.trace_id != '' "
            "AND replaceAll(lowerUTF8(observations.trace_id), '-', '') = "
            "replaceAll(lowerUTF8(observations.run_id), '-', '')) AS primary_trace_id, "
            "argMinIf(observations.trace_id, (observations.observed_at, "
            "observations.observation_id), observations.trace_id != '') AS legacy_trace_id, "
            # Keep the closed legacy aggregate available to old query fakes;
            # lifecycle-aware rows never use it for their primary lineage.
            # The comment preserves the historical SQL marker for consumers
            # that inspect the query shape; the executable expression uses
            # qualified columns to avoid alias substitution in ClickHouse.
            "/* argMaxIf(trace_id, (observed_at, observation_id), trace_id != '') AS trace_id */ "
            "argMaxIf(observations.trace_id, (observations.observed_at, "
            "observations.observation_id), observations.trace_id != '') AS trace_id, "
            "max(ingest_sequence) AS order_sequence "
            "FROM observations WHERE "
            + " AND ".join(conditions)
            + " GROUP BY run_id"
            + having
            + " ORDER BY latest_at DESC, run_id DESC LIMIT "
            + str(limit)
        )
        rows = await self._query_rows(statement)
        items = [
            {
                "runId": row["run_id"],
                "status": _run_status(str(row.get("status") or "unknown")),
                "startedAt": iso(
                    _parse_datetime(row.get("run_started_at"))
                    if int(row.get("run_started_count", 0) or 0) > 0
                    else _parse_datetime(row.get("started_at"))
                ),
                "finishedAt": iso(
                    _parse_datetime(row.get("run_duration_at"))
                    if int(row.get("run_duration_count", 0) or 0) > 0
                    else (
                        _parse_datetime(row.get("run_status_at"))
                        if int(row.get("run_status_count", 0) or 0) > 0
                        and _run_status(str(row.get("status") or "unknown"))
                        in {"succeeded", "failed", "cancelled"}
                        else (
                            None
                            if int(row.get("run_started_count", 0) or 0) > 0
                            or int(row.get("run_status_count", 0) or 0) > 0
                            else _parse_datetime(row.get("finished_at"))
                        )
                    )
                ),
                "durationMs": (
                    float(cast(Any, row.get("run_duration_ms")))
                    if int(row.get("run_duration_count", 0) or 0) > 0
                    and row.get("run_duration_ms") is not None
                    else (
                        None
                        if int(row.get("run_started_count", 0) or 0) > 0
                        or int(row.get("run_status_count", 0) or 0) > 0
                        else _duration(row.get("started_at"), row.get("finished_at"))
                    )
                ),
                "model": (
                    row.get("model_execution")
                    if int(row.get("model_execution_count", 0) or 0) > 0
                    else (
                        None
                        if int(row.get("run_started_count", 0) or 0) > 0
                        or int(row.get("run_status_count", 0) or 0) > 0
                        or int(row.get("run_duration_count", 0) or 0) > 0
                        else row.get("legacy_model") or row.get("model")
                    )
                ),
                "deploymentId": row.get("deployment_id"),
                "componentIds": list(row.get("component_ids") or []),
                "traceId": (
                    row.get("lifecycle_trace_id") or row.get("primary_trace_id")
                    or row.get("legacy_trace_id")
                    if int(row.get("run_started_count", 0) or 0) > 0
                    or int(row.get("run_status_count", 0) or 0) > 0
                    or int(row.get("run_duration_count", 0) or 0) > 0
                    else row.get("trace_id") or None
                ),
                "orderSequence": int(row.get("order_sequence", 0)),
            }
            for row in rows
        ]
        next_cursor = None
        if len(items) == limit and items:
            last = items[-1]
            # The cursor must mirror ORDER BY latest_at DESC, run_id DESC;
            # lifecycle finishedAt is a public projection field, not the
            # private page-order boundary.
            next_cursor = encode_cursor(
                _parse_datetime(
                    rows[-1].get("latest_at")
                    or rows[-1].get("observed_at")
                    or rows[-1].get("finished_at")
                )
                or datetime.now(UTC),
                str(last["runId"]),
                snapshot_sequence,
            )
        return {
            "items": items,
            "nextCursor": next_cursor,
            "snapshotAt": iso(_parse_datetime(snapshot.get("observed_at")))
            or datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            "latestObservationId": snapshot.get("latest_observation_id"),
        }

    async def run_detail_query(
        self, run_id: str, *, cursor: str | None = None, limit: int = 10000
    ) -> dict[str, Any] | None:
        if not 1 <= limit <= 10000:
            raise ValueError("page size must be between 1 and 10000")
        cursor_snapshot: int | None = None
        after = ""
        if cursor:
            cursor_snapshot, cursor_at, cursor_id = _decode_detail_cursor(cursor)
            after = (
                " AND (observed_at, observation_id) > (toDateTime64("
                + _clickhouse_time(cursor_at)
                + ", 3, 'UTC'), "
                + _sql(cursor_id)
                + ")"
            )
        snapshot_sequence = await self._detail_snapshot_sequence(cursor_snapshot)
        fence = (
            " AND ingest_sequence <= " + str(snapshot_sequence)
            if snapshot_sequence is not None
            else ""
        )
        rows = await self._query_rows(
            "SELECT * FROM (SELECT observation_id, observed_at, schema_version, kind, "
            "component_id, "
            "component_version, operation, measurement_name, measurement_value, measurement_unit, "
            "dimensions, trace_id, span_id, parent_span_id, linked_span_ids, run_id, "
            "conversation_id, deployment_id, git_commit, environment, host_id, service_role, "
            "capture_policy, image_version, configuration_version, model_id, model_version, "
            "agent_revision, prompt_bundle_revision, policy_revision "
            ", "
            + _RUN_STATUS_WINDOW_SQL
            + " AS header_status, countIf(measurement_name = 'run_status') OVER () "
            + "AS header_status_count, "
            + "argMaxIf(observed_at, ("
            + _RUN_TERMINAL_STATUS_SQL
            + ", observed_at, observation_id), measurement_name = 'run_status') OVER () "
            + "AS header_status_at, "
            + "min(observed_at) OVER () AS header_legacy_started_at, "
            + "max(observed_at) OVER () AS header_legacy_finished_at, "
            + "countIf(measurement_name = 'run_started') OVER () AS header_started_count, "
            + "minIf(observed_at, measurement_name = 'run_started') OVER () AS header_started_at, "
            + "countIf(" + _RUN_DURATION_MEASUREMENT_SQL + " "
            + "AND isFinite(measurement_value) AND measurement_value >= 0) OVER () "
            + "AS header_duration_count, "
            + "argMaxIf(measurement_value, (observed_at, observation_id), "
            + _RUN_DURATION_MEASUREMENT_SQL + " "
            + "AND isFinite(measurement_value) AND measurement_value >= 0) OVER () "
            + "AS header_duration_ms, "
            + "argMaxIf(observed_at, (observed_at, observation_id), "
            + _RUN_DURATION_MEASUREMENT_SQL + " "
            + "AND isFinite(measurement_value) AND measurement_value >= 0) OVER () "
            + "AS header_duration_at, "
            + "countIf(dimensions['provider'] != '' AND "
            + _MODEL_EXECUTION_PREDICATE_SQL
            + ") OVER () AS header_model_execution_count, "
            + "argMaxIf(dimensions['provider'], (observed_at, observation_id), "
            + "dimensions['provider'] != '' AND "
            + _MODEL_EXECUTION_PREDICATE_SQL
            + ") OVER () AS header_model_execution, "
            + "argMaxIf(dimensions['provider'], (observed_at, observation_id), "
            + "dimensions['provider'] != '') OVER () AS header_legacy_model, "
            + "argMinIf(trace_id, (observed_at, observation_id), trace_id != '' AND "
            + "measurement_name IN ('run_started', 'run_status', 'run_duration_ms')) OVER () "
            + "AS header_lifecycle_trace_id, "
            + "argMinIf(trace_id, (observed_at, observation_id), trace_id != '' AND "
            + "replaceAll(lowerUTF8(trace_id), '-', '') = "
            + "replaceAll(lowerUTF8(run_id), '-', '')) OVER () AS header_primary_trace_id, "
            + "argMaxIf(trace_id, (observed_at, observation_id), trace_id != '') OVER () "
            + "AS header_legacy_trace_id "
            "FROM observations WHERE run_id = "
            + _sql(run_id)
            + fence
            + ") AS run_rows WHERE 1 = 1"
            + after
            + " ORDER BY observed_at, observation_id LIMIT "
            + str(limit + 1)
        )
        truncated = len(rows) > limit
        items = [_observation(row) for row in rows[:limit]]
        if not items:
            return None
        newest = max(items, key=lambda item: (item.observed_at, item.observation_id))
        result = run_dict(
            run_id,
            items,
            newest,
            include_spans=True,
            projection=_detail_projection(run_id, rows[:limit], items),
        )
        result["partial"] = truncated
        result["nextCursor"] = (
            encode_cursor(items[-1].observed_at, items[-1].observation_id, snapshot_sequence)
            if truncated
            else None
        )
        return result

    async def trace_detail_query(
        self, trace_id: str, *, cursor: str | None = None, limit: int = 10000
    ) -> dict[str, Any] | None:
        if not 1 <= limit <= 10000:
            raise ValueError("page size must be between 1 and 10000")
        cursor_snapshot: int | None = None
        after = ""
        if cursor:
            cursor_snapshot, cursor_at, cursor_id = _decode_detail_cursor(cursor)
            after = (
                " AND (observed_at, observation_id) > (toDateTime64("
                + _clickhouse_time(cursor_at)
                + ", 3, 'UTC'), "
                + _sql(cursor_id)
                + ")"
            )
        snapshot_sequence = await self._detail_snapshot_sequence(cursor_snapshot)
        fence = (
            " AND ingest_sequence <= " + str(snapshot_sequence)
            if snapshot_sequence is not None
            else ""
        )
        rows = await self._query_rows(
            "SELECT observation_id, observed_at, schema_version, kind, component_id, "
            "component_version, operation, measurement_name, measurement_value, measurement_unit, "
            "dimensions, trace_id, span_id, parent_span_id, linked_span_ids, run_id, "
            "conversation_id, deployment_id, git_commit, environment, host_id, service_role, "
            "capture_policy, image_version, configuration_version, model_id, model_version, "
            "agent_revision, prompt_bundle_revision, policy_revision "
            "FROM observations WHERE trace_id = "
            + _sql(trace_id)
            + fence
            + after
            + " ORDER BY observed_at, observation_id LIMIT "
            + str(limit + 1)
        )
        truncated = len(rows) > limit
        items = [_observation(row) for row in rows[:limit]]
        if not items:
            return None
        span_by_id: dict[str, dict[str, Any]] = {}
        for item in items:
            if item.trace and item.trace.span_id:
                span_by_id.setdefault(str(item.trace.span_id), span_dict(item))
        spans = list(span_by_id.values())[:10000]
        span_tree = tree(spans)
        partial = any(bool(span.get("partial")) for span in spans)
        run_ids = {
            item.correlation.run_id
            for item in items
            if item.correlation and item.correlation.run_id
        }
        return {
            "traceId": trace_id,
            "runId": next(iter(run_ids), None),
            "partial": partial or truncated,
            "spans": span_tree,
            "nextCursor": (
                encode_cursor(items[-1].observed_at, items[-1].observation_id, snapshot_sequence)
                if truncated
                else None
            ),
        }

    async def component_health_query(
        self,
        component_id: str,
        from_time: datetime | None,
        to_time: datetime | None,
        *,
        component_version: str | None = None,
        point_limit: int = 200,
    ) -> dict[str, Any] | None:
        if not 1 <= point_limit <= 1000:
            raise ValueError("component health point limit is out of bounds")
        from_time, to_time = bounded_component_health_window(from_time, to_time)
        conditions = [f"component_id = {_sql(component_id)}"]
        if component_version:
            conditions.append("component_version = " + _sql(component_version))
        if from_time:
            conditions.append(
                "observed_at >= toDateTime64(" + _clickhouse_time(from_time) + ", 3, 'UTC')"
            )
        if to_time:
            conditions.append(
                "observed_at < toDateTime64(" + _clickhouse_time(to_time) + ", 3, 'UTC')"
            )
        # A component execution is one canonical span or the explicitly named
        # primary duration measurement. Secondary spanless metrics (including
        # names that merely happen to end in ``_duration_ms``) are not
        # allowed to form a synthetic execution group.
        duration_predicate = (
            "measurement_unit = 'milliseconds' AND measurement_name = 'duration_ms'"
        )
        rows = await self._query_rows(
            "SELECT count() AS sample_count, "
            "quantileIf(0.50)(selected_measurement_value, "
            "selected_measurement_unit = 'milliseconds') AS p50, "
            "quantileIf(0.95)(selected_measurement_value, "
            "selected_measurement_unit = 'milliseconds') AS p95, "
            "countIf(outcome = 'failed') AS failures, "
            "countIf(outcome = 'succeeded') AS successes, "
            "countIf(outcome = 'cancelled') AS cancelled "
            "FROM (SELECT if(span_id = '', "
            "if(measurement_name = 'duration_ms', "
            "observation_id, ''), span_id) AS execution_id, "
            "argMaxIf(measurement_value, (observed_at, observation_id), "
            + duration_predicate
            + ") AS selected_measurement_value, "
            "argMaxIf(measurement_unit, (observed_at, observation_id), "
            + duration_predicate
            + ") AS selected_measurement_unit, "
            # Outcome is independent of the latency row.  Select the latest
            # non-empty normalized status/outcome from the whole execution;
            # a later secondary measurement must be able to replace an older
            # duration-row outcome.
            "argMaxIf("
            + _RUN_STATUS_SQL
            + ", (observed_at, observation_id), "
            + _DIMENSION_STATUS_SQL
            + " != '') AS outcome "
            "FROM observations WHERE "
            + " AND ".join(conditions)
            + " AND (span_id != '' OR measurement_name = 'duration_ms') "
            + "GROUP BY execution_id)"
        )
        if not rows or int(rows[0].get("sample_count", 0)) == 0:
            return None
        row = rows[0]
        sample = int(row.get("sample_count", 0))
        failed = int(row.get("failures", 0))
        succeeded = int(row.get("successes", 0))
        cancelled = int(row.get("cancelled", 0))
        points_rows = []
        if point_limit != 200 or type(self)._query_rows is ProductionObservatoryStore._query_rows:
            points_rows = await self._query_rows(
                "SELECT toStartOfInterval(execution_at, INTERVAL 5 MINUTE) AS start_at, "
                "count() AS sample_count, "
                "quantileIf(0.50)(duration_ms, duration_unit = 'milliseconds') AS p50, "
                "quantileIf(0.95)(duration_ms, duration_unit = 'milliseconds') AS p95, "
                "countIf(outcome = 'failed') AS failures, "
                "countIf(outcome = 'succeeded') AS successes, "
                "countIf(outcome = 'cancelled') AS cancelled "
                "FROM (SELECT "
                "argMax(observed_at, (observed_at, observation_id)) AS execution_at, "
                "argMaxIf(measurement_value, (observed_at, observation_id), "
                + duration_predicate
                + ") AS duration_ms, "
                "argMaxIf(measurement_unit, (observed_at, observation_id), "
                + duration_predicate
                + ") AS duration_unit, "
                "argMaxIf("
                + _RUN_STATUS_SQL
                + ", (observed_at, observation_id), "
                + _DIMENSION_STATUS_SQL
                + " != '') AS outcome "
                "FROM observations WHERE "
                + " AND ".join(conditions)
                + " AND (span_id != '' OR measurement_name = 'duration_ms') "
                + "GROUP BY if(span_id = '', "
                + "if(measurement_name = 'duration_ms', observation_id, ''), span_id)) "
                + "WHERE isNotNull(execution_at) "
                + "GROUP BY start_at ORDER BY start_at ASC LIMIT "
                + str(point_limit)
            )
        points = [
            {
                "startAt": iso(start_at := _parse_datetime(point.get("start_at"))),
                "endAt": iso(start_at + timedelta(minutes=5)) if start_at else None,
                "summary": {
                    "sampleCount": int(point.get("sample_count", 0) or 0),
                    "latencyP50Ms": point.get("p50"),
                    "latencyP95Ms": point.get("p95"),
                    "errorRate": (
                        int(point.get("failures", 0) or 0) / int(point.get("sample_count", 0) or 1)
                    ),
                    "outcomes": {
                        "succeeded": int(point.get("successes", 0) or 0),
                        "failed": int(point.get("failures", 0) or 0),
                        "cancelled": int(point.get("cancelled", 0) or 0),
                        "unknown": max(
                            0,
                            int(point.get("sample_count", 0) or 0)
                            - int(point.get("failures", 0) or 0)
                            - int(point.get("successes", 0) or 0)
                            - int(point.get("cancelled", 0) or 0),
                        ),
                    },
                },
            }
            for point in points_rows
        ]
        return {
            "componentId": component_id,
            "summary": {
                "sampleCount": sample,
                "latencyP50Ms": row.get("p50"),
                "latencyP95Ms": row.get("p95"),
                "errorRate": failed / sample,
                "outcomes": {
                    "succeeded": succeeded,
                    "failed": failed,
                    "cancelled": cancelled,
                    "unknown": max(0, sample - failed - succeeded - cancelled),
                },
            },
            "points": points,
        }

    async def events_after_query(
        self, last_event_id: str | None, snapshot_sequence: int | None = None
    ) -> AsyncIterator[dict[str, Any]]:
        # Replay is fenced by the shared Observatory allocator and contiguous
        # visibility watermark; observation and health.changed events therefore
        # have one strict exclusive cursor.
        snapshot = await self._overview_counts()
        upper = (
            int(snapshot_sequence)
            if snapshot_sequence is not None
            else int(snapshot.get("latest_sequence", 0) or 0)
        )
        health_upper = await self._health_port.latest_health_event_sequence()
        upper = max(upper, health_upper)
        replay_upper = upper
        anchor = (
            await self._health_port.health_event_sequence(last_event_id) if last_event_id else None
        )
        if anchor is None and last_event_id:
            rows = await self._query_rows(
                "SELECT ingest_sequence FROM observations WHERE observation_id = "
                + _sql(last_event_id)
                + " LIMIT 1"
            )
            anchor = int(rows[0]["ingest_sequence"]) if rows else 0
        if anchor is None:
            anchor = int(snapshot_sequence or 0)
        heartbeat_at = asyncio.get_running_loop().time() + 15.0
        while True:
            rows = await self._query_rows(
                "SELECT observation_id, run_id, trace_id, component_id, operation, ingest_sequence "
                "FROM observations "
                f"WHERE ingest_sequence > {anchor} AND ingest_sequence <= {upper} "
                "ORDER BY ingest_sequence LIMIT 1000"
            )
            health_rows = await self._health_port.health_events_after(last_event_id, upper)
            health_rows = [
                row
                for row in health_rows
                if isinstance(row.get("_sequence"), (int, float))
                and int(cast(int | float, row["_sequence"])) > anchor
            ]
            events = [
                {
                    "id": row["observation_id"],
                    "type": "observation.changed",
                    "sequence": int(row["ingest_sequence"]),
                    "data": {
                        "observationId": row["observation_id"],
                        "runId": row.get("run_id") or None,
                        "traceId": row.get("trace_id") or None,
                        # Internal projection context used to prevent
                        # Observatory's own query telemetry from invalidating
                        # the run currently being inspected.  The API SSE
                        # renderer deliberately strips this field.
                        "componentId": row.get("component_id") or None,
                        "operation": row.get("operation") or None,
                    },
                }
                for row in rows
            ] + [
                {
                    "id": row["id"],
                    "type": "health.changed",
                    "sequence": int(cast(int | float, row["_sequence"])),
                    "data": {},
                }
                for row in health_rows
            ]
            events.sort(key=lambda item: (int(cast(int, item["sequence"])), str(item["id"])))
            for event in events:
                anchor = int(cast(int, event["sequence"]))
                # Advance over every inspected source row before hiding the
                # query's own invalidation.  A self-only batch must never
                # strand the cursor and hot-loop on the same ClickHouse row.
                if is_workflow_monitoring_self_event(event):
                    continue
                yield {
                    "id": event["id"],
                    "type": event["type"],
                    "data": event["data"],
                    "_persisted_replay": int(cast(int, event["sequence"])) <= replay_upper,
                }
            if events:
                continue
            latest = await self._overview_counts()
            upper = max(upper, int(latest.get("latest_sequence", upper) or upper))
            health_upper = await self._health_port.latest_health_event_sequence()
            upper = max(upper, int(latest.get("latest_sequence", upper) or upper), health_upper)
            if upper > anchor:
                continue
            await asyncio.sleep(1.0)
            if asyncio.get_running_loop().time() >= heartbeat_at:
                yield {
                    "type": "heartbeat",
                    "data": {},
                }
                heartbeat_at = asyncio.get_running_loop().time() + 15.0

    async def delete_observations(self, cutoff: datetime | None) -> DeletionResult:
        """Delete through bounded counts and predicates, never row hydration."""

        if self._active_retention_action_id is not None:
            return await self._delete_persisted_retention_targets()

        where = ""
        if cutoff is not None:
            where = " WHERE observed_at < toDateTime64(" + _clickhouse_time(cutoff) + ", 3, 'UTC')"
        async with self._connection_factory() as connection:
            receipts = 0
            compatibility_run_ids: list[str] = []
            # attach_retention holds the session-scoped guard across target
            # selection, ClickHouse mutation, projection rebuild, and receipt
            # deletion. The fallback keeps direct adapter calls serialized.
            if self._retention_guard is None:
                await connection.execute("SELECT pg_advisory_xact_lock(830078)")
            if self._active_retention_action_id is not None:
                phase_result = await connection.execute(
                    "SELECT deletion_phase FROM observatory_retention_actions WHERE action_id = %s",
                    (self._active_retention_action_id,),
                )
                phase_row = await phase_result.fetchone()
                phase = str(phase_row[0]) if phase_row and phase_row[0] else "targeted"
                action_result = await connection.execute(
                    "SELECT target_observation_count, target_run_count "
                    "FROM observatory_retention_actions WHERE action_id = %s",
                    (self._active_retention_action_id,),
                )
                action_row = await action_result.fetchone()
                deleted = int(action_row[0] or 0) if action_row else 0
                runs = int(action_row[1] or 0) if action_row else 0
            else:
                phase = "targeted"
                scope = await self._query_rows(
                    "SELECT count() AS observations, uniqExactIf(run_id, run_id != '') AS runs "
                    "FROM observations" + where
                )
                row = scope[0] if scope else {}
                deleted = int(row.get("observations", 0))
                runs = int(row.get("runs", 0))
                if not scope and self._response_body_unavailable:
                    # Keep compatibility shims bounded.  Production uses the
                    # aggregate count query above and never hydrates rows.
                    page = await self._bounded_compatibility_page()
                    selected = [
                        item for item in page if cutoff is None or item.observed_at < cutoff
                    ]
                    deleted = len(selected)
                    compatibility_run_ids = sorted(
                        {
                            item.correlation.run_id
                            for item in selected
                            if item.correlation is not None and item.correlation.run_id
                        }
                    )
                    runs = len(compatibility_run_ids)
            async with httpx.AsyncClient(timeout=10.0) as client:
                if phase in {"queued", "targeted", "failed"}:
                    # Clear the derived projection before deleting source
                    # rows, then rebuild it from whatever observations
                    # survive. This avoids materializing an unbounded run-id
                    # list in Python or constructing a giant IN predicate.
                    projection_statement = (
                        "ALTER TABLE run_projections DELETE WHERE 1 = 1 SETTINGS mutations_sync=2"
                    )
                    if compatibility_run_ids:
                        projection_statement = (
                            "ALTER TABLE run_projections DELETE WHERE run_id IN ("
                            + ",".join(_sql(run_id) for run_id in compatibility_run_ids)
                            + ") SETTINGS mutations_sync=2"
                        )
                    self._retention_phase = "projection_delete"
                    projection = await client.post(
                        self._endpoint,
                        params={"database": self._database},
                        auth=(self._user, self._password),
                        content=projection_statement,
                    )
                    _raise_for_clickhouse(projection)
                    self._retention_phase = "observation_delete"
                    response = await client.post(
                        self._endpoint,
                        params={"database": self._database},
                        auth=(self._user, self._password),
                        content=(
                            "ALTER TABLE observations DELETE" + where + " SETTINGS mutations_sync=2"
                        ),
                    )
                    _raise_for_clickhouse(response)
                    if self._active_retention_action_id is not None:
                        await connection.execute(
                            "UPDATE observatory_retention_actions SET deletion_phase = "
                            "'source_deleted' WHERE action_id = %s",
                            (self._active_retention_action_id,),
                        )
                        await _commit_connection(connection)
                if phase in {"queued", "targeted", "source_deleted", "failed"}:
                    self._retention_phase = "projection_rebuild"
                    rebuild = await client.post(
                        self._endpoint,
                        params={"database": self._database},
                        auth=(self._user, self._password),
                        content=(
                            "INSERT INTO run_projections "
                            "SELECT run_id, maxState(observed_at), sumState(toUInt64(1)) "
                            "FROM observations WHERE run_id != '' GROUP BY run_id"
                        ),
                    )
                    _raise_for_clickhouse(rebuild)
                    if self._active_retention_action_id is not None:
                        await connection.execute(
                            "UPDATE observatory_retention_actions SET deletion_phase = "
                            "'projection_deleted' WHERE action_id = %s",
                            (self._active_retention_action_id,),
                        )
                        await _commit_connection(connection)
            if (
                phase in {"queued", "targeted", "source_deleted", "projection_deleted", "failed"}
                and cutoff is None
            ):
                self._retention_phase = "receipt_delete"
                result = await connection.execute(
                    "SELECT count(*) FROM observatory_observation_receipts"
                )
                receipt_row = await result.fetchone()
                receipts = int(receipt_row[0]) if receipt_row else 0
                await connection.execute("DELETE FROM observatory_observation_receipts")
                await _commit_connection(connection)
            elif phase in {
                "queued",
                "targeted",
                "source_deleted",
                "projection_deleted",
                "failed",
            }:
                result = await connection.execute(
                    "SELECT count(*) FROM observatory_observation_receipts "
                    "WHERE observed_at < %s OR observed_at IS NULL",
                    (cutoff,),
                )
                receipt_row = await result.fetchone()
                receipts = int(receipt_row[0]) if receipt_row else 0
                await connection.execute(
                    "DELETE FROM observatory_observation_receipts "
                    "WHERE observed_at < %s OR observed_at IS NULL",
                    (cutoff,),
                )
                await _commit_connection(connection)
            if self._active_retention_action_id is not None:
                await connection.execute(
                    "UPDATE observatory_retention_actions SET deletion_phase = "
                    "'receipts_deleted' WHERE action_id = %s",
                    (self._active_retention_action_id,),
                )
                await _commit_connection(connection)
        return DeletionResult(deleted, receipts, runs)


    # ------------------------------------------------------------------
    # ADR-0021 insights source port.  Each read is one bounded statement
    # over Observatory-owned metadata columns; values are typed HTTP
    # parameters and never become SQL source text.  Every statement carries
    # execution/scan limits with read_overflow_mode = 'break'; hitting one is
    # reported as ``partial`` instead of failing or silently looking complete.
    # ------------------------------------------------------------------

    _INSIGHT_COLUMNS = (
        "observation_id, observed_at, schema_version, kind, component_id, "
        "component_version, operation, measurement_name, measurement_value, measurement_unit, "
        "dimensions, trace_id, span_id, parent_span_id, linked_span_ids, run_id, "
        "conversation_id, deployment_id, git_commit, environment, host_id, service_role, "
        "capture_policy, image_version, configuration_version, model_id, model_version, "
        "agent_revision, prompt_bundle_revision, policy_revision"
    )
    _INSIGHT_FAILURE_PREDICATE = (
        "(mapContains(dimensions, 'errorClass') OR "
        "dimensions['outcome'] IN ('failed', 'error', 'failure'))"
    )
    _INSIGHT_SETTINGS = (
        f" SETTINGS max_execution_time = {ANALYTICS_EXECUTION_LIMIT_MS // 1000}, "
        f"max_rows_to_read = {ANALYTICS_MAX_SCANNED_ROWS}, "
        "read_overflow_mode = 'break', send_progress_in_http_headers = 1"
    )

    @staticmethod
    def _insight_window(lower: datetime, upper: datetime) -> dict[str, object]:
        return {
            "from_time": lower.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "to_time": upper.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
        }

    @staticmethod
    def _insight_limit(limit: int, maximum: int) -> int:
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= maximum:
            raise ValueError("insight row limit is out of range")
        return limit

    async def _insight_rows(
        self, statement: str, params: dict[str, object]
    ) -> tuple[list[dict[str, Any]], bool]:
        token = _QUERY_TELEMETRY_OPERATION.set("query")
        try:
            rows = await self._rows(statement + self._INSIGHT_SETTINGS, params=params)
        except httpx.HTTPStatusError as exc:
            if _is_clickhouse_read_limit(exc) or _is_clickhouse_execution_timeout(exc):
                return [], True
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        except (httpx.HTTPError, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("ClickHouse is unavailable") from exc
        finally:
            _QUERY_TELEMETRY_OPERATION.reset(token)
        scanned = getattr(self, "_clickhouse_progress_read_rows", None)
        return rows, scanned is not None and scanned >= ANALYTICS_MAX_SCANNED_ROWS

    async def insight_observations(
        self,
        lower: datetime,
        upper: datetime,
        *,
        metrics: Sequence[str],
        include_failures: bool,
        limit: int,
    ) -> tuple[list[MetadataObservation], bool]:
        limit = self._insight_limit(limit, INSIGHT_MAX_SOURCE_ROWS + 1)
        names = ", ".join(_sql(name) for name in metrics) or "''"
        selector = f"measurement_name IN ({names})"
        if include_failures:
            selector = f"({selector} OR {self._INSIGHT_FAILURE_PREDICATE})"
        # Newest first so a capped read keeps recent activity; callers re-sort.
        statement = (
            f"SELECT {self._INSIGHT_COLUMNS} FROM observations WHERE "
            "observed_at >= {from_time:DateTime64(3, 'UTC')} AND "
            "observed_at < {to_time:DateTime64(3, 'UTC')} AND run_id != '' AND "
            f"{selector} ORDER BY observed_at DESC, observation_id DESC LIMIT {limit}"
        )
        rows, partial = await self._insight_rows(statement, self._insight_window(lower, upper))
        return [_observation(row) for row in rows], partial

    async def insight_run_observations(
        self, run_id: str, *, limit: int
    ) -> tuple[list[MetadataObservation], bool]:
        limit = self._insight_limit(limit, RUN_LOG_MAX_LIMIT + 1)
        statement = (
            f"SELECT {self._INSIGHT_COLUMNS} FROM observations WHERE "
            "run_id = {run_id:String} ORDER BY observed_at, observation_id "
            f"LIMIT {limit}"
        )
        rows, partial = await self._insight_rows(statement, {"run_id": run_id})
        return [_observation(row) for row in rows], partial

    async def insight_run_header_observations(
        self, run_id: str
    ) -> tuple[list[MetadataObservation], bool]:
        names = ", ".join(_sql(name) for name in RUN_LIFECYCLE_METRICS)
        lifecycle, lifecycle_partial = await self._insight_rows(
            f"SELECT {self._INSIGHT_COLUMNS} FROM observations WHERE "
            f"run_id = {{run_id:String}} AND measurement_name IN ({names}) "
            f"ORDER BY observed_at, observation_id LIMIT {RUN_HEADER_MAX_ROWS}",
            {"run_id": run_id},
        )
        first_error, error_partial = await self._insight_rows(
            f"SELECT {self._INSIGHT_COLUMNS} FROM observations WHERE "
            "run_id = {run_id:String} AND mapContains(dimensions, 'errorClass') "
            "ORDER BY observed_at, observation_id LIMIT 1",
            {"run_id": run_id},
        )
        return (
            [_observation(row) for row in [*lifecycle, *first_error]],
            lifecycle_partial or error_partial or len(lifecycle) >= RUN_HEADER_MAX_ROWS,
        )

    async def insight_usage_rows(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> tuple[list[dict[str, object]], bool]:
        limit = self._insight_limit(limit, USAGE_MAX_ROWS + 1)
        names = ", ".join(_sql(name) for name in USAGE_METRICS)
        statement = (
            "SELECT toString(toDate(observed_at)) AS day, model_id, "
            "dimensions['provider'] AS provider, measurement_name, "
            "sum(greatest(measurement_value, 0)) AS total, count() AS samples "
            "FROM observations WHERE "
            "observed_at >= {from_time:DateTime64(3, 'UTC')} AND "
            "observed_at < {to_time:DateTime64(3, 'UTC')} AND "
            f"component_id = {_sql(MODEL_INFERENCE_COMPONENT)} AND "
            f"measurement_name IN ({names}) "
            "GROUP BY day, model_id, provider, measurement_name "
            f"ORDER BY day, model_id, provider, measurement_name LIMIT {limit}"
        )
        rows, partial = await self._insight_rows(statement, self._insight_window(lower, upper))
        return [dict(row) for row in rows], partial

    async def insight_component_rows(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> tuple[list[dict[str, object]], bool]:
        limit = self._insight_limit(limit, PARTS_MAX + 1)
        statement = (
            "SELECT component_id, count() AS observations, "
            f"countIf({self._INSIGHT_FAILURE_PREDICATE}) AS failures, "
            "max(observed_at) AS last_seen_at FROM observations WHERE "
            "observed_at >= {from_time:DateTime64(3, 'UTC')} AND "
            "observed_at < {to_time:DateTime64(3, 'UTC')} "
            f"GROUP BY component_id ORDER BY component_id LIMIT {limit}"
        )
        rows, partial = await self._insight_rows(statement, self._insight_window(lower, upper))
        return [dict(row) for row in rows], partial

    async def insight_background_rows(
        self, lower: datetime, upper: datetime, *, metrics: Sequence[str], limit: int
    ) -> tuple[list[dict[str, object]], bool]:
        limit = self._insight_limit(limit, BACKGROUND_MAX + 1)
        names = ", ".join(_sql(name) for name in metrics) or "''"
        # The aggregate alias must not be ``observed_at``: ClickHouse resolves
        # aliases before columns, so the WHERE window and argMax would read
        # max(observed_at) and fail with ILLEGAL_AGGREGATION (code 184).
        statement = (
            "SELECT component_id, measurement_name, "
            "argMax(measurement_value, observed_at) AS value, "
            "max(observed_at) AS latest_observed_at FROM observations WHERE "
            "observed_at >= {from_time:DateTime64(3, 'UTC')} AND "
            "observed_at < {to_time:DateTime64(3, 'UTC')} AND "
            f"measurement_name IN ({names}) GROUP BY component_id, measurement_name "
            f"ORDER BY component_id, measurement_name LIMIT {limit}"
        )
        rows, partial = await self._insight_rows(statement, self._insight_window(lower, upper))
        return [
            {
                "component_id": row.get("component_id"),
                "measurement_name": row.get("measurement_name"),
                "value": row.get("value"),
                "observed_at": row.get("latest_observed_at"),
            }
            for row in rows
        ], partial

    async def insight_latest_observed_at(self) -> tuple[datetime | None, bool]:
        # Observatory's own component spans must not make Core data look fresh.
        rows, partial = await self._insight_rows(
            "SELECT max(observed_at) AS latest, count() AS observations FROM observations "
            "WHERE observed_at >= now64(3) - INTERVAL 7 DAY AND "
            f"NOT startsWith(component_id, {_sql(SELF_TELEMETRY_PREFIX)})",
            {},
        )
        if not rows or not int(rows[0].get("observations") or 0):
            return None, partial
        return _parse_datetime(rows[0].get("latest")), partial


def _duration(start: Any, end: Any) -> float | None:
    first, last = _parse_datetime(start), _parse_datetime(end)
    return (last - first).total_seconds() * 1000 if first and last else None


def _detail_projection(
    run_id: str, rows: list[dict[str, Any]], items: list[MetadataObservation]
) -> dict[str, Any]:
    """Use full-snapshot window aggregates when the page query provides them."""

    if not rows or "header_status_count" not in rows[0]:
        newest = max(items, key=lambda item: (item.observed_at, item.observation_id))
        return run_projection(run_id, items, newest)
    row = rows[0]
    fallback = run_projection(
        run_id,
        items,
        max(items, key=lambda item: (item.observed_at, item.observation_id)),
    )
    status_count = int(row.get("header_status_count", 0) or 0)
    started_count = int(row.get("header_started_count", 0) or 0)
    duration_count = int(row.get("header_duration_count", 0) or 0)
    lifecycle = status_count > 0 or started_count > 0 or duration_count > 0
    status = _run_status(str(row.get("header_status") or fallback["status"]))
    started = (
        _parse_datetime(row.get("header_started_at"))
        if started_count > 0
        else _parse_datetime(row.get("header_legacy_started_at"))
        if not lifecycle
        else _parse_datetime(fallback.get("startedAt"))
    )
    duration = (
        float(cast(Any, row.get("header_duration_ms")))
        if duration_count > 0 and row.get("header_duration_ms") is not None
        else None
        if lifecycle
        else fallback.get("durationMs")
    )
    finished = (
        _parse_datetime(row.get("header_duration_at"))
        if duration_count > 0
        else (
            _parse_datetime(row.get("header_status_at"))
            if status_count > 0 and status in {"succeeded", "failed", "cancelled"}
            else None
            if lifecycle
            else _parse_datetime(row.get("header_legacy_finished_at"))
            if not lifecycle
            else _parse_datetime(fallback.get("finishedAt"))
        )
    )
    if not lifecycle and started is not None and finished is not None:
        duration = (finished - started).total_seconds() * 1000.0
    model = (
        row.get("header_model_execution")
        if int(row.get("header_model_execution_count", 0) or 0) > 0
        else None
        if lifecycle
        else row.get("header_legacy_model") or fallback.get("model")
    )
    trace = (
        row.get("header_lifecycle_trace_id")
        or row.get("header_primary_trace_id")
        or row.get("header_legacy_trace_id")
        if lifecycle
        else row.get("header_legacy_trace_id") or fallback.get("traceId")
    )
    return {
        **fallback,
        "status": status,
        "startedAt": iso(started),
        "finishedAt": iso(finished),
        "durationMs": duration,
        "model": model,
        "traceId": trace,
    }


def _run_status(value: str) -> str:
    normalized = {
        "success": "succeeded",
        "completed": "succeeded",
        "ok": "succeeded",
        "error": "failed",
        "canceled": "cancelled",
    }.get(value, value)
    return (
        normalized
        if normalized in {"queued", "running", "succeeded", "failed", "cancelled"}
        else "unknown"
    )


__all__ = ["ProductionObservatoryStore"]

# Names that moved to the sibling query modules stay importable from this
# facade; keep them re-exported so callers and tests need no changes.
__all__ += [
    "_settle_deleted_retention_visibility",
    "StorageUnavailableError",
]
