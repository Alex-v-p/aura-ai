"""SQL document collections: owner-scoped statements, atomic membership and live PostgreSQL."""

from __future__ import annotations

import os
from collections.abc import Iterator
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from aura_core.domains.knowledge.documents.collection_persistence import (
    DocumentCollectionMemberRow,
    DocumentCollectionRow,
)
from aura_core.domains.knowledge.documents.collection_repository import (
    SqlDocumentCollectionRepository,
)
from aura_core.domains.knowledge.documents.collection_service import (
    DocumentCollectionLimitReached,
    DocumentCollectionNameConflict,
    DocumentCollectionNotFound,
)
from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import DocumentNotFound
from sqlalchemy import Table, UniqueConstraint
from sqlalchemy.dialects import postgresql
from sqlalchemy.exc import DBAPIError

OWNER = ("https://issuer.example", "sql-collection-owner")
NOW = datetime(2026, 11, 27, 9, 0, tzinfo=UTC)


def _sql(statement: Any) -> str:
    return str(statement.compile(dialect=postgresql.dialect()))  # type: ignore[no-untyped-call]


class _Session:
    def __init__(self, sessions: _Sessions) -> None:
        self.sessions = sessions

    async def __aenter__(self) -> _Session:
        return self

    async def __aexit__(self, *_: object) -> None:
        return None

    def _next(self, statement: Any) -> Any:
        self.sessions.statements.append(statement)
        if self.sessions.fail:
            raise DBAPIError("statement", {}, Exception("connection lost"))
        return next(self.sessions.results)

    async def scalar(self, statement: Any) -> Any:
        return self._next(statement)

    async def scalars(self, statement: Any) -> Any:
        rows = self._next(statement)
        return SimpleNamespace(all=lambda: rows)  # pyright: ignore[reportUnknownLambdaType]

    async def execute(self, statement: Any) -> Any:
        value = self._next(statement)
        return SimpleNamespace(
            all=lambda: value,  # pyright: ignore[reportUnknownLambdaType]
            first=lambda: value[0] if value else None,  # pyright: ignore[reportUnknownLambdaType]
            rowcount=value if isinstance(value, int) else 0,
        )

    def add(self, item: object) -> None:
        self.sessions.added.append(item)

    async def commit(self) -> None:
        self.sessions.commits += 1


class _Sessions:
    def __init__(self, *results: Any, fail: bool = False) -> None:
        self.results: Iterator[Any] = iter(results)
        self.statements: list[Any] = []
        self.added: list[object] = []
        self.commits = 0
        self.fail = fail

    def __call__(self) -> _Session:
        return _Session(self)


def _repository(sessions: _Sessions) -> SqlDocumentCollectionRepository:
    return SqlDocumentCollectionRepository(sessions)  # type: ignore[arg-type]


@pytest.mark.asyncio
async def test_sql_list_counts_members_in_one_owner_scoped_grouped_query() -> None:
    sessions = _Sessions([])
    assert await _repository(sessions).list(OWNER) == []
    [statement] = sessions.statements
    sql = _sql(statement)
    assert "document_collections.principal_issuer = " in sql
    assert "document_collections.principal_subject = " in sql
    assert "LEFT OUTER JOIN document_collection_members" in sql
    # The document join repeats the owner filter so a membership never widens a read.
    assert "documents.principal_issuer = " in sql
    assert "count(documents.id) FILTER (WHERE documents.status != " in sql
    assert "count(documents.id) FILTER (WHERE documents.status = " in sql
    assert "GROUP BY document_collections.id" in sql
    assert 'ORDER BY document_collections.name_key COLLATE "C", document_collections.id' in sql
    params = statement.compile(dialect=postgresql.dialect()).params
    assert {"deleting", "ready", OWNER[0], OWNER[1]} <= set(params.values())


@pytest.mark.asyncio
async def test_sql_collection_documents_filter_through_the_membership_table() -> None:
    collection_id = uuid4()
    sessions = _Sessions(collection_id, [])
    documents = await _repository(sessions).list_documents(
        OWNER, collection_id, limit=31, offset=30, status="ready", media_type="text/plain"
    )
    assert documents == []
    exists, page = sessions.statements
    assert "document_collections.principal_subject = " in _sql(exists)
    sql = _sql(page)
    assert "JOIN document_collection_members ON document_collection_members.document_id" in sql
    assert "document_collection_members.collection_id = " in sql
    assert "documents.principal_issuer = " in sql
    assert "documents.status = " in sql
    assert "documents.media_type = " in sql
    assert "ORDER BY documents.updated_at DESC, documents.id DESC" in sql
    assert page._limit_clause.value == 31
    assert page._offset_clause.value == 30

    missing = _Sessions(None)
    with pytest.raises(DocumentCollectionNotFound):
        await _repository(missing).list_documents(OWNER, uuid4(), limit=10)
    assert len(missing.statements) == 1


