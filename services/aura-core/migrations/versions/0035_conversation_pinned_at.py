"""Persist reversible conversation pin metadata.

Additive and nullable: existing conversations stay unpinned.  The owner index
serves the pinned-first chat list and the ``pinned`` list filter.
"""

from typing import Any

from alembic import op
from sqlalchemy import Column, DateTime, inspect, text

revision = "0035_conversation_pinned_at"
down_revision = "0036_briefing_manual_occurrences"
branch_labels = None
depends_on = None


def _columns(bind: object, table: str) -> set[str]:
    return {item["name"] for item in inspect(bind).get_columns(table)}  # type: ignore[arg-type]


def _add_column(bind: object, table: str, column: Any) -> None:
    if column.name not in _columns(bind, table):
        op.add_column(table, column)


def upgrade() -> None:
    bind = op.get_bind()
    _add_column(
        bind,
        "conversations",
        Column("pinned_at", DateTime(timezone=True), nullable=True),
    )
    op.execute(
        text(
            "CREATE INDEX IF NOT EXISTS ix_conversations_principal_pinned "
            "ON conversations (principal_id, pinned_at)"
        )
    )


def downgrade() -> None:
    raise RuntimeError("Conversation pin downgrade is disabled; use a forward migration")
