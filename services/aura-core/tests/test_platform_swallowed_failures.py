"""Swallowed platform/runtime failures now leave a bounded WARNING (BACK-2).

Each case forces a failure the code deliberately tolerates, checks that the caller
still behaves exactly as before, and checks that the WARNING carries only the
operation name and the exception class, never the exception message.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from dataclasses import replace
from typing import Any
from uuid import uuid4

import pytest
from aura_core.domains.interaction.agents.public import AgentCatalog, ToolGrant, ToolPolicy
from aura_core.domains.interaction.personas.public import PersonaCatalog
from aura_core.entrypoints.evaluation_runner.runner import EvaluationRunner, NullResultPublisher
from aura_core.entrypoints.evaluation_runner.state import InMemoryEvaluationRunnerLedger
from aura_core.platform.evaluation_transport import validate_message
from aura_core.platform.logging import DEFAULT_RATE_LIMITER
from aura_core.platform.outbox import nats as nats_module
from aura_core.platform.outbox.nats import NatsOutbox
from aura_core.platform.readiness import (
    CallableProbe,
    DatabaseProbe,
    DiagnosticProbe,
)
from aura_core.platform.run_evidence import BoundedRunEvidenceRecorder, RunEvidencePolicy
from aura_core.runtime.prompting.public import PromptCompiler
from aura_core.runtime.replay.registry import ReplayRegistry
from aura_core.runtime.tools import (
    MemorySearchContext,
    ToolCall,
    ToolExecutor,
    ToolRegistry,
    default_tool_registry,
)
from test_aura0091_core import _request  # pyright: ignore[reportPrivateUsage]

SECRET = "provider said sk-secret-token for alice@example.com"


class _Boom(RuntimeError):
    pass


@pytest.fixture(autouse=True)
def _fresh_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def _warnings(caplog: pytest.LogCaptureFixture, operation: str) -> list[logging.LogRecord]:
    return [
        record
        for record in caplog.records
        if record.levelno == logging.WARNING and getattr(record, "operation", None) == operation
    ]


def _assert_one_bounded_warning(caplog: pytest.LogCaptureFixture, operation: str) -> None:
    records = _warnings(caplog, operation)
    assert len(records) == 1
    assert records[0].error_class == "_Boom"
    assert SECRET not in caplog.text
    assert "sk-secret-token" not in caplog.text


async def _raise() -> Any:
    raise _Boom(SECRET)


# --- readiness ----------------------------------------------------------------


class _FailingEngine:
    def connect(self) -> Any:
        raise _Boom(SECRET)


@pytest.mark.asyncio
async def test_database_probe_failure_still_reports_unavailable_and_logs(caplog) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    check = await DatabaseProbe(_FailingEngine()).check()  # type: ignore[arg-type]

    assert (check.status, check.detail) == ("unavailable", "database unavailable")
    _assert_one_bounded_warning(caplog, "readiness.database")


@pytest.mark.asyncio
async def test_callable_and_diagnostic_probe_failures_keep_fallback_and_log(caplog) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    callable_check = await CallableProbe(_raise, "broker unavailable").check()
    diagnostic_check = await DiagnosticProbe(_raise, "stream unavailable").check()

    assert (callable_check.status, callable_check.detail) == ("unavailable", "broker unavailable")
    assert (diagnostic_check.status, diagnostic_check.detail) == (
        "unavailable",
        "stream unavailable",
    )
    _assert_one_bounded_warning(caplog, "readiness.callable")
    _assert_one_bounded_warning(caplog, "readiness.diagnostic")


# --- outbox (NATS) ----------------------------------------------------------------


class _RaisingMetrics:
    def increment(self, *args: object, **kwargs: object) -> None:
        raise _Boom(SECRET)

    def observe(self, *args: object, **kwargs: object) -> None:
        raise _Boom(SECRET)

    def record_span(self, *args: object, **kwargs: object) -> None:
        raise _Boom(SECRET)


def test_evaluation_metric_failure_is_logged_not_raised(caplog) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    nats_module._evaluation_metric(  # pyright: ignore[reportPrivateUsage]
        _RaisingMetrics(), "evaluation_runner_nats_recovery_count", outcome="ok"
    )

    _assert_one_bounded_warning(caplog, "outbox.evaluation_metric")


@pytest.mark.asyncio
async def test_nats_readiness_failure_keeps_bounded_detail_and_logs(caplog, monkeypatch) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    async def retention_ok(jetstream: object) -> None:
        del jetstream

    monkeypatch.setattr(nats_module, "_assert_thinking_subject_unretained", retention_ok)

    class _Connection:
        is_closed = False

    class _JetStream:
        async def stream_info(self, name: str) -> Any:
            del name
            raise _Boom(SECRET)

        async def account_info(self) -> Any:
            raise _Boom(SECRET)

    outbox = NatsOutbox("nats://unused")
    outbox._connection = _Connection()  # pyright: ignore[reportPrivateUsage]
    outbox._jetstream = _JetStream()  # pyright: ignore[reportPrivateUsage]

    ready, detail = await outbox.readiness()

    assert (ready, detail) == (False, "JetStream account or run stream unavailable")
    _assert_one_bounded_warning(caplog, "outbox.nats_readiness")


# --- run evidence -----------------------------------------------------------------


def test_run_evidence_metric_failure_is_logged_and_rate_limited(caplog) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")
    recorder = BoundedRunEvidenceRecorder(RunEvidencePolicy(), metrics=_RaisingMetrics())  # type: ignore[arg-type]

    for _ in range(3):
        recorder._metric(  # pyright: ignore[reportPrivateUsage]
            "run_evidence_export_outcome_count", outcome="ok"
        )
    recorder._measurement(  # pyright: ignore[reportPrivateUsage]
        "run_evidence_queue_depth", 1.0, operation="queue_offer"
    )

    # Three failures of the same operation inside one interval produce one record.
    _assert_one_bounded_warning(caplog, "run_evidence.metric")
    _assert_one_bounded_warning(caplog, "run_evidence.measurement")


# --- runtime: prompting -------------------------------------------------------------


def test_prompt_compile_span_failure_keeps_compilation_and_logs(caplog) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")
    personas = PersonaCatalog()
    catalog = AgentCatalog(personas)
    revision = catalog.list_agents()[0].current_revision
    persona = personas.list_personas()[0].current_revision

    compiled = PromptCompiler(catalog.bundle, _RaisingMetrics()).compile(  # type: ignore[arg-type]
        revision, persona
    )

    assert compiled.text
    _assert_one_bounded_warning(caplog, "prompting.compile_span")
    assert compiled.text not in caplog.text


# --- runtime: tools -------------------------------------------------------------------


@pytest.mark.asyncio
async def test_tool_handler_failure_still_returns_failed_result_and_logs(caplog) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")
    descriptor = default_tool_registry().get("memory.search", 1)
    assert descriptor is not None

    async def explode(_arguments: object, _context: object) -> object:
        raise _Boom(SECRET)

    executor = ToolExecutor(ToolRegistry((replace(descriptor, handler=explode),)))
    policy = ToolPolicy(
        uuid4(), uuid4(), 1, grants=(ToolGrant("memory.search", 1),), max_calls_per_run=1
    )

    result = await executor.execute(
        policy,
        ToolCall("memory.search", {"query": "tea"}),
        MemorySearchContext(lambda _query: _raise()),
    )

    assert (result.status, result.error_class, result.error_code) == (
        "failed",
        "execution",
        "TOOL_EXECUTION_FAILED",
    )
    _assert_one_bounded_warning(caplog, "tools.execute")


# --- runtime: replay ------------------------------------------------------------------


@pytest.mark.asyncio
async def test_replay_internal_failure_still_publishes_failed_and_logs(caplog, monkeypatch) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")
    publisher = NullResultPublisher()
    runner = EvaluationRunner(InMemoryEvaluationRunnerLedger(), ReplayRegistry(), publisher)

    def explode(message: object) -> None:
        del message
        raise _Boom(SECRET)

    monkeypatch.setattr(runner, "_assert_runtime_evidence", explode)
    await runner.accept(_request())
    record = await runner.run_once()

    assert record is not None and record.status == "failed"
    terminal = validate_message(publisher.messages[0])
    data = terminal.payload["data"]
    assert isinstance(data, dict)
    assert "INTERNAL_FAILURE" in str(data)
    _assert_one_bounded_warning(caplog, "replay.run_once")
