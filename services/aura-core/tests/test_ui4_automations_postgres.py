"""PostgreSQL coverage for reminder editing, re-delivery and manual briefings.

Each test reads its own DSN variable and skips without it (see conftest.py):
``AURA_UI4_MIGRATION_DATABASE_URL`` needs an empty database (it walks the
0034 -> 0036 -> 0034 revisions); ``AURA_UI4_DATABASE_URL`` is upgraded to head.
"""

from __future__ import annotations

import json
import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4, uuid5

import pytest
from aura_core.domains.automation.briefings.manual import ManualBriefingAdmission
from aura_core.domains.automation.briefings.public import (
    BRIEFING_ID_NAMESPACE,
    BriefingDailyCadence,
    BriefingExecutionPolicyReferences,
    BriefingNotFound,
    BriefingOccurrenceStatus,
    BriefingSourceGrants,
    BriefingTransitionError,
)
from aura_core.domains.automation.briefings.repository import SqlBriefingRepository
from aura_core.domains.automation.notifications.public import NotificationStatus
from aura_core.domains.automation.notifications.repository import SqlNotificationRepository
from aura_core.domains.automation.reminders.editing import ReminderEditor
from aura_core.domains.automation.reminders.public import (
    RecurrenceFrequency,
    RecurrenceRule,
    ReminderStatus,
    ReminderTransitionError,
)
from aura_core.domains.automation.reminders.repository import SqlReminderRepository
from aura_core.platform.auth import Settings
from database_reset import reset_database

MIGRATION_HEAD_BEFORE = "0034_workflow_revision_updated"
MIGRATION = "0036_briefing_manual_occurrences"
ISSUER = "https://authentik.dev.example"


def _unavailable(error: BaseException) -> bool:
    message = str(getattr(error, "orig", error)).lower()
    return any(
        marker in message
        for marker in ("connection refused", "could not connect", "timed out", "timeout expired")
    )


def _upgrade(url: str, revision: str) -> None:
    from alembic import command
    from aura_core.entrypoints.cli import alembic_config

    try:
        command.upgrade(alembic_config(Settings(database_url=url)), revision)
    except Exception as error:
        if _unavailable(error):
            pytest.skip(f"PostgreSQL unavailable: {type(error).__name__}")
        raise


@asynccontextmanager
async def _sessions() -> AsyncGenerator[Any]:
    url = os.environ.get("AURA_UI4_DATABASE_URL")
    if not url:
        pytest.skip("AURA_UI4_DATABASE_URL is required for PostgreSQL coverage")
    from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

    _upgrade(url, "head")
    engine = create_async_engine(url, pool_pre_ping=True)
    try:
        yield async_sessionmaker(engine, expire_on_commit=False)
    finally:
        await engine.dispose()


def _owner() -> tuple[str, str]:
    return ISSUER, f"ui4-{uuid4().hex}"


async def _schedule(repository: SqlBriefingRepository, owner: tuple[str, str]) -> Any:
    # A local time two hours ago: the cadence occurrence is never due during the test.
    local = (datetime.now(UTC) - timedelta(hours=2)).time().replace(second=0, microsecond=0)
    return await repository.create_schedule(
        *owner,
        display_name="SQL morning briefing",
        cadence=BriefingDailyCadence(local, "UTC"),
        sources=BriefingSourceGrants(True, (uuid4(),), ()),
        agent_revision_id=uuid4(),
        execution_policies=BriefingExecutionPolicyReferences(uuid4(), uuid4(), uuid4(), uuid4()),
        idempotency_key=uuid4().hex,
    )


