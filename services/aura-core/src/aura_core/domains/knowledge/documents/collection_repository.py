"""Owner-scoped SQL storage for document collections.

Every statement filters collections by the owner's issuer and subject, and the
member join repeats the owner filter on ``documents`` so a membership row can
never widen what is read.  Counts are computed in one grouped query: members
not in ``deleting`` and members in ``ready``.  Creation serialises per owner
with a transaction-scoped advisory lock so the per-owner limit holds under
concurrent requests; the unique ``name_key`` constraint backs the name check.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import datetime
from typing import Any, cast
from uuid import UUID

from sqlalchemy import Select, and_, delete, func, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import DBAPIError, IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.sql.elements import ColumnElement

from aura_core.domains.knowledge.documents.collection_persistence import (
    DocumentCollectionMemberRow,
    DocumentCollectionRow,
)
from aura_core.domains.knowledge.documents.collection_service import (
    DocumentCollection,
    DocumentCollectionLimitReached,
    DocumentCollectionNameConflict,
    DocumentCollectionNotFound,
)
from aura_core.domains.knowledge.documents.persistence import DocumentRow
from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import (
    Document,
    DocumentNotFound,
    DocumentStatus,
)
from aura_core.domains.knowledge.documents.repository import SqlDocumentRepository

_UNAVAILABLE = "document repository unavailable"


def _owned(owner: tuple[str, str]) -> tuple[ColumnElement[bool], ...]:
    return (
        DocumentCollectionRow.principal_issuer == owner[0],
        DocumentCollectionRow.principal_subject == owner[1],
    )


def _owned_documents(owner: tuple[str, str]) -> tuple[ColumnElement[bool], ...]:
    return (
        DocumentRow.principal_issuer == owner[0],
        DocumentRow.principal_subject == owner[1],
    )


def _summaries(owner: tuple[str, str]) -> Select[DocumentCollectionRow, int, int]:
    """Collections with member counts; the document join repeats the owner filter."""

    return (
        select(
            DocumentCollectionRow,
            func.count(DocumentRow.id)
            .filter(DocumentRow.status != DocumentStatus.DELETING.value)
            .label("document_count"),
            func.count(DocumentRow.id)
            .filter(DocumentRow.status == DocumentStatus.READY.value)
            .label("ready_document_count"),
        )
        .outerjoin(
            DocumentCollectionMemberRow,
            DocumentCollectionMemberRow.collection_id == DocumentCollectionRow.id,
        )
        .outerjoin(
            DocumentRow,
            and_(
                DocumentRow.id == DocumentCollectionMemberRow.document_id, *_owned_documents(owner)
            ),
        )
        .where(*_owned(owner))
        .group_by(DocumentCollectionRow.id)
    )


def _collection(row: Any) -> DocumentCollection:
    item = cast(DocumentCollectionRow, row[0])
    return DocumentCollection(
        item.id,
        item.principal_issuer,
        item.principal_subject,
        item.name,
        int(row.document_count or 0),
        int(row.ready_document_count or 0),
        item.created_at,
        item.updated_at,
    )


class SqlDocumentCollectionRepository:
    def __init__(self, sessions: async_sessionmaker[AsyncSession]) -> None:
        self.sessions = sessions

    @staticmethod
    async def _summary(
        session: AsyncSession, owner: tuple[str, str], collection_id: UUID
    ) -> DocumentCollection:
        row = (
            await session.execute(
                _summaries(owner).where(DocumentCollectionRow.id == collection_id)
            )
        ).first()
        if row is None:
            raise DocumentCollectionNotFound("collection not found")
        return _collection(row)

    @staticmethod
    async def _lock_collection(
        session: AsyncSession, owner: tuple[str, str], collection_id: UUID
    ) -> None:
        found = await session.scalar(
            select(DocumentCollectionRow.id)
            .where(*_owned(owner), DocumentCollectionRow.id == collection_id)
            .with_for_update()
        )
        if found is None:
            raise DocumentCollectionNotFound("collection not found")

    @staticmethod
    async def _touch(session: AsyncSession, collection_id: UUID, now: datetime) -> None:
        await session.execute(
            update(DocumentCollectionRow)
            .where(DocumentCollectionRow.id == collection_id)
            .values(updated_at=now)
        )

    async def list(self, owner: tuple[str, str]) -> list[DocumentCollection]:
        statement = _summaries(owner).order_by(
            DocumentCollectionRow.name_key.collate("C"), DocumentCollectionRow.id
        )
        try:
            async with self.sessions() as session:
                rows = (await session.execute(statement)).all()
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return [_collection(row) for row in rows]

    async def create(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        name: str,
        name_key: str,
        now: datetime,
        *,
        limit: int,
    ) -> DocumentCollection:
        try:
            async with self.sessions() as session:
                # Serialise creations per owner so the count check below cannot race.
                await session.execute(
                    select(func.pg_advisory_xact_lock(func.hashtextextended(_lock_key(owner), 0)))
                )
                taken = await session.scalar(
                    select(DocumentCollectionRow.id)
                    .where(*_owned(owner), DocumentCollectionRow.name_key == name_key)
                    .limit(1)
                )
                if taken is not None:
                    raise DocumentCollectionNameConflict("collection name already used")
                count = await session.scalar(
                    select(func.count()).select_from(DocumentCollectionRow).where(*_owned(owner))
                )
                if int(count or 0) >= limit:
                    raise DocumentCollectionLimitReached("collection limit reached")
                session.add(
                    DocumentCollectionRow(
                        id=collection_id,
                        principal_issuer=owner[0],
                        principal_subject=owner[1],
                        name=name,
                        name_key=name_key,
                        created_at=now,
                        updated_at=now,
                    )
                )
                await session.commit()
        except IntegrityError as exc:
            raise DocumentCollectionNameConflict("collection name already used") from exc
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return DocumentCollection(collection_id, owner[0], owner[1], name, 0, 0, now, now)

    async def rename(
        self, owner: tuple[str, str], collection_id: UUID, name: str, name_key: str, now: datetime
    ) -> DocumentCollection:
        try:
            async with self.sessions() as session:
                await self._lock_collection(session, owner, collection_id)
                taken = await session.scalar(
                    select(DocumentCollectionRow.id)
                    .where(
                        *_owned(owner),
                        DocumentCollectionRow.name_key == name_key,
                        DocumentCollectionRow.id != collection_id,
                    )
                    .limit(1)
                )
                if taken is not None:
                    raise DocumentCollectionNameConflict("collection name already used")
                await session.execute(
                    update(DocumentCollectionRow)
                    .where(
                        *_owned(owner),
                        DocumentCollectionRow.id == collection_id,
                        DocumentCollectionRow.name != name,
                    )
                    .values(name=name, name_key=name_key, updated_at=now)
                )
                summary = await self._summary(session, owner, collection_id)
                await session.commit()
        except IntegrityError as exc:
            raise DocumentCollectionNameConflict("collection name already used") from exc
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return summary

    async def delete(self, owner: tuple[str, str], collection_id: UUID) -> bool:
        try:
            async with self.sessions() as session:
                result = await session.execute(
                    delete(DocumentCollectionRow).where(
                        *_owned(owner), DocumentCollectionRow.id == collection_id
                    )
                )
                await session.commit()
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return cast(Any, result).rowcount == 1

    async def add_members(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        document_ids: tuple[UUID, ...],
        now: datetime,
    ) -> DocumentCollection:
        try:
            async with self.sessions() as session:
                await self._lock_collection(session, owner, collection_id)
                # FOR SHARE keeps the checked documents from settling a deletion mid-insert.
                found: Sequence[UUID] = (
                    await session.scalars(
                        select(DocumentRow.id)
                        .where(
                            DocumentRow.id.in_(document_ids),
                            *_owned_documents(owner),
                            DocumentRow.status != DocumentStatus.DELETING.value,
                        )
                        .with_for_update(read=True)
                    )
                ).all()
                if len(set(found)) != len(document_ids):
                    raise DocumentNotFound("document not found")
                inserted = await session.execute(
                    pg_insert(DocumentCollectionMemberRow)
                    .values(
                        [
                            {"collection_id": collection_id, "document_id": item, "added_at": now}
                            for item in document_ids
                        ]
                    )
                    .on_conflict_do_nothing(index_elements=["collection_id", "document_id"])
                )
                if cast(Any, inserted).rowcount:
                    await self._touch(session, collection_id, now)
                summary = await self._summary(session, owner, collection_id)
                await session.commit()
        except IntegrityError as exc:
            raise DocumentNotFound("document not found") from exc
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return summary

    async def remove_member(
        self, owner: tuple[str, str], collection_id: UUID, document_id: UUID, now: datetime
    ) -> DocumentCollection:
        try:
            async with self.sessions() as session:
                await self._lock_collection(session, owner, collection_id)
                removed = await session.execute(
                    delete(DocumentCollectionMemberRow).where(
                        DocumentCollectionMemberRow.collection_id == collection_id,
                        DocumentCollectionMemberRow.document_id == document_id,
                    )
                )
                if cast(Any, removed).rowcount:
                    await self._touch(session, collection_id, now)
                summary = await self._summary(session, owner, collection_id)
                await session.commit()
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return summary

    async def list_documents(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        *,
        limit: int,
        offset: int = 0,
        status: str | None = None,
        media_type: str | None = None,
    ) -> list[Document]:
        filters = list(_owned_documents(owner))
        if status is not None:
            filters.append(DocumentRow.status == status)
        if media_type is not None:
            filters.append(DocumentRow.media_type == media_type)
        statement = (
            select(DocumentRow)
            .join(
                DocumentCollectionMemberRow,
                and_(
                    DocumentCollectionMemberRow.document_id == DocumentRow.id,
                    DocumentCollectionMemberRow.collection_id == collection_id,
                ),
            )
            .where(*filters)
            # Same order as ``SqlDocumentRepository.list`` so pages line up with the library.
            .order_by(DocumentRow.updated_at.desc(), DocumentRow.id.desc())
            .offset(offset)
            .limit(limit)
        )
        try:
            async with self.sessions() as session:
                found = await session.scalar(
                    select(DocumentCollectionRow.id).where(
                        *_owned(owner), DocumentCollectionRow.id == collection_id
                    )
                )
                if found is None:
                    raise DocumentCollectionNotFound("collection not found")
                rows = (await session.scalars(statement)).all()
        except (DBAPIError, TimeoutError) as exc:
            raise DocumentRepositoryUnavailable(_UNAVAILABLE) from exc
        return [SqlDocumentRepository.document_from_row(row) for row in rows]


def _lock_key(owner: tuple[str, str]) -> str:
    return f"document_collections\x1f{owner[0]}\x1f{owner[1]}"


__all__ = ["SqlDocumentCollectionRepository"]
