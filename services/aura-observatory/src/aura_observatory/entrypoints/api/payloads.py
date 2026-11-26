"""Metadata-only response projections for Observatory telemetry reads."""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any, cast
from uuid import uuid4

from aura_observatory.entrypoints.api.validation import _UUID_RE


def _now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _query_live_event_payload(
    event_type: str,
    data: Mapping[str, object],
    *,
    event_id: object = None,
) -> dict[str, object]:
    """Render the closed, metadata-only payload for one query-stream event.

    A query observation correlated to a canonical run invalidates that run so
    selected-run views can refresh without inventing a new SSE schema.  Legacy
    observations without a valid run correlation keep their observation
    identity.  The payload deliberately remains the existing closed set of
    fields; no observation attributes or content are copied into the stream.
    """

    if event_type == "health.changed":
        resource_type = "system"
        resource_id: object = None
    else:
        run_id = data.get("runId")
        component_id = data.get("componentId")
        is_observatory_self_observation = isinstance(component_id, str) and component_id.startswith(
            "aura.observatory."
        )
        if (
            isinstance(run_id, str)
            and _UUID_RE.fullmatch(run_id)
            and not is_observatory_self_observation
        ):
            resource_type = "run"
            resource_id = run_id
        else:
            resource_type = "observation"
            resource_id = data.get("observationId")
    return {
        "schemaVersion": 1,
        "eventId": event_id or str(uuid4()),
        "eventType": event_type,
        "occurredAt": _now_iso(),
        "resourceType": resource_type,
        "resourceId": resource_id,
        "capturePolicy": "metadata_only",
    }


def _overview_payload(value: dict[str, Any]) -> dict[str, Any]:
    ingest = value.get("ingest")
    raw = cast(dict[str, Any], ingest) if isinstance(ingest, dict) else {}
    counts = {
        "accepted": int(raw.get("accepted", 0)),
        "rejected": int(raw.get("rejected", 0)),
        "duplicate": int(raw.get("duplicate", 0)),
        "malformed": int(raw.get("malformed", 0)),
        "storageFailure": int(raw.get("storageFailure", 0)),
    }
    # An ingest attempt is not an accepted observation.  Keep these health
    # timestamps semantically distinct, including on the first failed batch.
    last_accepted = raw.get("lastAcceptedAt")
    last_failure = raw.get("lastFailureAt")
    current_failure = bool(
        last_failure and (not last_accepted or str(last_failure) > str(last_accepted))
    )
    health_value = value.get("health")
    health = cast(dict[str, Any] | None, health_value) if isinstance(health_value, dict) else None
    health_state = health.get("state") if isinstance(health, dict) else None
    service_state = (
        "unavailable"
        if health_state == "unavailable"
        else "degraded"
        if current_failure or health_state in {"delayed", "partial", "degraded"}
        else "healthy"
    )
    return {
        "observedAt": _now_iso(),
        "systemState": service_state,
        "ingest": {
            "state": service_state,
            "counts": counts,
            "lastAcceptedAt": last_accepted,
            "lastFailureAt": last_failure,
        },
        "observationCount": int(value.get("observationCount", 0)),
        "runCount": int(value.get("runCount", 0)),
        "latestObservationId": value.get("latestObservationId"),
        **({"health": health} if isinstance(health, dict) else {}),
    }


def _health_history_payload(value: dict[str, Any]) -> dict[str, Any]:
    items = value.get("items", [])
    return {
        "items": items if isinstance(items, list) else [],
        "nextCursor": value.get("nextCursor"),
        "snapshotAt": value.get("snapshotAt") or _now_iso(),
    }


def _run_summary(value: dict[str, Any]) -> dict[str, Any]:
    return {
        "runId": value.get("runId"),
        "status": value.get("status", "unknown"),
        "startedAt": value.get("startedAt"),
        "finishedAt": value.get("finishedAt"),
        "durationMs": value.get("durationMs"),
        "model": value.get("model"),
        "deploymentId": value.get("deploymentId", "unknown"),
        "componentIds": value.get("componentIds", []),
        "traceId": value.get("traceId"),
    }


def _run_page_payload(value: dict[str, Any]) -> dict[str, Any]:
    items = cast(list[Any], value.get("items", []))
    return {
        "items": [
            _run_summary(cast(dict[str, Any], item)) for item in items if isinstance(item, dict)
        ],
        "nextCursor": value.get("nextCursor"),
        "snapshotAt": value.get("snapshotAt") or _now_iso(),
        "latestObservationId": value.get("latestObservationId"),
    }


def _run_detail_payload(value: dict[str, Any]) -> dict[str, Any]:
    result = _run_summary(value)
    result["observations"] = value.get("observations", [])
    result["partial"] = bool(value.get("partial", False))
    result["nextCursor"] = value.get("nextCursor")
    return result


