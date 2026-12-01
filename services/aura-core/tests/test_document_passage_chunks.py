"""The passage read touches only the cited chunk and its two ordinal neighbours."""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from aura_core.domains.knowledge.documents.passage_chunks import passage_chunks
from aura_core.domains.knowledge.documents.passages import read_document_passage
from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import (
    Document,
    DocumentChunk,
    DocumentService,
    DocumentStatus,
    MemoryDocumentObjectStore,
    MemoryDocumentRepository,
)
from aura_core.domains.knowledge.documents.repository import SqlDocumentRepository
from sqlalchemy.exc import DBAPIError

OWNER = ("https://issuer.example", "passage-window-owner")


def _document(document_id: UUID, *, chunk_count: int) -> Document:
    now = datetime.now(UTC)
    return Document(
        document_id,
        OWNER[0],
        OWNER[1],
        "window.txt",
        "text/plain",
        1_000,
        "0" * 64,
        "documents/window",
        DocumentStatus.READY,
        2,
        now,
        now,
        extracted_text_length=1_000,
        chunk_count=chunk_count,
    )


class _Session:
    def __init__(self, log: list[Any], cited: int | None, rows: list[SimpleNamespace]) -> None:
        self.log = log
        self.cited = cited
        self.rows = rows

    async def __aenter__(self) -> _Session:
        return self

    async def __aexit__(self, *_: object) -> None:
        return None

    async def scalar(self, statement: Any) -> int | None:
        self.log.append(statement)
        return self.cited

    async def execute(self, statement: Any) -> SimpleNamespace:
        self.log.append(statement)
        return SimpleNamespace(all=lambda: self.rows)  # pyright: ignore[reportUnknownLambdaType]


class _Sessions:
    def __init__(self, cited: int | None, rows: list[SimpleNamespace]) -> None:
        self.statements: list[Any] = []
        self.cited = cited
        self.rows = rows

    def __call__(self) -> _Session:
        return _Session(self.statements, self.cited, self.rows)


def _row(document_id: UUID, ordinal: int, text: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(),
        document_id=document_id,
        ordinal=ordinal,
        text=text,
        locator=f"section:{ordinal + 1}",
        digest="0" * 64,
    )


def _sql_repository(sessions: _Sessions) -> SqlDocumentRepository:
    repository = SqlDocumentRepository(sessions)  # type: ignore[arg-type]

    async def whole_document(owner: tuple[str, str], document_id: UUID) -> list[DocumentChunk]:
        del owner, document_id
        raise AssertionError("a passage read must not load every chunk")

    repository.preview_chunks = whole_document  # type: ignore[method-assign]
    return repository


@pytest.mark.asyncio
async def test_sql_passage_reads_three_owner_scoped_ready_chunks_without_embeddings() -> None:
    document_id = uuid4()
    rows = [
        _row(document_id, 3, "Before text shared tail"),
        _row(document_id, 4, "shared tail cited text"),
        _row(document_id, 5, "After text"),
    ]
    sessions = _Sessions(4, rows)
    repository = _sql_repository(sessions)

    async def get(owner: tuple[str, str], requested: UUID) -> Document | None:
        assert owner == OWNER
        return _document(requested, chunk_count=10_000)

    repository.get = get  # type: ignore[method-assign]
    service = DocumentService(repository, MemoryDocumentObjectStore())

    passage = await read_document_passage(service, *OWNER, document_id, "section:5")

    assert (passage.before, passage.text, passage.after) == (
        "Before text ",
        "shared tail cited text",
        "After text",
    )
    cited, window = sessions.statements
    assert cited._limit_clause.value == 1
    cited_sql = str(cited)
    window_sql = str(window)
    for sql in (cited_sql, window_sql):
        assert "principal_issuer" in sql
        assert "principal_subject" in sql
        assert "documents.status" in sql
    assert "document_chunks.locator =" in cited_sql
    assert "document_chunks.ordinal IN" in window_sql
    assert window._limit_clause.value == 3
    assert "embedding" not in window_sql
    params = window.compile().params
    assert [value for key, value in params.items() if key.startswith("ordinal")] == [[3, 4, 5]]
    strings = {value for value in params.values() if isinstance(value, str)}
    assert strings >= {OWNER[0], OWNER[1], DocumentStatus.READY.value}


@pytest.mark.asyncio
async def test_sql_passage_stops_after_one_query_when_the_locator_is_unknown() -> None:
    sessions = _Sessions(None, [])
    chunks = await passage_chunks(_sql_repository(sessions), OWNER, uuid4(), "section:9")
    assert chunks == []
    assert len(sessions.statements) == 1


@pytest.mark.asyncio
async def test_sql_passage_database_errors_are_repository_unavailable() -> None:
    class FailingSession(_Session):
        async def scalar(self, statement: Any) -> int | None:
            del statement
            raise DBAPIError("select", {}, Exception("private database detail"))

    sessions = _Sessions(None, [])
    repository = _sql_repository(sessions)
    repository.sessions = lambda: FailingSession([], None, [])  # type: ignore[assignment]
    with pytest.raises(DocumentRepositoryUnavailable):
        await passage_chunks(repository, OWNER, uuid4(), "section:1")


@pytest.mark.asyncio
async def test_memory_fallback_returns_only_the_window() -> None:
    repository = MemoryDocumentRepository()
    document_id = uuid4()
    repository.documents[document_id] = _document(document_id, chunk_count=6)
    await repository.replace_chunks(
        document_id,
        [
            DocumentChunk(
                uuid4(), document_id, ordinal, f"part {ordinal}", f"section:{ordinal + 1}", "0" * 64
            )
            for ordinal in range(6)
        ],
    )

    middle = await passage_chunks(repository, OWNER, document_id, "section:3")
    first = await passage_chunks(repository, OWNER, document_id, "section:1")
    last = await passage_chunks(repository, OWNER, document_id, "section:6")
    foreign = await passage_chunks(repository, (OWNER[0], "someone-else"), document_id, "section:3")

    assert [chunk.ordinal for chunk in middle] == [1, 2, 3]
    assert [chunk.ordinal for chunk in first] == [0, 1]
    assert [chunk.ordinal for chunk in last] == [4, 5]
    assert foreign == []
