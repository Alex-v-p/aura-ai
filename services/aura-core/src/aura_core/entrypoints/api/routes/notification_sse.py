"""SSE frame formatting and telemetry helpers for the notification stream."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from time import monotonic
from typing import Any

from aura_core.entrypoints.api.state import AppState
from aura_core.platform.telemetry import new_span_id

_COMPONENT = "aura.automation.notification_delivery"


def _compact_json(value: object) -> str:
    return json.dumps(value, separators=(",", ":"))


def event_frame(event: Any) -> str:
    """Format one replayed inbox event as an SSE frame carrying its cursor id."""
    payload = event.payload()
    return f"id: {event.id}\nevent: {payload['eventType']}\ndata: {_compact_json(payload)}\n\n"


def heartbeat_frame() -> str:
    """Format the metadata-only heartbeat sent when no wakeup arrives."""
    payload = {
        "schemaVersion": 1,
        "eventType": "heartbeat",
        "occurredAt": datetime.now(UTC).isoformat(),
    }
    return f"event: heartbeat\ndata: {_compact_json(payload)}\n\n"


def record_connection(state: AppState, trace_id: str, started: float) -> None:
    """Record a successful SSE connection count and its connect span."""
    state.metrics.increment(_COMPONENT, "notification_sse_connection_count", outcome="ok")
    state.metrics.record_span(
        _COMPONENT,
        "notification.sse.connect",
        (monotonic() - started) * 1000,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency="sse_client",
        outcome="ok",
    )


def record_replay_failure(state: AppState, trace_id: str, started: float) -> None:
    """Record a failed PostgreSQL replay as a failure count and an error span."""
    duration = (monotonic() - started) * 1000
    state.metrics.increment(
        _COMPONENT,
        "notification_failure_count",
        dependency="postgresql",
        outcome="error",
        error_class="persistence",
    )
    state.metrics.record_span(
        _COMPONENT,
        "notification.sse.replay",
        duration,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency="postgresql",
        outcome="error",
        error_class="persistence",
    )


def record_replay_success(state: AppState, trace_id: str, started: float, count: int) -> None:
    """Record the replayed event count (when non-zero) and an ok replay span."""
    if count:
        state.metrics.observe(
            _COMPONENT,
            "notification_sse_replay_count",
            float(count),
            outcome="ok",
        )
    state.metrics.record_span(
        _COMPONENT,
        "notification.sse.replay",
        (monotonic() - started) * 1000,
        trace_id=trace_id,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency="postgresql",
        outcome="ok",
    )


__all__ = [
    "event_frame",
    "heartbeat_frame",
    "record_connection",
    "record_replay_failure",
    "record_replay_success",
]
