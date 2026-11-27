"""Swallowed research telemetry failures stay observable as bounded WARNINGs (BACK-2)."""

from __future__ import annotations

import logging
from collections.abc import Iterator

import pytest
from aura_core.domains.knowledge.research import public as research_public
from aura_core.platform.logging import DEFAULT_RATE_LIMITER

SECRET = "private research question sk-secret-token alice@example.com"
LOGGER_NAME = "aura_core.domains.knowledge.research.public"


@pytest.fixture(autouse=True)
def _fresh_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


class RaisingMetrics:
    def increment(self, component: str, name: str, **attributes: str) -> None:
        raise ConnectionError(SECRET)

    def observe(self, component: str, name: str, value: float, **attributes: str) -> None:
        raise ConnectionError(SECRET)

    def record_span(
        self, component: str, operation: str, duration_ms: float, **attributes: object
    ) -> None:
        raise ConnectionError(SECRET)


def test_failing_research_metric_and_span_sinks_log_warning_without_raising(
    caplog: pytest.LogCaptureFixture,
) -> None:
    metrics = RaisingMetrics()
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        research_public._emit_research_metric(
            metrics,
            research_public.RESEARCH_COMPONENT,
            "research_task_outcome_count",
            operation="research.run",
            outcome="success",
        )
        research_public._emit_research_span(
            metrics, research_public.RESEARCH_COMPONENT, "research.run", 5.0, outcome="success"
        )
    records = [record for record in caplog.records if record.name == LOGGER_NAME]
    assert [getattr(record, "operation", None) for record in records] == [
        "research.telemetry.metric",
        "research.telemetry.span",
    ]
    assert all(record.levelno == logging.WARNING for record in records)
    assert all(getattr(record, "error_class", None) == "ConnectionError" for record in records)
    assert SECRET not in caplog.text
