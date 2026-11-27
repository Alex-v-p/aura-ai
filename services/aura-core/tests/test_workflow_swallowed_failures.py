"""Swallowed workflow telemetry failures keep workflow state and leave a bounded WARNING."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from time import monotonic

import pytest
from aura_core.domains.automation.workflows.telemetry import observe_duration
from aura_core.platform.logging import DEFAULT_RATE_LIMITER
from aura_core.platform.telemetry import MetadataMetrics

SECRET = "workflow step content that must never be logged"


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def test_observe_duration_failure_is_swallowed_with_warning(
    caplog: pytest.LogCaptureFixture, monkeypatch: pytest.MonkeyPatch
) -> None:
    metrics = MetadataMetrics()

    def explode(*args: object, **kwargs: object) -> None:
        del args, kwargs
        raise RuntimeError(SECRET)

    monkeypatch.setattr(metrics, "observe", explode)
    caplog.set_level(logging.WARNING, logger="aura_core")

    assert (
        observe_duration(
            metrics,
            "aura.automation.workflow",
            "workflow_step_duration_ms",
            monotonic(),
            operation="execute",
            outcome="ok",
        )
        is None
    )

    records = [
        record
        for record in caplog.records
        if getattr(record, "operation", None) == "workflows.telemetry.observe"
    ]
    assert len(records) == 1
    assert records[0].levelno == logging.WARNING
    assert records[0].error_class == "RuntimeError"
    assert SECRET not in caplog.text
