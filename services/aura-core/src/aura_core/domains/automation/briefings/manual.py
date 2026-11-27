"""Admit one extra ("get one now") occurrence of a briefing schedule.

The occurrence is created already ``admitted`` and its wake command is staged
in the same transaction, exactly like a scheduler claim, so the briefing
worker runs it through the normal execution, settlement and delivery path.
The schedule itself is untouched: its version and ``nextDueAt`` stay as they
were, and the cadence keeps its one-occurrence-per-local-date identity (see
``triggers.py``).

Rules: the schedule must belong to the owner (404), must not be deleted (409),
must match ``expectedVersion`` (409), and must have no occurrence that is
queued, running, or due and waiting for the scheduler (409).  An occurrence
untouched for ``STALE_AFTER`` (15 minutes) no longer counts: it is abandoned
and left to ``recover_stale_claims``.  Active and
paused schedules are accepted.  Idempotency follows the other schedule
commands: the same key and body replay the stored occurrence payload, the same
key with another body is a 409.

Known limit: the 409 only looks at what exists when the request arrives.  The
scheduler's claim does not check for a manual occurrence, so a cadence
occurrence that comes due while a manual run is in progress still runs next to
it (two separate briefings).

``public.py`` and ``repository.py`` are at their size ceilings, so this use
case lives here and works directly against this domain's two adapters.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from time import monotonic
from typing import Any, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from aura_core.domains.automation.briefings.persistence import (
    BriefingOccurrenceRow,
    BriefingScheduleRow,
)
from aura_core.domains.automation.briefings.public import (
    BRIEFING_COMPONENT,
    BriefingIdempotencyConflict,
    BriefingNotFound,
    BriefingOccurrence,
    BriefingOccurrenceStatus,
    BriefingRepository,
    BriefingSchedule,
    BriefingScheduleStatus,
    BriefingSourceCompleteness,
    BriefingTransitionError,
    BriefingValidationError,
    BriefingVersionConflict,
    as_occurrence_event,
    as_occurrence_payload,
    command_fingerprint,
    owner_key,
)
from aura_core.domains.automation.briefings.repository import (
    MemoryBriefingRepository,
    SqlBriefingRepository,
    _replayed_command,  # pyright: ignore[reportPrivateUsage]
    _schedule_from_row,  # pyright: ignore[reportPrivateUsage]
    _stage_lifecycle_event,  # pyright: ignore[reportPrivateUsage]
    _store_command,  # pyright: ignore[reportPrivateUsage]
)
from aura_core.domains.automation.briefings.scheduler import briefing_wake_command
from aura_core.domains.automation.briefings.triggers import (
    MANUAL_ORIGIN,
    manual_occurrence_id,
)
from aura_core.platform.outbox import SqlOutboxRepository
from aura_core.platform.telemetry import MetadataMetrics, new_span_id

MANUAL_OPERATION = "schedule.manual_occurrence"
MANUAL_ADMIT_SPAN = "briefing.occurrence.manual_admit"
_BUSY = frozenset({BriefingOccurrenceStatus.ADMITTED, BriefingOccurrenceStatus.RUNNING})
# An occurrence untouched for this long is abandoned, not "on its way": the same
# window ``recover_stale_claims`` uses to settle stale claims as unknown (three
# times the 300 s BRIEFING_EXECUTION_DEADLINE_SECONDS).  Without it one stuck run
# would block "get one now" forever when the recovery sweep has not run yet.
STALE_AFTER = timedelta(minutes=15)


def _now() -> datetime:
    return datetime.now(UTC)


def _local_stamp(now: datetime, time_zone: str) -> tuple[date, time]:
    local = now.astimezone(ZoneInfo(time_zone))
    return local.date(), local.time().replace(microsecond=0)


def _check_schedule(status: BriefingScheduleStatus, version: int, expected: int) -> None:
    if status is BriefingScheduleStatus.DELETED:
        raise BriefingTransitionError("a deleted briefing schedule cannot run")
    if version != expected:
        raise BriefingVersionConflict("briefing schedule version is stale")


def _is_busy(item: BriefingOccurrence, now: datetime) -> bool:
    cutoff = now - STALE_AFTER
    if item.status in _BUSY:
        return item.updated_at > cutoff
    return item.status is BriefingOccurrenceStatus.SCHEDULED and cutoff < item.due_at <= now


def _error_class(error: Exception) -> str:
    if isinstance(error, BriefingNotFound):
        return "not_found"
    if isinstance(error, (BriefingVersionConflict, BriefingTransitionError)):
        return "conflict"
    if isinstance(error, BriefingIdempotencyConflict):
        return "idempotency"
    if isinstance(error, BriefingValidationError):
        return "validation"
    return "persistence"


def _record(
    metrics: MetadataMetrics | None,
    started: float,
    schedule_id: UUID,
    outcome: str,
    error_class: str | None = None,
) -> None:
    """Metadata-only telemetry for one owner-requested ("get one now") admission.

    Recorded on the briefing domain component with its own span operation and
    duration metric, so it never mixes with the scheduler's claim timings.
    """

    if metrics is None:
        return
    metrics.record_span(
        BRIEFING_COMPONENT,
        MANUAL_ADMIT_SPAN,
        (monotonic() - started) * 1000,
        trace_id=uuid4().hex,
        span_id=new_span_id(),
        parent_span_id=None,
        dependency="postgresql",
        outcome=outcome,
        error_class=error_class,
        briefing_schedule_id=str(schedule_id),
    )
    attributes: dict[str, str] = {"operation": "admission", "outcome": outcome}
    if error_class is not None:
        attributes["error_class"] = error_class
    metrics.increment(BRIEFING_COMPONENT, "briefing_outcome_count", **attributes)


def _new_occurrence(schedule: BriefingSchedule, sequence: int, now: datetime) -> BriefingOccurrence:
    local_date, local_time = _local_stamp(now, schedule.cadence.time_zone)
    return BriefingOccurrence(
        manual_occurrence_id(schedule.id, sequence),
        schedule.id,
        schedule.issuer,
        schedule.subject,
        sequence,
        BriefingOccurrenceStatus.ADMITTED,
        now,
        local_date,
        local_time,
        schedule.cadence.time_zone,
        BriefingSourceCompleteness.UNKNOWN,
        None,
        None,
        now,
        now,
        origin=MANUAL_ORIGIN,
    )


class _MemoryAdmission:
    def __init__(self, repository: MemoryBriefingRepository) -> None:
        self.repository = repository
        self.metrics = repository.metrics

    async def request_now(
        self, issuer: str, subject: str, schedule_id: UUID, expected_version: int, key: str
    ) -> BriefingOccurrence:
        repo = self.repository
        schedule = await repo.get_schedule(issuer, subject, schedule_id)
        payload = {"scheduleId": str(schedule_id), "expectedVersion": expected_version}
        commands: dict[Any, tuple[str, object]] = repo._commands  # pyright: ignore[reportPrivateUsage]
        previous = commands.get((issuer, subject, MANUAL_OPERATION, key))
        if previous is not None:
            if previous[0] != command_fingerprint(MANUAL_OPERATION, payload):
                raise BriefingIdempotencyConflict(
                    "idempotency key was already used for another command"
                )
            return cast(BriefingOccurrence, previous[1])
        _check_schedule(schedule.status, schedule.version, expected_version)
        now = _now()
        if any(
            item.schedule_id == schedule_id
            and item.id not in repo._history_deleted  # pyright: ignore[reportPrivateUsage]
            and _is_busy(item, now)
            for item in repo.occurrences.values()
        ):
            raise BriefingTransitionError("a briefing for this schedule is already being made")
        sequences = repo._sequence  # pyright: ignore[reportPrivateUsage]
        highest = max(
            [sequences.get(schedule_id, 0)]
            + [x.sequence for x in repo.occurrences.values() if x.schedule_id == schedule_id]
        )
        occurrence = _new_occurrence(schedule, highest + 1, now)
        repo.occurrences[occurrence.id] = occurrence
        sequences[schedule_id] = occurrence.sequence
        commands[(issuer, subject, MANUAL_OPERATION, key)] = (
            command_fingerprint(MANUAL_OPERATION, payload),
            occurrence,
        )
        await _stage_lifecycle_event(
            repo.lifecycle_events, None, as_occurrence_event(occurrence), schedule_id
        )
        return occurrence


class _SqlAdmission:
    def __init__(
        self, repository: SqlBriefingRepository, outbox: SqlOutboxRepository | None
    ) -> None:
        self.repository = repository
        self.metrics = repository.metrics
        self.outbox = outbox or SqlOutboxRepository()

    async def _busy(self, session: AsyncSession, schedule_id: UUID, now: datetime) -> bool:
        found = await session.scalar(
            select(BriefingOccurrenceRow.id)
            .where(
                BriefingOccurrenceRow.schedule_id == schedule_id,
                BriefingOccurrenceRow.deleted_at.is_(None),
                or_(
                    BriefingOccurrenceRow.status.in_([status.value for status in _BUSY])
                    & (BriefingOccurrenceRow.updated_at > now - STALE_AFTER),
                    (BriefingOccurrenceRow.status == BriefingOccurrenceStatus.SCHEDULED.value)
                    & (BriefingOccurrenceRow.due_at <= now)
                    & (BriefingOccurrenceRow.due_at > now - STALE_AFTER),
                ),
            )
            .limit(1)
        )
        return found is not None

    async def request_now(
        self, issuer: str, subject: str, schedule_id: UUID, expected_version: int, key: str
    ) -> BriefingOccurrence:
        payload = {"scheduleId": str(schedule_id), "expectedVersion": expected_version}
        fingerprint = command_fingerprint(MANUAL_OPERATION, payload)
        async with self.repository.sessions() as session, session.begin():
            row = await session.scalar(
                select(BriefingScheduleRow)
                .where(
                    BriefingScheduleRow.id == schedule_id,
                    BriefingScheduleRow.principal_issuer == issuer,
                    BriefingScheduleRow.principal_subject == subject,
                )
                .with_for_update()
            )
            if row is None:
                raise BriefingNotFound("briefing schedule not found")
            replayed = await _replayed_command(
                session,
                issuer=issuer,
                subject=subject,
                operation=MANUAL_OPERATION,
                idempotency_key=key,
                fingerprint=fingerprint,
            )
            if replayed is not None:
                return _occurrence_from_payload(replayed, issuer, subject)
            schedule = _schedule_from_row(row)
            _check_schedule(schedule.status, schedule.version, expected_version)
            now = _now()
            if await self._busy(session, schedule_id, now):
                raise BriefingTransitionError("a briefing for this schedule is already being made")
            highest = await session.scalar(
                select(func.max(BriefingOccurrenceRow.occurrence_sequence)).where(
                    BriefingOccurrenceRow.schedule_id == schedule_id
                )
            )
            occurrence = _new_occurrence(schedule, int(highest or 0) + 1, now)
            session.add(
                BriefingOccurrenceRow(
                    id=occurrence.id,
                    schedule_id=schedule_id,
                    principal_issuer=issuer,
                    principal_subject=subject,
                    occurrence_sequence=occurrence.sequence,
                    status=occurrence.status.value,
                    origin=occurrence.origin,
                    due_at=occurrence.due_at,
                    due_local_date=occurrence.due_local_date,
                    due_local_time=occurrence.due_local_time.strftime("%H:%M:%S"),
                    time_zone=occurrence.time_zone,
                    source_completeness=occurrence.source_completeness.value,
                    version=occurrence.version,
                    created_at=now,
                    updated_at=now,
                )
            )
            await session.flush()
            await _stage_lifecycle_event(
                self.repository.lifecycle_events,
                session,
                as_occurrence_event(occurrence),
                schedule_id,
            )
            await self.outbox.stage_command(session, command=briefing_wake_command(occurrence))
            _store_command(
                session,
                issuer=issuer,
                subject=subject,
                operation=MANUAL_OPERATION,
                idempotency_key=key,
                fingerprint=fingerprint,
                response=as_occurrence_payload(occurrence),
            )
            return occurrence


def _occurrence_from_payload(
    payload: dict[str, object], issuer: str, subject: str
) -> BriefingOccurrence:
    def stamp(name: str) -> datetime | None:
        value = payload.get(name)
        return datetime.fromisoformat(str(value)) if value is not None else None

    return BriefingOccurrence(
        UUID(str(payload["id"])),
        UUID(str(payload["scheduleId"])),
        issuer,
        subject,
        int(str(payload["sequence"])),
        BriefingOccurrenceStatus(str(payload["status"])),
        datetime.fromisoformat(str(payload["dueAt"])),
        date.fromisoformat(str(payload["dueLocalDate"])),
        time.fromisoformat(str(payload["dueLocalTime"])),
        str(payload["timeZone"]),
        BriefingSourceCompleteness(str(payload["sourceCompleteness"])),
        UUID(str(payload["runId"])) if payload.get("runId") else None,
        UUID(str(payload["resultId"])) if payload.get("resultId") else None,
        datetime.fromisoformat(str(payload["createdAt"])),
        datetime.fromisoformat(str(payload["updatedAt"])),
        stamp("startedAt"),
        stamp("finishedAt"),
        int(str(payload["version"])),
        str(payload.get("trigger", MANUAL_ORIGIN)),
    )


class ManualBriefingAdmission:
    """ "Get one now" use case bound to the composed briefing repository."""

    def __init__(
        self, repository: BriefingRepository, *, outbox: SqlOutboxRepository | None = None
    ) -> None:
        if isinstance(repository, MemoryBriefingRepository):
            self._admission: _MemoryAdmission | _SqlAdmission = _MemoryAdmission(repository)
        elif isinstance(repository, SqlBriefingRepository):
            self._admission = _SqlAdmission(repository, outbox)
        else:
            raise TypeError("manual briefing admission needs a briefing-owned repository")

    async def request_now(
        self,
        issuer: str,
        subject: str,
        schedule_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
    ) -> BriefingOccurrence:
        started = monotonic()
        try:
            owner_key(issuer, subject)
            if expected_version < 1:
                raise BriefingValidationError("expectedVersion must be positive")
            occurrence = await self._admission.request_now(
                issuer, subject, schedule_id, expected_version, idempotency_key
            )
        except Exception as error:
            _record(self._admission.metrics, started, schedule_id, "error", _error_class(error))
            raise
        _record(self._admission.metrics, started, schedule_id, "ok")
        return occurrence


__all__ = ["MANUAL_ADMIT_SPAN", "MANUAL_OPERATION", "STALE_AFTER", "ManualBriefingAdmission"]
