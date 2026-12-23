"""Allow manual ("get one now") briefing occurrences next to the daily cadence.

Scheduled occurrences stay unique per schedule-local date.  A manual
occurrence is an extra row for the same date, so the date uniqueness becomes a
partial unique index over ``origin = 'scheduled'``.  Existing rows are all
cadence occurrences and get ``origin = 'scheduled'`` from the column default.
Sequence uniqueness is unchanged: a manual occurrence takes the next sequence
number, and the cadence always materializes ``max(sequence) + 1``.
"""

from alembic import op
from sqlalchemy import text

revision = "0036_briefing_manual_occurrences"
down_revision = "0034_workflow_revision_updated"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        text("""
        ALTER TABLE briefing_occurrences
            ADD COLUMN IF NOT EXISTS origin VARCHAR(16) NOT NULL DEFAULT 'scheduled'
    """)
    )
    op.execute(
        text("""
        ALTER TABLE briefing_occurrences
            DROP CONSTRAINT IF EXISTS ck_briefing_occurrence_origin,
            ADD CONSTRAINT ck_briefing_occurrence_origin
                CHECK (origin IN ('scheduled', 'manual'))
    """)
    )
    # 0026 declared an unnamed inline UNIQUE (schedule_id, due_local_date).  Drop
    # every unique constraint on exactly those columns, whatever it is named.
    op.execute(
        text("""
        DO $$
        DECLARE item record;
        BEGIN
            FOR item IN
                SELECT constraint_row.conname
                FROM pg_constraint AS constraint_row
                WHERE constraint_row.conrelid = 'briefing_occurrences'::regclass
                  AND constraint_row.contype = 'u'
                  AND (
                      SELECT array_agg(attribute.attname::text ORDER BY attribute.attname)
                      FROM pg_attribute AS attribute
                      WHERE attribute.attrelid = constraint_row.conrelid
                        AND attribute.attnum = ANY (constraint_row.conkey)
                  ) = ARRAY['due_local_date', 'schedule_id']
            LOOP
                EXECUTE 'ALTER TABLE briefing_occurrences DROP CONSTRAINT '
                    || quote_ident(item.conname);
            END LOOP;
        END $$
    """)
    )
    op.execute(
        text("""
        CREATE UNIQUE INDEX IF NOT EXISTS uq_briefing_occurrence_local_date
            ON briefing_occurrences (schedule_id, due_local_date)
            WHERE origin = 'scheduled'
    """)
    )


def downgrade() -> None:
    # Reversible for local migration tests.  Restoring the per-date
    # uniqueness fails while a manual occurrence shares a date with a cadence
    # occurrence; such rows must be removed by an operator first, the
    # downgrade never deletes owner history on its own.
    op.execute(text("DROP INDEX IF EXISTS uq_briefing_occurrence_local_date"))
    op.execute(
        text("""
        ALTER TABLE briefing_occurrences
            ADD CONSTRAINT briefing_occurrences_schedule_id_due_local_date_key
                UNIQUE (schedule_id, due_local_date)
    """)
    )
    op.execute(
        text("""
        ALTER TABLE briefing_occurrences
            DROP CONSTRAINT IF EXISTS ck_briefing_occurrence_origin,
            DROP COLUMN IF EXISTS origin
    """)
    )
