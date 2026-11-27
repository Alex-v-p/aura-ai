"""Acceptance tests for "get one now" manual briefing occurrences."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, time, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
import pytest
from aura_core.domains.automation.briefings.manual import STALE_AFTER, ManualBriefingAdmission
from aura_core.domains.automation.briefings.public import (
    BriefingDailyCadence,
    BriefingExecutionPolicyReferences,
    BriefingOccurrence,
    BriefingOccurrenceStatus,
    BriefingSchedule,
    BriefingScheduleStatus,
    BriefingSourceCompleteness,
    BriefingSourceGrants,
    BriefingTransitionError,
)
from aura_core.domains.automation.briefings.repository import MemoryBriefingRepository
from aura_core.domains.automation.briefings.scheduler import briefing_wake_command
from aura_core.domains.automation.briefings.triggers import (
    admits,
    is_manual_occurrence,
    manual_occurrence_id,
)
from aura_core.domains.automation.briefings.worker import validate_briefing_command
from aura_core.entrypoints.api.app import create_app
from aura_core.platform.auth import Principal, Settings
from fastapi import FastAPI

REPOSITORY = Path(__file__).parents[3]
OPENAPI_PATH = REPOSITORY / "contracts/openapi/aura-v1.yaml"
ISSUER = "https://authentik.dev.example"
OWNER = "briefing-owner"
ORIGIN = "https://aura.dev.example"


@pytest.fixture
def briefing_app() -> FastAPI:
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


def _repository(app: FastAPI) -> MemoryBriefingRepository:
    return cast(MemoryBriefingRepository, app.state.aura.briefing_repository)


async def _schedule(repository: MemoryBriefingRepository) -> BriefingSchedule:
    # Due tomorrow-ish so the cadence occurrence is never "due now" in the test.
    local = (datetime.now(UTC) - timedelta(hours=2)).time().replace(second=0, microsecond=0)
    return await repository.create_schedule(
        ISSUER,
        OWNER,
        display_name="Morning briefing",
        cadence=BriefingDailyCadence(local, "Europe/Brussels"),
        sources=BriefingSourceGrants(True, (uuid4(),), ()),
        agent_revision_id=uuid4(),
        execution_policies=BriefingExecutionPolicyReferences(uuid4(), uuid4(), uuid4(), uuid4()),
        idempotency_key=str(uuid4()),
    )


def _url(schedule_id: UUID | str) -> str:
    return f"/api/v1/briefing-schedules/{schedule_id}/manual-occurrences"


def _headers(csrf: str, key: str | None = None) -> dict[str, str]:
    return {"X-CSRF-Token": csrf, "Idempotency-Key": key or str(uuid4())}


def test_manual_occurrence_contract_matches_the_route() -> None:
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    path = "/api/v1/briefing-schedules/{schedule_id}/manual-occurrences"
    operation = cast(dict[str, Any], spec["paths"][path]["post"])
    assert operation["operationId"] == "requestBriefingNow"
    refs = {item["$ref"].rsplit("/", 1)[-1] for item in operation["parameters"]}
    assert {"BriefingScheduleId", "CsrfToken", "IdempotencyKey"} <= refs
    accepted = operation["responses"]["202"]
    assert accepted["headers"]["Cache-Control"]["schema"]["const"] == "no-store"
    assert accepted["content"]["application/json"]["schema"]["$ref"].endswith("BriefingOccurrence")


@pytest.mark.asyncio
async def test_get_one_now_admits_one_extra_occurrence_without_moving_the_schedule(
    briefing_app: FastAPI,
) -> None:
    repository = _repository(briefing_app)
    schedule = await _schedule(repository)
    client, csrf = await _client(briefing_app)
    headers = _headers(csrf)
    body = {"expectedVersion": schedule.version}

    missing_csrf = await client.post(
        _url(schedule.id), json=body, headers={"Idempotency-Key": str(uuid4())}
    )
    assert missing_csrf.status_code == 403
    admitted = await client.post(_url(schedule.id), json=body, headers=headers)
    assert admitted.status_code == 202, admitted.text
    assert admitted.headers["Cache-Control"] == "no-store"
    payload = admitted.json()
    assert payload["status"] == "admitted"
    assert payload["scheduleId"] == str(schedule.id)
    assert payload["sequence"] == 2
    assert payload["id"] == str(manual_occurrence_id(schedule.id, 2))
    assert payload["trigger"] == "manual"
    listed = await client.get(f"/api/v1/briefing-schedules/{schedule.id}/occurrences")
    assert {item["trigger"] for item in listed.json()["items"]} == {"manual", "scheduled"}

    detail = await client.get(
        f"/api/v1/briefing-schedules/{schedule.id}/occurrences/{payload['id']}"
    )
    assert detail.status_code == 200 and detail.json() == payload
    after = await client.get(f"/api/v1/briefing-schedules/{schedule.id}")
    assert after.json()["nextDueAt"] == schedule.next_due_at.isoformat()  # type: ignore[union-attr]
    assert after.json()["version"] == schedule.version

    replay = await client.post(_url(schedule.id), json=body, headers=headers)
    assert replay.status_code == 202 and replay.json() == payload
    reused = await client.post(
        _url(schedule.id), json={"expectedVersion": schedule.version + 1}, headers=headers
    )
    assert reused.status_code == 409

    busy = await client.post(_url(schedule.id), json=body, headers=_headers(csrf))
    assert busy.status_code == 409
    measured = {
        (item.component_id, item.metric) for item in briefing_app.state.aura.metrics.snapshot()
    }
    persistence = "aura.automation.briefing_persistence"
    assert (persistence, "briefing_manual_admission_duration_ms") in measured
    assert (persistence, "briefing_outcome_count") in measured
    # The owner request never shows up as a scheduler claim.
    assert (
        "aura.automation.briefing_scheduler",
        "briefing_schedule_claim_duration_ms",
    ) not in measured
    spans = [
        item
        for item in briefing_app.state.aura.metrics.snapshot()
        if item.kind == "span" and item.component_id == persistence
    ]
    assert {dict(item.trace_attributes)["operation"] for item in spans} == {
        "briefing.occurrence.manual_admit"
    }
    assert len({item.trace_id for item in spans}) == len(spans)
    assert all(item.trace_id != schedule.id.hex for item in spans)
    assert briefing_app.state.aura.metrics._rejected == 0  # pyright: ignore[reportPrivateUsage]
    await client.aclose()


@pytest.mark.asyncio
async def test_get_one_now_rejects_stale_deleted_missing_and_bad_requests(
    briefing_app: FastAPI,
) -> None:
    repository = _repository(briefing_app)
    schedule = await _schedule(repository)
    client, csrf = await _client(briefing_app)

    stale = await client.post(
        _url(schedule.id), json={"expectedVersion": schedule.version + 4}, headers=_headers(csrf)
    )
    assert stale.status_code == 409
    missing = await client.post(_url(uuid4()), json={"expectedVersion": 1}, headers=_headers(csrf))
    assert missing.status_code == 404
    for bad in ({}, {"expectedVersion": 0}, {"expectedVersion": 1, "extra": 1}):
        response = await client.post(_url(schedule.id), json=bad, headers=_headers(csrf))
        assert response.status_code == 422, bad

    deleted = await client.post(
        f"/api/v1/briefing-schedules/{schedule.id}/deletions",
        json={"expectedVersion": schedule.version, "scope": "schedule"},
        headers=_headers(csrf),
    )
    assert deleted.status_code == 200, deleted.text
    current = repository.schedules[schedule.id]
    assert current.status is BriefingScheduleStatus.DELETED
    gone = await client.post(
        _url(schedule.id), json={"expectedVersion": current.version}, headers=_headers(csrf)
    )
    assert gone.status_code == 409
    await client.aclose()


@pytest.mark.asyncio
async def test_paused_schedule_can_get_one_now_and_the_worker_may_admit_it(
    briefing_app: FastAPI,
) -> None:
    repository = _repository(briefing_app)
    schedule = await _schedule(repository)
    client, csrf = await _client(briefing_app)
    paused = await client.post(
        f"/api/v1/briefing-schedules/{schedule.id}/pause",
        json={"expectedVersion": schedule.version},
        headers=_headers(csrf),
    )
    assert paused.status_code == 200, paused.text
    admitted = await client.post(
        _url(schedule.id),
        json={"expectedVersion": paused.json()["version"]},
        headers=_headers(csrf),
    )
    assert admitted.status_code == 202, admitted.text
    occurrence = repository.occurrences[UUID(admitted.json()["id"])]
    assert is_manual_occurrence(occurrence)
    assert repository.schedules[schedule.id].next_due_at is None

    # The worker binds the run through the normal admission seam.
    run_id = uuid4()
    bound = await repository.admit_occurrence(
        ISSUER, OWNER, schedule.id, occurrence.id, run_id=run_id
    )
    assert bound.run_id == run_id and bound.status is BriefingOccurrenceStatus.ADMITTED
    assert admits(BriefingScheduleStatus.PAUSED, bound)
    cadence_occurrence = next(
        item
        for item in repository.occurrences.values()
        if item.schedule_id == schedule.id and not is_manual_occurrence(item)
    )
    assert not admits(BriefingScheduleStatus.PAUSED, cadence_occurrence)
    assert not admits(BriefingScheduleStatus.DELETED, bound)
    await client.aclose()


@pytest.mark.asyncio
async def test_manual_occurrence_never_collides_with_the_next_cadence_occurrence() -> None:
    repository = MemoryBriefingRepository()
    schedule = await repository.create_schedule(
        ISSUER,
        OWNER,
        display_name="Evening briefing",
        cadence=BriefingDailyCadence(time(23, 59), "UTC"),
        sources=BriefingSourceGrants(True, (uuid4(),), ()),
        agent_revision_id=uuid4(),
        execution_policies=BriefingExecutionPolicyReferences(uuid4(), uuid4(), uuid4(), uuid4()),
        idempotency_key="create",
    )
    manual = await ManualBriefingAdmission(repository).request_now(
        ISSUER, OWNER, schedule.id, expected_version=schedule.version, idempotency_key="now"
    )
    # Settle the manual run so the cadence can be claimed independently.
    repository.occurrences[manual.id] = replace(
        manual, status=BriefingOccurrenceStatus.COMPLETED, version=manual.version + 1
    )
    assert schedule.next_due_at is not None
    claimed = await repository.claim_due_occurrences(schedule.next_due_at + timedelta(seconds=1))
    assert len(claimed) == 1 and not is_manual_occurrence(claimed[0])
    assert claimed[0].due_local_date <= manual.due_local_date + timedelta(days=1)
    sequences = sorted(
        item.sequence for item in repository.occurrences.values() if item.schedule_id == schedule.id
    )
    assert sequences == list(range(1, len(sequences) + 1))
    assert len({item.id for item in repository.occurrences.values()}) == len(sequences)


def test_manual_wake_uses_the_validated_worker_envelope() -> None:
    schedule_id = uuid4()
    now = datetime.now(UTC)
    occurrence = BriefingOccurrence(
        manual_occurrence_id(schedule_id, 3),
        schedule_id,
        ISSUER,
        OWNER,
        3,
        BriefingOccurrenceStatus.ADMITTED,
        now,
        now.date(),
        now.time().replace(microsecond=0),
        "UTC",
        BriefingSourceCompleteness.UNKNOWN,
        None,
        None,
        now,
        now,
    )
    assert validate_briefing_command(briefing_wake_command(occurrence)) == (
        schedule_id,
        occurrence.id,
    )


@pytest.mark.asyncio
async def test_stuck_occurrence_older_than_the_stale_bound_no_longer_blocks_get_one_now() -> None:
    repository = MemoryBriefingRepository()
    schedule = await _schedule(repository)
    admission = ManualBriefingAdmission(repository)
    stuck = await admission.request_now(
        ISSUER, OWNER, schedule.id, expected_version=schedule.version, idempotency_key="first"
    )
    with pytest.raises(BriefingTransitionError):
        await admission.request_now(
            ISSUER, OWNER, schedule.id, expected_version=schedule.version, idempotency_key="busy"
        )
    # Just inside the bound it still counts as on its way.
    almost = datetime.now(UTC) - STALE_AFTER + timedelta(minutes=1)
    repository.occurrences[stuck.id] = replace(stuck, updated_at=almost)
    with pytest.raises(BriefingTransitionError):
        await admission.request_now(
            ISSUER, OWNER, schedule.id, expected_version=schedule.version, idempotency_key="busy2"
        )
    abandoned = datetime.now(UTC) - STALE_AFTER - timedelta(minutes=1)
    repository.occurrences[stuck.id] = replace(
        stuck, status=BriefingOccurrenceStatus.RUNNING, updated_at=abandoned
    )
    fresh = await admission.request_now(
        ISSUER, OWNER, schedule.id, expected_version=schedule.version, idempotency_key="again"
    )
    assert fresh.id != stuck.id and fresh.status is BriefingOccurrenceStatus.ADMITTED
    assert fresh.sequence == stuck.sequence + 1
