"""Guardrails for the additive document collections migration."""

import importlib.util
import os
from pathlib import Path
from types import ModuleType
from uuid import uuid4

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

ROOT = Path(__file__).parents[1]
MIGRATION = ROOT / "migrations" / "versions" / "0037_document_collections.py"


def _migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("aura_migration_0037", MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_follows_conversation_pins_as_single_forward_head() -> None:
    module = _migration()
    assert module.revision == "0037_document_collections"
    assert len(module.revision) <= 32
    assert module.down_revision == "0035_conversation_pinned_at"
    assert module.branch_labels is None
    assert module.depends_on is None
    siblings = [
        path.name
        for path in MIGRATION.parent.glob("*.py")
        if path != MIGRATION
        and 'down_revision = "0035_conversation_pinned_at"' in path.read_text(encoding="utf-8")
    ]
    assert siblings == []


def test_migration_is_additive_owner_unique_and_cascading() -> None:
    source = MIGRATION.read_text(encoding="utf-8")
    upgrade = source.split("def downgrade", 1)[0]
    assert "CREATE TABLE IF NOT EXISTS document_collections" in upgrade
    assert "CREATE TABLE IF NOT EXISTS document_collection_members" in upgrade
    assert "UNIQUE (principal_issuer, principal_subject, name_key)" in upgrade
    assert "REFERENCES document_collections(id) ON DELETE CASCADE" in upgrade
    assert "REFERENCES documents(id) ON DELETE CASCADE" in upgrade
    assert "PRIMARY KEY (collection_id, document_id)" in upgrade
    assert "ix_document_collections_owner" in upgrade
    assert "ix_document_collection_members_document" in upgrade
    assert "name VARCHAR(80)" in upgrade
    for forbidden in ("DROP", "DELETE FROM", "ALTER TABLE documents", "UPDATE "):
        assert forbidden not in upgrade.upper()


def test_live_upgrade_cascades_memberships_and_downgrades_cleanly() -> None:
    url = os.environ.get("AURA_TEST_DATABASE_URL")
    if not url or os.environ.get("AURA_TEST_DEPENDENCIES_ISOLATED") != "1":
        pytest.skip(
            "AURA_TEST_DATABASE_URL and AURA_TEST_DEPENDENCIES_ISOLATED=1 are required "
            "for PostgreSQL migration coverage"
        )
    migration = _migration()
    schema = f"aura0037_{uuid4().hex[:12]}"
    engine = create_engine(url)
    owner = {"issuer": "https://issuer.example", "subject": "migration-owner"}
    document_id, collection_id = uuid4(), uuid4()
    try:
        with engine.begin() as connection:
            connection.execute(text(f'CREATE SCHEMA "{schema}"'))
            connection.execute(text(f'SET search_path TO "{schema}"'))
            connection.execute(
                text(
                    "CREATE TABLE documents (id UUID PRIMARY KEY, "
                    "principal_issuer VARCHAR(1024) NOT NULL, "
                    "principal_subject VARCHAR(255) NOT NULL)"
                )
            )
            connection.execute(
                text("INSERT INTO documents VALUES (:id, :issuer, :subject)"),
                {"id": document_id, **owner},
            )
            for _ in range(2):  # Re-running the upgrade is a no-op.
                with Operations.context(MigrationContext.configure(connection)):
                    migration.upgrade()
            connection.execute(
                text(
                    "INSERT INTO document_collections "
                    "(id, principal_issuer, principal_subject, name, name_key) "
                    "VALUES (:id, :issuer, :subject, 'Trip', 'trip')"
                ),
                {"id": collection_id, **owner},
            )
            connection.execute(
                text(
                    "INSERT INTO document_collection_members (collection_id, document_id) "
                    "VALUES (:c, :d)"
                ),
                {"c": collection_id, "d": document_id},
            )
            with pytest.raises(IntegrityError), connection.begin_nested():
                connection.execute(
                    text(
                        "INSERT INTO document_collections "
                        "(id, principal_issuer, principal_subject, name, name_key) "
                        "VALUES (:id, :issuer, :subject, 'TRIP', 'trip')"
                    ),
                    {"id": uuid4(), **owner},
                )
            connection.execute(text("DELETE FROM documents WHERE id = :id"), {"id": document_id})
            members = connection.execute(
                text("SELECT count(*) FROM document_collection_members")
            ).scalar_one()
            assert members == 0
            assert (
                connection.execute(text("SELECT count(*) FROM document_collections")).scalar_one()
                == 1
            )
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()
            tables = set(
                connection.execute(
                    text(
                        "SELECT table_name FROM information_schema.tables WHERE table_schema = :s"
                    ),
                    {"s": schema},
                ).scalars()
            )
            assert tables == {"documents"}
    finally:
        with engine.begin() as connection:
            connection.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        engine.dispose()
