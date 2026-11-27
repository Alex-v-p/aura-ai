"""Delivery of a reminder notification, including a re-armed (snoozed) reminder.

A reminder has at most one notification (``uq_notification_reminder``).  When
the owner snoozes a fired reminder it becomes scheduled again and later fires
a second time; that firing re-delivers the same notification: status back to
``delivered`` (an acknowledged one becomes unread again), a new version and a
fresh ``delivered_at``.  A second firing at the very same instant is still a
duplicate and is skipped, which keeps the existing duplicate prevention.

Kept out of ``repository.py`` because that file is at its size ceiling.
"""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import text

from aura_core.domains.automation.notifications.public import (
    Notification,
    NotificationStatus,
    ReminderNotificationSource,
)
from aura_core.domains.automation.reminders.public import Reminder

# Insert the first delivery, or re-deliver after a re-armed reminder fired
# again.  ``WHERE`` keeps a same-instant duplicate a no-op (no row returned).
DELIVER_REMINDER_SQL = text(
    "INSERT INTO notifications (id, principal_issuer, principal_subject, reminder_id, status,"
    " version, created_at, updated_at, delivered_at)"
    " VALUES (:id, :issuer, :subject, :reminder_id, 'delivered', 1, :now, :now, :now)"
    " ON CONFLICT (reminder_id) DO UPDATE SET status = 'delivered',"
    " version = notifications.version + 1, updated_at = EXCLUDED.updated_at,"
    " delivered_at = EXCLUDED.delivered_at, acknowledged_at = NULL"
    " WHERE notifications.delivered_at < EXCLUDED.delivered_at"
    " RETURNING id, version"
)


def reminder_notification(
    existing: Notification | None, reminder: Reminder, now: datetime
) -> Notification | None:
    """Return the notification to deliver for a fired reminder, or None for a duplicate."""

    if existing is None:
        return Notification(
            uuid4(),
            reminder.issuer,
            reminder.subject,
            ReminderNotificationSource("reminder", reminder.id),
            NotificationStatus.DELIVERED,
            1,
            reminder.created_at,
            now,
            now,
        )
    if existing.delivered_at >= now:
        return None
    return replace(
        existing,
        status=NotificationStatus.DELIVERED,
        version=existing.version + 1,
        updated_at=now,
        delivered_at=now,
        acknowledged_at=None,
    )


def delivered_row(result: object | None, reminder: Reminder, now: datetime) -> Notification | None:
    """Build the delivered DTO from ``DELIVER_REMINDER_SQL``'s returned row."""

    if result is None:
        return None
    row = tuple(result)  # type: ignore[arg-type]
    return Notification(
        UUID(str(row[0])),
        reminder.issuer,
        reminder.subject,
        ReminderNotificationSource("reminder", reminder.id),
        NotificationStatus.DELIVERED,
        int(row[1]),
        reminder.created_at,
        now,
        now,
    )


__all__ = ["DELIVER_REMINDER_SQL", "delivered_row", "reminder_notification"]
