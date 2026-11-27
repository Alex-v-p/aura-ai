"""Owner-facing JSON projections of recurring reminders and their occurrences.

Moved out of the HTTP route module unchanged so the transport stays under its
size budget; the wire shape is the committed ``ReminderSeries`` and
``ReminderSeriesOccurrence`` contract.  Re-exported by ``public.py``.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from aura_core.domains.automation.reminders.recurrence import RecurrenceFrequency, RecurrenceRule

if TYPE_CHECKING:  # public.py re-exports these projections, so no runtime import back
    from aura_core.domains.automation.reminders.public import ReminderOccurrence, ReminderSeries


def readable_rule(rule: RecurrenceRule) -> str:
    """Build a stable, private-owner-facing description of a rule."""

    interval = rule.interval
    if rule.frequency is RecurrenceFrequency.DAILY:
        unit = "day" if interval == 1 else "days"
        return f"Every {interval} {unit}"
    names = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
    days = ", ".join(names[day - 1] for day in rule.weekdays)
    if rule.frequency is RecurrenceFrequency.SELECTED_WEEKDAY:
        unit = "week" if interval == 1 else "weeks"
        return f"Every {interval} {unit} on {days}"
    if rule.frequency is RecurrenceFrequency.WEEKLY:
        unit = "week" if interval == 1 else "weeks"
        return f"Every {interval} {unit} on {days}"
    unit = "month" if interval == 1 else "months"
    return f"Every {interval} {unit} on day {rule.month_day}"


def as_series_payload(item: ReminderSeries) -> dict[str, object]:
    recurrence = item.rule.to_payload()
    recurrence["localStart"] = item.local_start.isoformat()
    recurrence["timeZone"] = item.timezone
    return {
        "id": str(item.id),
        "content": item.content,
        "recurrence": recurrence,
        "readableRule": readable_rule(item.rule),
        "timeZone": item.timezone,
        "localStart": item.local_start.isoformat(),
        "nextOccurrence": item.next_due_at.isoformat() if item.next_due_at else None,
        "nextReminderId": str(item.next_reminder_id) if item.next_reminder_id else None,
        "count": item.rule.count,
        "endDate": item.rule.end_date.isoformat() if item.rule.end_date else None,
        "status": item.status.value,
        "version": item.version,
        "createdAt": item.created_at.isoformat(),
        "updatedAt": item.updated_at.isoformat(),
        "missedCount": item.missed_count,
        "occurrenceCount": item.occurrence_count,
        "pausedAt": item.paused_at.isoformat() if item.paused_at else None,
        "completedAt": item.completed_at.isoformat() if item.completed_at else None,
        "canceledAt": item.canceled_at.isoformat() if item.canceled_at else None,
    }


def as_series_occurrence_payload(item: ReminderOccurrence) -> dict[str, object]:
    occurred_at = item.fired_at or item.completed_at or item.skipped_at
    if occurred_at is None and item.status.value in {
        "replaced",
        "paused-window",
        "series-canceled",
    }:
        occurred_at = item.updated_at
    return {
        "id": str(item.id),
        "seriesId": str(item.series_id),
        "reminderId": str(item.reminder_id),
        "sequence": item.sequence,
        "outcome": item.status.value,
        "localDueAt": item.local_due_at.isoformat(),
        "dueAt": item.due_at.isoformat(),
        "occurredAt": occurred_at.isoformat() if occurred_at else None,
        "createdAt": item.created_at.isoformat(),
        "updatedAt": item.updated_at.isoformat(),
        "skippedAt": item.skipped_at.isoformat() if item.skipped_at else None,
        "firedAt": item.fired_at.isoformat() if item.fired_at else None,
        "completedAt": item.completed_at.isoformat() if item.completed_at else None,
    }


__all__ = ["as_series_occurrence_payload", "as_series_payload", "readable_rule"]
