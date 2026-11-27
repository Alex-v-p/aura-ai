"""Owner-private document collections: named groups of the owner's documents.

A collection only organises documents; it never owns them.  Deleting a
collection removes its memberships and leaves every document in place, and a
document that finishes deleting leaves every collection it was in.  Counts
exclude documents that are being deleted; ``ready_document_count`` counts the
members a chat turn can be grounded in.

Every read and write is scoped to the owner's issuer and subject, and another
owner's collection is indistinguishable from a missing one.  Telemetry is
metadata-only: operation, outcome, dependency and error class, never collection
names, filenames or document content.
"""

from __future__ import annotations

import asyncio
import re
import unicodedata
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from time import monotonic
from typing import Protocol
from uuid import UUID, uuid4

from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import (
    Document,
    DocumentError,
    DocumentNotFound,
    DocumentService,
    DocumentStatus,
    DocumentValidationError,
    MemoryDocumentRepository,
)
from aura_core.runtime.models.ports import ProviderTraceContext

MAX_COLLECTIONS_PER_OWNER = 100
MAX_COLLECTION_NAME_CHARS = 80
MAX_MEMBERSHIP_BATCH = 100
COLLECTION_COMPONENT = "aura.knowledge.document_retrieval"
COLLECTION_READ_OPERATION = "document.collection.read"
COLLECTION_WRITE_OPERATION = "document.collection.write"
_OWNER_RE = re.compile(r"^[^\x00\n\r]{1,1024}$")


class DocumentCollectionNotFound(DocumentError):
    """The collection does not exist for this owner (or belongs to another owner)."""


class DocumentCollectionNameConflict(DocumentError):
    """The owner already has a collection whose name matches ignoring case."""


class DocumentCollectionLimitReached(DocumentError):
    """The owner already has the maximum number of collections."""


@dataclass(frozen=True, slots=True)
class DocumentCollection:
    """One owner's collection with its member counts."""

    id: UUID
    principal_issuer: str
    principal_subject: str
    name: str
    document_count: int
    ready_document_count: int
    created_at: datetime
    updated_at: datetime


def normalize_collection_name(value: str) -> tuple[str, str]:
    """Return the trimmed display name and its casefolded uniqueness key."""

    name = value.strip()
    if not name:
        raise DocumentValidationError("collection name is required")
    if len(name) > MAX_COLLECTION_NAME_CHARS:
        raise DocumentValidationError("collection name is too long")
    if any(unicodedata.category(character) in {"Cc", "Cs"} for character in name):
        raise DocumentValidationError("collection name contains control characters")
    return name, name.casefold()


class DocumentCollectionRepository(Protocol):
    """Owner-scoped collection storage; every method filters by ``owner``."""

    async def list(self, owner: tuple[str, str]) -> list[DocumentCollection]: ...

    async def create(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        name: str,
        name_key: str,
        now: datetime,
        *,
        limit: int,
    ) -> DocumentCollection: ...

    async def rename(
        self, owner: tuple[str, str], collection_id: UUID, name: str, name_key: str, now: datetime
    ) -> DocumentCollection: ...

    async def delete(self, owner: tuple[str, str], collection_id: UUID) -> bool: ...

    async def add_members(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        document_ids: tuple[UUID, ...],
        now: datetime,
    ) -> DocumentCollection: ...

    async def remove_member(
        self, owner: tuple[str, str], collection_id: UUID, document_id: UUID, now: datetime
    ) -> DocumentCollection: ...

    async def list_documents(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        *,
        limit: int,
        offset: int = 0,
        status: str | None = None,
        media_type: str | None = None,
    ) -> list[Document]: ...


@dataclass(slots=True)
class _StoredCollection:
    id: UUID
    owner: tuple[str, str]
    name: str
    name_key: str
    created_at: datetime
    updated_at: datetime
    members: dict[UUID, datetime] = field(default_factory=dict[UUID, datetime])