def test_migration_0036_upgrades_existing_rows_allows_manual_rows_and_downgrades() -> None:
    url = os.environ.get("AURA_UI4_MIGRATION_DATABASE_URL")
    if not url:
        pytest.skip("AURA_UI4_MIGRATION_DATABASE_URL is required for PostgreSQL coverage")
    from alembic import command
    from aura_core.entrypoints.cli import alembic_config
    from sqlalchemy import create_engine, text
    from sqlalchemy.exc import IntegrityError

    # Start empty (also on a database kept from an earlier run) and stop at 0036: the later
    # 0035_conversation_pinned_at revision cannot be downgraded, so head cannot walk back.
    if os.environ.get("AURA_TEST_DEPENDENCIES_ISOLATED") == "1":
        reset_database(url)
    _upgrade(url, MIGRATION)
    command.downgrade(alembic_config(Settings(database_url=url)), MIGRATION_HEAD_BEFORE)
    engine = create_engine(url)
    schedule_id, day = uuid4(), date(2026, 11, 27)

    def occurrence(connection: Any, sequence: int, origin: str | None) -> None:
        columns = "id, schedule_id, principal_issuer, principal_subject, occurrence_sequence"
        columns += ", status, due_at, due_local_date, due_local_time, time_zone"
        values = ":id, :schedule, 'issuer', 'subject', :sequence, 'scheduled', :due, :day"
        values += ", '09:00:00', 'UTC'"
        if origin is not None:
            columns, values = columns + ", origin", values + ", :origin"
        connection.execute(
            text(f"INSERT INTO briefing_occurrences ({columns}) VALUES ({values})"),
            {
                "id": uuid4(),
                "schedule": schedule_id,
                "sequence": sequence,
                "due": datetime(2026, 11, 27, 9, tzinfo=UTC),
                "day": day,
                "origin": origin,
            },
        )

    try:
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO briefing_schedules (id, principal_issuer, principal_subject,"
                    " display_name, local_time, time_zone, calendar_ids, document_ids,"
                    " agent_revision_id, execution_policies) VALUES (:id, 'issuer', 'subject',"
                    " 'Existing', '09:00:00', 'UTC', CAST('[]' AS JSONB), CAST('[]' AS JSONB),"
                    " :agent, CAST(:policies AS JSONB))"
                ),
                {"id": schedule_id, "agent": uuid4(), "policies": json.dumps({})},
            )
            occurrence(connection, 1, None)

        _upgrade(url, MIGRATION)
        with engine.begin() as connection:
            origins = connection.execute(
                text("SELECT origin FROM briefing_occurrences WHERE schedule_id = :id"),
                {"id": schedule_id},
            ).scalars()
            assert list(origins) == ["scheduled"]
            occurrence(connection, 2, "manual")
        with pytest.raises(IntegrityError), engine.begin() as connection:
            occurrence(connection, 3, "scheduled")
        with pytest.raises(IntegrityError), engine.begin() as connection:
            occurrence(connection, 3, "elsewhere")

        with engine.begin() as connection:
            connection.execute(text("DELETE FROM briefing_occurrences WHERE origin = 'manual'"))
        command.downgrade(alembic_config(Settings(database_url=url)), MIGRATION_HEAD_BEFORE)
        with engine.begin() as connection:
            columns = connection.execute(
                text(
                    "SELECT column_name FROM information_schema.columns"
                    " WHERE table_name = 'briefing_occurrences' AND column_name = 'origin'"
                )
            ).all()
            assert columns == []
        with pytest.raises(IntegrityError), engine.begin() as connection:
            occurrence(connection, 4, None)
    finally:
        with engine.begin() as connection:
            connection.execute(
                text("DELETE FROM briefing_occurrences WHERE schedule_id = :id"),
                {"id": schedule_id},
            )
            connection.execute(
                text("DELETE FROM briefing_schedules WHERE id = :id"), {"id": schedule_id}
            )
        engine.dispose()
        _upgrade(url, "head")


@pytest.mark.asyncio
async def test_sql_manual_admission_replays_blocks_busy_stages_wake_and_runs_paused() -> None:
    from sqlalchemy import text

    async with _sessions() as sessions:
        repository = SqlBriefingRepository(sessions)
        admission = ManualBriefingAdmission(repository)
        owner = _owner()
        schedule = await _schedule(repository, owner)
        first = await admission.request_now(
            *owner, schedule.id, expected_version=schedule.version, idempotency_key="now-1"
        )
        assert first.status is BriefingOccurrenceStatus.ADMITTED
        assert first.origin == "manual"
        replay = await admission.request_now(
            *owner, schedule.id, expected_version=schedule.version, idempotency_key="now-1"
        )
        assert replay.id == first.id and replay.origin == "manual"
        with pytest.raises(BriefingTransitionError):
            await admission.request_now(
                *owner, schedule.id, expected_version=schedule.version, idempotency_key="now-2"
            )
        unchanged = await repository.get_schedule(*owner, schedule.id)
        assert (unchanged.version, unchanged.next_due_at) == (
            schedule.version,
            schedule.next_due_at,
        )
        async with sessions() as session:
            topic = await session.scalar(
                text("SELECT topic FROM outbox WHERE id = :id"),
                {"id": uuid5(BRIEFING_ID_NAMESPACE, f"wake:{first.id}")},
            )
        assert topic == "aura.automation.briefings.wake.v1"
        stored = await repository.get_occurrence(*owner, schedule.id, first.id)
        assert stored.origin == "manual"
        # A run stuck longer than the stale bound no longer blocks "get one now".
        async with sessions() as session, session.begin():
            await session.execute(
                text(
                    "UPDATE briefing_occurrences"
                    " SET updated_at = now() - interval '16 minutes' WHERE id = :id"
                ),
                {"id": first.id},
            )
        again = await admission.request_now(
            *owner, schedule.id, expected_version=schedule.version, idempotency_key="now-3"
        )
        assert again.id != first.id and again.sequence > first.sequence

        paused_schedule = await _schedule(repository, owner)
        cadence = (await repository.list_occurrences(*owner, paused_schedule.id)).items[0]
        paused = await repository.pause_schedule(
            *owner,
            paused_schedule.id,
            expected_version=paused_schedule.version,
            idempotency_key=uuid4().hex,
        )
        manual = await admission.request_now(
            *owner, paused.id, expected_version=paused.version, idempotency_key="paused-now"
        )
        run_id = uuid4()
        bound = await repository.admit_occurrence(*owner, paused.id, manual.id, run_id=run_id)
        assert bound.run_id == run_id
        with pytest.raises(BriefingNotFound):
            await repository.admit_occurrence(*owner, paused.id, cadence.id, run_id=uuid4())


