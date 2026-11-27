"""Swallowed execution failures keep their fallback and leave a bounded WARNING."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Any, cast
from uuid import uuid4

import pytest
from aura_core.domains.execution.runs.dto import Run
from aura_core.domains.execution.runs.service import RunCoordinator
from aura_core.domains.execution.tasks.repository import MemoryTaskProjectionRepository
from aura_core.domains.execution.tasks.service import TaskProjectionService
from aura_core.platform.logging import DEFAULT_RATE_LIMITER

SECRET = "provider-secret-detail sk-test-123"
RUNS_LOGGER = "aura_core.domains.execution.runs.service"
TASKS_LOGGER = "aura_core.domains.execution.tasks.service"


@pytest.fixture(autouse=True)
def _fresh_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def _coordinator(**kwargs: Any) -> RunCoordinator:
    return RunCoordinator(cast(Any, None), cast(Any, None), cast(Any, None), **kwargs)


def _warnings(caplog: pytest.LogCaptureFixture, operation: str) -> list[logging.LogRecord]:
    return [
        record
        for record in caplog.records
        if record.levelno == logging.WARNING and getattr(record, "operation", None) == operation
    ]


async def test_model_listing_failure_still_disables_tools_and_logs_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class Provider:
        async def list_models(self) -> list[object]:
            raise RuntimeError(SECRET)

    with caplog.at_level(logging.WARNING, logger=RUNS_LOGGER):
        supported = await _coordinator()._provider_supports_tools(  # noqa: SLF001
            Provider(), "model"
        )

    assert supported is False
    [record] = _warnings(caplog, "execution.provider.list_models")
    assert getattr(record, "error_class", None) == "RuntimeError"
    assert SECRET not in caplog.text


def test_evidence_recorder_failure_still_returns_false_and_logs_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class FailingRecorder:
        def record(self, _item: object) -> bool:
            raise ValueError(SECRET)

    class FailingMetrics:
        def increment(self, *_args: object, **_kwargs: object) -> None:
            raise RuntimeError(SECRET)

    run = Run(
        conversation_id=uuid4(),
        user_message_id=uuid4(),
        agent_revision_id=uuid4(),
        model_policy_revision_id=uuid4(),
        provider="evaluation",
        model_id="fixture",
    )
    coordinator = _coordinator(
        metrics=cast(Any, FailingMetrics()), run_evidence=cast(Any, FailingRecorder())
    )
    with caplog.at_level(logging.WARNING, logger=RUNS_LOGGER):
        recorded = coordinator._record_evidence(  # noqa: SLF001
            run,
            step_category="admission",
            evidence_kind="admitted_request",
            media_classification="structured",
            media_type="application/json",
            payload={"kind": "admitted_request", "request": {"role": "user", "content": "hi"}},
        )

    assert recorded is False
    [record] = _warnings(caplog, "execution.run_evidence.record")
    assert getattr(record, "error_class", None) == "ValueError"
    [metrics_record] = _warnings(caplog, "execution.run_evidence.metrics")
    assert getattr(metrics_record, "error_class", None) == "RuntimeError"
    assert SECRET not in caplog.text


def test_task_projection_telemetry_failure_is_logged_and_never_raises(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class FailingMetrics:
        def increment(self, *_args: object, **_kwargs: object) -> None:
            raise RuntimeError(SECRET)

    service = TaskProjectionService(
        MemoryTaskProjectionRepository(), metrics=cast(Any, FailingMetrics())
    )
    with caplog.at_level(logging.WARNING, logger=TASKS_LOGGER):
        service._record("task_projection.reconcile", 1.0, outcome="success")  # noqa: SLF001

    [record] = _warnings(caplog, "execution.task_projection.telemetry")
    assert getattr(record, "error_class", None) == "RuntimeError"
    assert SECRET not in caplog.text
