"""Swallowed failures in artifacts, governance and interaction log a bounded WARNING.

Each case forces an advisory dependency (telemetry, a lifecycle mirror, a lookup) to
fail and checks two things: the caller still gets its previous result, and one WARNING
carries the operation and ``error_class`` without the exception message.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import pytest
from aura_core.bootstrap.artifact_uow import artifact_service
from aura_core.domains.artifacts.attachments.public import AttachmentService
from aura_core.domains.artifacts.attachments.repository import MemoryAttachmentRepository
from aura_core.domains.governance.approvals.repository import SqlApprovalRepository
from aura_core.domains.interaction.conversations.context import (
    record_memory_context_admission,
)
from aura_core.platform.logging import DEFAULT_RATE_LIMITER

SECRET = "user secret text must never be logged"


class _Boom(RuntimeError):
    pass


class _FailingMetrics:
    def __getattr__(self, name: str) -> Any:
        def fail(*args: object, **kwargs: object) -> None:
            raise _Boom(SECRET)

        return fail


@pytest.fixture(autouse=True)
def _fresh_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def _warning_for(caplog: pytest.LogCaptureFixture, operation: str) -> logging.LogRecord:
    records = [
        record
        for record in caplog.records
        if record.levelno == logging.WARNING and getattr(record, "operation", None) == operation
    ]
    assert len(records) == 1, [r.getMessage() for r in caplog.records]
    record = records[0]
    assert getattr(record, "error_class", None) == "_Boom"
    assert SECRET not in record.getMessage()
    assert record.exc_info is None
    return record


@pytest.mark.asyncio
async def test_generated_artifact_metric_failure_is_logged_and_write_succeeds(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")
    service = artifact_service(testing=True)
    service.metrics = _FailingMetrics()  # type: ignore[assignment]

    created = await service.create_generated_artifact(
        "issuer",
        "subject",
        kind="generated_text",
        title="A report",
        media_type="text/plain; charset=utf-8",
        content="first",
        creator_component="aura.research.coordinator@1",
    )

    assert created.version == 1
    record = _warning_for(caplog, "artifacts.generated.metric")
    assert record.name == "aura_core.domains.artifacts.generated.public"


def test_attachment_lifecycle_sink_failure_is_logged_and_event_kept(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    def sink(event: object) -> None:
        raise _Boom(SECRET)

    service = AttachmentService(MemoryAttachmentRepository(), object(), lifecycle_sink=sink)  # type: ignore[arg-type]
    event = object()

    service._publish_event(event)  # type: ignore[arg-type]

    assert service.lifecycle_events == [event]
    _warning_for(caplog, "artifacts.attachments.lifecycle_sink")


@pytest.mark.asyncio
async def test_approval_tool_id_lookup_failure_is_logged_and_returns_none(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    def sessions() -> object:
        raise _Boom(SECRET)

    repository = SqlApprovalRepository(sessions, proposal_repository=object())  # type: ignore[arg-type]

    assert await repository._tool_id_for(uuid4()) is None
    _warning_for(caplog, "governance.approvals.tool_id_lookup")


def test_memory_context_admission_telemetry_failure_is_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="aura_core")

    result = record_memory_context_admission(
        _FailingMetrics(),  # type: ignore[arg-type]
        context=(("memory", "remembered"),),
        trace_id="0" * 32,
        parent_span_id=None,
        run_id=None,
        conversation_id=None,
        span_id_factory=lambda: "1" * 16,
        admitted_memory_count=1,
        duration_ms=1.0,
    )

    assert result is None
    _warning_for(caplog, "conversations.memory_context_admission_telemetry")