@pytest.mark.asyncio
async def test_sql_snoozed_reminder_is_delivered_again_as_unread() -> None:
    async with _sessions() as sessions:
        clock = [datetime.now(UTC)]
        reminders = SqlReminderRepository(sessions, clock=lambda: clock[0])
        notifications = SqlNotificationRepository(sessions, clock=lambda: clock[0])
        notifications.set_reminder_delivery(reminders)
        owner = _owner()
        item = await reminders.create(
            *owner,
            content="sql snooze reminder",
            due_at=clock[0] + timedelta(minutes=1),
            idempotency_key=uuid4().hex,
        )
        clock[0] += timedelta(minutes=2)
        first = await notifications.deliver_due()
        delivered = next(entry for entry in first.notifications if entry.reminder_id == item.id)
        read = await notifications.acknowledge(
            *owner, delivered.id, expected_version=delivered.version, idempotency_key=uuid4().hex
        )
        assert read.acknowledged_at is not None

        fired = await reminders.get(*owner, item.id)
        assert fired.status is ReminderStatus.FIRED
        snoozed = await ReminderEditor(reminders).update(
            *owner,
            item.id,
            expected_version=fired.version,
            idempotency_key=uuid4().hex,
            due_at=clock[0] + timedelta(hours=1),
        )
        assert snoozed.status is ReminderStatus.SCHEDULED and snoozed.fired_at is None
        clock[0] += timedelta(hours=1, minutes=1)
        again = await notifications.deliver_due()
        redelivered = next(entry for entry in again.notifications if entry.reminder_id == item.id)
        assert redelivered.id == delivered.id
        assert redelivered.version == read.version + 1
        stored = await notifications.get(*owner, delivered.id)
        assert stored.status is NotificationStatus.DELIVERED
        assert stored.acknowledged_at is None
        assert stored.version == redelivered.version


@pytest.mark.asyncio
async def test_sql_series_head_time_is_owned_by_the_series() -> None:
    async with _sessions() as sessions:
        reminders = SqlReminderRepository(sessions)
        owner = _owner()
        start = (datetime.now(UTC) + timedelta(days=1)).replace(
            second=0, microsecond=0, tzinfo=None
        )
        series = await reminders.create_series(
            *owner,
            content="sql stretch",
            local_start=start,
            timezone="UTC",
            rule=RecurrenceRule(RecurrenceFrequency.DAILY, 1, (), None, None, None),
            idempotency_key=str(uuid4()),
        )
        head_id = series.next_reminder_id
        assert isinstance(head_id, UUID)
        head = await reminders.get(*owner, head_id)
        editor = ReminderEditor(reminders)
        with pytest.raises(ReminderTransitionError):
            await editor.update(
                *owner,
                head_id,
                expected_version=head.version,
                idempotency_key=uuid4().hex,
                due_at=datetime.now(UTC) + timedelta(days=3),
            )
        renamed = await editor.update(
            *owner,
            head_id,
            expected_version=head.version,
            idempotency_key=uuid4().hex,
            content="sql stretch twice",
        )
        assert renamed.content == "sql stretch twice"
        assert renamed.due_at == head.due_at
