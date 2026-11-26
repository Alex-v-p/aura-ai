"""Bounded input validation and parsing for Observatory HTTP routes."""

from __future__ import annotations

import re
from datetime import UTC, datetime

from aura_observatory.query import (
    ANALYTICS_AGGREGATIONS,
    ANALYTICS_BUCKETS,
    ANALYTICS_FOCUSES,
    ANALYTICS_GROUPINGS,
    ANALYTICS_METRICS,
    ANALYTICS_UNITS,
    decode_health_cursor,
)

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_TRACE_ID_RE = re.compile(r"^[0-9a-f]{32}$")
_SAFE_LABEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$")
_COMPONENT_ID_RE = re.compile(r"^aura\.[a-z][a-z0-9_.-]{0,90}$")
_CURSOR_RE = re.compile(r"^[A-Za-z0-9_-]{16,1024}$")
_EXECUTION_CURSOR_RE = re.compile(r"^(?:sq2_[A-Za-z0-9_-]+|sq1\.[A-Za-z0-9_-]+)$")
_RUN_STATUSES = frozenset({"queued", "running", "succeeded", "failed", "cancelled", "unknown"})


def _validate_uuid(value: str | None, label: str) -> None:
    if value is None:
        return
    if _UUID_RE.fullmatch(value) is None:
        raise ValueError(f"invalid {label}")


def _validate_trace_id(value: str, label: str = "trace identifier") -> None:
    if _TRACE_ID_RE.fullmatch(value) is None:
        raise ValueError(f"invalid {label}")


def _validate_safe_label(value: str | None, label: str) -> None:
    if value is not None and _SAFE_LABEL_RE.fullmatch(value) is None:
        raise ValueError(f"invalid {label}")


def _validate_component_id(value: str, label: str = "component identifier") -> None:
    if not 6 <= len(value) <= 96 or _COMPONENT_ID_RE.fullmatch(value) is None:
        raise ValueError(f"invalid {label}")


def _validate_run_filter_inputs(
    status_filter: str | None,
    component: str | None,
    model: str | None,
    deployment: str | None,
) -> None:
    if status_filter is not None and status_filter not in _RUN_STATUSES:
        raise ValueError("invalid run status")
    if component is not None:
        _validate_component_id(component)
    _validate_safe_label(model, "model")
    _validate_safe_label(deployment, "deployment")


def _validate_analytics_inputs(
    metric: str,
    unit: str,
    aggregation: str,
    focus: str,
    bucket: str,
    group_by: str,
    component: str | None,
    component_version: str | None,
    operation: str | None,
    deployment: str | None,
    environment: str | None,
    host: str | None,
    service_role: str | None,
    provider: str | None,
    outcome: str | None,
    error_class: str | None,
    status: str | None,
    retrieval_stage: str | None,
) -> None:
    if metric not in ANALYTICS_METRICS or unit not in ANALYTICS_UNITS:
        raise ValueError("invalid analytics metric or unit")
    if aggregation not in ANALYTICS_AGGREGATIONS or focus not in ANALYTICS_FOCUSES:
        raise ValueError("invalid analytics aggregation or focus")
    if bucket != "auto" and bucket not in ANALYTICS_BUCKETS:
        raise ValueError("invalid analytics bucket")
    if group_by not in ANALYTICS_GROUPINGS:
        raise ValueError("invalid analytics grouping")
    if component is not None:
        _validate_component_id(component)
    for value, label in (
        (component_version, "component version"),
        (deployment, "deployment"),
        (host, "host"),
        (provider, "provider"),
        (error_class, "error class"),
        (status, "status"),
        (retrieval_stage, "retrieval stage"),
    ):
        _validate_safe_label(value, label)
    if operation is not None and re.fullmatch(r"[a-z][a-z0-9_.-]{0,95}", operation) is None:
        raise ValueError("invalid operation")
    if environment is not None and re.fullmatch(r"[a-z][a-z0-9_.-]{0,31}", environment) is None:
        raise ValueError("invalid environment")
    if service_role is not None and service_role not in {"api", "worker", "scheduler", "cli"}:
        raise ValueError("invalid service role")
    if outcome is not None and outcome not in {"succeeded", "failed", "cancelled", "unknown"}:
        raise ValueError("invalid outcome")


def _validate_cursor(value: str | None) -> None:
    if value is not None and _CURSOR_RE.fullmatch(value) is None:
        raise ValueError("invalid cursor")


def _validate_execution_cursor(value: str | None) -> None:
    if value is not None and (len(value) > 1024 or _EXECUTION_CURSOR_RE.fullmatch(value) is None):
        raise ValueError("invalid cursor")


def _validate_health_cursor(value: str | None) -> None:
    if value is not None:
        decode_health_cursor(value)


def _parse_history_limit(value: str | None) -> int:
    return _parse_limit(value)


def _parse_time(value: object) -> datetime | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError("timestamps must be strings")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("timestamps must be ISO-8601") from exc
    if parsed.tzinfo is None:
        raise ValueError("timestamps must include a timezone")
    return parsed.astimezone(UTC)


def _parse_limit(value: str | None) -> int:
    if value is None:
        return 50
    if not re.fullmatch(r"[0-9]{1,3}", value):
        raise ValueError("page size must be an integer between 1 and 200")
    parsed = int(value)
    if not 1 <= parsed <= 200:
        raise ValueError("page size must be between 1 and 200")
    return parsed


def _parse_bounded_int(value: str | None, *, default: int, minimum: int, maximum: int) -> int:
    if value is None:
        return default
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("invalid integer") from exc
    if not minimum <= parsed <= maximum:
        raise ValueError("integer is outside the allowed bound")
    return parsed


def _parse_detail_limit(value: str | None) -> int:
    if value is None:
        return 10000
    if not re.fullmatch(r"[0-9]{1,5}", value):
        raise ValueError("page size must be an integer between 1 and 10000")
    parsed = int(value)
    if not 1 <= parsed <= 10000:
        raise ValueError("page size must be between 1 and 10000")
    return parsed


def _parse_utc_z(value: object) -> datetime | None:
    if value is None:
        return None
    if not isinstance(value, str) or not re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,9})?Z",
        value,
    ):
        raise ValueError("retention cutoff must be a UTC timestamp ending in Z")
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("retention cutoff is invalid") from exc


def _credential_from_headers(authorization: str | None, explicit: str | None) -> str | None:
    if explicit is not None:
        return explicit
    if authorization is None:
        return None
    scheme, separator, token = authorization.partition(" ")
    return token if separator and scheme.lower() == "bearer" and token else None
