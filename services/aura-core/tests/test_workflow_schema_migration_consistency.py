"""Static ORM-versus-migration drift guard for the workflow state domain.

Workflow tables are created by raw SQL in Alembic revisions rather than by the
foundation ``create_all``.  A column that exists only in the SQLAlchemy mapping
therefore makes every ORM statement against that table fail at runtime, which is
exactly how ``workflow_revisions.updated_at`` broke the running stack.  This
test reconstructs each workflow table's column set from the SQL literals in the
migration chain without a database and compares it with the mapping.
"""

from __future__ import annotations

import ast
import importlib.util
import re
from pathlib import Path
from types import ModuleType

from aura_core.domains.automation.workflows import persistence as workflow_persistence
from aura_core.platform.database.base import Base

MIGRATION_DIR = Path(__file__).parents[1] / "migrations" / "versions"

_CREATE = re.compile(r"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(", re.I)
_ALTER = re.compile(r"ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(\w+)\b([^;]*)", re.I)
_ADD = re.compile(r"\bADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)", re.I)
_DROP = re.compile(r"\bDROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?(\w+)", re.I)
_RENAME = re.compile(r"\bRENAME\s+COLUMN\s+(\w+)\s+TO\s+(\w+)", re.I)
_LEADING_WORD = re.compile(r'\s*"?(\w+)')
_TABLE_ELEMENTS = {"PRIMARY", "UNIQUE", "CHECK", "CONSTRAINT", "FOREIGN", "EXCLUDE", "LIKE"}


def _load(path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(f"aura_consistency_{path.stem}", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _ordered_migrations() -> list[Path]:
    by_parent: dict[str | None, list[tuple[str, Path]]] = {}
    for path in sorted(MIGRATION_DIR.glob("[0-9]*.py")):
        module = _load(path)
        by_parent.setdefault(module.down_revision, []).append((module.revision, path))
    ordered: list[Path] = []
    parent: str | None = None
    while parent in by_parent:
        children = by_parent[parent]
        assert len(children) == 1, f"migration chain branches after {parent!r}: {children}"
        parent, path = children[0]
        ordered.append(path)
    assert len(ordered) == sum(len(items) for items in by_parent.values())
    return ordered


def _upgrade_sql_literals(path: Path) -> list[str]:
    """Return string literals that can run during upgrade (not downgrade/docstrings)."""

    tree = ast.parse(path.read_text(encoding="utf-8"))
    excluded: set[int] = set()
    for node in tree.body:
        if isinstance(node, ast.FunctionDef) and node.name == "downgrade":
            excluded.update(id(child) for child in ast.walk(node))
    if tree.body and isinstance(tree.body[0], ast.Expr):
        excluded.add(id(tree.body[0].value))
    return [
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and id(node) not in excluded
    ]


def _create_table_columns(sql: str, body_start: int) -> set[str]:
    depth = 1
    index = body_start
    while depth and index < len(sql):
        if sql[index] == "(":
            depth += 1
        elif sql[index] == ")":
            depth -= 1
        index += 1
    body = sql[body_start : index - 1]
    parts: list[str] = []
    depth = 0
    current = ""
    for char in body:
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        if char == "," and depth == 0:
            parts.append(current)
            current = ""
        else:
            current += char
    parts.append(current)
    columns: set[str] = set()
    for part in parts:
        leading = _LEADING_WORD.match(part)
        if leading and leading.group(1).upper() not in _TABLE_ELEMENTS:
            columns.add(leading.group(1).lower())
    return columns


def migrated_columns() -> dict[str, set[str]]:
    """Replay raw-SQL table and column DDL from the migration chain, in order."""

    tables: dict[str, set[str]] = {}
    for path in _ordered_migrations():
        for sql in _upgrade_sql_literals(path):
            for match in _CREATE.finditer(sql):
                tables.setdefault(match.group(1).lower(), set()).update(
                    _create_table_columns(sql, match.end())
                )
            for match in _ALTER.finditer(sql):
                columns = tables.setdefault(match.group(1).lower(), set())
                clause = match.group(2)
                columns.update(name.lower() for name in _ADD.findall(clause))
                columns.difference_update(name.lower() for name in _DROP.findall(clause))
                for old, new in _RENAME.findall(clause):
                    columns.discard(old.lower())
                    columns.add(new.lower())
    return tables


def _workflow_tables() -> dict[str, set[str]]:
    tables: dict[str, set[str]] = {}
    for value in vars(workflow_persistence).values():
        if (
            isinstance(value, type)
            and issubclass(value, Base)
            and value.__module__ == workflow_persistence.__name__
        ):
            table = value.__table__
            tables[table.name] = {column.name for column in table.columns}
    return tables


def test_parser_recognises_create_add_drop_and_rename() -> None:
    sql = """
        CREATE TABLE IF NOT EXISTS sample (
            id UUID PRIMARY KEY,
            checkpoint_status VARCHAR(16) NOT NULL,
            amount NUMERIC(10, 2),
            UNIQUE (id, amount),
            UNIQUE(amount, id),
            CHECK (checkpoint_status IN ('a','b'))
        )
    """
    match = _CREATE.search(sql)
    assert match is not None
    assert _create_table_columns(sql, match.end()) == {"id", "checkpoint_status", "amount"}
    alter = _ALTER.search(
        "ALTER TABLE sample ADD COLUMN IF NOT EXISTS a INT, DROP COLUMN IF EXISTS amount, "
        "RENAME COLUMN id TO identifier"
    )
    assert alter is not None
    assert _ADD.findall(alter.group(2)) == ["a"]
    assert _DROP.findall(alter.group(2)) == ["amount"]
    assert _RENAME.findall(alter.group(2)) == [("id", "identifier")]


def test_every_workflow_mapping_matches_the_columns_its_migrations_create() -> None:
    mapped = _workflow_tables()
    assert "workflow_revisions" in mapped
    migrated = migrated_columns()
    drift = {
        name: {
            "orm_only": sorted(columns - migrated.get(name, set())),
            "migration_only": sorted(migrated.get(name, set()) - columns),
        }
        for name, columns in sorted(mapped.items())
        if columns != migrated.get(name, set())
    }
    assert drift == {}, f"workflow ORM/migration column drift: {drift}"


def test_workflow_revision_updated_at_is_created_by_a_migration() -> None:
    assert "updated_at" in workflow_persistence.WorkflowRevisionRow.__table__.columns
    assert "updated_at" in migrated_columns()["workflow_revisions"]