class MemoryDocumentCollectionRepository:
    """Deterministic collection store over the in-memory document repository.

    Memberships of documents that no longer exist are pruned on every read, the
    in-memory equivalent of the SQL ``ON DELETE CASCADE``.
    """

    def __init__(self, documents: MemoryDocumentRepository) -> None:
        self.documents = documents
        self.collections: dict[UUID, _StoredCollection] = {}
        self._lock = asyncio.Lock()

    def _owned(self, owner: tuple[str, str], collection_id: UUID) -> _StoredCollection:
        stored = self.collections.get(collection_id)
        if stored is None or stored.owner != owner:
            raise DocumentCollectionNotFound("collection not found")
        return stored

    def _members(self, stored: _StoredCollection) -> list[Document]:
        present: list[Document] = []
        for document_id in tuple(stored.members):
            document = self.documents.documents.get(document_id)
            if document is None or document.owner != stored.owner:
                stored.members.pop(document_id, None)
                continue
            present.append(document)
        return present

    def _view(self, stored: _StoredCollection) -> DocumentCollection:
        members = self._members(stored)
        return DocumentCollection(
            stored.id,
            stored.owner[0],
            stored.owner[1],
            stored.name,
            sum(1 for item in members if item.status is not DocumentStatus.DELETING),
            sum(1 for item in members if item.status is DocumentStatus.READY),
            stored.created_at,
            stored.updated_at,
        )

    def _name_taken(self, owner: tuple[str, str], name_key: str, *, exclude: UUID | None) -> bool:
        return any(
            item.owner == owner and item.name_key == name_key and item.id != exclude
            for item in self.collections.values()
        )

    async def list(self, owner: tuple[str, str]) -> list[DocumentCollection]:
        async with self._lock:
            owned = [item for item in self.collections.values() if item.owner == owner]
            owned.sort(key=lambda item: (item.name_key, str(item.id)))
            return [self._view(item) for item in owned]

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
        async with self._lock:
            if self._name_taken(owner, name_key, exclude=None):
                raise DocumentCollectionNameConflict("collection name already used")
            if sum(1 for item in self.collections.values() if item.owner == owner) >= limit:
                raise DocumentCollectionLimitReached("collection limit reached")
            stored = _StoredCollection(collection_id, owner, name, name_key, now, now)
            self.collections[collection_id] = stored
            return self._view(stored)

    async def rename(
        self, owner: tuple[str, str], collection_id: UUID, name: str, name_key: str, now: datetime
    ) -> DocumentCollection:
        async with self._lock:
            stored = self._owned(owner, collection_id)
            if self._name_taken(owner, name_key, exclude=collection_id):
                raise DocumentCollectionNameConflict("collection name already used")
            if stored.name != name:
                stored.name, stored.name_key, stored.updated_at = name, name_key, now
            return self._view(stored)

    async def delete(self, owner: tuple[str, str], collection_id: UUID) -> bool:
        async with self._lock:
            stored = self.collections.get(collection_id)
            if stored is None or stored.owner != owner:
                return False
            del self.collections[collection_id]
            return True

    async def add_members(
        self,
        owner: tuple[str, str],
        collection_id: UUID,
        document_ids: tuple[UUID, ...],
        now: datetime,
    ) -> DocumentCollection:
        async with self._lock:
            stored = self._owned(owner, collection_id)
            for document_id in document_ids:
                document = self.documents.documents.get(document_id)
                if (
                    document is None
                    or document.owner != owner
                    or document.status is DocumentStatus.DELETING
                ):
                    raise DocumentNotFound("document not found")
            added = [item for item in document_ids if item not in stored.members]
            for document_id in added:
                stored.members[document_id] = now
            if added:
                stored.updated_at = now
            return self._view(stored)

    async def remove_member(
        self, owner: tuple[str, str], collection_id: UUID, document_id: UUID, now: datetime
    ) -> DocumentCollection:
        async with self._lock:
            stored = self._owned(owner, collection_id)
            if stored.members.pop(document_id, None) is not None:
                stored.updated_at = now
            return self._view(stored)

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
        async with self._lock:
            stored = self._owned(owner, collection_id)
            members = [
                item
                for item in self._members(stored)
                if (status is None or item.status.value == status)
                and (media_type is None or item.media_type == media_type)
            ]
        # Same order as ``MemoryDocumentRepository.list``.
        members.sort(key=lambda item: (item.created_at, item.id), reverse=True)
        return members[offset : offset + limit]


