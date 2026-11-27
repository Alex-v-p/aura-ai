"""Shared Core clock helpers (BACK-6)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta, timezone

from aura_core.platform.clock import Clock, as_utc, ensure_aware, utc_now

PLUS_TWO = timezone(timedelta(hours=2))


def test_utc_now_is_aware_utc_with_microseconds_kept() -> None:
    before = datetime.now(UTC)
    value = utc_now()
    assert value.tzinfo is UTC
    assert value.utcoffset() == timedelta(0)
    assert before <= value <= datetime.now(UTC)


def test_utc_now_satisfies_clock_alias() -> None:
    clock: Clock = utc_now
    assert clock().tzinfo is UTC


def test_as_utc_tags_naive_and_converts_aware() -> None:
    naive = datetime(2026, 1, 2, 3, 4, 5, 678901)
    assert as_utc(naive) == naive.replace(tzinfo=UTC)
    aware = datetime(2026, 1, 2, 5, 4, 5, 678901, tzinfo=PLUS_TWO)
    converted = as_utc(aware)
    assert converted.tzinfo is UTC
    assert converted == datetime(2026, 1, 2, 3, 4, 5, 678901, tzinfo=UTC)


def test_ensure_aware_tags_naive_and_keeps_aware_offset() -> None:
    naive = datetime(2026, 1, 2, 3, 4, 5)
    assert ensure_aware(naive).tzinfo is UTC
    aware = datetime(2026, 1, 2, 5, 4, 5, tzinfo=PLUS_TWO)
    assert ensure_aware(aware) is aware
