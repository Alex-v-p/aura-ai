"""In-memory and PostgreSQL notification repositories.

The PostgreSQL delivery operation owns the single transaction that claims due
reminders, fires them, creates the inbox row, persists the replay cursor, and
stages the identifier-only reminder event.  This keeps scheduler entrypoints
thin and makes a crash before commit safe to retry.
"""

# Repository SQL and DTO constructors stay adjacent for transaction auditing.
# ruff: noqa: E501

from __future__ import annotations

import asyncio
import hashlib
import json
from collections.abc import AsyncIterator, Callable
from datetime import UTC, datetime
from time import monotonic
from typing import cast
from uuid import UUID, uuid4

from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from aura_core.domains.automation.notifications.persistence import (
    NotificationEventRow,
    NotificationIdempotencyRow,
    NotificationRow,
)
from aura_core.domains.automation.notifications.public import (
    NOTIFICATION_BULK_ACKNOWLEDGE_LIMIT,
    NOTIFICATION_TOPIC,
    BriefingNotificationSource,
    CreateBriefingNotification,
    CreateResearchNotification,
    CreateWorkflowNotification,
    DueDeliveryResult,
    Notification,
    NotificationBulkAcknowledgement,
    NotificationIdempotencyConflict,
    NotificationNotFound,
    NotificationPage,
    NotificationReplayEvent,
    NotificationStatus,
    NotificationVersionConflict,
    NotificationView,
    ReminderNotificationSource,
    ResearchNotificationSource,
    WorkflowNotificationSource,
    as_payload,
    decode_cursor,
    encode_cursor,
)
from aura_core.domains.automation.notifications.rows import (
    lifecycle_event_row,
    notification_from_row,
    replay_from_row,
)
from aura_core.domains.automation.reminders.public import (
    REMINDER_TOPIC,
    ReminderDeliveryPort,
    ReminderStatus,
    event_command_id,
)
from aura_core.domains.governance.audit.public import SqlAuditRepository
from aura_core.domains.governance.identity.public import SqlIdentityRepository
from aura_core.platform.outbox import SqlOutboxRepository, make_aggregate_command
from aura_core.platform.telemetry import MetadataMetrics, new_span_id

SCHEDULER_COMPONENT = "aura.automation.reminder_scheduler"
# A bulk command targets no single notification; its idempotency row uses the nil UUID.
_BULK_COMMAND_TARGET = UUID(int=0)
_notification = notification_from_row
_replay = replay_from_row


def _now() -> datetime:
    return datetime.now(UTC)


def _owner(issuer: str, subject: str) -> tuple[str, str]:
    if not issuer or not subject:
        raise ValueError("authenticated owner is required")
    return issuer, subject


def _idempotency_lock_key(issuer: str, subject: str, idempotency_key: str) -> str:
    """Return a stable, NUL-free advisory-lock key for one owner command."""

    encoded = json.dumps(
        [issuer, subject, idempotency_key],
        ensure_ascii=True,
        separators=(",", ":"),
    )
    return f"aura.notification:{encoded}"


def _delivery_has_work(
    *,
    due_count: int,
    fired_count: int,
    duplicate_count: int,
    generated_count: int,
    skipped_count: int,
    missed_count: int,
) -> bool:
    """Classify a delivery transaction without observing an idle poll."""

    return any(
        value > 0
        for value in (
            due_count,
            fired_count,
            duplicate_count,
            generated_count,
            skipped_count,
            missed_count,
        )
    )


def _notification_from_response(
    response: dict[str, object], issuer: str, subject: str
) -> Notification:
    def stamp(name: str) -> datetime:
        return datetime.fromisoformat(str(response[name])).astimezone(UTC)

    acknowledged = response.get("acknowledgedAt")
    source_payload = response.get("source")
    if not isinstance(source_payload, dict):
        schedule_id = response.get("briefingScheduleId")
        occurrence_id = response.get("briefingOccurrenceId")
        result_id = response.get("briefingResultId")
        if schedule_id is not None and occurrence_id is not None and result_id is not None:
            source = BriefingNotificationSource(
                "briefing", UUID(str(schedule_id)), UUID(str(occurrence_id)), UUID(str(result_id))
            )
        elif response.get("workflowId") is not None:
            source = WorkflowNotificationSource(
                "workflow", UUID(str(response["workflowId"])),
                UUID(str(response["workflowRevisionId"])),
                UUID(str(response["workflowInstanceId"])),
                int(str(response["workflowStepOrdinal"])),
                UUID(str(response["workflowStepExecutionId"])),
            UUID(str(response["workflowResultId"])),
            )
        elif response.get("researchId") is not None:
            source = ResearchNotificationSource("research", UUID(str(response["researchId"])))
        else:
            reminder_id = response.get("reminderId")
            if reminder_id is None:
                raise ValueError("notification response is missing its source")
            source = ReminderNotificationSource("reminder", UUID(str(reminder_id)))
    elif (typed_source := cast(dict[str, object], source_payload)).get("kind") == "reminder":
        source = ReminderNotificationSource("reminder", UUID(str(typed_source["reminderId"])))
    elif typed_source.get("kind") == "briefing":
        source = BriefingNotificationSource(
            "briefing",
            UUID(str(typed_source["briefingScheduleId"])),
            UUID(str(typed_source["briefingOccurrenceId"])),
            UUID(str(typed_source["briefingResultId"])),
        )
    elif typed_source.get("kind") == "workflow":
        source = WorkflowNotificationSource(
            "workflow", UUID(str(typed_source["workflowId"])),
            UUID(str(typed_source["workflowRevisionId"])),
            UUID(str(typed_source["workflowInstanceId"])),
            int(str(typed_source["workflowStepOrdinal"])),
            UUID(str(typed_source["workflowStepExecutionId"])),
            UUID(str(typed_source["workflowResultId"])),
        )
    elif typed_source.get("kind") == "research":
        source = ResearchNotificationSource("research", UUID(str(typed_source["researchId"])))
    else:
        raise ValueError("unknown notification response source")
    return Notification(
        UUID(str(response["id"])),
        issuer,
        subject,
        source,
        NotificationStatus(str(response["status"])),
        int(str(response["version"])),
        stamp("createdAt"),
        stamp("updatedAt"),
        stamp("deliveredAt"),
        datetime.fromisoformat(str(acknowledged)).astimezone(UTC)
        if acknowledged is not None
        else None,
    )


