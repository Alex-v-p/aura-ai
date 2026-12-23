"""The built-in Aura agent must always resolve its pinned tool policy.

Migration 0033 pinned the built-in profile's current revision (r8 on upgraded
stacks) to the blank-principal ``general-assistant-tool-policy-5`` row, but the
SQL owner rule only recognized policies 1-4.  ``SqlAgentStore.get_tool_policy``
therefore raised ``ConfigurationNotFound("tool policy revision not found")``
and every conversation with the default agent failed to start.

The built-in allowlist must stay closed: it admits migration-seeded platform
identifiers only for the built-in profile, never arbitrary blank-owner rows.
"""

from __future__ import annotations

import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4, uuid5

import pytest
from aura_core.domains.interaction.agents.adapters.sql_store import SqlAgentStore
from aura_core.domains.interaction.agents.adapters.sql_store_support import (
    PLATFORM_GENERAL_TOOL_POLICY_IDS,
    _tool_policy_owner_matches,
    require_agent_tool_policy,
)
from aura_core.domains.interaction.agents.persistence import (
    ToolPolicyGrantRow,
    ToolPolicyRevisionRow,
)
from aura_core.domains.interaction.agents.public import (
    GENERAL_PROFILE_ID,
    GENERAL_RESEARCH_TOOL_POLICY_ID,
    NAMESPACE,
    AgentCatalog,
)
from aura_core.domains.interaction.personas.public import ConfigurationNotFound
from database_reset import migrate_fresh_database
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, OperationalError

MIGRATIONS = Path(__file__).parents[1] / "migrations" / "versions"
ISSUER, SUBJECT = "https://issuer.example", "owner-1"


def _policy_row(policy_id: UUID, agent_profile_id: UUID, issuer: str = "", subject: str = ""):
    return ToolPolicyRevisionRow(
        id=policy_id,
        principal_issuer=issuer,
        principal_subject=subject,
        agent_profile_id=agent_profile_id,
        revision=5,
        max_calls_per_run=1,
        timeout_ms=30_000,
        retry_limit=0,
        permission_scopes=["memory:read", "research:run"],
    )


class _Result:
    def __init__(self, rows: list[Any]) -> None:
        self._rows = rows

    def scalars(self) -> _Result:
        return self

    def all(self) -> list[Any]:
        return self._rows


class _Session:
    """Minimal read-only session: one policy row and its grants."""

    def __init__(self, row: ToolPolicyRevisionRow, grants: list[ToolPolicyGrantRow]) -> None:
        self.row, self.grants = row, grants

    async def get(self, _model: object, identifier: UUID) -> ToolPolicyRevisionRow | None:
        return self.row if identifier == self.row.id else None

    async def execute(self, _statement: object) -> _Result:
        return _Result(self.grants)


def _store(row: ToolPolicyRevisionRow, grants: list[ToolPolicyGrantRow]) -> SqlAgentStore:
    @asynccontextmanager
    async def sessions():
        yield _Session(row, grants)

    return SqlAgentStore(cast(Any, sessions), AgentCatalog())


async def test_get_tool_policy_resolves_the_migrated_research_policy_for_any_owner() -> None:
    # Reproduces the live failure: the 0033 row exists, owned by no principal.
    grants = [
        ToolPolicyGrantRow(
            policy_id=GENERAL_RESEARCH_TOOL_POLICY_ID, tool_id="web.research", tool_version=1
        )
    ]
    store = _store(_policy_row(GENERAL_RESEARCH_TOOL_POLICY_ID, GENERAL_PROFILE_ID), grants)

    policy = await store.get_tool_policy(ISSUER, SUBJECT, GENERAL_RESEARCH_TOOL_POLICY_ID)

    assert policy.id == GENERAL_RESEARCH_TOOL_POLICY_ID
    assert policy.agent_profile_id == GENERAL_PROFILE_ID
    assert [(item.tool_id, item.tool_version) for item in policy.grants] == [("web.research", 1)]
    # revise_agent and attach_tool_policy apply the same admission rule.
    require_agent_tool_policy(
        _policy_row(GENERAL_RESEARCH_TOOL_POLICY_ID, GENERAL_PROFILE_ID),
        GENERAL_PROFILE_ID,
        ISSUER,
        SUBJECT,
    )


