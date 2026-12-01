"""Briefing cadence timezone validation rejects malformed IANA keys as domain errors."""

from __future__ import annotations

from datetime import date, time

import pytest
from aura_core.domains.automation.briefings.public import (
    BriefingDailyCadence,
    BriefingValidationError,
    due_instant,
)

# ``ZoneInfo`` raises a plain ``ValueError`` (not ``ZoneInfoNotFoundError``) for
# absolute or path-traversing keys; both families must map to the domain error.
INVALID_TIME_ZONES = ("/UTC", "../x", "Not/AZone")


@pytest.mark.parametrize("time_zone", INVALID_TIME_ZONES)
def test_daily_cadence_rejects_malformed_time_zone_as_validation_error(time_zone: str) -> None:
    with pytest.raises(BriefingValidationError, match="timeZone"):
        BriefingDailyCadence(time(7, 0), time_zone)


@pytest.mark.parametrize("time_zone", INVALID_TIME_ZONES)
def test_daily_cadence_payload_rejects_malformed_time_zone(time_zone: str) -> None:
    with pytest.raises(BriefingValidationError, match="timeZone"):
        BriefingDailyCadence.from_payload({"localTime": "07:00:00", "timeZone": time_zone})


@pytest.mark.parametrize("time_zone", INVALID_TIME_ZONES)
def test_due_instant_rejects_malformed_time_zone_as_validation_error(time_zone: str) -> None:
    with pytest.raises(BriefingValidationError, match="timeZone"):
        due_instant(date(2026, 3, 29), time(7, 0), time_zone)


def test_valid_time_zone_is_still_accepted() -> None:
    cadence = BriefingDailyCadence(time(7, 0), "Europe/Brussels")
    assert cadence.time_zone == "Europe/Brussels"
    assert due_instant(date(2026, 1, 15), time(7, 0), "Europe/Brussels").hour == 6
