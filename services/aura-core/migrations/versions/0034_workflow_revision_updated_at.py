"""Add the mutation timestamp that workflow revision persistence relies on.

The bounded workflow execution slice mapped ``workflow_revisions.updated_at``
and writes it on every draft update, publish, and retire, but neither the
contract/state migration nor the execution migration created the column.  This
revision adds it additively, backfills existing rows from the latest lifecycle
timestamp they already carry, and then matches the other workflow aggregates:
``TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP``.
"""

from alembic import op
from sqlalchemy import text

revision = "0034_workflow_revision_updated"
down_revision = "0033_research_delivery"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        text("""
        ALTER TABLE workflow_revisions
            ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ
    """)
    )
    # Existing revisions were last mutated no earlier than their most recent
    # lifecycle transition, so that is the closest truthful backfill.
    op.execute(
        text("""
        UPDATE workflow_revisions
            SET updated_at = GREATEST(
                created_at,
                COALESCE(published_at, created_at),
                COALESCE(retired_at, created_at)
            )
            WHERE updated_at IS NULL
    """)
    )
    op.execute(
        text("""
        ALTER TABLE workflow_revisions
            ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP
    """)
    )
    op.execute(
        text("""
        ALTER TABLE workflow_revisions
            ALTER COLUMN updated_at SET NOT NULL
    """)
    )


def downgrade() -> None:
    # Reversible for local migration tests; no workflow business rows are
    # removed, only the derived mutation timestamp.
    op.execute(text("ALTER TABLE workflow_revisions DROP COLUMN IF EXISTS updated_at"))
