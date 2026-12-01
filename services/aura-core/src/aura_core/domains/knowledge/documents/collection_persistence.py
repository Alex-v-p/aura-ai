"""SQLAlchemy mappings for owner-private document collections.

A collection is a named, owner-scoped group of the owner's documents.  The
membership rows reference both sides with ``ON DELETE CASCADE``: deleting a
collection removes only its memberships, and the hard delete that settles a
document deletion removes that document from every collection.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from aura_core.platform.database.base import Base

# ``str.casefold`` can expand a character into up to three ("ß" -> "ss"), so the
# comparison key is wider than the 80-character display name it is derived from.
COLLECTION_NAME_LENGTH = 80
COLLECTION_NAME_KEY_LENGTH = 320


class DocumentCollectionRow(Base):
    __tablename__ = "document_collections"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    principal_issuer: Mapped[str] = mapped_column(String(1024), nullable=False)
    principal_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    name: Mapped[str] = mapped_column(String(COLLECTION_NAME_LENGTH), nullable=False)
    name_key: Mapped[str] = mapped_column(String(COLLECTION_NAME_KEY_LENGTH), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    __table_args__ = (
        UniqueConstraint(
            "principal_issuer",
            "principal_subject",
            "name_key",
            name="uq_document_collections_owner_name",
        ),
        Index("ix_document_collections_owner", "principal_issuer", "principal_subject"),
    )


class DocumentCollectionMemberRow(Base):
    __tablename__ = "document_collection_members"
    collection_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("document_collections.id", ondelete="CASCADE"),
        primary_key=True,
    )
    document_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("documents.id", ondelete="CASCADE"),
        primary_key=True,
    )
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    __table_args__ = (Index("ix_document_collection_members_document", "document_id"),)


__all__ = [
    "COLLECTION_NAME_KEY_LENGTH",
    "COLLECTION_NAME_LENGTH",
    "DocumentCollectionMemberRow",
    "DocumentCollectionRow",
]