@pytest.mark.asyncio
async def test_sql_member_add_checks_every_document_before_inserting_any() -> None:
    collection_id, known, foreign = uuid4(), uuid4(), uuid4()
    sessions = _Sessions(collection_id, [known])
    with pytest.raises(DocumentNotFound):
        await _repository(sessions).add_members(OWNER, collection_id, (known, foreign), NOW)
    lock, check = sessions.statements
    assert "FOR UPDATE" in _sql(lock)
    check_sql = _sql(check)
    assert "documents.id IN" in check_sql
    assert "documents.principal_subject = " in check_sql
    assert "documents.status != " in check_sql
    assert "FOR SHARE" in check_sql
    assert sessions.commits == 0

    unknown = _Sessions(None)
    with pytest.raises(DocumentCollectionNotFound):
        await _repository(unknown).add_members(OWNER, uuid4(), (known,), NOW)
    assert len(unknown.statements) == 1 and unknown.commits == 0


@pytest.mark.asyncio
async def test_sql_member_add_inserts_idempotently_and_returns_counts() -> None:
    collection_id, first, second = uuid4(), uuid4(), uuid4()
    row = DocumentCollectionRow(
        id=collection_id,
        principal_issuer=OWNER[0],
        principal_subject=OWNER[1],
        name="Reading",
        name_key="reading",
        created_at=NOW,
        updated_at=NOW,
    )
    summary = SimpleNamespace(document_count=2, ready_document_count=1)
    summary_row = (row,)
    sessions = _Sessions(collection_id, [first, second], 1, None, [_Row(summary_row, summary)])
    result = await _repository(sessions).add_members(OWNER, collection_id, (first, second), NOW)
    assert (result.name, result.document_count, result.ready_document_count) == ("Reading", 2, 1)
    insert = _sql(sessions.statements[2])
    assert "INSERT INTO document_collection_members" in insert
    assert "ON CONFLICT (collection_id, document_id) DO NOTHING" in insert
    assert "UPDATE document_collections SET updated_at" in _sql(sessions.statements[3])
    assert sessions.commits == 1


class _Row(tuple[Any, ...]):
    def __new__(cls, values: tuple[Any, ...], counts: SimpleNamespace) -> _Row:
        item = super().__new__(cls, values)
        item.document_count = counts.document_count  # type: ignore[attr-defined]
        item.ready_document_count = counts.ready_document_count  # type: ignore[attr-defined]
        return item


@pytest.mark.asyncio
async def test_sql_create_serialises_per_owner_and_rejects_duplicates_and_the_limit() -> None:
    taken = _Sessions(None, uuid4())
    with pytest.raises(DocumentCollectionNameConflict):
        await _repository(taken).create(OWNER, uuid4(), "Trip", "trip", NOW, limit=100)
    assert "pg_advisory_xact_lock(hashtextextended(" in _sql(taken.statements[0])
    assert "document_collections.name_key = " in _sql(taken.statements[1])
    assert taken.added == [] and taken.commits == 0

    full = _Sessions(None, None, 100)
    with pytest.raises(DocumentCollectionLimitReached):
        await _repository(full).create(OWNER, uuid4(), "Trip", "trip", NOW, limit=100)
    assert "count(*)" in _sql(full.statements[2])
    assert full.added == [] and full.commits == 0

    fresh = _Sessions(None, None, 99)
    collection_id = uuid4()
    created = await _repository(fresh).create(OWNER, collection_id, "Trip", "trip", NOW, limit=100)
    assert (created.id, created.name, created.document_count) == (collection_id, "Trip", 0)
    [row] = fresh.added
    assert isinstance(row, DocumentCollectionRow)
    assert (row.principal_issuer, row.principal_subject, row.name_key) == (*OWNER, "trip")
    assert fresh.commits == 1


@pytest.mark.asyncio
async def test_sql_database_failures_are_content_free_unavailability() -> None:
    repository = _repository(_Sessions(fail=True))
    with pytest.raises(DocumentRepositoryUnavailable, match="document repository unavailable"):
        await repository.list(OWNER)
    with pytest.raises(DocumentRepositoryUnavailable):
        await repository.delete(OWNER, uuid4())
    with pytest.raises(DocumentRepositoryUnavailable):
        await repository.list_documents(OWNER, uuid4(), limit=1)


def test_collection_tables_cascade_from_both_sides() -> None:
    members = cast(Table, DocumentCollectionMemberRow.__table__)
    foreign_keys = {key.target_fullname: key.ondelete for key in members.foreign_keys}
    assert foreign_keys == {"document_collections.id": "CASCADE", "documents.id": "CASCADE"}
    assert {column.name for column in members.primary_key.columns} == {
        "collection_id",
        "document_id",
    }
    collections = cast(Table, DocumentCollectionRow.__table__)
    assert collections.c.name.type.length == 80  # type: ignore[attr-defined]
    unique = {
        tuple(column.name for column in constraint.columns)
        for constraint in collections.constraints
        if isinstance(constraint, UniqueConstraint)
        and constraint.name == "uq_document_collections_owner_name"
    }
    assert unique == {("principal_issuer", "principal_subject", "name_key")}