class DocumentCollectionService:
    """Owner-scoped collection commands and queries."""

    def __init__(
        self,
        repository: DocumentCollectionRepository,
        documents: DocumentService,
        *,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.repository = repository
        self.documents = documents
        self.clock = clock or (lambda: datetime.now(UTC))

    @staticmethod
    def _owner(issuer: str, subject: str) -> tuple[str, str]:
        if not _OWNER_RE.fullmatch(issuer) or not _OWNER_RE.fullmatch(subject):
            raise DocumentValidationError("invalid owner identity")
        return issuer, subject

    async def _observe[T](
        self,
        operation: str,
        context: ProviderTraceContext | None,
        action: Callable[[], Awaitable[T]],
    ) -> T:
        started = monotonic()
        lineage = context or ProviderTraceContext(trace_id=uuid4().hex, span_id=uuid4().hex[:16])

        def record(outcome: str, error_class: str | None = None) -> None:
            self.documents.record_metric(
                COLLECTION_COMPONENT,
                operation,
                started,
                outcome=outcome,
                dependency="postgresql",
                error_class=error_class,
                context=lineage,
            )

        try:
            result = await action()
        except DocumentValidationError:
            record("invalid", "validation")
            raise
        except DocumentCollectionNotFound, DocumentNotFound:
            record("not_found", "not_found")
            raise
        except DocumentCollectionNameConflict, DocumentCollectionLimitReached:
            record("conflict", "conflict")
            raise
        except DocumentRepositoryUnavailable:
            record("unavailable", "persistence")
            raise
        except Exception:
            record("error", "persistence")
            raise
        record("ok")
        return result

    async def list(
        self, issuer: str, subject: str, *, context: ProviderTraceContext | None = None
    ) -> list[DocumentCollection]:
        owner = self._owner(issuer, subject)
        return await self._observe(
            COLLECTION_READ_OPERATION, context, lambda: self.repository.list(owner)
        )

    async def create(
        self,
        issuer: str,
        subject: str,
        name: str,
        *,
        context: ProviderTraceContext | None = None,
    ) -> DocumentCollection:
        owner = self._owner(issuer, subject)

        async def action() -> DocumentCollection:
            display, key = normalize_collection_name(name)
            return await self.repository.create(
                owner, uuid4(), display, key, self.clock(), limit=MAX_COLLECTIONS_PER_OWNER
            )

        return await self._observe(COLLECTION_WRITE_OPERATION, context, action)

    async def rename(
        self,
        issuer: str,
        subject: str,
        collection_id: UUID,
        name: str,
        *,
        context: ProviderTraceContext | None = None,
    ) -> DocumentCollection:
        owner = self._owner(issuer, subject)

        async def action() -> DocumentCollection:
            display, key = normalize_collection_name(name)
            return await self.repository.rename(owner, collection_id, display, key, self.clock())

        return await self._observe(COLLECTION_WRITE_OPERATION, context, action)

    async def delete(
        self,
        issuer: str,
        subject: str,
        collection_id: UUID,
        *,
        context: ProviderTraceContext | None = None,
    ) -> None:
        owner = self._owner(issuer, subject)

        async def action() -> None:
            if not await self.repository.delete(owner, collection_id):
                raise DocumentCollectionNotFound("collection not found")

        await self._observe(COLLECTION_WRITE_OPERATION, context, action)

    async def add_documents(
        self,
        issuer: str,
        subject: str,
        collection_id: UUID,
        document_ids: Sequence[UUID],
        *,
        context: ProviderTraceContext | None = None,
    ) -> DocumentCollection:
        owner = self._owner(issuer, subject)

        async def action() -> DocumentCollection:
            ids = tuple(document_ids)
            if not 1 <= len(ids) <= MAX_MEMBERSHIP_BATCH:
                raise DocumentValidationError("between 1 and 100 documents are required")
            if len(set(ids)) != len(ids):
                raise DocumentValidationError("document ids must be unique")
            return await self.repository.add_members(owner, collection_id, ids, self.clock())

        return await self._observe(COLLECTION_WRITE_OPERATION, context, action)

    async def remove_document(
        self,
        issuer: str,
        subject: str,
        collection_id: UUID,
        document_id: UUID,
        *,
        context: ProviderTraceContext | None = None,
    ) -> DocumentCollection:
        owner = self._owner(issuer, subject)
        return await self._observe(
            COLLECTION_WRITE_OPERATION,
            context,
            lambda: self.repository.remove_member(owner, collection_id, document_id, self.clock()),
        )

    async def list_documents(
        self,
        issuer: str,
        subject: str,
        collection_id: UUID,
        *,
        limit: int = 100,
        offset: int = 0,
        status: str | None = None,
        media_type: str | None = None,
        context: ProviderTraceContext | None = None,
    ) -> list[Document]:
        """Return the owner's documents in one collection, filtered like the library list."""

        owner = self._owner(issuer, subject)
        return await self._observe(
            COLLECTION_READ_OPERATION,
            context,
            lambda: self.repository.list_documents(
                owner,
                collection_id,
                limit=limit,
                offset=offset,
                status=status,
                media_type=media_type,
            ),
        )


__all__ = [
    "COLLECTION_COMPONENT",
    "COLLECTION_READ_OPERATION",
    "COLLECTION_WRITE_OPERATION",
    "MAX_COLLECTIONS_PER_OWNER",
    "MAX_COLLECTION_NAME_CHARS",
    "MAX_MEMBERSHIP_BATCH",
    "DocumentCollection",
    "DocumentCollectionLimitReached",
    "DocumentCollectionNameConflict",
    "DocumentCollectionNotFound",
    "DocumentCollectionRepository",
    "DocumentCollectionService",
    "MemoryDocumentCollectionRepository",
    "normalize_collection_name",
]
