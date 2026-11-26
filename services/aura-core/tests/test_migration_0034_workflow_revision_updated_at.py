"""Guardrails for the workflow revision ``updated_at`` repair migration."""

import importlib.util
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import ModuleType
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text

ROOT = Path(__file__).parents[1]
MIGRATION = ROOT / "migrations" / "versions" / "0034_workflow_revision_updated_at.py"


def _migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("aura_migration_0034", MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_follows_research_delivery_as_single_forward_head() -> None:
    module = _migration()
    assert module.revision == "0034_workflow_revision_updated"
    assert len(module.revision) <= 32
    assert module.down_revision == "0033_research_delivery"
    assert module.branch_labels is None
    assert module.depends_on is None
    siblings = [
        path.name
        for path in MIGRATION.parent.glob("*.py")
        if path != MIGRATION
        and 'down_revision = "0033_research_delivery"' in path.read_text(encoding="utf-8")
    ]
    assert siblings == []


def test_migration_is_additive_backfilled_and_reversible() -> None:
    source = " ".join(MIGRATION.read_text(encoding="utf-8").split())
    assert (
        "ALTER TABLE workflow_revisions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ" in source
    )
    assert "SET updated_at = GREATEST(" in source
    assert "WHERE updated_at IS NULL" in source
    assert "ALTER COLUMN updated_at SET DEFAULT CURRENT_TIMESTAMP" in source
    assert "ALTER COLUMN updated_at SET NOT NULL" in source
    assert "DROP COLUMN IF EXISTS updated_at" in source
    # The repair never touches other workflow aggregates or deletes rows.
    assert "DELETE FROM" not in source.upper()
    assert "workflow_instances" not in source


def test_live_upgrade_backfills_existing_revisions_and_downgrades() -> None:
    url = os.environ.get("AURA_TEST_DATABASE_URL")
    if not url or os.environ.get("AURA_TEST_DEPENDENCIES_ISOLATED") != "1":
        pytest.skip(
            "AURA_TEST_DATABASE_URL and AURA_TEST_DEPENDENCIES_ISOLATED=1 are required "
            "for PostgreSQL migration coverage"
        )
    migration = _migration()
    schema = f"aura0034_{uuid4().hex[:12]}"
    engine = create_engine(url)
    created = datetime(2026, 10, 1, tzinfo=UTC)
    published = created + timedelta(days=2)
    retired = created + timedelta(days=5)
    draft_id, published_id, retired_id = uuid4(), uuid4(), uuid4()
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET search_path TO "{schema}"'))
            # The 0027 shape of workflow_revisions, which lacks updated_at.
            connection.execute(
                text("""
                CREATE TABLE workflow_revisions (
                    id UUID PRIMARY KEY,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    published_at TIMESTAMPTZ,
                    retired_at TIMESTAMPTZ
                )
            """)
            )
            connection.execute(
                text(
                    "INSERT INTO workflow_revisions (id, created_at, published_at, retired_at) "
                    "VALUES (:d, :c, NULL, NULL), (:p, :c, :pub, NULL), (:r, :c, :pub, :ret)"
                ),
                {
                    "d": draft_id,
                    "p": published_id,
                    "r": retired_id,
                    "c": created,
                    "pub": published,
                    "ret": retired,
                },
            )
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
            rows = dict(
                connection.execute(text("SELECT id, updated_at FROM workflow_revisions")).all()
            )
            assert rows[draft_id] == created
            assert rows[published_id] == published
            assert rows[retired_id] == retired
            column = connection.execute(
                text(
                    "SELECT is_nullable, column_default FROM information_schema.columns "
                    "WHERE table_schema = :schema AND table_name = 'workflow_revisions' "
                    "AND column_name = 'updated_at'"
                ),
                {"schema": schema},
            ).one()
            assert column.is_nullable == "NO"
            assert "CURRENT_TIMESTAMP" in column.column_default.upper()
            connection.execute(
                text("INSERT INTO workflow_revisions (id) VALUES (:id)"), {"id": uuid4()}
            )
            # Re-running the upgrade is a no-op on an already repaired table.
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()
            assert (
                connection.execute(
                    text(
                        "SELECT 1 FROM information_schema.columns "
                        "WHERE table_schema = :schema AND table_name = 'workflow_revisions' "
                        "AND column_name = 'updated_at'"
                    ),
                    {"schema": schema},
                ).scalar_one_or_none()
                is None
            )
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
