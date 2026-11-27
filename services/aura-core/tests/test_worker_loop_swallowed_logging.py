"""Document and research delivery worker loops log a failed iteration instead of hiding it."""

from __future__ import annotations

import asyncio
import logging
from types import SimpleNamespace
from uuid import uuid4

import pytest
from aura_core.entrypoints.worker import documents, research_delivery
from aura_core.platform.logging import DEFAULT_RATE_LIMITER

SECRET = "private-document-text"


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> None:
    DEFAULT_RATE_LIMITER.reset()


class _FailingThenCancelledConsumer:
    def __init__(self) -> None:
        self.calls = 0

    async def receive(self) -> object:
        self.calls += 1
        if self.calls == 1:
            raise RuntimeError(SECRET)
        raise asyncio.CancelledError


def _assert_logged(caplog: pytest.LogCaptureFixture, logger: str, operation: str) -> None:
    [record] = [r for r in caplog.records if r.name == logger]
    assert record.levelno == logging.WARNING
    assert record.operation == operation
    assert record.error_class == "RuntimeError"
    assert SECRET not in caplog.text


async def test_document_loop_logs_failed_iteration(monkeypatch, caplog) -> None:
    async def no_sleep(_: float) -> None:
        return None

    monkeypatch.setattr(documents.asyncio, "sleep", no_sleep)
    consumer = _FailingThenCancelledConsumer()
    with caplog.at_level(logging.WARNING, logger=documents.LOGGER.name):
        with pytest.raises(asyncio.CancelledError):
            await documents.run_document_loop(SimpleNamespace(), consumer)  # type: ignore[arg-type]
    assert consumer.calls == 2
    _assert_logged(caplog, documents.LOGGER.name, "worker.documents.loop")


def test_document_metric_failure_is_logged(caplog) -> None:
    class _BrokenMetrics:
        def increment(self, *_: object, **__: object) -> None:
            raise RuntimeError(SECRET)

    worker = SimpleNamespace(service=SimpleNamespace(metrics=_BrokenMetrics()))
    context = documents._command_context(
        SimpleNamespace(
            id=uuid4(),
            aggregate_id=uuid4(),
            topic="aura.knowledge.documents.process.v1",
            correlation_id=None,
            causation_id=None,
        )
    )
    with caplog.at_level(logging.WARNING, logger=documents.LOGGER.name):
        documents._record_consumer_metric(
            worker,  # type: ignore[arg-type]
            "consumer_received",
            outcome="ok",
            component="aura.knowledge.document_processing",
            context=context,
        )
    _assert_logged(caplog, documents.LOGGER.name, "worker.documents.consumer_metric")


async def test_research_delivery_loop_logs_failed_iteration(caplog) -> None:
    consumer = _FailingThenCancelledConsumer()
    with caplog.at_level(logging.WARNING, logger=research_delivery.LOGGER.name):
        with pytest.raises(asyncio.CancelledError):
            await research_delivery.run_research_consumer_loop(
                SimpleNamespace(),  # type: ignore[arg-type]
                consumer,
                SimpleNamespace(),
            )
    assert consumer.calls == 2
    _assert_logged(caplog, research_delivery.LOGGER.name, "worker.research_delivery.loop")
