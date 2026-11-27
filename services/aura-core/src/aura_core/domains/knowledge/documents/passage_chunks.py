"""Bounded, owner-scoped read of a cited chunk and its two ordinal neighbours.

A passage needs three chunks, not the whole document (up to ``MAX_CHUNKS``), so
the SQL repository gets a dedicated two-step query: find the cited chunk by its
stored locator, then read ordinals ``n-1..n+1``.  Both steps join the owning
document on issuer, subject and READY status.  Only the columns a passage needs
are selected (no embeddings).  The lookup lives here because ``repository.py``
and ``public.py`` are at their size ceilings; other repositories (the in-memory
one) fall back to the existing owner-scoped ``preview_chunks`` read.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.exc import DBAPIError

from aura_core.domains.knowledge.documents.persistence import DocumentChunkRow, DocumentRow
from aura_core.domains.knowledge.documents.ports import (
    DocumentRepository,
    DocumentRepositoryUnavailable,
)
from aura_core.domains.knowledge.documents.public import DocumentChunk, DocumentStatus
from aura_core.domains.knowledge.documents.repository import SqlDocumentRepository


async def passage_chunks(
    repository: DocumentRepository, owner: tuple[str, str], document_id: UUID, locator: str
) -> list[DocumentChunk]:
    """Return the cited chunk and its neighbours in ordinal order, or [] when absent.

    Callers have already checked that the owner's document exists and is READY;
    the owner and status filters are repeated here so a concurrent transition
    can never widen what is read.
    """

    if isinstance(repository, SqlDocumentRepository):
        return await _sql_passage_chunks(repository, owner, document_id, locator)
    chunks = sorted(
        await repository.preview_chunks(owner, document_id),
        key=lambda item: (item.ordinal, item.id),
    )
    index = next((i for i, chunk in enumerate(chunks) if chunk.locator == locator), None)
    return [] if index is None else chunks[max(0, index - 1) : index + 2]


async def _sql_passage_chunks(
    repository: SqlDocumentRepository, owner: tuple[str, str], document_id: UUID, locator: str
) -> list[DocumentChunk]:
    owned_ready = (
        DocumentChunkRow.document_id == document_id,
        DocumentRow.principal_issuer == owner[0],
        DocumentRow.principal_subject == owner[1],
        DocumentRow.status == DocumentStatus.READY.value,
    )
    cited = (
        select(DocumentChunkRow.ordinal)
        .join(DocumentRow, DocumentRow.id == DocumentChunkRow.document_id)
        .where(*owned_ready, DocumentChunkRow.locator == locator)
        .order_by(DocumentChunkRow.ordinal)
        .limit(1)
    )
    try:
        async with repository.sessions() as session:
            ordinal = await session.scalar(cited)
            if ordinal is None:
                return []
            window = (
                select(
                    DocumentChunkRow.id,
                    DocumentChunkRow.document_id,
                    DocumentChunkRow.ordinal,
                    DocumentChunkRow.text,
                    DocumentChunkRow.locator,
                    DocumentChunkRow.digest,
                )
                .join(DocumentRow, DocumentRow.id == DocumentChunkRow.document_id)
                .where(
                    *owned_ready,
                    DocumentChunkRow.ordinal.in_((ordinal - 1, ordinal, ordinal + 1)),
                )
                .order_by(DocumentChunkRow.ordinal, DocumentChunkRow.id)
                .limit(3)
            )
            rows = (await session.execute(window)).all()
    except (DBAPIError, TimeoutError) as exc:
        raise DocumentRepositoryUnavailable("document repository unavailable") from exc
    return [
        DocumentChunk(row.id, row.document_id, row.ordinal, row.text, row.locator, row.digest)
        for row in rows
    ]


__all__ = ["passage_chunks"]