async def test_built_in_policy_identifier_on_another_agent_is_not_readable() -> None:
    foreign_agent = uuid4()
    row = _policy_row(GENERAL_RESEARCH_TOOL_POLICY_ID, foreign_agent)

    assert not _tool_policy_owner_matches(row, ISSUER, SUBJECT)
    with pytest.raises(ConfigurationNotFound, match="tool policy revision not found"):
        await _store(row, []).get_tool_policy(ISSUER, SUBJECT, GENERAL_RESEARCH_TOOL_POLICY_ID)


def test_arbitrary_blank_owner_policies_stay_private_and_owned_rows_still_match() -> None:
    arbitrary = _policy_row(uuid4(), GENERAL_PROFILE_ID)
    assert not _tool_policy_owner_matches(arbitrary, ISSUER, SUBJECT)

    legacy_agent = uuid4()
    legacy = _policy_row(uuid5(NAMESPACE, f"agent-tool-policy:{legacy_agent}:1"), legacy_agent)
    assert _tool_policy_owner_matches(legacy, ISSUER, SUBJECT)

    owned = _policy_row(uuid4(), uuid4(), ISSUER, SUBJECT)
    assert _tool_policy_owner_matches(owned, ISSUER, SUBJECT)
    assert not _tool_policy_owner_matches(owned, ISSUER, "someone-else")


def test_every_migration_seeded_built_in_tool_policy_is_recognized() -> None:
    """A new built-in policy migration must also extend the owner allowlist."""

    names = {
        match
        for path in MIGRATIONS.glob("*.py")
        for match in re.findall(
            r"general-assistant-tool-policy-\d+", path.read_text(encoding="utf-8")
        )
    }
    assert "general-assistant-tool-policy-5" in names
    seeded = {uuid5(NAMESPACE, name) for name in names}
    assert seeded <= PLATFORM_GENERAL_TOOL_POLICY_IDS


async def test_live_built_in_aura_current_revision_tool_policy_resolves() -> None:
    """On a migrated database the default agent's pinned policy must resolve."""

    database_url = os.environ.get("AURA_TEST_DATABASE_URL")
    if not database_url or os.environ.get("AURA_TEST_DEPENDENCIES_ISOLATED") != "1":
        pytest.skip(
            "AURA_TEST_DATABASE_URL and AURA_TEST_DEPENDENCIES_ISOLATED=1 are required "
            "for PostgreSQL agent coverage"
        )
    from aura_core.platform.database.engine import make_engine, session_factory

    migrate_fresh_database(database_url)
    try:
        engine = make_engine(database_url)
    except ModuleNotFoundError as exc:
        pytest.skip(f"PostgreSQL async driver unavailable: {exc.name}")
    try:
        sessions = session_factory(engine)
        try:
            async with sessions() as session:
                pinned = (
                    await session.execute(
                        text(
                            "SELECT r.tool_policy_revision_id FROM agent_profiles p "
                            "JOIN agent_revisions r ON r.id = p.current_revision_id "
                            "WHERE p.id = :agent"
                        ),
                        {"agent": GENERAL_PROFILE_ID},
                    )
                ).scalar_one_or_none()
        except (DBAPIError, OperationalError) as exc:
            pytest.skip(f"PostgreSQL agent schema unavailable: {type(exc).__name__}")
        if pinned is None:
            pytest.skip("built-in Aura profile is not seeded in this database")
        store = SqlAgentStore(sessions, AgentCatalog())
        policy = await store.get_tool_policy(
            f"https://aura-default-agent-{uuid4().hex}.example", "owner", pinned
        )
        assert policy.id == pinned
        assert policy.agent_profile_id == GENERAL_PROFILE_ID
    finally:
        await engine.dispose()
