"""Swallowed memory failures stay observable as bounded WARNING records (BACK-2, BACK-6)."""

from __future__ import annotations

import logging
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta, timezone
from time import monotonic
from typing import cast
from uuid import UUID, uuid4

import pytest
from aura_core.domains.interaction.agents.public import MemoryPolicy
from aura_core.domains.knowledge.memory.embedding import MemoryReindexService
from aura_core.domains.knowledge.memory.maintenance import MemoryMaintenanceService
from aura_core.domains.knowledge.memory.public import (
    MemoryKind,
    MemoryModelConfiguration,
    MemoryScope,
    MemoryScopeType,
    MemoryStore,
)
from aura_core.domains.knowledge.memory.recall import (
    MemoryQueryEmbedding,
    MemoryRecallRequest,
    MemoryRecallService,
    MemoryRecallTelemetryEvent,
)
from aura_core.platform.logging import DEFAULT_RATE_LIMITER

ISSUER = "https://swallowed-tests.example"
SUBJECT = f"owner-{uuid4()}"
AGENT = UUID("11111111-1111-4111-8111-111111111111")
SECRET = "private memory text sk-secret-token alice@example.com"


@pytest.fixture(autouse=True)
def _fresh_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def _records(caplog: pytest.LogCaptureFixture, operation: str) -> list[logging.LogRecord]:
    return [r for r in caplog.records if getattr(r, "operation", None) == operation]


@pytest.mark.asyncio
async def test_failing_recall_telemetry_logs_one_warning_and_recall_still_returns(
    caplog: pytest.LogCaptureFixture,
) -> None:
    now = datetime(2026, 1, 1, tzinfo=UTC)
    store = MemoryStore(clock=lambda: now)
    generation = await store.register_embedding_generation(
        ISSUER, SUBJECT, generation=1, model_id="test-embedder", dimension=2
    )
    record = await store.create_memory(
        ISSUER,
        SUBJECT,
        kind=MemoryKind.SEMANTIC,
        scope=MemoryScope(MemoryScopeType.USER),
        content="family enjoys pizza",
        confidence=0.95,
        importance=0.8,
    )
    await store.attach_embedding(
        ISSUER,
        SUBJECT,
        record.id,
        revision_id=record.current_revision_id,
        generation_id=generation.id,
        vector=(1.0, 0.0),
        digest="a" * 64,
        model_id=generation.model_id,
        model_revision=generation.model_revision,
        model_digest=generation.model_digest,
    )
    await store.save_model_configuration(
        ISSUER,
        SUBJECT,
        MemoryModelConfiguration(
            ISSUER, SUBJECT, "extract", "test-embedder", embedding_generation=generation.id
        ),
    )
    await store.activate_embedding_generation(ISSUER, SUBJECT, generation.id)

    class Rejecting:
        def record(self, event: MemoryRecallTelemetryEvent) -> None:
            del event
            raise RuntimeError(SECRET)

    request = MemoryRecallRequest(
        ISSUER,
        SUBJECT,
        AGENT,
        "pizza",
        MemoryPolicy(uuid4(), AGENT, 1),
        now=now,
        query_embedding=MemoryQueryEmbedding(
            (1.0, 0.0),
            generation.id,
            generation.model_id,
            generation.model_revision,
            generation.dimension,
        ),
    )
    logger_name = "aura_core.domains.knowledge.memory.recall"
    with caplog.at_level(logging.WARNING, logger=logger_name):
        result = await MemoryRecallService(store, telemetry=Rejecting()).recall(request)
    assert [item.content for item in result.candidates] == ["family enjoys pizza"]
    records = _records(caplog, "memory.recall.telemetry")
    # Several stages emit telemetry; the shared rate limiter keeps one WARNING.
    assert len(records) == 1
    assert records[0].levelno == logging.WARNING
    assert getattr(records[0], "error_class", None) == "RuntimeError"
    assert SECRET not in caplog.text


def test_failing_reindex_telemetry_logs_warning_and_does_not_raise(
    caplog: pytest.LogCaptureFixture,
) -> None:
    def rejecting(**fields: object) -> None:
        del fields
        raise ValueError(SECRET)

    service = MemoryReindexService(cast(object, None), cast(object, None), telemetry=rejecting)  # type: ignore[arg-type]
    with caplog.at_level(logging.WARNING, logger="aura_core.domains.knowledge.memory.embedding"):
        service._emit("memory.reindex.chunk", monotonic(), trace_id="t" * 32, outcome="ok")
    records = _records(caplog, "memory.reindex.telemetry")
    assert len(records) == 1
    assert getattr(records[0], "error_class", None) == "ValueError"
    assert SECRET not in caplog.text


def test_maintenance_clock_tags_naive_values_and_keeps_aware_offsets() -> None:
    naive = datetime(2026, 1, 1, 12, 0, 0, 123456)
    service = MemoryMaintenanceService(
        cast(object, None),  # type: ignore[arg-type]
        clock=lambda: naive,
        transition_telemetry=lambda *args, **kwargs: None,
    )
    assert service._now() == naive.replace(tzinfo=UTC)
    offset = datetime(2026, 1, 1, 12, 0, tzinfo=timezone(timedelta(hours=2)))
    service._clock = lambda: offset
    assert service._now() is offset
    assert service._now().utcoffset() == timedelta(hours=2)
