"""Owner-scoped editing of one reminder's text and due time.

``public.py`` and ``repository.py`` are at their size ceilings, so this use
case lives in its own module and works directly against the two repository
adapters of this domain.

Rules (shared by both adapters):

* only ``scheduled`` and ``fired`` (not yet completed) reminders can change;
  completed or canceled reminders raise :class:`ReminderTransitionError`;
* ``content`` is trimmed and must hold 1..2000 characters;
* ``dueAt`` needs an explicit offset, is normalized to UTC and must be
  strictly in the future for a new command (an exact replay stays valid);
* a fired reminder moved into the future becomes ``scheduled`` again and its
  ``firedAt`` is cleared, so the scheduler fires it a second time;
* the due time of the pending occurrence of a repeating reminder belongs to
  the series schedule and cannot be moved here (edit the series instead);
* optimistic ``expectedVersion`` and owner-scoped idempotency keys behave
  like complete/cancel.

Firing needs no separate job: the reminder scheduler claims every
``scheduled`` row whose ``due_at`` has passed, so updating ``due_at`` is the
whole reschedule.  Telemetry is metadata only (conflict counters here; the
HTTP boundary records command duration and outcome); reminder text never
leaves the store, and the audit entry carries only status/version/which
fields changed.  Each edit stages the identifier-only ``reminder.updated``
event like complete/cancel stage theirs.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from aura_core.domains.automation.reminders.persistence import (
    ReminderIdempotencyRow,
    ReminderOccurrenceRow,
    ReminderRow,
    ReminderSeriesRow,
)
from aura_core.domains.automation.reminders.public import (
    REMINDER_COMPONENT,
    REMINDER_TOPIC,
    Reminder,
    ReminderIdempotencyConflict,
    ReminderNotFound,
    ReminderRepository,
    ReminderStatus,
    ReminderTransitionError,
    ReminderValidationError,
    ReminderVersionConflict,
    as_payload,
    canonical_due_at,
    command_fingerprint,
    ensure_due_at_future,
    event_command_id,
    from_payload,
    normalize_content,
)
from aura_core.domains.automation.reminders.repository import (
    MemoryReminderRepository,
    SqlReminderRepository,
)
from aura_core.domains.automation.reminders.repository import (
    _idempotency_lock_key as _lock_key,  # pyright: ignore[reportPrivateUsage]
)
from aura_core.domains.automation.reminders.repository import (
    _item as _reminder_item,  # pyright: ignore[reportPrivateUsage]
)
from aura_core.platform.outbox import OutboxCommand, SqlOutboxRepository, make_aggregate_command
from aura_core.platform.telemetry import MetadataMetrics

UPDATE_OPERATION = "update"
UPDATED_EVENT = "reminder.updated"
_EDITABLE = frozenset({ReminderStatus.SCHEDULED, ReminderStatus.FIRED})


@dataclass(frozen=True, slots=True)
class ReminderEdit:
    """Validated, canonical edit command."""

    expected_version: int
    content: str | None
    due_at: datetime | None

    @classmethod
    def build(
        cls, expected_version: int, content: str | None, due_at: datetime | None
    ) -> ReminderEdit:
        if expected_version < 1:
            raise ReminderValidationError("expectedVersion must be positive")
        if content is None and due_at is None:
            raise ReminderValidationError("content or dueAt is required")
        return cls(
            expected_version,
            normalize_content(content) if content is not None else None,
            canonical_due_at(due_at) if due_at is not None else None,
        )

    def fingerprint(self, reminder_id: UUID) -> str:
        return command_fingerprint(
            UPDATE_OPERATION,
            reminder_id,
            expectedVersion=self.expected_version,
            content=self.content,
            dueAt=self.due_at.isoformat() if self.due_at else None,
        )

    def audit_metadata(self, item: Reminder) -> dict[str, object]:
        """Identifier-only audit facts; never the reminder text."""

        return {
            "status": item.status.value,
            "version": item.version,
            "contentChanged": self.content is not None,
            "dueAtChanged": self.due_at is not None,
        }


def _check_editable(
    status: ReminderStatus, version: int, edit: ReminderEdit, *, is_series_head: bool
) -> None:
    if version != edit.expected_version:
        raise ReminderVersionConflict("reminder version does not match")
    if status not in _EDITABLE:
        raise ReminderTransitionError("only scheduled or due reminders can be edited")
    if edit.due_at is not None and is_series_head:
        raise ReminderTransitionError(
            "the next time of a repeating reminder is changed on the repeating reminder"
        )


def _next_state(
    status: ReminderStatus, fired_at: datetime | None, edit: ReminderEdit
) -> tuple[ReminderStatus, datetime | None]:
    if edit.due_at is not None and status is ReminderStatus.FIRED:
        # Re-arm: the scheduler claims scheduled rows by due_at.
        return ReminderStatus.SCHEDULED, None
    return status, fired_at


def updated_event(item: Reminder) -> OutboxCommand:
    """Identifier-only ``reminder.updated`` fact (contract: reminder-events.schema.json)."""

    return make_aggregate_command(
        REMINDER_TOPIC,
        event_command_id(item.id, item.status, item.version),
        "automation.reminder",
        item.id,
        identifiers=(
            ("eventType", UPDATED_EVENT),
            ("status", item.status.value),
            ("version", item.version),
        ),
    )


class _Telemetry:
    def __init__(self, metrics: MetadataMetrics | None, dependency: str) -> None:
        self.metrics = metrics
        self.dependency = dependency

    def conflict(self, name: str) -> None:
        if self.metrics is not None:
            self.metrics.increment(
                REMINDER_COMPONENT, name, dependency=self.dependency, outcome="conflict"
            )


class _MemoryEditor:
    def __init__(self, repository: MemoryReminderRepository) -> None:
        self.repository = repository
        self.telemetry = _Telemetry(repository.metrics, "reminder_store")

    def _is_series_head(self, reminder_id: UUID) -> bool:
        repo = self.repository
        found = repo._find_occurrence_by_reminder(reminder_id)  # pyright: ignore[reportPrivateUsage]
        if found is None:
            return False
        series = repo._series.get(found[1].series_id)  # pyright: ignore[reportPrivateUsage]
        return series is not None and series.next_reminder_id == reminder_id

    async def update(
        self, issuer: str, subject: str, reminder_id: UUID, edit: ReminderEdit, key: str
    ) -> Reminder:
        repo = self.repository
        async with repo._lock:  # pyright: ignore[reportPrivateUsage]
            item = repo._items.get(reminder_id)  # pyright: ignore[reportPrivateUsage]
            if item is None or (item.issuer, item.subject) != (issuer, subject):
                raise ReminderNotFound("reminder not found")
            fingerprint = edit.fingerprint(reminder_id)
            commands = repo._idempotency  # pyright: ignore[reportPrivateUsage]
            existing = commands.get((issuer, subject, key))
            if existing is not None:
                if existing[0] != fingerprint:
                    self.telemetry.conflict("reminder_idempotency_conflict_count")
                    raise ReminderIdempotencyConflict("idempotency key was already used")
                return existing[1]
            try:
                _check_editable(
                    item.status,
                    item.version,
                    edit,
                    is_series_head=self._is_series_head(reminder_id),
                )
            except ReminderVersionConflict:
                self.telemetry.conflict("reminder_version_conflict_count")
                raise
            now = repo._time()  # pyright: ignore[reportPrivateUsage]
            due = ensure_due_at_future(edit.due_at, now=now) if edit.due_at else item.due_at
            status, fired_at = _next_state(item.status, item.fired_at, edit)
            updated = replace(
                item,
                content=edit.content if edit.content is not None else item.content,
                due_at=due,
                status=status,
                fired_at=fired_at,
                version=item.version + 1,
                updated_at=now,
            )
            repo._items[reminder_id] = updated  # pyright: ignore[reportPrivateUsage]
            commands[(issuer, subject, key)] = (fingerprint, updated)
            repo.events.append(
                {
                    "topic": REMINDER_TOPIC,
                    "aggregateType": "automation.reminder",
                    "aggregateId": str(updated.id),
                    "eventType": UPDATED_EVENT,
                    "status": updated.status.value,
                    "version": str(updated.version),
                }
            )
            repo.audit.append(
                {
                    "action": "reminder.updated",
                    "resource": str(updated.id),
                    "metadata": edit.audit_metadata(updated),
                }
            )
            return updated


class _SqlEditor:
    def __init__(self, repository: SqlReminderRepository) -> None:
        self.repository = repository
        self.telemetry = _Telemetry(repository.metrics, "reminder_store")
        self.outbox = SqlOutboxRepository()

    async def _is_series_head(self, session: AsyncSession, reminder_id: UUID) -> bool:
        series_id = await session.scalar(
            select(ReminderOccurrenceRow.series_id).where(
                ReminderOccurrenceRow.reminder_id == reminder_id
            )
        )
        if series_id is None:
            return False
        head = await session.scalar(
            select(ReminderSeriesRow.next_reminder_id).where(ReminderSeriesRow.id == series_id)
        )
        return head == reminder_id

    async def update(
        self, issuer: str, subject: str, reminder_id: UUID, edit: ReminderEdit, key: str
    ) -> Reminder:
        repo = self.repository
        async with repo.sessions() as session, session.begin():
            await session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
                {"lock_key": _lock_key(issuer, subject, key)},
            )
            row = (
                await session.execute(
                    select(ReminderRow)
                    .where(
                        ReminderRow.id == reminder_id,
                        ReminderRow.principal_issuer == issuer,
                        ReminderRow.principal_subject == subject,
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if row is None:
                raise ReminderNotFound("reminder not found")
            # Same order as the memory adapter: ownership, then idempotency.
            fingerprint = edit.fingerprint(reminder_id)
            existing = await session.get(ReminderIdempotencyRow, (issuer, subject, key))
            if existing is not None:
                if existing.fingerprint != fingerprint:
                    self.telemetry.conflict("reminder_idempotency_conflict_count")
                    raise ReminderIdempotencyConflict("idempotency key was already used")
                return from_payload(existing.response, issuer=issuer, subject=subject)
            try:
                _check_editable(
                    ReminderStatus(row.status),
                    row.version,
                    edit,
                    is_series_head=await self._is_series_head(session, reminder_id),
                )
            except ReminderVersionConflict:
                self.telemetry.conflict("reminder_version_conflict_count")
                raise
            now = repo._time()  # pyright: ignore[reportPrivateUsage]
            if edit.due_at is not None:
                row.due_at = ensure_due_at_future(edit.due_at, now=now)
            if edit.content is not None:
                row.content = edit.content
            status, fired_at = _next_state(ReminderStatus(row.status), row.fired_at, edit)
            row.status, row.fired_at = status.value, fired_at
            row.version += 1
            row.updated_at = now
            item = _reminder_item(row)
            await self.outbox.stage_command(session, command=updated_event(item))
            principal = await repo._identities.resolve(  # pyright: ignore[reportPrivateUsage]
                session, issuer, subject
            )
            repo._audit.stage(  # pyright: ignore[reportPrivateUsage]
                session,
                principal.id,
                "reminder.updated",
                str(item.id),
                edit.audit_metadata(item),
            )
            session.add(
                ReminderIdempotencyRow(
                    principal_issuer=issuer,
                    principal_subject=subject,
                    idempotency_key=key,
                    fingerprint=fingerprint,
                    reminder_id=item.id,
                    response=as_payload(item),
                    created_at=now,
                )
            )
            return item


class ReminderEditor:
    """Edit use case bound to the composed reminder repository."""

    def __init__(self, repository: ReminderRepository) -> None:
        if isinstance(repository, MemoryReminderRepository):
            self._editor: _MemoryEditor | _SqlEditor = _MemoryEditor(repository)
        elif isinstance(repository, SqlReminderRepository):
            self._editor = _SqlEditor(repository)
        else:
            raise TypeError("reminder editing needs a reminder-owned repository")

    async def update(
        self,
        issuer: str,
        subject: str,
        reminder_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
        content: str | None = None,
        due_at: datetime | None = None,
    ) -> Reminder:
        if not issuer or not subject:
            raise ReminderValidationError("authenticated owner is required")
        edit = ReminderEdit.build(expected_version, content, due_at)
        return await self._editor.update(issuer, subject, reminder_id, edit, idempotency_key)


__all__ = ["ReminderEdit", "ReminderEditor", "UPDATE_OPERATION", "updated_event"]
