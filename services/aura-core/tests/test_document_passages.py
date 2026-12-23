"""Owner-scoped cited document passage use case."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from aura_core.domains.knowledge.documents.chunking import chunk_text
from aura_core.domains.knowledge.documents.passages import (
    MAX_CONTEXT_CHARS,
    DocumentPassageNotFound,
    read_document_passage,
    shared_overlap,
)
from aura_core.domains.knowledge.documents.public import (
    Document,
    DocumentChunk,
    DocumentNotFound,
    DocumentService,
    DocumentStatus,
    DocumentValidationError,
    MemoryDocumentObjectStore,
    MemoryDocumentRepository,
)

ISSUER = "https://issuer.example"
SUBJECT = "passage-owner"
# Fictional, distinct words so every position in the document is unique.
SAMPLE = " ".join(f"lantern{index:04d}" for index in range(700))


@dataclass
class RecordingMetrics:
    spans: list[tuple[str, str, dict[str, object]]] = field(
        default_factory=lambda: list[tuple[str, str, dict[str, object]]]()
    )

    def record_span(
        self, component: str, operation: str, duration_ms: float, **attributes: object
    ) -> None:
        del duration_ms
        self.spans.append((component, operation, attributes))

    def observe(self, *_: object, **__: object) -> None:
        return None

    def increment(self, *_: object, **__: object) -> None:
        return None


async def _ready_service(
    text: str = SAMPLE,
) -> tuple[DocumentService, Document, RecordingMetrics]:
    metrics = RecordingMetrics()
    service = DocumentService(
        MemoryDocumentRepository(), MemoryDocumentObjectStore(), metrics=metrics
    )
    uploaded = await service.upload(
        ISSUER,
        SUBJECT,
        filename="lantern-notes.txt",
        media_type="text/plain",
        stream=text.encode(),
    )
    ready = await service.process(uploaded.id)
    assert ready.status is DocumentStatus.READY
    return service, ready, metrics


def test_shared_overlap_finds_the_real_overlap_and_ignores_coincidences() -> None:
    assert shared_overlap("alpha beta gamma delta", "gamma delta epsilon") == len("gamma delta")
    # A shared last letter is coincidence, not chunk overlap.
    assert shared_overlap("ends with s", "starts here") == 0
    assert shared_overlap("", "anything") == 0


@pytest.mark.asyncio
async def test_middle_passage_has_bounded_context_without_repeating_the_overlap() -> None:
    service, document, metrics = await _ready_service()
    chunks = chunk_text(SAMPLE)
    assert len(chunks) >= 4

    passage = await read_document_passage(service, ISSUER, SUBJECT, document.id, "section:2")

    assert passage.document_id == document.id
    assert passage.filename == "lantern-notes.txt"
    assert passage.locator == "section:2"
    assert passage.text == chunks[1].text
    assert 0 < len(passage.before) <= MAX_CONTEXT_CHARS
    assert 0 < len(passage.after) <= MAX_CONTEXT_CHARS
    # Contiguity proves the overlap was removed on both sides: the three parts
    # read as one unbroken slice of the normalized document text.
    assert passage.before + passage.text + passage.after in SAMPLE
    assert passage.before in chunks[0].text
    assert passage.after.strip() in chunks[2].text
    # The overlap the chunker shares between neighbours is not shown twice.
    overlap = shared_overlap(chunks[0].text, chunks[1].text)
    assert overlap >= 100
    assert not passage.before.endswith(chunks[1].text[:overlap])

    spans = [span for span in metrics.spans if span[1] == "document.passage"]
    assert len(spans) == 1
    component, _, attributes = spans[0]
    assert component == "aura.knowledge.document_retrieval"
    assert attributes["outcome"] == "ok"
    assert attributes["document_id"] == str(document.id)
    assert "lantern" not in repr(metrics.spans)
    assert "section:2" not in repr(metrics.spans)


@pytest.mark.asyncio
async def test_first_and_last_passages_have_empty_edges() -> None:
    service, document, _ = await _ready_service()
    chunks = chunk_text(SAMPLE)

    first = await read_document_passage(service, ISSUER, SUBJECT, document.id, "section:1")
    last = await read_document_passage(
        service, ISSUER, SUBJECT, document.id, f"section:{len(chunks)}"
    )

    assert first.before == ""
    assert first.text == chunks[0].text
    assert first.after
    assert last.after == ""
    assert last.text == chunks[-1].text
    assert last.before
    assert last.before + last.text in SAMPLE


@pytest.mark.asyncio
async def test_single_chunk_document_has_no_context() -> None:
    service, document, _ = await _ready_service("A short fictional memo about lanterns.")
    passage = await read_document_passage(service, ISSUER, SUBJECT, document.id, "section:1")
    assert (passage.before, passage.text, passage.after) == (
        "",
        "A short fictional memo about lanterns.",
        "",
    )


@pytest.mark.asyncio
async def test_legacy_chunks_without_overlap_keep_their_full_neighbours() -> None:
    repository = MemoryDocumentRepository()
    service = DocumentService(repository, MemoryDocumentObjectStore())
    now = datetime.now(UTC)
    document_id = uuid4()
    repository.documents[document_id] = Document(
        document_id,
        ISSUER,
        SUBJECT,
        "legacy.txt",
        "text/plain",
        30,
        "0" * 64,
        "documents/legacy",
        DocumentStatus.READY,
        2,
        now,
        now,
        extracted_text_length=30,
        chunk_count=3,
    )
    texts = ("First part ends", "second part", "third part")
    await repository.replace_chunks(
        document_id,
        [
            DocumentChunk(uuid4(), document_id, ordinal, text, f"section:{ordinal + 1}", "0" * 64)
            for ordinal, text in enumerate(texts)
        ],
    )

    passage = await read_document_passage(service, ISSUER, SUBJECT, document_id, "section:2")

    assert (passage.before, passage.text, passage.after) == texts


@pytest.mark.asyncio
async def test_passage_is_owner_scoped_ready_only_and_locator_exact() -> None:
    service, document, metrics = await _ready_service()

    with pytest.raises(DocumentNotFound):
        await read_document_passage(service, ISSUER, "someone-else", document.id, "section:1")
    with pytest.raises(DocumentNotFound):
        await read_document_passage(service, ISSUER, SUBJECT, uuid4(), "section:1")
    with pytest.raises(DocumentPassageNotFound):
        await read_document_passage(service, ISSUER, SUBJECT, document.id, "section:999")
    # Stored locators are section locators today; a page locator matches nothing.
    with pytest.raises(DocumentPassageNotFound):
        await read_document_passage(service, ISSUER, SUBJECT, document.id, "page:1")
    with pytest.raises(DocumentValidationError):
        await read_document_passage(service, ISSUER, SUBJECT, document.id, "section:0")

    pending = await service.upload(
        ISSUER,
        SUBJECT,
        filename="pending.txt",
        media_type="text/plain",
        stream=b"Fictional text still waiting to be processed.",
    )
    with pytest.raises(DocumentValidationError, match="ready"):
        await read_document_passage(service, ISSUER, SUBJECT, pending.id, "section:1")

    outcomes = [span[2]["outcome"] for span in metrics.spans if span[1] == "document.passage"]
    assert outcomes == ["not_found", "not_found", "not_found", "not_found", "invalid", "conflict"]


@pytest.mark.asyncio
async def test_cited_text_is_capped() -> None:
    repository = MemoryDocumentRepository()
    service = DocumentService(repository, MemoryDocumentObjectStore())
    now = datetime.now(UTC)
    document_id: UUID = uuid4()
    repository.documents[document_id] = Document(
        document_id,
        ISSUER,
        SUBJECT,
        "long.txt",
        "text/plain",
        9_000,
        "0" * 64,
        "documents/long",
        DocumentStatus.READY,
        2,
        now,
        now,
        extracted_text_length=9_000,
        chunk_count=1,
    )
    await repository.replace_chunks(
        document_id,
        [DocumentChunk(uuid4(), document_id, 0, "x" * 9_000, "section:1", "0" * 64)],
    )
    passage = await read_document_passage(service, ISSUER, SUBJECT, document_id, "section:1")
    assert len(passage.text) == 4_000
