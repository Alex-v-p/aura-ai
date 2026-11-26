"""ClickHouse HTTP and SQL-literal primitives shared by the query adapters.

Error classification, bounded JSON row decoding, progress headers, string and
timestamp literal encoding, and the metadata row -> ``MetadataObservation``
mapping.  Used by :mod:`aura_observatory.adapters.query_retention` and
:mod:`aura_observatory.adapters.query`; no use-case logic here.
"""

from __future__ import annotations

import contextvars
import json
import logging
import re
from datetime import UTC, datetime
from typing import Any, cast

import httpx

from aura_observatory.contract import MetadataObservation

# Log under the facade module name so operators and log filters keep one
# stable namespace for this adapter.
_LOGGER = logging.getLogger("aura_observatory.adapters.query")


_CLICKHOUSE_ERROR_CLASSES = (
    ("parse_error", re.compile(r"cannot parse|cannot convert|type mismatch", re.I)),
    ("schema_error", re.compile(r"unknown (?:column|field)|no such column|missing column", re.I)),
    ("syntax_error", re.compile(r"syntax error|multiquery", re.I)),
    ("auth_error", re.compile(r"authentication|not authorized|access denied", re.I)),
    ("database_error", re.compile(r"database .* does not exist|unknown database", re.I)),
)


_QUERY_TELEMETRY_OPERATION: contextvars.ContextVar[str] = contextvars.ContextVar(
    "observatory_query_telemetry_operation", default="query"
)


class StorageUnavailableError(httpx.HTTPStatusError, RuntimeError):
    """A dependency could not serve a bounded Observatory read."""

    def __init__(
        self,
        message: str,
        *,
        request: httpx.Request | None = None,
        response: httpx.Response | None = None,
    ) -> None:
        request = request or httpx.Request("GET", "http://observatory-storage.invalid")
        response = response or httpx.Response(503, request=request)
        super().__init__(message, request=request, response=response)


def _raise_for_clickhouse(response: httpx.Response) -> None:
    """Raise an HTTP failure after recording bounded, content-free diagnostics."""

    try:
        response.raise_for_status()
    except httpx.HTTPStatusError:
        # ClickHouse may echo SQL and values in an error body. Classify only a
        # bounded copy; neither the statement nor response body is logged.
        body = response.text[:4_096]
        code_match = re.search(r"\bCode:\s*(\d{1,5})\b", body, re.IGNORECASE)
        code = code_match.group(1) if code_match else "0"
        reason = "unclassified_error"
        for candidate, pattern in _CLICKHOUSE_ERROR_CLASSES:
            if pattern.search(body):
                reason = candidate
                break
        _LOGGER.error(
            "ClickHouse query failed status=%s code=%s reason=%s",
            response.status_code,
            code,
            reason,
        )
        raise


def _decode_clickhouse_rows(response: httpx.Response) -> list[dict[str, Any]]:
    """Decode JSONEachRow without allowing provider details to escape."""

    try:
        rows: list[dict[str, Any]] = []
        for line in response.text.splitlines():
            if not line.strip():
                continue
            value = json.loads(line)
            if not isinstance(value, dict):
                raise ValueError("ClickHouse row is not an object")
            rows.append(cast(dict[str, Any], value))
        return rows
    except (UnicodeError, TypeError, ValueError, json.JSONDecodeError) as exc:
        raise StorageUnavailableError(
            "ClickHouse returned an invalid response",
            request=response.request,
            response=response,
        ) from exc


def _clickhouse_progress_read_rows(response: httpx.Response) -> int | None:
    """Read the provider's bounded physical-read count when available."""

    headers = getattr(response, "headers", None)
    if headers is None:
        return None
    header = headers.get("x-clickhouse-progress")
    if not header:
        return None
    try:
        value = json.loads(header)
        rows = int(value["read_rows"])
        return rows if rows >= 0 else None
    except KeyError, TypeError, ValueError, json.JSONDecodeError:
        return None


def _is_clickhouse_execution_timeout(error: httpx.HTTPStatusError) -> bool:
    """Recognize ClickHouse bounded execution failures without exposing SQL."""

    response = error.response
    if response.status_code == 504:
        return True
    body = response.text[:2_048].casefold()
    return any(marker in body for marker in ("max_execution_time", "too slow", "timeout"))


