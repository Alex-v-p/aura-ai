"""BUGS-6: sliding session refresh never resurrects a revoked session."""

import asyncio
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from aura_core.domains.governance.identity.models import Principal, Session
from aura_core.platform.auth import (
    SESSION_IDLE_TIMEOUT,
    SESSION_REFRESH_INTERVAL,
    MemorySessionBackend,
    RedisSessionBackend,
    SessionService,
    Settings,
)


class CountingBackend(MemorySessionBackend):
    def __init__(self) -> None:
        super().__init__()
        self.writes = 0

    async def put(self, session_id: str, session: Session) -> None:
        self.writes += 1
        await super().put(session_id, session)

    async def refresh(self, session_id: str, session: Session) -> bool:
        self.writes += 1
        return await super().refresh(session_id, session)


class PausedReadBackend(CountingBackend):
    """Pauses ``get`` after the read so a revoke can land before the refresh."""

    def __init__(self) -> None:
        super().__init__()
        self.read_done = asyncio.Event()
        self.release = asyncio.Event()
        self.pause = False

    async def get(self, session_id: str) -> Session | None:
        value = await super().get(session_id)
        if self.pause:
            self.read_done.set()
            await self.release.wait()
        return value


async def _session_due_for_refresh(
    service: SessionService, backend: MemorySessionBackend
) -> tuple[str, Session]:
    session_id, created = await service.create(Principal("https://identity.example", "owner"))
    # Last extended long enough ago that the sliding refresh is due.
    aged = replace(
        created,
        idle_expires_at=datetime.now(UTC)
        + SESSION_IDLE_TIMEOUT
        - SESSION_REFRESH_INTERVAL
        - timedelta(seconds=30),
    )
    await backend.put(session_id, aged)
    return session_id, aged


@pytest.mark.asyncio
async def test_revoke_during_in_flight_refresh_does_not_resurrect_session() -> None:
    backend = PausedReadBackend()
    service = SessionService(backend, Settings())
    session_id, _ = await _session_due_for_refresh(service, backend)

    backend.pause = True
    in_flight = asyncio.create_task(service.get(session_id))
    await backend.read_done.wait()
    await service.revoke(session_id)
    backend.release.set()
    backend.pause = False

    assert await in_flight is None
    assert await backend.get(session_id) is None
    assert await service.get(session_id) is None


@pytest.mark.asyncio
async def test_get_within_refresh_interval_performs_no_write() -> None:
    backend = CountingBackend()
    service = SessionService(backend, Settings())
    session_id, created = await service.create(Principal("https://identity.example", "owner"))
    writes_after_create = backend.writes

    for _ in range(3):
        loaded = await service.get(session_id)
        assert loaded is not None
        assert loaded.idle_expires_at == created.idle_expires_at

    assert backend.writes == writes_after_create


@pytest.mark.asyncio
async def test_get_after_refresh_interval_extends_idle_expiry() -> None:
    backend = CountingBackend()
    service = SessionService(backend, Settings())
    session_id, aged = await _session_due_for_refresh(service, backend)

    loaded = await service.get(session_id)

    assert loaded is not None
    assert loaded.idle_expires_at > aged.idle_expires_at
    stored = await backend.get(session_id)
    assert stored is not None and stored.idle_expires_at == loaded.idle_expires_at


class FakeValkey:
    def __init__(self) -> None:
        self.values: dict[str, str] = {}

    async def setex(self, key: str, ttl: int, value: str) -> None:
        del ttl
        self.values[key] = value

    async def set(
        self, key: str, value: str, *, ex: int | None = None, xx: bool = False
    ) -> bool | None:
        del ex
        if xx and key not in self.values:
            return None
        self.values[key] = value
        return True

    async def get(self, key: str) -> str | None:
        return self.values.get(key)

    async def delete(self, key: str) -> Any:
        self.values.pop(key, None)


@pytest.mark.asyncio
async def test_redis_refresh_is_conditional_on_existing_key() -> None:
    client = FakeValkey()
    backend = RedisSessionBackend(client)
    service = SessionService(backend, Settings())
    session_id, created = await service.create(Principal("https://identity.example", "owner"))
    extended = replace(created, idle_expires_at=created.idle_expires_at + timedelta(minutes=10))

    assert await backend.refresh(session_id, extended) is True
    loaded = await backend.get(session_id)
    assert loaded is not None and loaded.idle_expires_at == extended.idle_expires_at

    await service.revoke(session_id)
    assert await backend.refresh(session_id, extended) is False
    assert client.values == {}
