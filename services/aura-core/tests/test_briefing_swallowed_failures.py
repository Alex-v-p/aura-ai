"""Swallowed briefing failures keep their fallback and now leave a bounded WARNING."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Iterator
from time import monotonic

import pytest
from aura_core.domains.automation.briefings import execution, worker
from aura_core.platform.logging import DEFAULT_RATE_LIMITER

SECRET = "user reminder text that must never be logged"


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


class _FailingWorker:
    application = object()

    async def process(self, command: object) -> object:
        del command
        raise RuntimeError(SECRET)


class _Consumer:
    delivery_count = 1

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, object]]] = []

    async def receive(self) -> object:
        return object()

    async def ack(self) -> None:
        self.calls.append(("ack", {}))

    async def nack(self, *, retry_delay: float, error_class: str) -> None:
        self.calls.append(("nack", {"retry_delay": retry_delay, "error_class": error_class}))

    async def reject(self, *, error_class: str) -> None:
        self.calls.append(("reject", {"error_class": error_class}))


def _warnings(caplog: pytest.LogCaptureFixture, operation: str) -> list[logging.LogRecord]:
    return [
        record
        for record in caplog.records
        if record.levelno == logging.WARNING and getattr(record, "operation", None) == operation
    ]


def test_worker_failure_still_nacks_and_logs_bounded_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    consumer = _Consumer()
    caplog.set_level(logging.WARNING, logger="aura_core")

    result = asyncio.run(worker.run_once(_FailingWorker(), consumer))  # type: ignore[arg-type]

    assert result is None
    assert [name for name, _ in consumer.calls] == ["nack"]
    assert consumer.calls[0][1]["error_class"] == "delivery"
    records = _warnings(caplog, "briefings.worker.process")
    assert len(records) == 1
    assert records[0].error_class == "RuntimeError"
    assert SECRET not in caplog.text


class _ExplodingMetrics:
    def observe(self, *args: object, **kwargs: object) -> None:
        del args, kwargs
        raise ValueError(SECRET)

    def increment(self, *args: object, **kwargs: object) -> None:
        del args, kwargs


def test_admission_metrics_failure_is_swallowed_with_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    execution._record_admission_metrics(  # noqa: SLF001 - private best-effort helper
        _ExplodingMetrics(), started=monotonic(), outcome="admitted"
    )

    records = _warnings(caplog, "briefings.admission.metrics")
    assert len(records) == 1
    assert records[0].error_class == "ValueError"
    assert SECRET not in caplog.text


def test_cancellation_is_not_swallowed_by_the_worker() -> None:
    class _CancelledWorker(_FailingWorker):
        async def process(self, command: object) -> object:
            del command
            raise asyncio.CancelledError

    consumer = _Consumer()
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(worker.run_once(_CancelledWorker(), consumer))  # type: ignore[arg-type]
    assert consumer.calls == []
