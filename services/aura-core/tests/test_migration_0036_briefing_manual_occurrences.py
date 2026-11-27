"""Revision-chain guardrail for the manual briefing occurrence migration.

The schema behaviour (upgrade on existing rows, manual rows on a cadence date,
downgrade) runs against PostgreSQL in ``test_ui4_automations_postgres.py``.
"""

import importlib.util
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).parents[1]
MIGRATION = ROOT / "migrations" / "versions" / "0036_briefing_manual_occurrences.py"


def _migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("aura_migration_0036", MIGRATION)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_migration_is_the_single_head_after_workflow_revision_timestamps() -> None:
    module = _migration()
    assert module.revision == "0036_briefing_manual_occurrences"
    assert len(module.revision) <= 32
    assert module.down_revision == "0034_workflow_revision_updated"
    siblings = [
        path.name
        for path in MIGRATION.parent.glob("*.py")
        if path != MIGRATION
        and 'down_revision = "0034_workflow_revision_updated"' in path.read_text(encoding="utf-8")
    ]
    assert siblings == []
