"""Core AURA-0092 NATS diagnostic privacy regressions."""

from __future__ import annotations

from typing import Any, cast

import pytest
from aura_core.bootstrap import evaluation_runner
from aura_core.platform.telemetry import MetadataMetrics
from nats import errors as nats_errors


def test_nats_error_classification_is_finite_and_does_not_read_exception_text() -> None:
    class AuthorizationFailure(Exception):
        def __str__(self) -> str:
            return "nats://private-user:private-password@private.example:4222"

    class TimeoutFailure(Exception):
        pass

    class ProtocolFailure(Exception):
        pass

    class PrivateProviderFailure(Exception):
        pass

    classify = evaluation_runner._bounded_nats_error_class  # pyright: ignore[reportPrivateUsage]
    assert classify(AuthorizationFailure()) == "authorization"
    assert classify(TimeoutFailure()) == "timeout"
    assert classify(ProtocolFailure()) == "provider_protocol"
    assert classify(PrivateProviderFailure()) == "unknown"
    assert {
        classify(error)
        for error in (
            AuthorizationFailure(),
            TimeoutFailure(),
            ProtocolFailure(),
            PrivateProviderFailure(),
        )
    } <= evaluation_runner._NATS_ERROR_CLASSES  # pyright: ignore[reportPrivateUsage]


@pytest.mark.asyncio
async def test_pinned_nats_connect_receives_privacy_safe_callbacks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: dict[str, Any] = {}

    async def fake_connect(url: str, **callbacks: Any) -> object:
        calls["url"] = url
        calls.update(callbacks)
        return object()

    monkeypatch.setattr(evaluation_runner.nats, "connect", fake_connect)
    metrics = MetadataMetrics(capacity=8)
    connection = await evaluation_runner._connect_evaluation_nats(  # pyright: ignore[reportPrivateUsage]
        "nats://private-user:private-password@private.example:4222",
        metrics,
    )

    assert connection is not None
    assert calls["url"] == "nats://private-user:private-password@private.example:4222"
    assert set(calls) == {
        "url",
        "error_cb",
        "disconnected_cb",
        "closed_cb",
        "reconnected_cb",
    }

    await calls["error_cb"](RuntimeError("private provider traceback and endpoint"))
    await calls["disconnected_cb"]()
    await calls["closed_cb"]()
    await calls["reconnected_cb"]()

    measurements = metrics.snapshot()
    assert len(measurements) == 4
    assert {
        measurement.metric for measurement in measurements
    } == {
        "evaluation_runner_nats_fetch_failure_count",
        "evaluation_runner_nats_drain_failure_count",
        "evaluation_runner_nats_recovery_count",
    }
    dimensions = [
        (measurement.metric, dict(measurement.dimensions)) for measurement in measurements
    ]
    assert dimensions == [
        # error_cb while connected is a real failure.
        (
            "evaluation_runner_nats_fetch_failure_count",
            {"dependency": "nats_jetstream", "outcome": "error", "error_class": "unknown"},
        ),
        # A fresh disconnect is the client reconnecting, not yet a failure.
        (
            "evaluation_runner_nats_fetch_failure_count",
            {"dependency": "nats_jetstream", "outcome": "retryable"},
        ),
        (
            "evaluation_runner_nats_drain_failure_count",
            {"dependency": "nats_jetstream", "outcome": "closed", "error_class": "provider"},
        ),
        # Recovery carries no error class, like the consumer's own recovery.
        (
            "evaluation_runner_nats_recovery_count",
            {"dependency": "nats_jetstream", "outcome": "ok"},
        ),
    ]
    assert "private" not in repr(measurements)
    assert "traceback" not in repr(measurements)
    assert "nats://" not in repr(measurements)


@pytest.mark.asyncio
async def test_nats_diagnostic_callbacks_survive_telemetry_sink_failure() -> None:
    class BrokenMetrics:
        def increment(self, *args: Any, **kwargs: Any) -> None:
            del args, kwargs
            raise RuntimeError("telemetry sink private diagnostic")

    callbacks = evaluation_runner._evaluation_nats_callbacks(  # pyright: ignore[reportPrivateUsage]
        cast(MetadataMetrics, BrokenMetrics())
    )

    await callbacks["error_cb"](RuntimeError("private provider diagnostic"))
    await callbacks["disconnected_cb"]()
    await callbacks["closed_cb"]()
    await callbacks["reconnected_cb"]()


# Observatory Health counts a measurement as a failure when it carries an error
# class or a failed/error/failure outcome (insights failure predicate).
_FAILED_OUTCOMES = {"failed", "error", "failure"}


