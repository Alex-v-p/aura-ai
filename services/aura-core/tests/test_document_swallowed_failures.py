"""Swallowed document failures stay observable as bounded WARNING records (BACK-2)."""

from __future__ import annotations

import logging
from collections.abc import Iterator

import pytest
from aura_core.domains.knowledge.documents.public import (
    DocumentService,
    DocumentStatus,
    MemoryDocumentObjectStore,
    MemoryDocumentRepository,
)
from aura_core.platform.logging import DEFAULT_RATE_LIMITER
from aura_core.runtime.models.ports import EmbeddingResult, ProviderTraceContext

OWNER = ("https://issuer.example", "owner-swallowed")
SECRET = "private prompt sk-secret-token alice@example.com"
LOGGER_NAME = "aura_core.domains.knowledge.documents.public"


@pytest.fixture(autouse=True)
def _fresh_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


class RaisingMetrics:
    def record_span(self, component: str, operation: str, duration_ms: float, **kw: object) -> None:
        raise RuntimeError(SECRET)

    def observe(self, component: str, name: str, value: float, **kw: object) -> None:
        raise RuntimeError(SECRET)

    def increment(self, component: str, name: str, **kw: object) -> None:
        raise RuntimeError(SECRET)


class SwitchableEmbedder:
    def __init__(self) -> None:
        self.error: Exception | None = None

    async def embed(
        self, model_id: str, text: str, *, context: ProviderTraceContext | None = None
    ) -> EmbeddingResult:
        del text, context
        if self.error is not None:
            raise self.error
        return EmbeddingResult(
            vector=(0.1, 0.2, 0.3),
            model_id=model_id,
            model_revision="rev-1",
            dimension=3,
            model_digest="a" * 64,
            digest="b" * 64,
        )


class RaisingEvents:
    async def emit(self, event_type: str, **payload: object) -> None:
        del event_type, payload
        raise RuntimeError(SECRET)


def _records(caplog: pytest.LogCaptureFixture, operation: str) -> list[logging.LogRecord]:
    return [
        record
        for record in caplog.records
        if record.name == LOGGER_NAME and getattr(record, "operation", None) == operation
    ]


@pytest.mark.asyncio
async def test_failing_telemetry_logs_warning_and_upload_still_succeeds(
    caplog: pytest.LogCaptureFixture,
) -> None:
    service = DocumentService(
        MemoryDocumentRepository(), MemoryDocumentObjectStore(), metrics=RaisingMetrics()
    )
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        document = await service.upload(
            *OWNER, filename="notes.txt", media_type="text/plain", stream=b"hello world"
        )
    assert document.status is DocumentStatus.QUEUED
    records = _records(caplog, "documents.telemetry")
    assert len(records) == 1
    assert records[0].levelno == logging.WARNING
    assert getattr(records[0], "error_class", None) == "RuntimeError"
    assert SECRET not in caplog.text


@pytest.mark.asyncio
async def test_query_embedding_outage_logs_warning_and_search_degrades_to_lexical(
    caplog: pytest.LogCaptureFixture,
) -> None:
    embedder = SwitchableEmbedder()
    service = DocumentService(
        MemoryDocumentRepository(), MemoryDocumentObjectStore(), embedder=embedder
    )
    document = await service.upload(
        *OWNER, filename="pizza.txt", media_type="text/plain", stream=b"family enjoys pizza"
    )
    ready = await service.process(document.id)
    assert ready.status is DocumentStatus.READY
    embedder.error = TimeoutError(SECRET)
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        hits = await service.search(*OWNER, "pizza")
    assert [hit.document_id for hit in hits] == [document.id]
    records = _records(caplog, "documents.search.query_embedding")
    assert len(records) == 1
    assert getattr(records[0], "error_class", None) == "TimeoutError"
    assert SECRET not in caplog.text


@pytest.mark.asyncio
async def test_failed_upload_session_event_logs_warning_and_replays_stored_session(
    caplog: pytest.LogCaptureFixture,
) -> None:
    repository = MemoryDocumentRepository()
    service = DocumentService(repository, MemoryDocumentObjectStore(), events=RaisingEvents())
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        session = await service.create_upload_session(
            *OWNER,
            filename="notes.txt",
            media_type="text/plain",
            byte_count=11,
            idempotency_key="upload-key-1",
        )
    stored = await repository.find_upload_session(OWNER, "upload-key-1")
    assert stored is not None and session.id == stored.id
    records = _records(caplog, "documents.upload_session.replay")
    assert len(records) == 1
    assert records[0].levelno == logging.WARNING
    assert getattr(records[0], "error_class", None) == "RuntimeError"
    assert SECRET not in caplog.text
