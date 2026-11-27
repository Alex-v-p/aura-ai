"""Swallowed calendar failures keep their fallback and leave a bounded WARNING."""

# pyright: reportPrivateUsage=false

from __future__ import annotations

import logging
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any, cast
from uuid import uuid4

import pytest
from aura_core.domains.integrations.calendar.application import CalendarApplicationService
from aura_core.domains.integrations.calendar.internal import CalendarRevocationLease
from aura_core.domains.integrations.calendar.public import (
    CalendarConnection,
    CalendarConnectionStatus,
    CalendarCredentialEnvelope,
    CalendarEventAvailability,
    CalendarEventPage,
    CalendarQuery,
    CalendarRevocationState,
    TimedCalendarEvent,
)
from aura_core.platform.logging import DEFAULT_RATE_LIMITER
from test_aura0130_calendar_lifecycle import (
    NOW,
    OWNER,
    FakeClock,
    FakeProvider,
    FakeRepository,
    _service,
)

LOGGER_NAME = "aura_core.domains.integrations.calendar.application"


@pytest.fixture(autouse=True)
def _reset_rate_limiter() -> Iterator[None]:
    DEFAULT_RATE_LIMITER.reset()
    yield
    DEFAULT_RATE_LIMITER.reset()


def _warnings(caplog: pytest.LogCaptureFixture, operation: str) -> list[logging.LogRecord]:
    return [
        record
        for record in caplog.records
        if record.name == LOGGER_NAME
        and record.levelno == logging.WARNING
        and getattr(record, "operation", None) == operation
    ]


def _connected(repository: FakeRepository) -> None:
    repository.connection = CalendarConnection(
        CalendarConnectionStatus.CONNECTED, True, 0, NOW, NOW
    )
    repository.envelope = CalendarCredentialEnvelope(
        b"ciphertext", b"n" * 12, "active-key", b"digest"
    )


@pytest.mark.asyncio
async def test_legacy_revoke_failure_is_recorded_and_logged(
    caplog: pytest.LogCaptureFixture,
) -> None:
    service, repository, _, provider, _, _, _ = _service()
    _connected(repository)
    provider.fail_revocation = True
    caplog.set_level(logging.WARNING, logger=LOGGER_NAME)

    result = await service.disconnect_connection(OWNER, idempotency_key="disconnect")

    assert result.status is CalendarConnectionStatus.REVOCATION_UNCERTAIN
    assert provider.revocations == 1
    records = _warnings(caplog, "calendar.revoke.provider")
    assert len(records) == 1
    assert getattr(records[0], "error_class", None) == "RuntimeError"
    assert "provider outage" not in caplog.text


class _ReservingRepository(FakeRepository):
    def __init__(self) -> None:
        super().__init__()
        self.finalized: list[bool] = []

    async def reserve_revocation_attempt(
        self, owner: tuple[str, str], *, now: datetime
    ) -> tuple[CalendarConnection, CalendarRevocationState, CalendarRevocationLease]:
        del owner
        return (
            self.connection,
            CalendarRevocationState(0, now + timedelta(hours=24), None),
            CalendarRevocationLease(1, now + timedelta(minutes=5)),
        )

    async def finalize_revocation_attempt(
        self,
        owner: tuple[str, str],
        *,
        now: datetime,
        success: bool,
        reservation: CalendarRevocationLease,
        idempotency_key: str | None = None,
        fingerprint: str | None = None,
    ) -> CalendarConnection:
        del owner, reservation, idempotency_key, fingerprint
        self.finalized.append(success)
        status = (
            CalendarConnectionStatus.DISCONNECTED
            if success
            else CalendarConnectionStatus.REVOCATION_UNCERTAIN
        )
        self.connection = CalendarConnection(status, False, 0, None, now)
        return self.connection


@pytest.mark.parametrize("fail", [True, False])
@pytest.mark.asyncio
async def test_reserved_revoke_finalizes_with_provider_outcome(
    caplog: pytest.LogCaptureFixture, fail: bool
) -> None:
    repository = _ReservingRepository()
    _connected(repository)
    provider = FakeProvider()
    provider.fail_revocation = fail
    service = CalendarApplicationService(
        cast(Any, repository), cast(Any, provider), clock=FakeClock()
    )
    caplog.set_level(logging.WARNING, logger=LOGGER_NAME)

    result = await service.disconnect_connection(OWNER)

    assert repository.finalized == [not fail]
    expected = (
        CalendarConnectionStatus.REVOCATION_UNCERTAIN
        if fail
        else CalendarConnectionStatus.DISCONNECTED
    )
    assert result.status is expected
    records = _warnings(caplog, "calendar.revoke.provider")
    assert len(records) == (1 if fail else 0)
    if fail:
        assert getattr(records[0], "error_class", None) == "RuntimeError"


@pytest.mark.asyncio
async def test_conflict_observer_failure_keeps_result_and_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    service, repository, _, provider, _, _, _ = _service()

    class FailingObserver:
        async def observe_conflict_evaluation(self, *, duration_ms: float, outcome: str) -> None:
            del duration_ms, outcome
            raise ValueError("observer secret detail")

    service._conflict_observer = FailingObserver()
    repository.connection = CalendarConnection(
        CalendarConnectionStatus.CONNECTED, True, 2, NOW, NOW
    )
    calendar_id = uuid4()
    repository.selection = (calendar_id,)
    start = NOW + timedelta(hours=1)
    events = tuple(
        TimedCalendarEvent(
            f"event-{index}",
            calendar_id,
            "bounded title",
            None,
            None,
            CalendarEventAvailability.BUSY,
            start,
            start + timedelta(hours=1),
            "UTC",
            "UTC",
            False,
        )
        for index in range(2)
    )
    provider.event_page = CalendarEventPage(
        NOW, NOW + timedelta(days=1), "UTC", events, None, False, (), NOW
    )
    caplog.set_level(logging.WARNING, logger=LOGGER_NAME)

    page = await service.conflicts(
        OWNER, CalendarQuery(NOW, NOW + timedelta(days=1), "UTC", (calendar_id,))
    )

    assert len(page.items) == 1
    records = _warnings(caplog, "calendar.conflicts.observe")
    assert len(records) == 1
    assert getattr(records[0], "error_class", None) == "ValueError"
    assert "observer secret detail" not in caplog.text
