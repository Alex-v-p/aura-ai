"""Notification row mapping shared by the in-memory and PostgreSQL adapters.

Domain-internal. ``lifecycle_event_row`` is used by the SQL adapter's
``_stage_acknowledgement`` (single and bulk acknowledgement), so acknowledgement
events carry the complete source lineage that ``ck_notification_events_source``
requires; delivery paths still build their event rows inline.
"""

# Mapping declarations are kept close to their owned schema.
# ruff: noqa: E501

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

from aura_core.domains.automation.notifications.persistence import (
    NotificationEventRow,
    NotificationRow,
)
from aura_core.domains.automation.notifications.public import (
    BriefingNotificationSource,
    Notification,
    NotificationReplayEvent,
    NotificationSource,
    NotificationStatus,
    ReminderNotificationSource,
    ResearchNotificationSource,
    WorkflowNotificationSource,
)

_SOURCE_COLUMNS = (
    "reminder_id",
    "briefing_schedule_id",
    "briefing_occurrence_id",
    "briefing_result_id",
    "workflow_id",
    "workflow_revision_id",
    "workflow_instance_id",
    "workflow_step_ordinal",
    "workflow_step_execution_id",
    "workflow_result_id",
    "research_id",
)


def _now() -> datetime:
    return datetime.now(UTC)


def notification_from_row(row: NotificationRow | dict[str, object]) -> Notification:
    def value(name: str) -> object:
        return row[name] if isinstance(row, dict) else getattr(row, name)

    def stamp(name: str) -> datetime:
        item = value(name)
        return item.astimezone(UTC) if isinstance(item, datetime) else _now()

    acknowledged = value("acknowledged_at")
    source_kind = str(value("source_kind"))
    if source_kind == "reminder":
        reminder_id = value("reminder_id")
        if reminder_id is None:
            raise ValueError("reminder notification is missing its reminder source")
        source = ReminderNotificationSource("reminder", UUID(str(reminder_id)))
    elif source_kind == "briefing":
        schedule_id = value("briefing_schedule_id")
        occurrence_id = value("briefing_occurrence_id")
        result_id = value("briefing_result_id")
        if schedule_id is None or occurrence_id is None or result_id is None:
            raise ValueError("briefing notification is missing its result source")
        source = BriefingNotificationSource(
            "briefing", UUID(str(schedule_id)), UUID(str(occurrence_id)), UUID(str(result_id))
        )
    elif source_kind == "workflow":
        values = [
            value(name)
            for name in (
                "workflow_id", "workflow_revision_id", "workflow_instance_id",
                "workflow_step_ordinal", "workflow_step_execution_id", "workflow_result_id",
            )
        ]
        if any(item is None for item in values):
            raise ValueError("workflow notification is missing its lineage")
        source = WorkflowNotificationSource(
            "workflow", UUID(str(values[0])), UUID(str(values[1])), UUID(str(values[2])),
            int(str(values[3])), UUID(str(values[4])), UUID(str(values[5])),
        )
    elif source_kind == "research":
        source = ResearchNotificationSource("research", UUID(str(value("research_id"))))
    else:
        raise ValueError("unknown notification source")
    return Notification(
        UUID(str(value("id"))),
        str(value("principal_issuer")),
        str(value("principal_subject")),
        source,
        NotificationStatus(str(value("status"))),
        int(str(value("version"))),
        stamp("created_at"),
        stamp("updated_at"),
        stamp("delivered_at"),
        acknowledged.astimezone(UTC) if isinstance(acknowledged, datetime) else None,
    )


def replay_from_row(row: NotificationEventRow | dict[str, object]) -> NotificationReplayEvent:
    def value(name: str) -> object:
        return row[name] if isinstance(row, dict) else getattr(row, name)

    occurred = value("occurred_at")
    source_kind = str(value("source_kind"))
    if source_kind == "reminder":
        reminder_id = value("reminder_id")
        if reminder_id is None:
            raise ValueError("reminder notification event is missing its source")
        source = ReminderNotificationSource("reminder", UUID(str(reminder_id)))
    elif source_kind == "briefing":
        schedule_id = value("briefing_schedule_id")
        occurrence_id = value("briefing_occurrence_id")
        result_id = value("briefing_result_id")
        if schedule_id is None or occurrence_id is None or result_id is None:
            raise ValueError("briefing notification event is missing its source")
        source = BriefingNotificationSource(
            "briefing", UUID(str(schedule_id)), UUID(str(occurrence_id)), UUID(str(result_id))
        )
    elif source_kind == "workflow":
        values = [
            value(name)
            for name in (
                "workflow_id", "workflow_revision_id", "workflow_instance_id",
                "workflow_step_ordinal", "workflow_step_execution_id", "workflow_result_id",
            )
        ]
        if any(item is None for item in values):
            raise ValueError("workflow notification event is missing its lineage")
        source = WorkflowNotificationSource(
            "workflow", UUID(str(values[0])), UUID(str(values[1])), UUID(str(values[2])),
            int(str(values[3])), UUID(str(values[4])), UUID(str(values[5])),
        )
    elif source_kind == "research":
        source = ResearchNotificationSource("research", UUID(str(value("research_id"))))
    else:
        raise ValueError("unknown notification event source")
    return NotificationReplayEvent(
        UUID(str(value("id"))),
        UUID(str(value("notification_id"))),
        source,
        NotificationStatus(str(value("status"))),
        int(str(value("version"))),
        occurred.astimezone(UTC) if isinstance(occurred, datetime) else _now(),
    )


def source_columns(source: NotificationSource) -> dict[str, object]:
    """Return every source column, set only for the source's own kind."""

    columns: dict[str, object] = dict.fromkeys(_SOURCE_COLUMNS)
    if isinstance(source, ReminderNotificationSource):
        columns["reminder_id"] = source.reminder_id
    elif isinstance(source, BriefingNotificationSource):
        columns["briefing_schedule_id"] = source.briefing_schedule_id
        columns["briefing_occurrence_id"] = source.briefing_occurrence_id
        columns["briefing_result_id"] = source.briefing_result_id
    elif isinstance(source, WorkflowNotificationSource):
        columns["workflow_id"] = source.workflow_id
        columns["workflow_revision_id"] = source.workflow_revision_id
        columns["workflow_instance_id"] = source.workflow_instance_id
        columns["workflow_step_ordinal"] = source.workflow_step_ordinal
        columns["workflow_step_execution_id"] = source.workflow_step_execution_id
        columns["workflow_result_id"] = source.workflow_result_id
    else:
        columns["research_id"] = source.research_id
    return columns


def lifecycle_event_row(
    item: Notification, event_id: UUID, occurred_at: datetime
) -> NotificationEventRow:
    """Build the persisted replay event for one notification state change."""

    return NotificationEventRow(
        id=event_id,
        principal_issuer=item.issuer,
        principal_subject=item.subject,
        notification_id=item.id,
        source_kind=item.source.kind,
        status=item.status.value,
        version=item.version,
        occurred_at=occurred_at,
        **source_columns(item.source),
    )


__all__ = ["lifecycle_event_row", "notification_from_row", "replay_from_row", "source_columns"]
