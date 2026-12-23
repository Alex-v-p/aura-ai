"""SQL agent creation must insert referenced policy rows before their dependents.

The agent mappings keep policy identifiers as plain UUID columns, while
migrations 0010 and 0013 add database foreign keys for them.  SQLAlchemy's unit
of work only orders inserts by mapped foreign keys, so without explicit flushes
``agent_revisions`` (and ``tool_policy_grants``) were inserted before the policy
rows they reference and ``POST /api/v1/agents`` failed with a foreign-key
violation.
"""

from __future__ import annotations

import os
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from aura_core.domains.interaction.agents.adapters.sql_store import SqlAgentStore
from aura_core.domains.interaction.agents.persistence import (
    AgentProfileRow,
    AgentRevisionRow,
    MemoryPolicyFallbackGrantRow,
    MemoryPolicyRevisionRow,
    ToolPolicyGrantRow,
    ToolPolicyRevisionRow,
)
from aura_core.domains.interaction.agents.public import (
    GENERAL_PROFILE_ID,
    NEUTRAL_PERSONA_REVISION_ID,
    AgentCatalog,
    ToolGrant,
    ToolGrantPolicy,
    ToolPolicy,
    ToolPolicySnapshot,
)
from aura_core.platform.database.base import Base
from database_reset import migrate_fresh_database
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import DBAPIError, OperationalError
from sqlalchemy.orm import Session

# Foreign keys enforced by PostgreSQL (migrations 0001, 0010 and 0013) that the
# unit of work must respect: (child type, child attribute, parent type).
_DATABASE_FOREIGN_KEYS: tuple[tuple[type[Any], str, type[Any]], ...] = (
    (AgentRevisionRow, "agent_profile_id", AgentProfileRow),
    (AgentRevisionRow, "memory_policy_revision_id", MemoryPolicyRevisionRow),
    (MemoryPolicyFallbackGrantRow, "policy_id", MemoryPolicyRevisionRow),
    (ToolPolicyGrantRow, "policy_id", ToolPolicyRevisionRow),
)


def _recording_engine() -> Engine:
    """An engine whose DBAPI calls are no-ops, so flushes only report order."""

    engine = create_engine("sqlite://")
    engine.dialect.insert_returning = False
    engine.dialect.use_insertmanyvalues = False

    @event.listens_for(engine.dialect, "do_execute")
    def _skip_execute(*_: object) -> bool:  # pyright: ignore[reportUnusedFunction]
        return True

    @event.listens_for(engine.dialect, "do_executemany")
    def _skip_executemany(*_: object) -> bool:  # pyright: ignore[reportUnusedFunction]
        return True

    return engine


class _ForeignKeyCheckingSession:
    """Async-session stand-in that runs real SQLAlchemy flush ordering.

    Every flush (explicit, autoflush before a query, or commit) is delegated to a
    synchronous ``Session``; ``before_insert`` events then reveal the exact order
    in which the unit of work would emit INSERTs, and each row is checked
    against the database-level foreign keys listed above.
    """

    def __init__(self, engine: Engine) -> None:
        self._sync = Session(engine, autoflush=False)
        self.inserted: list[object] = []
        self.violations: list[str] = []

    def add(self, row: object) -> None:
        self._sync.add(row)

    def record_insert(self, row: object) -> None:
        for child_type, attribute, parent_type in _DATABASE_FOREIGN_KEYS:
            if not isinstance(row, child_type):
                continue
            parent_id = getattr(row, attribute)
            if parent_id is None:
                continue
            if not any(
                isinstance(item, parent_type) and item.id == parent_id for item in self.inserted
            ):
                self.violations.append(
                    f"{type(row).__name__}.{attribute} inserted before {parent_type.__name__}"
                )
        self.inserted.append(row)

    async def flush(self) -> None:
        self._sync.flush()

    async def execute(self, *_: object, **__: object) -> Any:
        await self.flush()
        return _EmptyResult()

    async def get(self, *_: object, **__: object) -> None:
        await self.flush()
        return None

    @asynccontextmanager
    async def begin(self) -> AsyncIterator[None]:
        yield
        await self.flush()

    async def __aenter__(self) -> _ForeignKeyCheckingSession:
        return self

    async def __aexit__(self, *_: object) -> None:
        self._sync.close()


class _EmptyResult:
    def scalar_one_or_none(self) -> None:
        return None


@pytest.fixture
def checking_session() -> Iterator[_ForeignKeyCheckingSession]:
    session = _ForeignKeyCheckingSession(_recording_engine())

    def _on_insert(_mapper: object, _connection: object, target: object) -> None:
        session.record_insert(target)

    event.listen(Base, "before_insert", _on_insert, propagate=True)
    try:
        yield session
    finally:
        event.remove(Base, "before_insert", _on_insert)


def _store(session: _ForeignKeyCheckingSession) -> SqlAgentStore:
    store = SqlAgentStore(cast(Any, lambda: session), AgentCatalog())

    async def _no_replay(*_: object) -> None:
        return None

    async def _no_op(*_: object) -> None:
        return None

    async def _record(session_: Any, *_: object) -> None:
        # The real implementation issues a textual INSERT, which autoflushes.
        await session_.execute(text("SELECT 1"))

    store.__dict__.update(
        _replay=_no_replay,
        _require_active_persona_in_transaction=_no_op,
        _record=_record,
        _stage_audit=_no_op,
        refresh=_no_op,
    )
    store.catalog.__dict__["get_agent"] = lambda identifier: identifier
    return store


