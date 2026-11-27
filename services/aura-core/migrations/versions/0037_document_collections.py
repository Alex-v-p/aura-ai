"""Add owner-private document collections and their memberships.

Additive: two new tables, no change to existing rows.  A collection belongs to
one owner (the same issuer/subject columns as ``documents``) and its name is
unique per owner by the casefolded, trimmed ``name_key``.  Memberships cascade
from both sides, so deleting a collection never deletes documents and the hard
delete that settles a document deletion leaves every collection it was in.
"""

from alembic import op
from sqlalchemy import text

revision = "0037_document_collections"
down_revision = "0035_conversation_pinned_at"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        text("""
        CREATE TABLE IF NOT EXISTS document_collections (
            id UUID PRIMARY KEY,
            principal_issuer VARCHAR(1024) NOT NULL,
            principal_subject VARCHAR(255) NOT NULL,
            name VARCHAR(80) NOT NULL CHECK (char_length(btrim(name)) >= 1),
            name_key VARCHAR(320) NOT NULL CHECK (char_length(name_key) >= 1),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT uq_document_collections_owner_name
                UNIQUE (principal_issuer, principal_subject, name_key)
        )
    """)
    )
    op.execute(
        text(
            "CREATE INDEX IF NOT EXISTS ix_document_collections_owner "
            "ON document_collections (principal_issuer, principal_subject)"
        )
    )
    op.execute(
        text("""
        CREATE TABLE IF NOT EXISTS document_collection_members (
            collection_id UUID NOT NULL
                REFERENCES document_collections(id) ON DELETE CASCADE,
            document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            added_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (collection_id, document_id)
        )
    """)
    )
    op.execute(
        text(
            "CREATE INDEX IF NOT EXISTS ix_document_collection_members_document "
            "ON document_collection_members (document_id)"
        )
    )


def downgrade() -> None:
    # Collections are owner-organisation metadata only; documents are untouched.
    op.execute(text("DROP TABLE IF EXISTS document_collection_members"))
    op.execute(text("DROP TABLE IF EXISTS document_collections"))