def _fingerprint(operation: str, notification_id: UUID, expected_version: int) -> str:
    return hashlib.sha256(
        json.dumps(
            {
                "operation": operation,
                "notificationId": str(notification_id),
                "expectedVersion": expected_version,
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


def _bulk_fingerprint(delivered_up_to: datetime | None, limit: int) -> str:
    cutoff = delivered_up_to.astimezone(UTC).isoformat() if delivered_up_to else None
    body = {"operation": "acknowledge_all", "deliveredUpTo": cutoff, "limit": limit}
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def _bulk_from_response(response: dict[str, object]) -> NotificationBulkAcknowledgement:
    return NotificationBulkAcknowledgement(
        int(str(response["acknowledgedCount"])),
        int(str(response["unacknowledgedCount"])),
        bool(response["hasMore"]),
    )


def _briefing_fingerprint(
    briefing_schedule_id: UUID,
    briefing_occurrence_id: UUID,
    briefing_result_id: UUID,
) -> str:
    return hashlib.sha256(
        json.dumps(
            {
                "operation": "create_briefing_notification",
                "briefingScheduleId": str(briefing_schedule_id),
                "briefingOccurrenceId": str(briefing_occurrence_id),
                "briefingResultId": str(briefing_result_id),
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode()
    ).hexdigest()


class MemoryNotificationRepository:
    """Deterministic composition used by API and scheduler unit tests."""

    def __init__(
        self,
        reminder_repository: ReminderDeliveryPort | None = None,
        *,
        clock: Callable[[], datetime] | None = None,
        metrics: MetadataMetrics | None = None,
    ) -> None:
        self.reminder_repository = reminder_repository
        self._clock = clock or _now
        self.metrics = metrics
        self._items: dict[UUID, Notification] = {}
        self._events: list[NotificationReplayEvent] = []
        self._idempotency: dict[tuple[str, str, str], tuple[str, Notification]] = {}
        self._bulk_idempotency: dict[
            tuple[str, str, str], tuple[str, NotificationBulkAcknowledgement]
        ] = {}
        self._lock = asyncio.Lock()
        self._wake = asyncio.Event()
        self._last_wakeup_id: UUID | None = None

    def _time(self) -> datetime:
        current = self._clock()
        return current.astimezone(UTC) if current.tzinfo else current.replace(tzinfo=UTC)

    def _metric(self, name: str, **values: str) -> None:
        if self.metrics is not None:
            self.metrics.increment(SCHEDULER_COMPONENT, name, **values)

    async def notify_wakeup(self, event_id: UUID) -> None:
        self._last_wakeup_id = event_id
        self._wake.set()
        self._wake = asyncio.Event()

    async def wait_for_wakeup(self, timeout: float = 15.0) -> bool:
        wake = self._wake
        try:
            await asyncio.wait_for(wake.wait(), timeout=timeout)
        except TimeoutError:
            return False
        return True

    async def list(
        self,
        issuer: str,
        subject: str,
        *,
        view: NotificationView = NotificationView.ALL,
        status: NotificationStatus | None = None,
        limit: int,
        cursor: str | None = None,
    ) -> NotificationPage:
        issuer, subject = _owner(issuer, subject)
        stamp_id = decode_cursor(cursor, issuer, subject) if cursor else None
        values = [
            item
            for item in self._items.values()
            if (item.issuer, item.subject) == (issuer, subject)
        ]
        if view is NotificationView.UNREAD or status is NotificationStatus.DELIVERED:
            values = [item for item in values if item.status is NotificationStatus.DELIVERED]
        elif status is NotificationStatus.ACKNOWLEDGED:
            values = [item for item in values if item.status is NotificationStatus.ACKNOWLEDGED]
        values.sort(key=lambda item: (item.created_at, item.id), reverse=True)
        if stamp_id:
            stamp, item_id = stamp_id
            values = [item for item in values if (item.created_at, item.id) < (stamp, item_id)]
        page = values[:limit]
        next_cursor = None
        if len(values) > limit and page:
            item = page[-1]
            next_cursor = encode_cursor(issuer, subject, item.created_at, item.id)
        unacknowledged = sum(
            item.status is NotificationStatus.DELIVERED
            for item in self._items.values()
            if (item.issuer, item.subject) == (issuer, subject)
        )
        return NotificationPage(tuple(page), next_cursor, unacknowledged)

    async def get(self, issuer: str, subject: str, notification_id: UUID) -> Notification:
        issuer, subject = _owner(issuer, subject)
        item = self._items.get(notification_id)
        if item is None or (item.issuer, item.subject) != (issuer, subject):
            raise NotificationNotFound("notification not found")
        return item

    async def acknowledge(
        self,
        issuer: str,
        subject: str,
        notification_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
    ) -> Notification:
        issuer, subject = _owner(issuer, subject)
        async with self._lock:
            item = await self.get(issuer, subject, notification_id)
            fingerprint = _fingerprint("acknowledge", notification_id, expected_version)
            existing = self._idempotency.get((issuer, subject, idempotency_key))
            if (issuer, subject, idempotency_key) in self._bulk_idempotency:
                raise NotificationIdempotencyConflict("idempotency key was already used")
            if existing:
                if existing[0] != fingerprint:
                    raise NotificationIdempotencyConflict("idempotency key was already used")
                return existing[1]
            if item.version != expected_version:
                raise NotificationVersionConflict("notification version does not match")
            if item.status is NotificationStatus.ACKNOWLEDGED:
                raise NotificationVersionConflict("notification is already acknowledged")
            updated = self._acknowledged(item, self._time())
            self._idempotency[(issuer, subject, idempotency_key)] = (fingerprint, updated)
            self._wake.set()
            self._wake = asyncio.Event()
            return updated

    def _acknowledged(self, item: Notification, now: datetime) -> Notification:
        updated = Notification(
            item.id, item.issuer, item.subject, item.source,
            NotificationStatus.ACKNOWLEDGED, item.version + 1,
            item.created_at, now, item.delivered_at, now,
        )
        self._items[item.id] = updated
        self._events.append(
            NotificationReplayEvent(uuid4(), updated.id, updated.source, updated.status, updated.version, now)
        )
        return updated

    async def acknowledge_all(
        self,
        issuer: str,
        subject: str,
        *,
        delivered_up_to: datetime | None,
        idempotency_key: str,
        limit: int = NOTIFICATION_BULK_ACKNOWLEDGE_LIMIT,
    ) -> NotificationBulkAcknowledgement:
        issuer, subject = _owner(issuer, subject)
        key = (issuer, subject, idempotency_key)
        fingerprint = _bulk_fingerprint(delivered_up_to, limit)
        async with self._lock:
            existing = self._bulk_idempotency.get(key)
            if key in self._idempotency or (existing and existing[0] != fingerprint):
                raise NotificationIdempotencyConflict("idempotency key was already used")
            if existing:
                return existing[1]
            unread = [
                item for item in self._items.values()
                if (item.issuer, item.subject) == (issuer, subject)
                and item.status is NotificationStatus.DELIVERED
            ]
            eligible = sorted(
                (item for item in unread if delivered_up_to is None or item.delivered_at <= delivered_up_to),
                key=lambda item: (item.delivered_at, item.id),
            )
            now = self._time()
            for item in eligible[:limit]:
                self._acknowledged(item, now)
            acknowledged = min(len(eligible), limit)
            result = NotificationBulkAcknowledgement(
                acknowledged, len(unread) - acknowledged, len(eligible) > limit
            )
            self._bulk_idempotency[key] = (fingerprint, result)
            if acknowledged:
                self._wake.set()
                self._wake = asyncio.Event()
            return result

    async def create_briefing_notification(
        self, command: CreateBriefingNotification
    ) -> Notification:
        issuer, subject = _owner(command.issuer, command.subject)
        async with self._lock:
            fingerprint = _briefing_fingerprint(
                command.briefing_schedule_id,
                command.briefing_occurrence_id,
                command.briefing_result_id,
            )
            existing = self._idempotency.get((issuer, subject, command.idempotency_key))
            if existing:
                if existing[0] != fingerprint:
                    raise NotificationIdempotencyConflict("idempotency key was already used")
                return existing[1]
            duplicate = next(
                (
                    item
                    for item in self._items.values()
                    if (item.issuer, item.subject) == (issuer, subject)
                    and item.briefing_result_id == command.briefing_result_id
                ),
                None,
            )
            if duplicate is not None:
                self._idempotency[(issuer, subject, command.idempotency_key)] = (
                    fingerprint,
                    duplicate,
                )
                return duplicate
            now = self._time()
            notification = Notification(
                uuid4(),
                issuer,
                subject,
                BriefingNotificationSource(
                    "briefing",
                    command.briefing_schedule_id,
                    command.briefing_occurrence_id,
                    command.briefing_result_id,
                ),
                NotificationStatus.DELIVERED,
                1,
                now,
                now,
                now,
            )
            self._items[notification.id] = notification
            self._events.append(
                NotificationReplayEvent(
                    uuid4(),
                    notification.id,
                    notification.source,
                    notification.status,
                    notification.version,
                    now,
                )
            )
            self._idempotency[(issuer, subject, command.idempotency_key)] = (
                fingerprint,
                notification,
            )
            self._wake.set()
            self._wake = asyncio.Event()
            return notification

    async def create_workflow_notification(
        self, command: CreateWorkflowNotification
    ) -> Notification:
        issuer, subject = _owner(command.issuer, command.subject)
        source = WorkflowNotificationSource(
            "workflow", command.workflow_id, command.workflow_revision_id,
            command.workflow_instance_id, command.workflow_step_ordinal,
            command.workflow_step_execution_id, command.workflow_result_id,
        )
        fingerprint = hashlib.sha256(json.dumps(source.payload(), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        async with self._lock:
            existing = self._idempotency.get((issuer, subject, command.idempotency_key))
            if existing is not None:
                if existing[0] != fingerprint:
                    raise NotificationIdempotencyConflict("notification idempotency key was already used")
                return existing[1]
            duplicate = next((item for item in self._items.values() if item.issuer == issuer and item.subject == subject and item.workflow_result == command.workflow_result_id), None)
            if duplicate is not None:
                self._idempotency[(issuer, subject, command.idempotency_key)] = (fingerprint, duplicate)
                return duplicate
            now = self._time()
            item = Notification(uuid4(), issuer, subject, source, NotificationStatus.DELIVERED, 1, now, now, now)
            self._items[item.id] = item
            self._events.append(NotificationReplayEvent(uuid4(), item.id, source, item.status, item.version, now))
            self._idempotency[(issuer, subject, command.idempotency_key)] = (fingerprint, item)
            self._wake.set()
            self._wake = asyncio.Event()
            return item

    async def create_research_notification(
        self, command: CreateResearchNotification
    ) -> Notification:
        issuer, subject = _owner(command.issuer, command.subject)
        source = ResearchNotificationSource("research", command.research_id)
        fingerprint = hashlib.sha256(
            json.dumps(source.payload(), sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()
        async with self._lock:
            existing = self._idempotency.get((issuer, subject, command.idempotency_key))
            if existing is not None:
                if existing[0] != fingerprint:
                    raise NotificationIdempotencyConflict("notification idempotency key was already used")
                return existing[1]
            duplicate = next(
                (
                    item for item in self._items.values()
                    if item.issuer == issuer and item.subject == subject
                    and isinstance(item.source, ResearchNotificationSource)
                    and item.source.research_id == command.research_id
                ),
                None,
            )
            if duplicate is not None:
                self._idempotency[(issuer, subject, command.idempotency_key)] = (fingerprint, duplicate)
                return duplicate
            current = self._time()
            item = Notification(
                uuid4(), issuer, subject, source, NotificationStatus.DELIVERED,
                1, current, current, current,
            )
            self._items[item.id] = item
            self._events.append(NotificationReplayEvent(uuid4(), item.id, source, item.status, item.version, current))
            self._idempotency[(issuer, subject, command.idempotency_key)] = (fingerprint, item)
            self._wake.set()
            self._wake = asyncio.Event()
            return item

    async def deliver_due(self, *, limit: int = 100) -> DueDeliveryResult:
        if not 1 <= limit <= 100:
            raise ValueError("notification delivery batch must contain 1 to 100 reminders")
        async with self._lock:
            now = self._time()
            delivery = self.reminder_repository
            if delivery is None:
                raise RuntimeError("reminder delivery port is not configured")
            delivery_result = await delivery.fire_due_result(now=now, limit=limit)
            fired_reminders = delivery_result.reminders
            fired: list[Notification] = []
            duplicates = 0
            for reminder in fired_reminders:
                existing = next(
                    (item for item in self._items.values() if item.reminder_id == reminder.id), None
                )
                if existing is not None:
                    duplicates += 1
                    continue
                notification = Notification(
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
                self._items[notification.id] = notification
                self._events.append(
                    NotificationReplayEvent(
                        uuid4(),
                        notification.id,
                        notification.source,
                        notification.status,
                        notification.version,
                        now,
                    )
                )
                fired.append(notification)
            if fired:
                self._wake.set()
                self._wake = asyncio.Event()
            lag = max(
                (max(0.0, (now - item.due_at).total_seconds() * 1000) for item in fired_reminders),
                default=0.0,
            )
            if duplicates:
                if self.metrics is not None:
                    self.metrics.observe(
                        SCHEDULER_COMPONENT,
                        "reminder_duplicate_prevention_count",
                        float(duplicates),
                        outcome="duplicate",
                    )
            generated = delivery_result.generated_count
            skipped = delivery_result.skipped_count
            missed = delivery_result.missed_count
            has_work = _delivery_has_work(
                due_count=len(fired_reminders),
                fired_count=len(fired),
                duplicate_count=duplicates,
                generated_count=generated,
                skipped_count=skipped,
                missed_count=missed,
            )
            if self.metrics is not None and has_work:
                if fired:
                    self.metrics.increment(
                        SCHEDULER_COMPONENT,
                        "reminder_fired_count",
                        outcome="ok",
                    )
                for metric, value in (
                    ("reminder_occurrence_generated_count", generated),
                    ("reminder_occurrence_skipped_count", skipped),
                    ("reminder_occurrence_missed_count", missed),
                ):
                    self.metrics.observe(
                        SCHEDULER_COMPONENT,
                        metric,
                        float(value),
                        outcome="ok",
                    )
            return DueDeliveryResult(
                tuple(fired), len(fired_reminders), duplicates, lag, generated, skipped, missed
            )

    async def replay(
        self, issuer: str, subject: str, *, after: UUID | None = None
    ) -> tuple[NotificationReplayEvent, ...]:
        issuer, subject = _owner(issuer, subject)
        events = [
            event
            for event in self._events
            if (
                self._items[event.notification_id].issuer,
                self._items[event.notification_id].subject,
            )
            == (issuer, subject)
        ]
        if after is None:
            return tuple(events)
        positions = [index for index, event in enumerate(events) if event.id == after]
        return tuple(events[positions[0] + 1 :]) if positions else tuple()

    async def fire_due(self, *, limit: int = 100) -> DueDeliveryResult:
        return await self.deliver_due(limit=limit)

    async def cursor_is_authorized(self, issuer: str, subject: str, event_id: UUID) -> bool:
        issuer, subject = _owner(issuer, subject)
        return any(
            event.id == event_id
            and (
                self._items[event.notification_id].issuer,
                self._items[event.notification_id].subject,
            )
            == (issuer, subject)
            for event in self._events
        )

    async def stream(
        self, issuer: str, subject: str, *, after: UUID | None = None
    ) -> AsyncIterator[NotificationReplayEvent]:
        cursor = after
        while True:
            events = await self.replay(issuer, subject, after=cursor)
            if events:
                for event in events:
                    cursor = event.id
                    yield event
                continue
            wake = self._wake
            try:
                await asyncio.wait_for(wake.wait(), timeout=15.0)
            except TimeoutError:
                # No id means a heartbeat cannot advance the durable cursor.
                continue


class SqlNotificationRepository:
    """PostgreSQL adapter for durable inbox delivery and owner replay."""

    def __init__(
        self,
        sessions: async_sessionmaker[AsyncSession],
        *,
        metrics: MetadataMetrics | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self.sessions = sessions
        self.metrics = metrics
        self._clock = clock or _now
        self._outbox = SqlOutboxRepository()
        self._audit = SqlAuditRepository()
        self._identities = SqlIdentityRepository()
        self._wake = asyncio.Event()
        self._last_wakeup_id: UUID | None = None
        self._reminder_delivery: ReminderDeliveryPort | None = None

    def set_reminder_delivery(self, delivery: ReminderDeliveryPort) -> None:
        self._reminder_delivery = delivery

    def _time(self) -> datetime:
        current = self._clock()
        return current.astimezone(UTC) if current.tzinfo else current.replace(tzinfo=UTC)

    def _metric(self, name: str, **values: str) -> None:
        if self.metrics is not None:
            self.metrics.increment(SCHEDULER_COMPONENT, name, **values)

    def _record_fire_span(
        self, started: float, outcome: str, error_class: str | None = None
    ) -> None:
        if self.metrics is not None:
            self.metrics.record_span(
                SCHEDULER_COMPONENT,
                "reminder.fire",
                (monotonic() - started) * 1000,
                trace_id=uuid4().hex,
                span_id=new_span_id(),
                parent_span_id=None,
                dependency="postgresql",
                outcome=outcome,
                error_class=error_class,
            )

    @staticmethod
    def _outbox_command(event_id: UUID, item: Notification):
        return make_aggregate_command(
            NOTIFICATION_TOPIC,
            event_id,
            "automation.notification",
            item.id,
            identifiers=(
                ("eventType", f"notification.{item.status.value}"),
                ("status", item.status.value),
                ("version", item.version),
                ("eventId", event_id),
            ),
        )

    async def notify_wakeup(self, event_id: UUID) -> None:
        self._last_wakeup_id = event_id
        self._wake.set()
        self._wake = asyncio.Event()

    async def wait_for_wakeup(self, timeout: float = 15.0) -> bool:
        wake = self._wake
        try:
            await asyncio.wait_for(wake.wait(), timeout=timeout)
        except TimeoutError:
            return False
        return True

    async def list(
        self,
        issuer: str,
        subject: str,
        *,
        view: NotificationView = NotificationView.ALL,
        status: NotificationStatus | None = None,
        limit: int,
        cursor: str | None = None,
    ) -> NotificationPage:
        issuer, subject = _owner(issuer, subject)
        stamp_id = decode_cursor(cursor, issuer, subject) if cursor else None
        async with self.sessions() as session:
            query = select(NotificationRow).where(
                NotificationRow.principal_issuer == issuer,
                NotificationRow.principal_subject == subject,
            )
            if view is NotificationView.UNREAD or status is NotificationStatus.DELIVERED:
                query = query.where(NotificationRow.status == NotificationStatus.DELIVERED.value)
            elif status is NotificationStatus.ACKNOWLEDGED:
                query = query.where(NotificationRow.status == NotificationStatus.ACKNOWLEDGED.value)
            query = query.order_by(NotificationRow.created_at.desc(), NotificationRow.id.desc())
            if stamp_id:
                stamp, item_id = stamp_id
                query = query.where(
                    (NotificationRow.created_at < stamp)
                    | ((NotificationRow.created_at == stamp) & (NotificationRow.id < item_id))
                )
            rows = list((await session.execute(query.limit(limit + 1))).scalars().all())
            items = tuple(_notification(row) for row in rows[:limit])
            next_cursor = None
            if len(rows) > limit and items:
                last = items[-1]
                next_cursor = encode_cursor(issuer, subject, last.created_at, last.id)
            unread_rows = await session.execute(
                select(NotificationRow.id).where(
                    NotificationRow.principal_issuer == issuer,
                    NotificationRow.principal_subject == subject,
                    NotificationRow.status == NotificationStatus.DELIVERED.value,
                )
            )
            count = len(unread_rows.scalars().all())
            return NotificationPage(items, next_cursor, count)

    async def get(self, issuer: str, subject: str, notification_id: UUID) -> Notification:
        issuer, subject = _owner(issuer, subject)
        async with self.sessions() as session:
            row = (
                await session.execute(
                    select(NotificationRow).where(
                        NotificationRow.id == notification_id,
                        NotificationRow.principal_issuer == issuer,
                        NotificationRow.principal_subject == subject,
                    )
                )
            ).scalar_one_or_none()
            if row is None:
                raise NotificationNotFound("notification not found")
            return _notification(row)

    async def acknowledge(
        self,
        issuer: str,
        subject: str,
        notification_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
    ) -> Notification:
        issuer, subject = _owner(issuer, subject)
        async with self.sessions() as session, session.begin():
            await session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
                {"lock_key": _idempotency_lock_key(issuer, subject, idempotency_key)},
            )
            fingerprint = _fingerprint("acknowledge", notification_id, expected_version)
            existing = await session.get(
                NotificationIdempotencyRow, (issuer, subject, idempotency_key)
            )
            if existing is not None:
                if existing.fingerprint != fingerprint:
                    raise NotificationIdempotencyConflict("idempotency key was already used")
                return _notification_from_response(existing.response, issuer, subject)
            row = (
                await session.execute(
                    select(NotificationRow)
                    .where(
                        NotificationRow.id == notification_id,
                        NotificationRow.principal_issuer == issuer,
                        NotificationRow.principal_subject == subject,
                    )
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if row is None:
                raise NotificationNotFound("notification not found")
            if row.version != expected_version or row.status != NotificationStatus.DELIVERED.value:
                raise NotificationVersionConflict("notification version does not match")
            now = self._time()
            principal = await self._identities.resolve(session, issuer, subject)
            item = await self._stage_acknowledgement(session, row, principal.id, now)
            session.add(
                NotificationIdempotencyRow(
                    principal_issuer=issuer,
                    principal_subject=subject,
                    idempotency_key=idempotency_key,
                    fingerprint=fingerprint,
                    notification_id=item.id,
                    response=as_payload(item),
                    created_at=now,
                )
            )
            self._wake.set()
            self._wake = asyncio.Event()
            return item

    async def _stage_acknowledgement(
        self, session: AsyncSession, row: NotificationRow, principal_id: UUID, now: datetime
    ) -> Notification:
        """Apply one acknowledgement with its replay event, audit entry and outbox wakeup."""

        row.status = NotificationStatus.ACKNOWLEDGED.value
        row.version += 1
        row.updated_at = now
        row.acknowledged_at = now
        item = _notification(row)
        event_id = uuid4()
        session.add(lifecycle_event_row(item, event_id, now))
        self._audit.stage(
            session, principal_id, "notification.acknowledge", str(item.id),
            {"status": item.status.value, "version": item.version},
        )
        await self._outbox.stage_command(session, command=self._outbox_command(event_id, item))
        return item

    async def acknowledge_all(
        self,
        issuer: str,
        subject: str,
        *,
        delivered_up_to: datetime | None,
        idempotency_key: str,
        limit: int = NOTIFICATION_BULK_ACKNOWLEDGE_LIMIT,
    ) -> NotificationBulkAcknowledgement:
        issuer, subject = _owner(issuer, subject)
        fingerprint = _bulk_fingerprint(delivered_up_to, limit)
        async with self.sessions() as session, session.begin():
            await session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
                {"lock_key": _idempotency_lock_key(issuer, subject, idempotency_key)},
            )
            existing = await session.get(
                NotificationIdempotencyRow, (issuer, subject, idempotency_key)
            )
            if existing is not None:
                if existing.fingerprint != fingerprint:
                    raise NotificationIdempotencyConflict("idempotency key was already used")
                return _bulk_from_response(existing.response)
            unread = (
                NotificationRow.principal_issuer == issuer,
                NotificationRow.principal_subject == subject,
                NotificationRow.status == NotificationStatus.DELIVERED.value,
            )
            query = select(NotificationRow).where(*unread)
            if delivered_up_to is not None:
                query = query.where(NotificationRow.delivered_at <= delivered_up_to)
            # Rows acknowledged concurrently are re-checked after the lock wait
            # and drop out, so each notification is acknowledged exactly once.
            query = query.order_by(NotificationRow.delivered_at, NotificationRow.id)
            rows = list((await session.execute(query.limit(limit + 1).with_for_update())).scalars().all())
            batch = rows[:limit]
            now = self._time()
            if batch:
                principal = await self._identities.resolve(session, issuer, subject)
                for row in batch:
                    await self._stage_acknowledgement(session, row, principal.id, now)
                await session.flush()
            remaining = await session.scalar(select(func.count()).select_from(NotificationRow).where(*unread))
            result = NotificationBulkAcknowledgement(len(batch), int(remaining or 0), len(rows) > limit)
            session.add(
                NotificationIdempotencyRow(
                    principal_issuer=issuer, principal_subject=subject,
                    idempotency_key=idempotency_key, fingerprint=fingerprint,
                    notification_id=_BULK_COMMAND_TARGET, response=result.payload(), created_at=now,
                )
            )
            if batch:
                self._wake.set()
                self._wake = asyncio.Event()
            return result

    async def create_briefing_notification(
        self, command: CreateBriefingNotification
    ) -> Notification:
        issuer, subject = _owner(command.issuer, command.subject)
        fingerprint = _briefing_fingerprint(
            command.briefing_schedule_id,
            command.briefing_occurrence_id,
            command.briefing_result_id,
        )
        async with self.sessions() as session, session.begin():
            # Lock both the caller's idempotency key and the opaque result
            # identity. Every command acquires both locks in lexical order,
            # so changed-payload retries and duplicate producer attempts are
            # deterministic without deadlocking or touching briefing tables.
            lock_keys = sorted(
                {
                    _idempotency_lock_key(issuer, subject, command.idempotency_key),
                    _idempotency_lock_key(
                        issuer, subject, f"briefing:{command.briefing_result_id}"
                    ),
                }
            )
            for lock_key in lock_keys:
                await session.execute(
                    text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"),
                    {"lock_key": lock_key},
                )
            existing = await session.get(
                NotificationIdempotencyRow, (issuer, subject, command.idempotency_key)
            )
            if existing is not None:
                if existing.fingerprint != fingerprint:
                    raise NotificationIdempotencyConflict("idempotency key was already used")
                return _notification_from_response(existing.response, issuer, subject)
            row = (
                await session.execute(
                    select(NotificationRow).where(
                        NotificationRow.principal_issuer == issuer,
                        NotificationRow.principal_subject == subject,
                        NotificationRow.source_kind == "briefing",
                        NotificationRow.briefing_result_id == command.briefing_result_id,
                    )
                )
            ).scalar_one_or_none()
            if row is not None:
                item = _notification(row)
                session.add(
                    NotificationIdempotencyRow(
                        principal_issuer=issuer,
                        principal_subject=subject,
                        idempotency_key=command.idempotency_key,
                        fingerprint=fingerprint,
                        notification_id=item.id,
                        response=as_payload(item),
                        created_at=self._time(),
                    )
                )
                return item
            now = self._time()
            item = Notification(
                uuid4(),
                issuer,
                subject,
                BriefingNotificationSource(
                    "briefing",
                    command.briefing_schedule_id,
                    command.briefing_occurrence_id,
                    command.briefing_result_id,
                ),
                NotificationStatus.DELIVERED,
                1,
                now,
                now,
                now,
            )
            session.add(
                NotificationRow(
                    id=item.id,
                    principal_issuer=issuer,
                    principal_subject=subject,
                    source_kind="briefing",
                    reminder_id=None,
                    briefing_schedule_id=command.briefing_schedule_id,
                    briefing_occurrence_id=command.briefing_occurrence_id,
                    briefing_result_id=command.briefing_result_id,
                    status=item.status.value,
                    version=item.version,
                    created_at=now,
                    updated_at=now,
                    delivered_at=now,
                )
            )
            event_id = uuid4()
            session.add(
                NotificationEventRow(
                    id=event_id,
                    principal_issuer=issuer,
                    principal_subject=subject,
                    notification_id=item.id,
                    source_kind="briefing",
                    reminder_id=None,
                    briefing_schedule_id=command.briefing_schedule_id,
                    briefing_occurrence_id=command.briefing_occurrence_id,
                    briefing_result_id=command.briefing_result_id,
                    status=item.status.value,
                    version=item.version,
                    occurred_at=now,
                )
            )
            principal = await self._identities.resolve(session, issuer, subject)
            self._audit.stage(
                session,
                principal.id,
                "notification.briefing_delivered",
                str(item.id),
                {"status": item.status.value, "version": item.version},
            )
            await self._outbox.stage_command(session, command=self._outbox_command(event_id, item))
            session.add(
                NotificationIdempotencyRow(
                    principal_issuer=issuer,
                    principal_subject=subject,
                    idempotency_key=command.idempotency_key,
                    fingerprint=fingerprint,
                    notification_id=item.id,
                    response=as_payload(item),
                    created_at=now,
                )
            )
            self._wake.set()
            self._wake = asyncio.Event()
            return item

    async def create_workflow_notification(
        self, command: CreateWorkflowNotification
    ) -> Notification:
        issuer, subject = _owner(command.issuer, command.subject)
        source = WorkflowNotificationSource(
            "workflow", command.workflow_id, command.workflow_revision_id,
            command.workflow_instance_id, command.workflow_step_ordinal,
            command.workflow_step_execution_id, command.workflow_result_id,
        )
        fingerprint = hashlib.sha256(json.dumps(source.payload(), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        async with self.sessions() as session, session.begin():
            for lock_key in sorted({
                _idempotency_lock_key(issuer, subject, command.idempotency_key),
                _idempotency_lock_key(issuer, subject, f"workflow:{command.workflow_result_id}"),
            }):
                await session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"), {"lock_key": lock_key})
            existing = await session.get(NotificationIdempotencyRow, (issuer, subject, command.idempotency_key))
            if existing is not None:
                if existing.fingerprint != fingerprint:
                    raise NotificationIdempotencyConflict("notification idempotency key was already used")
                return _notification_from_response(existing.response, issuer, subject)
            row = (await session.execute(select(NotificationRow).where(
                NotificationRow.principal_issuer == issuer,
                NotificationRow.principal_subject == subject,
                NotificationRow.source_kind == "workflow",
                NotificationRow.workflow_result_id == command.workflow_result_id,
            ))).scalar_one_or_none()
            if row is not None:
                item = _notification(row)
                session.add(NotificationIdempotencyRow(
                    principal_issuer=issuer, principal_subject=subject,
                    idempotency_key=command.idempotency_key, fingerprint=fingerprint,
                    notification_id=item.id, response=as_payload(item), created_at=self._time(),
                ))
                return item
            now = self._time()
            item = Notification(uuid4(), issuer, subject, source, NotificationStatus.DELIVERED, 1, now, now, now)
            session.add(NotificationRow(
                id=item.id, principal_issuer=issuer, principal_subject=subject,
                source_kind="workflow", reminder_id=None, briefing_schedule_id=None,
                briefing_occurrence_id=None, briefing_result_id=None,
                workflow_id=source.workflow_id, workflow_revision_id=source.workflow_revision_id,
                workflow_instance_id=source.workflow_instance_id,
                workflow_step_ordinal=source.workflow_step_ordinal,
                workflow_step_execution_id=source.workflow_step_execution_id,
                workflow_result_id=source.workflow_result_id,
                status=item.status.value, version=item.version, created_at=now,
                updated_at=now, delivered_at=now,
            ))
            event_id = uuid4()
            session.add(NotificationEventRow(
                id=event_id, principal_issuer=issuer, principal_subject=subject,
                notification_id=item.id, source_kind="workflow", reminder_id=None,
                briefing_schedule_id=None, briefing_occurrence_id=None,
                briefing_result_id=None, workflow_id=source.workflow_id,
                workflow_revision_id=source.workflow_revision_id,
                workflow_instance_id=source.workflow_instance_id,
                workflow_step_ordinal=source.workflow_step_ordinal,
                workflow_step_execution_id=source.workflow_step_execution_id,
                workflow_result_id=source.workflow_result_id,
                status=item.status.value, version=item.version, occurred_at=now,
            ))
            principal = await self._identities.resolve(session, issuer, subject)
            self._audit.stage(session, principal.id, "notification.workflow_delivered", str(item.id), {"status": item.status.value, "version": item.version})
            await self._outbox.stage_command(session, command=make_aggregate_command(
                NOTIFICATION_TOPIC, event_id, "automation.notification", item.id,
                identifiers=(("eventType", "notification.delivered"), ("status", item.status.value), ("version", item.version), ("eventId", event_id)),
            ))
            session.add(NotificationIdempotencyRow(
                principal_issuer=issuer, principal_subject=subject,
                idempotency_key=command.idempotency_key, fingerprint=fingerprint,
                notification_id=item.id, response=as_payload(item), created_at=now,
            ))
            self._wake.set()
            self._wake = asyncio.Event()
            return item

    async def create_research_notification(
        self, command: CreateResearchNotification
    ) -> Notification:
        issuer, subject = _owner(command.issuer, command.subject)
        source = ResearchNotificationSource("research", command.research_id)
        fingerprint = hashlib.sha256(json.dumps(source.payload(), sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        async with self.sessions() as session, session.begin():
            for lock_key in sorted({
                _idempotency_lock_key(issuer, subject, command.idempotency_key),
                _idempotency_lock_key(issuer, subject, f"research:{command.research_id}"),
            }):
                await session.execute(text("SELECT pg_advisory_xact_lock(hashtextextended(:lock_key, 0))"), {"lock_key": lock_key})
            existing = await session.get(NotificationIdempotencyRow, (issuer, subject, command.idempotency_key))
            if existing is not None:
                if existing.fingerprint != fingerprint:
                    raise NotificationIdempotencyConflict("notification idempotency key was already used")
                return _notification_from_response(existing.response, issuer, subject)
            row = (await session.execute(select(NotificationRow).where(
                NotificationRow.principal_issuer == issuer,
                NotificationRow.principal_subject == subject,
                NotificationRow.source_kind == "research",
                NotificationRow.research_id == command.research_id,
            ))).scalar_one_or_none()
            if row is not None:
                item = _notification(row)
                session.add(NotificationIdempotencyRow(
                    principal_issuer=issuer, principal_subject=subject,
                    idempotency_key=command.idempotency_key, fingerprint=fingerprint,
                    notification_id=item.id, response=as_payload(item), created_at=self._time(),
                ))
                return item
            current = self._time()
            item = Notification(uuid4(), issuer, subject, source, NotificationStatus.DELIVERED, 1, current, current, current)
            session.add(NotificationRow(
                id=item.id, principal_issuer=issuer, principal_subject=subject,
                source_kind="research", reminder_id=None, briefing_schedule_id=None,
                briefing_occurrence_id=None, briefing_result_id=None, workflow_id=None,
                workflow_revision_id=None, workflow_instance_id=None, workflow_step_ordinal=None,
                workflow_step_execution_id=None, workflow_result_id=None,
                research_id=command.research_id, status=item.status.value, version=item.version,
                created_at=current, updated_at=current, delivered_at=current,
            ))
            event_id = uuid4()
            session.add(NotificationEventRow(
                id=event_id, principal_issuer=issuer, principal_subject=subject,
                notification_id=item.id, source_kind="research", reminder_id=None,
                briefing_schedule_id=None, briefing_occurrence_id=None, briefing_result_id=None,
                workflow_id=None, workflow_revision_id=None, workflow_instance_id=None,
                workflow_step_ordinal=None, workflow_step_execution_id=None, workflow_result_id=None,
                research_id=command.research_id, status=item.status.value,
                version=item.version, occurred_at=current,
            ))
            principal = await self._identities.resolve(session, issuer, subject)
            self._audit.stage(session, principal.id, "notification.research_delivered", str(item.id), {"status": item.status.value, "version": item.version})
            await self._outbox.stage_command(session, command=make_aggregate_command(
                NOTIFICATION_TOPIC, event_id, "automation.notification", item.id,
                identifiers=(("eventType", "notification.delivered"), ("status", item.status.value), ("version", item.version), ("eventId", event_id)),
            ))
            session.add(NotificationIdempotencyRow(
                principal_issuer=issuer, principal_subject=subject,
                idempotency_key=command.idempotency_key, fingerprint=fingerprint,
                notification_id=item.id, response=as_payload(item), created_at=current,
            ))
            self._wake.set()
            self._wake = asyncio.Event()
            return item

    async def deliver_due(self, *, limit: int = 100) -> DueDeliveryResult:
        if not 1 <= limit <= 100:
            raise ValueError("notification delivery batch must contain 1 to 100 reminders")
        started = monotonic()
        now = self._time()
        fired: list[Notification] = []
        duplicates = 0
        max_lag = 0.0
        try:
            async with self.sessions() as session, session.begin():
                if self._reminder_delivery is None:
                    raise RuntimeError("reminder delivery port is not configured")
                delivery_result = await self._reminder_delivery.fire_due_result(
                    transaction=session, now=now, limit=limit
                )
                fired_reminders = delivery_result.reminders
                for reminder in fired_reminders:
                    reminder_id = reminder.id
                    max_lag = max(max_lag, max(0.0, (now - reminder.due_at).total_seconds() * 1000))
                    result = (
                        await session.execute(
                            text(
                                "INSERT INTO notifications (id, principal_issuer, principal_subject, reminder_id, status, version, created_at, updated_at, delivered_at) VALUES (:id, :issuer, :subject, :reminder_id, 'delivered', 1, :now, :now, :now) ON CONFLICT (reminder_id) DO NOTHING RETURNING id"
                            ),
                            {
                                "id": uuid4(),
                                "issuer": reminder.issuer,
                                "subject": reminder.subject,
                                "reminder_id": reminder_id,
                                "now": now,
                            },
                        )
                    ).first()
                    if result is None:
                        duplicates += 1
                        continue
                    notification_id = UUID(str(result[0]))
                    notification = Notification(
                        notification_id,
                        reminder.issuer,
                        reminder.subject,
                        ReminderNotificationSource("reminder", reminder_id),
                        NotificationStatus.DELIVERED,
                        1,
                        reminder.created_at,
                        now,
                        now,
                    )
                    event_id = uuid4()
                    session.add(
                        NotificationEventRow(
                            id=event_id,
                            principal_issuer=notification.issuer,
                            principal_subject=notification.subject,
                            notification_id=notification.id,
                            source_kind=notification.source.kind,
                            reminder_id=notification.reminder_id,
                            briefing_result_id=notification.briefing_result_id,
                            status=notification.status.value,
                            version=notification.version,
                            occurred_at=now,
                        )
                    )
                    principal = await self._identities.resolve(
                        session, notification.issuer, notification.subject
                    )
                    self._audit.stage(
                        session,
                        principal.id,
                        "notification.delivered",
                        str(notification.id),
                        {"status": notification.status.value, "version": notification.version},
                    )
                    command = make_aggregate_command(
                        REMINDER_TOPIC,
                        event_command_id(reminder_id, ReminderStatus.FIRED, reminder.version),
                        "automation.reminder",
                        reminder_id,
                        identifiers=(
                            ("eventType", "reminder.fired"),
                            ("status", "fired"),
                            ("version", reminder.version),
                            ("eventId", event_id),
                        ),
                    )
                    await self._outbox.stage_command(session, command=command)
                    fired.append(notification)
        except Exception:
            self._metric("reminder_fire_persistence_outcome", outcome="error")
            self._record_fire_span(started, "error", "persistence")
            raise
        if duplicates and self.metrics is not None:
            self.metrics.observe(
                SCHEDULER_COMPONENT,
                "reminder_duplicate_prevention_count",
                float(duplicates),
                outcome="duplicate",
            )
        has_work = _delivery_has_work(
            due_count=len(fired_reminders),
            fired_count=len(fired),
            duplicate_count=duplicates,
            generated_count=delivery_result.generated_count,
            skipped_count=delivery_result.skipped_count,
            missed_count=delivery_result.missed_count,
        )
        if self.metrics is not None and has_work:
            if fired:
                self.metrics.increment(
                    SCHEDULER_COMPONENT,
                    "reminder_fired_count",
                    outcome="ok",
                )
            for metric, value in (
                ("reminder_occurrence_generated_count", delivery_result.generated_count),
                ("reminder_occurrence_skipped_count", delivery_result.skipped_count),
                ("reminder_occurrence_missed_count", delivery_result.missed_count),
            ):
                self.metrics.observe(
                    SCHEDULER_COMPONENT,
                    metric,
                    float(value),
                    outcome="ok",
                )
        if fired:
            self._wake.set()
            self._wake = asyncio.Event()
        if has_work:
            self._metric("reminder_fire_persistence_outcome", outcome="ok")
            self._record_fire_span(started, "ok")
        return DueDeliveryResult(
            tuple(fired),
            len(fired_reminders),
            duplicates,
            max_lag,
            delivery_result.generated_count,
            skipped_count=delivery_result.skipped_count,
            missed_count=delivery_result.missed_count,
        )

    async def replay(
        self, issuer: str, subject: str, *, after: UUID | None = None
    ) -> tuple[NotificationReplayEvent, ...]:
        issuer, subject = _owner(issuer, subject)
        async with self.sessions() as session:
            query = (
                select(NotificationEventRow)
                .where(
                    NotificationEventRow.principal_issuer == issuer,
                    NotificationEventRow.principal_subject == subject,
                )
                .order_by(NotificationEventRow.occurred_at, NotificationEventRow.id)
            )
            if after is not None:
                cursor = await session.get(NotificationEventRow, after)
                if cursor is not None and (
                    cursor.principal_issuer != issuer or cursor.principal_subject != subject
                ):
                    return ()
                if cursor is not None:
                    query = query.where(
                        (NotificationEventRow.occurred_at > cursor.occurred_at)
                        | (
                            (NotificationEventRow.occurred_at == cursor.occurred_at)
                            & (NotificationEventRow.id > cursor.id)
                        )
                    )
            return tuple(_replay(row) for row in (await session.execute(query)).scalars().all())

    async def fire_due(self, *, limit: int = 100) -> DueDeliveryResult:
        return await self.deliver_due(limit=limit)

    async def cursor_is_authorized(self, issuer: str, subject: str, event_id: UUID) -> bool:
        issuer, subject = _owner(issuer, subject)
        async with self.sessions() as session:
            row = await session.get(NotificationEventRow, event_id)
            return (
                row is not None
                and row.principal_issuer == issuer
                and row.principal_subject == subject
            )

    async def stream(
        self, issuer: str, subject: str, *, after: UUID | None = None
    ) -> AsyncIterator[NotificationReplayEvent]:
        cursor = after
        while True:
            events = await self.replay(issuer, subject, after=cursor)
            if events:
                for event in events:
                    cursor = event.id
                    yield event
                continue
            wake = self._wake
            try:
                await asyncio.wait_for(wake.wait(), timeout=15.0)
            except TimeoutError:
                continue


__all__ = ["MemoryNotificationRepository", "SqlNotificationRepository"]
