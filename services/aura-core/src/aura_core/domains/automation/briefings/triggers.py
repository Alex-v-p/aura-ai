"""How a briefing occurrence came to exist: the daily cadence or a manual request.

Scheduled occurrences keep their stable one-per-local-date identity
(``occurrence_id(schedule, date)``).  A manual "get one now" occurrence
(``origin == "manual"``, persisted in ``briefing_occurrences.origin``) has its
own identity derived from its per-schedule sequence, never takes part in the
local-date uniqueness, and may run while the schedule is paused.  The
predicates here are shared by the repository adapters, the admission
revalidator and the manual admission use case so all of them agree.
"""

from __future__ import annotations

from datetime import date
from typing import Final
from uuid import UUID, uuid5

from sqlalchemy import and_, or_, select
from sqlalchemy.sql import Select
from sqlalchemy.sql.elements import ColumnElement

from aura_core.domains.automation.briefings.persistence import (
    BriefingOccurrenceRow,
    BriefingScheduleRow,
)
from aura_core.domains.automation.briefings.public import (
    BRIEFING_ID_NAMESPACE,
    BriefingOccurrence,
    BriefingScheduleStatus,
)

SCHEDULED_ORIGIN: Final = "scheduled"
MANUAL_ORIGIN: Final = "manual"


def manual_occurrence_id(schedule_id: UUID, sequence: int) -> UUID:
    """Return the stable identity of the manual occurrence with ``sequence``."""

    return uuid5(BRIEFING_ID_NAMESPACE, f"manual-occurrence:{schedule_id}:{sequence}")


def is_manual_occurrence(occurrence: BriefingOccurrence | object | None) -> bool:
    """``BriefingOccurrence.origin`` is the one source of truth (SQL and memory)."""

    return getattr(occurrence, "origin", None) == MANUAL_ORIGIN


def admits(status: BriefingScheduleStatus, occurrence: BriefingOccurrence | object | None) -> bool:
    """Whether a schedule in ``status`` may still run ``occurrence``."""

    if status is BriefingScheduleStatus.ACTIVE:
        return True
    return status is BriefingScheduleStatus.PAUSED and is_manual_occurrence(occurrence)


def admissible() -> ColumnElement[bool]:
    """SQL form of :func:`admits` for a join of occurrence and schedule rows."""

    return or_(
        BriefingScheduleRow.status == BriefingScheduleStatus.ACTIVE.value,
        and_(
            BriefingScheduleRow.status == BriefingScheduleStatus.PAUSED.value,
            BriefingOccurrenceRow.origin == MANUAL_ORIGIN,
        ),
    )


def scheduled_on(schedule_id: UUID, local_date: date) -> Select[tuple[BriefingOccurrenceRow]]:
    """Select the cadence occurrence of one local date (manual ones excluded)."""

    return select(BriefingOccurrenceRow).where(
        BriefingOccurrenceRow.schedule_id == schedule_id,
        BriefingOccurrenceRow.due_local_date == local_date,
        BriefingOccurrenceRow.origin == SCHEDULED_ORIGIN,
    )


__all__ = [
    "MANUAL_ORIGIN",
    "SCHEDULED_ORIGIN",
    "admissible",
    "admits",
    "is_manual_occurrence",
    "manual_occurrence_id",
    "scheduled_on",
]