@pytest.mark.asyncio
async def test_live_postgresql_collection_lifecycle_is_owner_scoped_and_cascades() -> None:
    database_url = os.environ.get("AURA_DOCUMENT_COLLECTIONS_DATABASE_URL")
    if not database_url:
        pytest.skip(
            "AURA_DOCUMENT_COLLECTIONS_DATABASE_URL is required for PostgreSQL collection coverage"
        )
    from alembic import command
    from aura_core.domains.knowledge.documents.persistence import DocumentRow
    from aura_core.entrypoints.cli import alembic_config
    from aura_core.platform.auth import Settings
    from sqlalchemy import delete, text
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    command.upgrade(alembic_config(Settings(database_url=database_url)), "head")
    engine = create_async_engine(database_url, pool_pre_ping=True)
    sessions = async_sessionmaker(engine, expire_on_commit=False)
    repository = SqlDocumentCollectionRepository(sessions)
    suffix = uuid4().hex
    owner = (OWNER[0], f"live-owner-{suffix}")
    other = (OWNER[0], f"live-other-{suffix}")

    async def document(who: tuple[str, str], status: str) -> UUID:
        document_id = uuid4()
        async with sessions() as session:
            session.add(
                DocumentRow(
                    id=document_id,
                    principal_issuer=who[0],
                    principal_subject=who[1],
                    filename="fictional.txt",
                    media_type="text/plain",
                    byte_count=4,
                    digest=uuid4().hex + uuid4().hex,
                    status=status,
                )
            )
            await session.commit()
        return document_id

    try:
        ready, queued, deleting = (
            await document(owner, "ready"),
            await document(owner, "queued"),
            await document(owner, "deleting"),
        )
        foreign = await document(other, "ready")
        trip = await repository.create(owner, uuid4(), "Trip", "trip", NOW, limit=100)
        with pytest.raises(DocumentCollectionNameConflict):
            await repository.create(owner, uuid4(), "TRIP", "trip", NOW, limit=100)
        theirs = await repository.create(other, uuid4(), "Trip", "trip", NOW, limit=100)
        await repository.create(owner, uuid4(), "alpha", "alpha", NOW, limit=100)
        assert [item.name for item in await repository.list(owner)] == ["alpha", "Trip"]
        with pytest.raises(DocumentCollectionLimitReached):
            await repository.create(owner, uuid4(), "Third", "third", NOW, limit=2)

        for batch in ((ready, uuid4()), (ready, foreign), (ready, deleting)):
            with pytest.raises(DocumentNotFound):
                await repository.add_members(owner, trip.id, batch, NOW)
        with pytest.raises(DocumentCollectionNotFound):
            await repository.add_members(owner, theirs.id, (ready,), NOW)
        added = await repository.add_members(owner, trip.id, (ready, queued), NOW)
        assert (added.document_count, added.ready_document_count) == (2, 1)
        replay = await repository.add_members(owner, trip.id, (ready,), NOW)
        assert (replay.document_count, replay.ready_document_count) == (2, 1)
        listed = await repository.list_documents(owner, trip.id, limit=10, status="ready")
        assert [item.id for item in listed] == [ready]
        with pytest.raises(DocumentCollectionNotFound):
            await repository.list_documents(other, trip.id, limit=10)

        async with sessions() as session:
            await session.execute(
                text("UPDATE documents SET status = 'deleting' WHERE id = :id"), {"id": queued}
            )
            await session.commit()
        counted = [item for item in await repository.list(owner) if item.id == trip.id][0]
        assert (counted.document_count, counted.ready_document_count) == (1, 1)
        async with sessions() as session:
            await session.execute(delete(DocumentRow).where(DocumentRow.id == queued))
            await session.commit()
        assert {item.id for item in await repository.list_documents(owner, trip.id, limit=10)} == {
            ready
        }
        removed = await repository.remove_member(owner, trip.id, ready, NOW)
        assert removed.document_count == 0
        assert (await repository.remove_member(owner, trip.id, ready, NOW)).document_count == 0

        await repository.add_members(owner, trip.id, (ready,), NOW)
        renamed = await repository.rename(owner, trip.id, "Trips", "trips", NOW)
        assert renamed.name == "Trips" and renamed.document_count == 1
        with pytest.raises(DocumentCollectionNotFound):
            await repository.rename(other, trip.id, "Mine", "mine", NOW)
        assert await repository.delete(other, trip.id) is False
        assert await repository.delete(owner, trip.id) is True
        async with sessions() as session:
            still = await session.scalar(
                text("SELECT count(*) FROM documents WHERE id = :id"), {"id": ready}
            )
            members = await session.scalar(
                text("SELECT count(*) FROM document_collection_members WHERE collection_id = :id"),
                {"id": trip.id},
            )
        assert (still, members) == (1, 0)
    finally:
        async with sessions() as session:
            for who in (owner, other):
                await session.execute(
                    text("DELETE FROM document_collections WHERE principal_subject = :s"),
                    {"s": who[1]},
                )
                await session.execute(
                    text("DELETE FROM documents WHERE principal_subject = :s"), {"s": who[1]}
                )
            await session.commit()
        await engine.dispose()