def _trace_payload(value: dict[str, Any]) -> dict[str, Any]:
    spans: list[dict[str, Any]] = []

    def flatten(nodes: object, depth: int = 0) -> None:
        if not isinstance(nodes, list):
            return
        for node in cast(list[Any], nodes):
            if not isinstance(node, dict):
                continue
            node_value = cast(dict[str, Any], node)
            spans.append(
                {
                    "spanId": node_value.get("spanId"),
                    "parentSpanId": node_value.get("parentSpanId"),
                    "componentId": node_value.get("componentId"),
                    "operation": node_value.get("operation"),
                    "startedAt": node_value.get("startedAt"),
                    "durationMs": node_value.get("durationMs") or 0,
                    "outcome": node_value.get("outcome") or "unknown",
                    "depth": depth,
                    "partial": bool(node_value.get("partial", False)),
                }
            )
            flatten(node_value.get("children"), depth + 1)

    flatten(value.get("spans"))
    partial = (
        any(bool(span.get("partial", False)) for span in spans)
        or (value.get("nextCursor") is not None)
        or bool(value.get("partial", False))
    )
    return {
        "traceId": value.get("traceId"),
        "runId": value.get("runId"),
        "partial": partial,
        "spans": spans,
        "nextCursor": value.get("nextCursor"),
    }


def _component_collection_payload(
    values: list[dict[str, Any]], health: dict[str, dict[str, Any] | None]
) -> dict[str, Any]:
    grouped: dict[str, list[dict[str, Any]]] = {}
    for value in values:
        grouped.setdefault(str(value["componentId"]), []).append(value)
    items: list[dict[str, Any]] = []
    for component_id, versions in sorted(grouped.items()):
        if any("versions" in item for item in versions):
            value = next(item for item in versions if "versions" in item)
            health_value = health.get(component_id)
            items.append(
                {
                    "componentId": component_id,
                    "versions": sorted({str(version) for version in value.get("versions", [])})[
                        :64
                    ],
                    "firstSeenAt": str(value.get("firstSeenAt") or _now_iso()),
                    "lastSeenAt": str(
                        value.get("lastSeenAt") or value.get("firstSeenAt") or _now_iso()
                    ),
                    "health": (
                        health_value.get("summary")
                        if health_value is not None
                        else _health_summary(0, 0, [])
                    ),
                    "definitionState": str(value.get("definitionState", "observed_only")),
                    "definitionVersions": sorted(
                        {str(version) for version in value.get("definitionVersions", [])}
                    )[:64],
                }
            )
            continue
        observations = sum(int(item.get("observations", 0)) for item in versions)
        errors = sum(int(item.get("errorCount", 0)) for item in versions)
        latencies = [
            float(item["latencyMs"]) for item in versions if item.get("latencyMs") is not None
        ]
        latencies.sort()
        health_value = health.get(component_id)
        summary = (
            health_value.get("summary")
            if health_value is not None
            else _health_summary(observations, errors, latencies)
        )
        items.append(
            {
                "componentId": component_id,
                "versions": sorted(
                    str(item["version"])
                    for item in versions
                    if bool(item.get("observed", "observations" in item))
                ),
                "firstSeenAt": min(str(item["firstSeenAt"]) for item in versions),
                "lastSeenAt": max(str(item["lastSeenAt"]) for item in versions),
                "health": summary,
                "definitionState": (
                    "declared"
                    if any(item.get("definitionState") == "declared" for item in versions)
                    else "observed_only"
                ),
                "definitionVersions": sorted(
                    str(item["version"])
                    for item in versions
                    if item.get("definitionState") == "declared"
                ),
            }
        )
    return {"items": items, "snapshotAt": _now_iso()}


def _health_summary(observations: int, errors: int, latencies: list[float]) -> dict[str, Any]:
    return {
        "sampleCount": observations,
        "latencyP50Ms": _percentile(latencies, 0.50),
        "latencyP95Ms": _percentile(latencies, 0.95),
        "errorRate": errors / observations if observations else None,
        "outcomes": {
            "succeeded": observations - errors,
            "failed": errors,
            "cancelled": 0,
            "unknown": 0,
        },
    }


def _percentile(values: list[float], fraction: float) -> float | None:
    if not values:
        return None
    index = (len(values) - 1) * fraction
    lower = int(index)
    upper = min(lower + 1, len(values) - 1)
    return values[lower] + (values[upper] - values[lower]) * (index - lower)


def _deployment_collection_payload(values: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "items": [
            {
                **value,
                "serviceRoles": value.get("serviceRoles", []),
                "lastSeenAt": value.get("lastSeenAt", value.get("firstSeenAt")),
            }
            for value in values
        ],
        "snapshotAt": _now_iso(),
    }