def _is_clickhouse_read_limit(error: httpx.HTTPStatusError) -> bool:
    """Recognize ClickHouse's bounded physical-read overflow response.

    This helper is called only from the analytics query, whose statement sets
    ``max_rows_to_read`` and ``read_overflow_mode = 'break'``.  ClickHouse
    25.8 identifies that bounded overflow by the stable HTTP/code tuple even
    when its free-form response wording changes.
    """

    response = error.response
    if response.status_code != 408:
        return False
    body = response.text[:2_048]
    return bool(re.search(r"\bcode:\s*159\b", body, re.IGNORECASE))


def _sql(value: str) -> str:
    """Encode a value as a ClickHouse string literal.

    ClickHouse accepts backslash escapes in string literals.  Escaping the
    backslash first prevents an attacker-controlled backslash from changing
    the meaning of a subsequent escaped quote; the resulting literal is safe
    for every owner-controlled value that reaches the SQL adapter.
    """

    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


def _clickhouse_time(value: datetime) -> str:
    """Encode a UTC millisecond timestamp for ClickHouse DateTime64."""

    normalized = (
        value.astimezone(UTC).replace(tzinfo=None).isoformat(sep=" ", timespec="milliseconds")
    )
    return _sql(normalized)


def _parse_datetime(value: Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        parsed = value
    else:
        parsed = datetime.fromisoformat(str(value).replace(" ", "T").replace("Z", "+00:00"))
    # ClickHouse DateTime64 JSON values are UTC but commonly omit an
    # explicit offset. Treat a naive value as UTC rather than interpreting it
    # in the API process's local timezone.
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


async def _commit_connection(connection: Any) -> None:
    commit = getattr(connection, "commit", None)
    if commit is not None:
        await commit()


def _observation(row: dict[str, Any]) -> MetadataObservation:
    observed = _parse_datetime(row["observed_at"])
    assert observed is not None
    payload: dict[str, Any] = {
        "schemaVersion": int(row["schema_version"]),
        "observationId": row["observation_id"],
        "observedAt": observed.isoformat().replace("+00:00", "Z"),
        "kind": row["kind"],
        "component": {"id": row["component_id"], "version": row["component_version"]},
        "operation": row["operation"],
        "measurement": {
            "name": row["measurement_name"],
            "value": float(row["measurement_value"]),
        },
        "dimensions": row.get("dimensions") or {},
        "deployment": {
            "deploymentId": row["deployment_id"],
            "gitCommit": row["git_commit"],
            "environment": row["environment"],
            "hostId": row["host_id"],
            **({"imageVersion": row["image_version"]} if row.get("image_version") else {}),
            **(
                {"configurationVersion": row["configuration_version"]}
                if row.get("configuration_version")
                else {}
            ),
        },
        "serviceRole": row["service_role"],
        "capturePolicy": row["capture_policy"],
    }
    if row.get("measurement_unit"):
        payload["measurement"]["unit"] = row["measurement_unit"]
    if row.get("trace_id"):
        trace: dict[str, Any] = {
            "traceId": row["trace_id"],
        }
        if row.get("span_id"):
            trace["spanId"] = row["span_id"]
        if row.get("parent_span_id"):
            trace["parentSpanId"] = row["parent_span_id"]
        if row.get("linked_span_ids"):
            trace["linkedSpanIds"] = row["linked_span_ids"]
        payload["trace"] = trace
    if row.get("run_id") or row.get("conversation_id"):
        correlation: dict[str, Any] = {}
        if row.get("run_id"):
            correlation["runId"] = row["run_id"]
        if row.get("conversation_id"):
            correlation["conversationId"] = row["conversation_id"]
        payload["correlation"] = correlation
    execution = {
        key: row[name]
        for name, key in (
            ("model_id", "modelId"),
            ("model_version", "modelVersion"),
            ("agent_revision", "agentRevision"),
            ("prompt_bundle_revision", "promptBundleRevision"),
            ("policy_revision", "policyRevision"),
        )
        if row.get(name)
    }
    if execution:
        payload["execution"] = execution
    return MetadataObservation.from_payload(payload)


# Public aliases for sibling query modules; the implementation names stay
# private so the moved code is unchanged.
QUERY_TELEMETRY_OPERATION = _QUERY_TELEMETRY_OPERATION
clickhouse_progress_read_rows = _clickhouse_progress_read_rows
clickhouse_time = _clickhouse_time
commit_connection = _commit_connection
decode_clickhouse_rows = _decode_clickhouse_rows
is_clickhouse_execution_timeout = _is_clickhouse_execution_timeout
is_clickhouse_read_limit = _is_clickhouse_read_limit
observation = _observation
parse_datetime = _parse_datetime
raise_for_clickhouse = _raise_for_clickhouse
sql = _sql
