"""ClickHouse run-row mappers for the Observatory production query adapter.

These pure functions turn the run list and run detail rows returned by
:mod:`aura_observatory.adapters.query` into the run status, duration and
header projection shapes the read API returns.  Names stay importable from
:mod:`aura_observatory.adapters.query`.
"""

from __future__ import annotations

from typing import Any, cast

from aura_observatory.adapters.query_clickhouse import parse_datetime as _parse_datetime
from aura_observatory.contract import MetadataObservation
from aura_observatory.query import iso, run_projection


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
