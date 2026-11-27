"""Guardrails for the additive conversation ``pinned_at`` migration."""

import importlib.util
import os
from pathlib import Path
from types import ModuleType
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text

ROOT = Path(__file__).parents[1]
MIGRATION = ROOT / "migrations" / "versions" / "0035_conversation_pinned_at.py"


def _migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("aura_migration_0035", MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_follows_briefing_occurrences_as_single_forward_head() -> None:
    module = _migration()
    assert module.revision == "0035_conversation_pinned_at"
    assert len(module.revision) <= 32
    # Numbering is not the chain: 0035 sits on top of 0036 (merged first).
    assert module.down_revision == "0036_briefing_manual_occurrences"
    assert module.branch_labels is None
    assert module.depends_on is None
    siblings = [
        path.name
        for path in MIGRATION.parent.glob("*.py")
        if path != MIGRATION
        and 'down_revision = "0036_briefing_manual_occurrences"' in path.read_text(encoding="utf-8")
    ]
    assert siblings == []


def test_migration_is_additive_indexed_and_forward_only() -> None:
    module = _migration()
    source = MIGRATION.read_text(encoding="utf-8")
    assert '"pinned_at"' in source
    assert "nullable=True" in source
    assert "CREATE INDEX IF NOT EXISTS ix_conversations_principal_pinned" in source
    assert "principal_id, pinned_at" in source
    assert "DELETE FROM" not in source.upper()
    assert "DROP TABLE" not in source.upper()
    with pytest.raises(RuntimeError, match="downgrade is disabled"):
        module.downgrade()


def test_live_upgrade_adds_nullable_column_idempotently() -> None:
    url = os.environ.get("AURA_TEST_DATABASE_URL")
    if not url or os.environ.get("AURA_TEST_DEPENDENCIES_ISOLATED") != "1":
        pytest.skip(
            "AURA_TEST_DATABASE_URL and AURA_TEST_DEPENDENCIES_ISOLATED=1 are required "
            "for PostgreSQL migration coverage"
        )
    migration = _migration()
    schema = f"aura0035_{uuid4().hex[:12]}"
    engine = create_engine(url)
    conversation_id = uuid4()
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET search_path TO "{schema}"'))
            connection.execute(
                text(
                    "CREATE TABLE conversations ("
                    "id UUID PRIMARY KEY, principal_id UUID NOT NULL, "
                    "archived_at TIMESTAMPTZ)"
                )
            )
            connection.execute(
                text("INSERT INTO conversations (id, principal_id) VALUES (:id, :p)"),
                {"id": conversation_id, "p": uuid4()},
            )
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
            # Re-running the upgrade is a no-op on an already migrated table.
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
            column = connection.execute(
                text(
                    "SELECT is_nullable, data_type FROM information_schema.columns "
                    "WHERE table_schema = :schema AND table_name = 'conversations' "
                    "AND column_name = 'pinned_at'"
                ),
                {"schema": schema},
            ).one()
            assert tuple(column) == ("YES", "timestamp with time zone")
            assert (
                connection.execute(
                    text("SELECT pinned_at FROM conversations WHERE id = :id"),
                    {"id": conversation_id},
                ).scalar_one()
                is None
            )
            indexes = (
                connection.execute(
                    text(
                        "SELECT indexdef FROM pg_indexes "
                        "WHERE schemaname = :schema AND tablename = 'conversations'"
                    ),
                    {"schema": schema},
                )
                .scalars()
                .all()
            )
            assert any("pinned_at" in definition for definition in indexes)
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
