"""Bootstrap composition logs swallowed best-effort failures without content."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any, cast
from uuid import uuid4

import pytest
from aura_core.bootstrap import evaluation_runner
from aura_core.bootstrap.conversation_uow import SqlConversationStore
from aura_core.bootstrap.memory_uow import memory_recall_service
from aura_core.bootstrap.workflow_uow import CurrentWorkflowAuthority
from aura_core.domains.interaction.conversations.public import (
    PersonaAssignmentReason,
    PersonaAssignmentSource,
)
from aura_core.domains.knowledge.memory.recall import MemoryRecallTelemetryEvent
from aura_core.platform.logging import DEFAULT_RATE_LIMITER
from aura_core.platform.telemetry import MetadataMetrics

PRIVATE_TEXT = "private provider diagnostic user@example.com"


class _PrivateFailure(RuntimeError):
    def __str__(self) -> str:
        return PRIVATE_TEXT


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def _warnings(caplog: pytest.LogCaptureFixture, logger: str) -> list[logging.LogRecord]:
    return [
        record
        for record in caplog.records
        if record.name == logger and record.levelno == logging.WARNING
    ]


def _assert_private_text_absent(caplog: pytest.LogCaptureFixture) -> None:
    assert PRIVATE_TEXT not in caplog.text
    assert all(PRIVATE_TEXT not in record.getMessage() for record in caplog.records)


def test_nats_diagnostic_sink_failure_logs_bounded_warning(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class BrokenMetrics:
        def increment(self, *args: Any, **kwargs: Any) -> None:
            del args, kwargs
            raise _PrivateFailure

    record = evaluation_runner._record_nats_diagnostic  # pyright: ignore[reportPrivateUsage]
    with caplog.at_level(logging.WARNING, logger="aura_core"):
        record(
            cast(MetadataMetrics, BrokenMetrics()),
            "nats_error_total",
            outcome="error",
            error_class="provider",
        )

    (warning,) = _warnings(caplog, evaluation_runner.__name__)
    assert warning.__dict__["operation"] == "evaluation.nats_diagnostic"
    assert warning.__dict__["error_class"] == "_PrivateFailure"
    _assert_private_text_absent(caplog)


def test_conversation_list_telemetry_failure_keeps_result_and_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class BrokenSpans:
        def record_span(self, *args: Any, **kwargs: Any) -> None:
            del args, kwargs
            raise _PrivateFailure

    store = SqlConversationStore(lambda: None)  # type: ignore[arg-type]
    store.set_prompt_metrics(cast(Any, BrokenSpans()))
    record_list = store._record_conversation_list  # pyright: ignore[reportPrivateUsage]
    with caplog.at_level(logging.WARNING, logger="aura_core"):
        assert record_list(uuid4().hex, None, 0.0, "ok", None) is None

    (warning,) = _warnings(caplog, "aura_core.bootstrap.conversation_uow")
    assert warning.__dict__["operation"] == "conversations.list.telemetry"
    assert warning.__dict__["error_class"] == "_PrivateFailure"
    _assert_private_text_absent(caplog)


def test_persona_revision_lookup_failure_still_records_span_and_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class BrokenPersonaQuery:
        def find_revision(self, *args: Any, **kwargs: Any) -> Any:
            del args, kwargs
            raise _PrivateFailure

    class RecordingSpans:
        def __init__(self) -> None:
            self.spans: list[dict[str, Any]] = []

        def record_span(self, *args: Any, **kwargs: Any) -> None:
            self.spans.append({"args": args, **kwargs})

    spans = RecordingSpans()
    store = SqlConversationStore(
        lambda: None,  # type: ignore[arg-type]
        persona_query=cast(Any, BrokenPersonaQuery()),
    )
    store.set_prompt_metrics(cast(Any, spans))
    record = store._record_persona_configuration  # pyright: ignore[reportPrivateUsage]
    with caplog.at_level(logging.WARNING, logger="aura_core"):
        record(
            uuid4(),
            uuid4(),
            PersonaAssignmentSource.CONVERSATION_OVERRIDE,
            PersonaAssignmentReason.MANUAL_OVERRIDE,
            "ok",
            1.0,
        )

    (warning,) = _warnings(caplog, "aura_core.bootstrap.conversation_uow")
    assert warning.__dict__["operation"] == "conversations.persona_configuration.revision_lookup"
    assert warning.__dict__["error_class"] == "_PrivateFailure"
    (span,) = spans.spans
    assert "profile_id" not in span
    assert "persona_revision_number" not in span
    _assert_private_text_absent(caplog)


def test_memory_recall_telemetry_failure_is_advisory_and_logged(
    caplog: pytest.LogCaptureFixture,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from aura_core.bootstrap import memory_uow

    def broken_record(*args: Any, **kwargs: Any) -> None:
        del args, kwargs
        raise _PrivateFailure

    monkeypatch.setattr(memory_uow, "record_memory_retrieval", broken_record)
    service = memory_recall_service(cast(Any, object()), metrics=MetadataMetrics(capacity=8))
    telemetry = service.telemetry
    assert telemetry is not None
    event = MemoryRecallTelemetryEvent(
        operation="retrieval", duration_ms=1.0, trace_id=uuid4().hex, outcome="ok"
    )
    with caplog.at_level(logging.WARNING, logger="aura_core"):
        telemetry.record(event)

    (warning,) = _warnings(caplog, memory_uow.__name__)
    assert warning.__dict__["operation"] == "memory.recall.telemetry"
    assert warning.__dict__["error_class"] == "_PrivateFailure"
    _assert_private_text_absent(caplog)


@pytest.mark.asyncio
async def test_workflow_revalidation_fails_closed_and_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    class BrokenAgents:
        def resolve_revision(self, identifier: object) -> object:
            del identifier
            raise _PrivateFailure

    authority = CurrentWorkflowAuthority(
        agents=cast(Any, BrokenAgents()), agent_service=cast(Any, object())
    )
    revision = SimpleNamespace(
        issuer="issuer",
        subject="subject",
        id=uuid4(),
        workspace_id=None,
        steps=(SimpleNamespace(agent_revision_id=str(uuid4())),),
    )
    snapshot = SimpleNamespace(issuer="issuer", subject="subject")
    with caplog.at_level(logging.WARNING, logger="aura_core"):
        allowed = await authority.revalidate(
            cast(Any, snapshot), revision=cast(Any, revision), instance=None, ordinal=None
        )

    assert allowed is False
    (warning,) = _warnings(caplog, "aura_core.bootstrap.workflow_uow")
    assert warning.__dict__["operation"] == "workflows.authority.revalidate"
    assert warning.__dict__["error_class"] == "_PrivateFailure"
    _assert_private_text_absent(caplog)
