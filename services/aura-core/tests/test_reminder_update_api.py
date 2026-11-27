"""Acceptance tests for editing and snoozing one reminder (updateReminder)."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

import httpx
import pytest
from aura_core.domains.automation.notifications.public import (
    NotificationStatus,
    NotificationView,
)
from aura_core.domains.automation.notifications.repository import MemoryNotificationRepository
from aura_core.domains.automation.reminders.editing import ReminderEditor
from aura_core.domains.automation.reminders.public import (
    ReminderNotFound,
    ReminderStatus,
    ReminderTransitionError,
    ReminderValidationError,
)
from aura_core.domains.automation.reminders.repository import MemoryReminderRepository
from aura_core.entrypoints.api.app import create_app
from aura_core.platform.auth import Principal, Settings
from fastapi import FastAPI

REPOSITORY = Path(__file__).parents[3]
OPENAPI_PATH = REPOSITORY / "contracts/openapi/aura-v1.yaml"
ISSUER = "https://authentik.dev.example"
OWNER = "owner-subject"
ORIGIN = "https://aura.dev.example"


@pytest.fixture
def reminder_app() -> FastAPI:
    return create_app(
        Settings(
            public_origin=ORIGIN,
            oidc_issuer=ISSUER,
            oidc_client_id="aura-web",
            oidc_audience="aura-web",
            oidc_redirect_uri=f"{ORIGIN}/api/v1/auth/callback",
            owner_subject=OWNER,
            default_model="chat",
            secure_cookies=False,
        ),
        testing=True,
    )


async def _client(app: FastAPI) -> tuple[httpx.AsyncClient, str]:
    session_id, session = await app.state.aura.sessions.create(
        Principal(ISSUER, OWNER, "Test owner")
    )
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=ORIGIN, headers={"Origin": ORIGIN}
    )
    client.cookies.set(app.state.aura.settings.session_cookie.name, session_id)
    return client, session.csrf_token


def _future(**delta: float) -> str:
    return (datetime.now(UTC) + timedelta(**delta)).isoformat()


def _headers(csrf: str, key: str | None = None) -> dict[str, str]:
    return {"X-CSRF-Token": csrf, "Idempotency-Key": key or str(uuid4())}


async def _create(client: httpx.AsyncClient, csrf: str, content: str = "water the plants"):
    response = await client.post(
        "/api/v1/reminders",
        json={"content": content, "dueAt": _future(days=1)},
        headers=_headers(csrf),
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_update_contract_is_protected_and_matches_the_route() -> None:
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    operation = cast(
        dict[str, Any], spec["paths"]["/api/v1/reminders/{reminder_id}/update"]["post"]
    )
    assert operation["operationId"] == "updateReminder"
    refs = {item["$ref"].rsplit("/", 1)[-1] for item in operation["parameters"]}
    assert {"ReminderId", "CsrfToken", "IdempotencyKey"} <= refs
    assert {"200", "404", "409", "422"} <= set(operation["responses"])
    schema = spec["components"]["schemas"]["ReminderUpdateRequest"]
    assert set(schema["properties"]) == {"expectedVersion", "content", "dueAt"}


@pytest.mark.asyncio
async def test_update_changes_text_and_time_and_replays_exactly(reminder_app: FastAPI) -> None:
    client, csrf = await _client(reminder_app)
    item = await _create(client, csrf)
    new_due = (datetime.now(UTC) + timedelta(days=2)).astimezone(ZoneInfo("Europe/Brussels"))
    headers = _headers(csrf)
    body = {"expectedVersion": 1, "content": "  water the cactus  ", "dueAt": new_due.isoformat()}

    missing_csrf = await client.post(
        f"/api/v1/reminders/{item['id']}/update",
        json=body,
        headers={"Idempotency-Key": str(uuid4())},
    )
    assert missing_csrf.status_code == 403
    updated = await client.post(
        f"/api/v1/reminders/{item['id']}/update", json=body, headers=headers
    )
    assert updated.status_code == 200, updated.text
    payload = updated.json()
    assert payload["content"] == "water the cactus"
    assert payload["dueAt"] == new_due.astimezone(UTC).isoformat()
    assert payload["status"] == "scheduled" and payload["version"] == 2

    replay = await client.post(f"/api/v1/reminders/{item['id']}/update", json=body, headers=headers)
    assert replay.status_code == 200 and replay.json() == payload
    reused = await client.post(
        f"/api/v1/reminders/{item['id']}/update",
        json={**body, "content": "something else"},
        headers=headers,
    )
    assert reused.status_code == 409

    text_only = await client.post(
        f"/api/v1/reminders/{item['id']}/update",
        json={"expectedVersion": 2, "content": "water all plants"},
        headers=_headers(csrf),
    )
    assert text_only.status_code == 200
    assert text_only.json()["dueAt"] == payload["dueAt"]
    assert text_only.json()["version"] == 3
    listed = await client.get("/api/v1/reminders?view=upcoming")
    assert listed.json()["items"] == [text_only.json()]

    events = reminder_app.state.aura.reminder_repository.events
    assert [event["eventType"] for event in events][-2:] == ["reminder.updated", "reminder.updated"]
    assert events[-1]["version"] == "3" and "content" not in events[-1]
    audit = reminder_app.state.aura.reminder_repository.audit[-1]
    assert audit["action"] == "reminder.updated"
    assert "water" not in json.dumps(audit)
    boundary_spans = {
        dict(item.trace_attributes).get("operation")
        for item in reminder_app.state.aura.metrics.snapshot()
        if item.kind == "span" and item.component_id == "aura.automation.reminder_management"
    }
    assert "reminder.update" in boundary_spans
    padded = await client.post(
        f"/api/v1/reminders/{item['id']}/update",
        json={"expectedVersion": 3, "content": "  " + "y" * 2000 + "  "},
        headers=_headers(csrf),
    )
    assert padded.status_code == 200, padded.text
    assert padded.json()["content"] == "y" * 2000
    await client.aclose()


@pytest.mark.asyncio
async def test_update_rejects_stale_version_terminal_state_missing_and_bad_input(
    reminder_app: FastAPI,
) -> None:
    client, csrf = await _client(reminder_app)
    item = await _create(client, csrf)
    url = f"/api/v1/reminders/{item['id']}/update"

    stale = await client.post(
        url, json={"expectedVersion": 7, "content": "late"}, headers=_headers(csrf)
    )
    assert stale.status_code == 409
    for body in (
        {"expectedVersion": 1},
        {"expectedVersion": 1, "content": ""},
        {"expectedVersion": 1, "content": "   "},
        {"expectedVersion": 1, "content": "x" * 2001},
        {"expectedVersion": 1, "content": None},
        {"expectedVersion": 1, "content": "ok", "dueAt": None},
        {"expectedVersion": 1, "dueAt": _future(minutes=-1)},
        {"expectedVersion": 1, "dueAt": datetime.now(UTC).replace(tzinfo=None).isoformat()},
        {"expectedVersion": 1, "content": "ok", "extra": True},
    ):
        response = await client.post(url, json=body, headers=_headers(csrf))
        assert response.status_code == 422, (body, response.text)
    missing = await client.post(
        f"/api/v1/reminders/{uuid4()}/update",
        json={"expectedVersion": 1, "content": "nobody"},
        headers=_headers(csrf),
    )
    assert missing.status_code == 404

    done = await client.post(
        f"/api/v1/reminders/{item['id']}/complete",
        json={"expectedVersion": 1},
        headers=_headers(csrf),
    )
    assert done.status_code == 200
    terminal = await client.post(
        url, json={"expectedVersion": 2, "dueAt": _future(days=3)}, headers=_headers(csrf)
    )
    assert terminal.status_code == 409

    canceled_item = await _create(client, csrf, "call the plumber")
    await client.post(
        f"/api/v1/reminders/{canceled_item['id']}/cancel",
        json={"expectedVersion": 1},
        headers=_headers(csrf),
    )
    deleted = await client.post(
        f"/api/v1/reminders/{canceled_item['id']}/update",
        json={"expectedVersion": 2, "content": "too late"},
        headers=_headers(csrf),
    )
    assert deleted.status_code == 409
    await client.aclose()


@pytest.mark.asyncio
async def test_snoozing_a_fired_reminder_schedules_it_again_and_it_fires_again(
    reminder_app: FastAPI,
) -> None:
    client, csrf = await _client(reminder_app)
    repository = cast(MemoryReminderRepository, reminder_app.state.aura.reminder_repository)
    item = await _create(client, csrf)
    fired = await repository.fire_due(now=datetime.now(UTC) + timedelta(days=2))
    assert [entry.id for entry in fired] == [UUID(item["id"])]
    due_now = (await client.get(f"/api/v1/reminders/{item['id']}")).json()
    assert due_now["status"] == "fired" and due_now["firedAt"] is not None

    snooze_until = _future(hours=1)
    snoozed = await client.post(
        f"/api/v1/reminders/{item['id']}/update",
        json={"expectedVersion": due_now["version"], "dueAt": snooze_until},
        headers=_headers(csrf),
    )
    assert snoozed.status_code == 200, snoozed.text
    payload = snoozed.json()
    assert payload["status"] == "scheduled"
    assert payload["firedAt"] is None
    assert payload["version"] == due_now["version"] + 1
    upcoming = await client.get("/api/v1/reminders?view=upcoming")
    assert [entry["id"] for entry in upcoming.json()["items"]] == [item["id"]]

    assert await repository.fire_due(now=datetime.now(UTC) + timedelta(minutes=30)) == ()
    again = await repository.fire_due(now=datetime.now(UTC) + timedelta(hours=2))
    assert len(again) == 1 and again[0].status is ReminderStatus.FIRED

    # A fired reminder can also get new text without being re-armed.
    text_only = await client.post(
        f"/api/v1/reminders/{item['id']}/update",
        json={"expectedVersion": again[0].version, "content": "water them now"},
        headers=_headers(csrf),
    )
    assert text_only.status_code == 200
    assert text_only.json()["status"] == "fired"
    await client.aclose()


@pytest.mark.asyncio
async def test_repeating_reminder_time_belongs_to_the_series_but_a_fired_one_can_snooze(
    reminder_app: FastAPI,
) -> None:
    client, csrf = await _client(reminder_app)
    repository = cast(MemoryReminderRepository, reminder_app.state.aura.reminder_repository)
    start = (datetime.now(UTC) + timedelta(days=1)).replace(microsecond=0, tzinfo=None)
    series = await client.post(
        "/api/v1/reminder-series",
        json={
            "content": "stretch",
            "recurrence": {
                "frequency": "daily",
                "interval": 1,
                "weekdays": [],
                "monthDay": None,
                "count": None,
                "endDate": None,
                "localStart": start.isoformat(),
                "timeZone": "UTC",
            },
        },
        headers=_headers(csrf),
    )
    assert series.status_code == 201, series.text
    head_id = series.json()["nextReminderId"]
    head = (await client.get(f"/api/v1/reminders/{head_id}")).json()

    move_head = await client.post(
        f"/api/v1/reminders/{head_id}/update",
        json={"expectedVersion": head["version"], "dueAt": _future(days=3)},
        headers=_headers(csrf),
    )
    assert move_head.status_code == 409
    rename = await client.post(
        f"/api/v1/reminders/{head_id}/update",
        json={"expectedVersion": head["version"], "content": "stretch twice"},
        headers=_headers(csrf),
    )
    assert rename.status_code == 200

    await repository.fire_due(now=datetime.now(UTC) + timedelta(days=1, minutes=1))
    advanced = (await client.get(f"/api/v1/reminder-series/{series.json()['id']}")).json()
    assert advanced["nextReminderId"] != head_id
    fired_head = (await client.get(f"/api/v1/reminders/{head_id}")).json()
    snoozed = await client.post(
        f"/api/v1/reminders/{head_id}/update",
        json={"expectedVersion": fired_head["version"], "dueAt": _future(days=1, hours=1)},
        headers=_headers(csrf),
    )
    assert snoozed.status_code == 200 and snoozed.json()["status"] == "scheduled"

    # Firing the snoozed reminder again must not advance the series twice.
    await repository.fire_due(now=datetime.now(UTC) + timedelta(days=1, hours=2))
    after = (await client.get(f"/api/v1/reminder-series/{series.json()['id']}")).json()
    assert after["nextReminderId"] == advanced["nextReminderId"]
    assert after["occurrenceCount"] == advanced["occurrenceCount"]
    assert (await client.get(f"/api/v1/reminders/{head_id}")).json()["status"] == "fired"
    await client.aclose()


@pytest.mark.asyncio
async def test_editor_is_owner_scoped_and_validates_without_the_http_layer() -> None:
    repository = MemoryReminderRepository()
    editor = ReminderEditor(repository)
    item = await repository.create(
        "issuer",
        "owner",
        content="pay rent",
        due_at=datetime.now(UTC) + timedelta(days=1),
        idempotency_key="create",
    )
    with pytest.raises(ReminderNotFound):
        await editor.update(
            "issuer",
            "someone-else",
            item.id,
            expected_version=1,
            idempotency_key="k",
            content="mine now",
        )
    with pytest.raises(ReminderValidationError):
        await editor.update("issuer", "owner", item.id, expected_version=1, idempotency_key="k")
    updated = await editor.update(
        "issuer", "owner", item.id, expected_version=1, idempotency_key="k", content="pay bills"
    )
    assert updated.content == "pay bills" and updated.version == 2
    await repository.complete(
        "issuer", "owner", item.id, expected_version=2, idempotency_key="done"
    )
    with pytest.raises(ReminderTransitionError):
        await editor.update(
            "issuer", "owner", item.id, expected_version=3, idempotency_key="k2", content="no"
        )


@pytest.mark.asyncio
async def test_snoozed_reminder_is_notified_again_and_becomes_unread() -> None:
    clock = [datetime.now(UTC)]
    reminders = MemoryReminderRepository(clock=lambda: clock[0])
    notifications = MemoryNotificationRepository(reminders, clock=lambda: clock[0])
    item = await reminders.create(
        "issuer",
        "owner",
        content="feed the cat",
        due_at=clock[0] + timedelta(minutes=5),
        idempotency_key="create",
    )
    clock[0] += timedelta(minutes=6)
    first = await notifications.deliver_due()
    assert len(first.notifications) == 1
    delivered = first.notifications[0]
    read = await notifications.acknowledge(
        "issuer", "owner", delivered.id, expected_version=1, idempotency_key="read"
    )
    assert read.status is NotificationStatus.ACKNOWLEDGED
    assert (await notifications.deliver_due()).notifications == ()

    fired = await reminders.get("issuer", "owner", item.id)
    await ReminderEditor(reminders).update(
        "issuer",
        "owner",
        item.id,
        expected_version=fired.version,
        idempotency_key="snooze",
        due_at=clock[0] + timedelta(hours=1),
    )
    clock[0] += timedelta(hours=1, minutes=1)
    again = await notifications.deliver_due()
    assert again.duplicate_count == 0
    assert [entry.id for entry in again.notifications] == [delivered.id]
    redelivered = again.notifications[0]
    assert redelivered.status is NotificationStatus.DELIVERED
    assert redelivered.version == read.version + 1
    assert redelivered.acknowledged_at is None
    assert redelivered.delivered_at == clock[0]
    events = await notifications.replay("issuer", "owner")
    assert (events[-1].notification_id, events[-1].version) == (delivered.id, redelivered.version)
    unread = await notifications.list("issuer", "owner", view=NotificationView.UNREAD, limit=10)
    assert [entry.id for entry in unread.items] == [delivered.id]
