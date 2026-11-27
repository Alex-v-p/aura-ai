"""Bounded owner-scoped "mark all updates as read" (acknowledgeAllNotifications)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from aura_core.domains.automation.notifications.public import (
    CreateResearchNotification,
    CreateWorkflowNotification,
    Notification,
    NotificationApplicationService,
    NotificationIdempotencyConflict,
    NotificationStatus,
    WorkflowNotificationSource,
)
from aura_core.domains.automation.notifications.repository import MemoryNotificationRepository
from aura_core.domains.automation.notifications.rows import lifecycle_event_row, replay_from_row
from aura_core.entrypoints.api.routes import notifications as routes
from aura_core.platform.telemetry import MetadataMetrics
from test_notifications import cleanup_sql_subjects, sql_repositories

ROOT = Path(__file__).parents[3]
START = datetime(2026, 1, 1, 12, tzinfo=UTC)


async def _seed(
    repository: Any, clock: list[datetime], subject: str, count: int, *, issuer: str = "issuer"
) -> list[Any]:
    items = []
    for index in range(count):
        clock[0] = START + timedelta(minutes=index)
        items.append(
            await repository.create_research_notification(
                CreateResearchNotification(issuer, subject, uuid4(), f"{subject}-{index}")
            )
        )
    return items


@pytest.mark.asyncio
async def test_bulk_acknowledgement_respects_cutoff_owner_and_emits_single_ack_events() -> None:
    clock = [START]
    repository = MemoryNotificationRepository(clock=lambda: clock[0])
    owned = await _seed(repository, clock, "owner", 3)
    foreign = await _seed(repository, clock, "foreign", 1)
    service = NotificationApplicationService(repository)

    result = await service.acknowledge_all(
        "issuer", "owner", delivered_up_to=owned[1].delivered_at, idempotency_key="bulk-1"
    )

    counts = (result.acknowledged_count, result.unacknowledged_count, result.has_more)
    assert counts == (2, 1, False)
    expected = {"acknowledgedCount": 2, "unacknowledgedCount": 1, "hasMore": False}
    assert result.payload() == expected
    statuses = {
        item.id: (await repository.get("issuer", "owner", item.id)).status for item in owned
    }
    assert statuses == {
        owned[0].id: NotificationStatus.ACKNOWLEDGED,
        owned[1].id: NotificationStatus.ACKNOWLEDGED,
        owned[2].id: NotificationStatus.DELIVERED,
    }
    untouched = await repository.get("issuer", "foreign", foreign[0].id)
    assert untouched.status is NotificationStatus.DELIVERED
    events = await repository.replay("issuer", "owner")
    acknowledged = [
        event for event in events if event.status is NotificationStatus.ACKNOWLEDGED
    ]
    assert {event.notification_id for event in acknowledged} == {owned[0].id, owned[1].id}
    assert {event.payload()["eventType"] for event in acknowledged} == {
        "notification.acknowledged"
    }
    assert all(event.version == 2 for event in acknowledged)
    page = await repository.list("issuer", "owner", limit=10)
    assert page.unacknowledged_count == 1


@pytest.mark.asyncio
async def test_bulk_acknowledgement_is_bounded_and_idempotent() -> None:
    clock = [START]
    repository = MemoryNotificationRepository(clock=lambda: clock[0])
    await _seed(repository, clock, "owner", 3)
    service = NotificationApplicationService(repository)

    first = await service.acknowledge_all("issuer", "owner", idempotency_key="bulk-a", limit=2)
    replay = await service.acknowledge_all("issuer", "owner", idempotency_key="bulk-a", limit=2)
    events_after_replay = len(await repository.replay("issuer", "owner"))
    second = await service.acknowledge_all("issuer", "owner", idempotency_key="bulk-b", limit=2)
    empty = await service.acknowledge_all("issuer", "owner", idempotency_key="bulk-c")

    assert (first.acknowledged_count, first.unacknowledged_count, first.has_more) == (
        2,
        1,
        True,
    )
    assert replay == first
    assert events_after_replay == 3 + 2
    assert (second.acknowledged_count, second.unacknowledged_count, second.has_more) == (
        1,
        0,
        False,
    )
    assert (empty.acknowledged_count, empty.unacknowledged_count) == (0, 0)
    with pytest.raises(NotificationIdempotencyConflict):
        await service.acknowledge_all(
            "issuer", "owner", delivered_up_to=START, idempotency_key="bulk-a", limit=2
        )


@pytest.mark.asyncio
async def test_default_limit_reports_has_more_and_cutoff_keeps_later_rows_unread() -> None:
    clock = [START]
    repository = MemoryNotificationRepository(clock=lambda: clock[0])
    eligible = await _seed(repository, clock, "owner", 501)
    cutoff = eligible[-1].delivered_at
    clock[0] = cutoff + timedelta(minutes=1)
    later = await repository.create_research_notification(
        CreateResearchNotification("issuer", "owner", uuid4(), "owner-later")
    )
    service = NotificationApplicationService(repository)

    first = await service.acknowledge_all(
        "issuer", "owner", delivered_up_to=cutoff, idempotency_key="page-1"
    )
    second = await service.acknowledge_all(
        "issuer", "owner", delivered_up_to=cutoff, idempotency_key="page-2"
    )

    assert first.payload() == {"acknowledgedCount": 500, "unacknowledgedCount": 2, "hasMore": True}
    assert second.payload() == {"acknowledgedCount": 1, "unacknowledgedCount": 1, "hasMore": False}
    still_unread = await repository.get("issuer", "owner", later.id)
    assert still_unread.status is NotificationStatus.DELIVERED
    page = await repository.list("issuer", "owner", limit=1)
    assert page.unacknowledged_count == 1


@pytest.mark.asyncio
async def test_bulk_and_single_acknowledgement_keys_do_not_overlap() -> None:
    clock = [START]
    repository = MemoryNotificationRepository(clock=lambda: clock[0])
    owned = await _seed(repository, clock, "owner", 2)
    await repository.acknowledge(
        "issuer", "owner", owned[0].id, expected_version=1, idempotency_key="shared"
    )
    with pytest.raises(NotificationIdempotencyConflict):
        await repository.acknowledge_all(
            "issuer", "owner", delivered_up_to=None, idempotency_key="shared", limit=500
        )
    await repository.acknowledge_all(
        "issuer", "owner", delivered_up_to=None, idempotency_key="bulk", limit=500
    )
    with pytest.raises(NotificationIdempotencyConflict):
        await repository.acknowledge(
            "issuer", "owner", owned[1].id, expected_version=1, idempotency_key="bulk"
        )


@pytest.mark.asyncio
async def test_bulk_acknowledgement_rejects_invalid_commands() -> None:
    service = NotificationApplicationService(MemoryNotificationRepository())
    with pytest.raises(ValueError, match="batch"):
        await service.acknowledge_all("issuer", "owner", idempotency_key="k", limit=501)
    with pytest.raises(ValueError, match="time zone"):
        await service.acknowledge_all(
            "issuer", "owner", delivered_up_to=datetime(2026, 1, 1), idempotency_key="k"
        )
    with pytest.raises(ValueError, match="owner"):
        await service.acknowledge_all("issuer", "", idempotency_key="k")


def test_lifecycle_event_row_carries_complete_workflow_lineage() -> None:
    """Acknowledgement events must satisfy ck_notification_events_source for every source."""

    source = WorkflowNotificationSource(
        "workflow", uuid4(), uuid4(), uuid4(), 2, uuid4(), uuid4()
    )
    item = Notification(
        uuid4(), "issuer", "owner", source, NotificationStatus.ACKNOWLEDGED,
        2, START, START, START, START,
    )
    row = lifecycle_event_row(item, uuid4(), START)
    assert row.workflow_id == source.workflow_id
    assert row.workflow_step_ordinal == 2
    assert row.workflow_result_id == source.workflow_result_id
    assert row.reminder_id is None and row.research_id is None and row.briefing_result_id is None
    assert replay_from_row(row).source == source


@pytest.mark.asyncio
async def test_route_acknowledges_for_the_session_owner_and_records_telemetry() -> None:
    clock = [START]
    repository = MemoryNotificationRepository(clock=lambda: clock[0])
    await _seed(repository, clock, "owner", 2)
    await _seed(repository, clock, "foreign", 1)
    metrics = MetadataMetrics()
    state = SimpleNamespace(
        notification_service=NotificationApplicationService(repository), metrics=metrics
    )
    request = cast(Any, SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(aura=state))))
    principal = SimpleNamespace(issuer="issuer", subject="owner")
    session = cast(Any, SimpleNamespace(principal=principal))

    payload = await routes.acknowledge_all_notifications(
        request, routes.NotificationAcknowledgeAllRequest(), session, uuid4()
    )

    assert payload == {"acknowledgedCount": 2, "unacknowledgedCount": 0, "hasMore": False}
    assert (await repository.list("issuer", "foreign", limit=5)).unacknowledged_count == 1
    names = {(item.metric, dict(item.dimensions).get("outcome")) for item in metrics.measurements}
    assert ("notification_acknowledgement_outcome", "ok") in names
    assert "notification_acknowledgement_duration_ms" in {
        item.metric for item in metrics.measurements
    }


def test_route_requires_csrf_and_idempotency_and_accepts_an_aware_cutoff() -> None:
    route = next(
        item for item in routes.router.routes
        if getattr(item, "path", "") == "/api/v1/notifications/acknowledge-all"
    )
    dependencies = [dependency.call for dependency in cast(Any, route).dependant.dependencies]
    assert routes.require_csrf in dependencies
    headers = {param.alias for param in cast(Any, route).dependant.header_params}
    assert "Idempotency-Key" in headers
    body = routes.NotificationAcknowledgeAllRequest.model_validate(
        {"deliveredUpTo": "2026-01-01T12:00:00Z"}
    )
    assert body.delivered_up_to == START
    with pytest.raises(ValueError):
        routes.NotificationAcknowledgeAllRequest.model_validate(
            {"deliveredUpTo": "2026-01-01T12:00:00"}
        )
    with pytest.raises(ValueError):
        routes.NotificationAcknowledgeAllRequest.model_validate({"unexpected": True})


def test_contract_declares_additive_bulk_acknowledgement() -> None:
    contract = json.loads((ROOT / "contracts/openapi/aura-v1.yaml").read_text(encoding="utf-8"))
    operation = contract["paths"]["/api/v1/notifications/acknowledge-all"]["post"]
    assert operation["operationId"] == "acknowledgeAllNotifications"
    refs = {parameter["$ref"] for parameter in operation["parameters"]}
    assert {"#/components/parameters/CsrfToken", "#/components/parameters/IdempotencyKey"} <= refs
    assert operation["requestBody"]["required"] is False
    schemas = contract["components"]["schemas"]
    result = schemas["NotificationBulkAcknowledgement"]
    assert set(result["required"]) == {"acknowledgedCount", "unacknowledgedCount", "hasMore"}
    assert result["properties"]["acknowledgedCount"]["maximum"] == 500
    assert set(schemas["NotificationAcknowledgeAllRequest"]["properties"]) == {"deliveredUpTo"}


@pytest.mark.asyncio
async def test_postgresql_bulk_acknowledgement_replays_workflow_and_research_lineage() -> None:
    async with sql_repositories() as (_, sessions, _, notifications, clock):
        prefix = f"bulk-ack-{uuid4()}-"
        issuer = "https://bulk-ack.example"
        subject = f"{prefix}owner"
        try:
            await notifications.create_research_notification(
                CreateResearchNotification(issuer, subject, uuid4(), "research-1")
            )
            await notifications.create_workflow_notification(
                CreateWorkflowNotification(
                    issuer, subject, uuid4(), uuid4(), uuid4(), 1, uuid4(), uuid4(), "workflow-1"
                )
            )
            clock[0] = clock[0] + timedelta(minutes=5)
            key = str(UUID(int=7))
            result = await notifications.acknowledge_all(
                issuer, subject, delivered_up_to=clock[0], idempotency_key=key, limit=500
            )
            replay = await notifications.acknowledge_all(
                issuer, subject, delivered_up_to=clock[0], idempotency_key=key, limit=500
            )
            events = await notifications.replay(issuer, subject)
            assert (result.acknowledged_count, result.unacknowledged_count) == (2, 0)
            assert replay == result
            assert [event.status.value for event in events].count("acknowledged") == 2
        finally:
            await cleanup_sql_subjects(sessions, prefix)