def _failures(metrics: MetadataMetrics) -> list[tuple[str, dict[str, str]]]:
    return [
        (measurement.metric, dict(measurement.dimensions))
        for measurement in metrics.snapshot()
        if "error_class" in dict(measurement.dimensions)
        or dict(measurement.dimensions).get("outcome") in _FAILED_OUTCOMES
    ]


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.mark.asyncio
async def test_brief_nats_restart_is_reported_as_reconnecting_not_failing() -> None:
    # Stack restart, in the pinned client's callback order: the read loop sees
    # EOF (error_cb before disconnected_cb), the client disconnects, retries
    # against a NATS that is still starting, then reconnects seconds later.
    clock = _Clock()
    metrics = MetadataMetrics(capacity=16)
    callbacks = evaluation_runner._evaluation_nats_callbacks(  # pyright: ignore[reportPrivateUsage]
        metrics, clock=clock
    )

    await callbacks["error_cb"](nats_errors.UnexpectedEOF())
    await callbacks["disconnected_cb"]()
    clock.now += 2
    await callbacks["error_cb"](ConnectionRefusedError("private endpoint"))
    clock.now += 2
    await callbacks["error_cb"](OSError("private dns failure"))
    clock.now += 1
    await callbacks["reconnected_cb"]()

    measurements = metrics.snapshot()
    assert len(measurements) == 5
    assert _failures(metrics) == []
    assert [dict(m.dimensions)["outcome"] for m in measurements] == [
        "retryable",
        "retryable",
        "retryable",
        "retryable",
        "ok",
    ]
    assert "private" not in repr(measurements)


@pytest.mark.asyncio
async def test_flapping_nats_connection_is_reported_as_failing() -> None:
    clock = _Clock()
    metrics = MetadataMetrics(capacity=32)
    callbacks = evaluation_runner._evaluation_nats_callbacks(  # pyright: ignore[reportPrivateUsage]
        metrics, clock=clock
    )
    limit = evaluation_runner._NATS_FLAP_LIMIT  # pyright: ignore[reportPrivateUsage]

    for _ in range(limit):
        await callbacks["error_cb"](nats_errors.UnexpectedEOF())
        await callbacks["disconnected_cb"]()
        await callbacks["reconnected_cb"]()
        clock.now += 60
    assert _failures(metrics) == []

    # One more quick drop inside the flap window is no longer routine.
    await callbacks["error_cb"](nats_errors.UnexpectedEOF())
    await callbacks["disconnected_cb"]()
    assert [dims["outcome"] for _, dims in _failures(metrics)] == ["error", "error"]


@pytest.mark.asyncio
async def test_sustained_nats_outage_is_still_reported_as_failing() -> None:
    clock = _Clock()
    metrics = MetadataMetrics(capacity=16)
    callbacks = evaluation_runner._evaluation_nats_callbacks(  # pyright: ignore[reportPrivateUsage]
        metrics, clock=clock
    )
    grace = evaluation_runner._NATS_RECONNECT_GRACE_SECONDS  # pyright: ignore[reportPrivateUsage]

    await callbacks["disconnected_cb"]()
    clock.now += grace + 1
    await callbacks["error_cb"](ConnectionRefusedError())

    assert _failures(metrics) == [
        (
            "evaluation_runner_nats_fetch_failure_count",
            {"dependency": "nats_jetstream", "outcome": "error", "error_class": "provider"},
        )
    ]

    # After recovery a later short blip starts a fresh grace window.
    await callbacks["reconnected_cb"]()
    await callbacks["disconnected_cb"]()
    await callbacks["error_cb"](ConnectionRefusedError())
    assert len(_failures(metrics)) == 1


@pytest.mark.asyncio
async def test_non_connection_errors_during_reconnect_stay_failures() -> None:
    class AuthorizationError(Exception):
        pass

    clock = _Clock()
    metrics = MetadataMetrics(capacity=16)
    callbacks = evaluation_runner._evaluation_nats_callbacks(  # pyright: ignore[reportPrivateUsage]
        metrics, clock=clock
    )

    # A flush timeout while connected is not a connection loss.
    await callbacks["error_cb"](nats_errors.FlushTimeoutError())
    await callbacks["disconnected_cb"]()
    await callbacks["error_cb"](AuthorizationError())
    await callbacks["closed_cb"]()

    assert _failures(metrics) == [
        (
            "evaluation_runner_nats_fetch_failure_count",
            {"dependency": "nats_jetstream", "outcome": "error", "error_class": "timeout"},
        ),
        (
            "evaluation_runner_nats_fetch_failure_count",
            {"dependency": "nats_jetstream", "outcome": "error", "error_class": "authorization"},
        ),
        (
            "evaluation_runner_nats_drain_failure_count",
            {"dependency": "nats_jetstream", "outcome": "closed", "error_class": "provider"},
        ),
    ]