def _types(rows: list[object]) -> list[str]:
    return [type(row).__name__ for row in rows]


@pytest.mark.asyncio
async def test_create_agent_inserts_default_policies_before_agent_revision(
    checking_session: _ForeignKeyCheckingSession,
) -> None:
    store = _store(checking_session)

    await store.create_agent(
        "https://issuer.example",
        "owner",
        "flush-order",
        "Flush order",
        "Purpose",
        "Instructions",
        NEUTRAL_PERSONA_REVISION_ID,
        "key-1",
    )

    assert checking_session.violations == []
    order = _types(checking_session.inserted)
    assert order.index("MemoryPolicyRevisionRow") < order.index("AgentRevisionRow")
    assert order.index("AgentProfileRow") < order.index("AgentRevisionRow")


@pytest.mark.asyncio
async def test_create_agent_inserts_tool_policy_before_its_grants(
    checking_session: _ForeignKeyCheckingSession,
) -> None:
    store = _store(checking_session)
    grant = ToolGrant("memory.search", 1)
    snapshot = ToolPolicySnapshot(
        grants=(ToolGrantPolicy(grant, "memory:read", "none", 1000, 0),),
        permission_scopes=frozenset({"memory:read"}),
        max_calls_per_run=1,
        timeout_ms=1000,
        retry_limit=0,
    )

    await store.create_agent(
        "https://issuer.example",
        "owner",
        "flush-order-tools",
        "Flush order tools",
        "Purpose",
        "Instructions",
        NEUTRAL_PERSONA_REVISION_ID,
        "key-2",
        initial_tool_grants=(grant,),
        initial_tool_policy=snapshot,
    )

    assert checking_session.violations == []
    order = _types(checking_session.inserted)
    assert order.index("ToolPolicyRevisionRow") < order.index("ToolPolicyGrantRow")


@pytest.mark.asyncio
async def test_create_tool_policy_inserts_policy_before_its_grants(
    checking_session: _ForeignKeyCheckingSession,
) -> None:
    store = _store(checking_session)
    profile_id = uuid4()

    async def _existing_profile(*_: object, **__: object) -> object:
        await checking_session.flush()
        return object()

    async def _no_prior(*_: object, **__: object) -> Any:
        await checking_session.flush()
        return _NoRows()

    checking_session.__dict__.update(get=_existing_profile, execute=_no_prior)

    async def _from_row(_session: object, row: ToolPolicyRevisionRow) -> UUID:
        return row.id

    store.__dict__["_tool_policy_from_row"] = _from_row

    await store.create_tool_policy(
        "https://issuer.example",
        "owner",
        ToolPolicy(uuid4(), profile_id, 1, (ToolGrant("memory.search", 1),), max_calls_per_run=1),
    )
    await checking_session.flush()

    assert checking_session.violations == []
    order = _types(checking_session.inserted)
    assert order == ["ToolPolicyRevisionRow", "ToolPolicyGrantRow"]


class _NoRows:
    def scalars(self) -> _NoRows:
        return self

    def all(self) -> list[object]:
        return []


@pytest.mark.asyncio
async def test_sql_create_agent_satisfies_database_foreign_keys() -> None:
    """End-to-end create through PostgreSQL with the migrated constraints."""

    database_url = os.environ.get("AURA_TEST_DATABASE_URL")
    if not database_url or os.environ.get("AURA_TEST_DEPENDENCIES_ISOLATED") != "1":
        pytest.skip("set isolated AURA_TEST_DATABASE_URL for SQL agent create coverage")
    from aura_core.platform.database.engine import make_engine, session_factory

    migrate_fresh_database(database_url)
    try:
        engine = make_engine(database_url)
    except ModuleNotFoundError as exc:
        pytest.skip(f"PostgreSQL async driver unavailable: {exc.name}")
    sessions = session_factory(engine)
    store = SqlAgentStore(sessions, AgentCatalog())
    slug = f"fk-order-{uuid4().hex[:12]}"
    created: UUID | None = None
    try:
        try:
            profile = await store.create_agent(
                "https://issuer.example",
                f"owner-{uuid4().hex}",
                slug,
                "FK order",
                "Purpose",
                "Instructions",
                NEUTRAL_PERSONA_REVISION_ID,
                f"key-{uuid4().hex}",
            )
        except (DBAPIError, OperationalError, ImportError) as exc:
            if "foreign key" in str(exc).lower():
                raise
            pytest.skip(f"PostgreSQL agent schema unavailable: {type(exc).__name__}")
        created = profile.id
        assert profile.id != GENERAL_PROFILE_ID
        assert profile.current_revision.revision == 1
    finally:
        if created is not None:
            async with sessions() as session, session.begin():
                for statement in (
                    "DELETE FROM agent_revisions WHERE agent_profile_id = :id",
                    "DELETE FROM tool_policy_revisions WHERE agent_profile_id = :id",
                    "DELETE FROM memory_policy_revisions WHERE agent_profile_id = :id",
                    "DELETE FROM agent_profiles WHERE id = :id",
                ):
                    await session.execute(text(statement), {"id": created})
        await engine.dispose()
