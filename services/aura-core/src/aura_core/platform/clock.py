"""Shared UTC clock helpers for Aura Core.

``utc_now`` replaces the module-level ``_now``/``utc_now`` copies that all return
``datetime.now(UTC)`` (aware UTC, full microsecond precision, no truncation). The
normalisers keep the two distinct semantics found in class ``_now`` methods that wrap an
injected clock, so a sweep onto these helpers stays behaviour-identical:

- ``as_utc``: naive values are tagged UTC, aware values are converted to UTC. Matches
  ``governance/approvals/repository_support.as_utc`` and ``reminders/proposals`` ``_now``.
- ``ensure_aware``: naive values are tagged UTC, aware values are returned unchanged
  (no offset conversion). Matches the ``knowledge/memory`` ``_now`` methods
  (maintenance, processing, repository, store).

``workflows/state._now`` rejects naive instants through the workflow domain's own
validation error and ``integrations/calendar`` returns its injected clock unchanged;
both are domain rules, not clock helpers, and stay where they are.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime

Clock = Callable[[], datetime]
"""An injectable source of the current instant; production uses :func:`utc_now`."""


def utc_now() -> datetime:
    """Return the current instant as an aware UTC ``datetime``."""

    return datetime.now(UTC)


def as_utc(value: datetime) -> datetime:
    """Return ``value`` in UTC; a naive value is treated as already UTC."""

    return value.astimezone(UTC) if value.tzinfo is not None else value.replace(tzinfo=UTC)


def ensure_aware(value: datetime) -> datetime:
    """Tag a naive ``value`` as UTC; an aware value is returned unchanged."""

    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


__all__ = ["Clock", "as_utc", "ensure_aware", "utc_now"]
