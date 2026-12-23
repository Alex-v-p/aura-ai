"""Retention action model and request validation.

Value types shared by the retention use case in
:class:`aura_observatory.query.ObservatoryQueryService` and the retention
persistence adapter.  Imported through :mod:`aura_observatory.query`.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from enum import StrEnum
from typing import Any

_RETENTION_EXCEPTION_CLASSES = frozenset(
    {
        "AttributeError",
        "CancelledError",
        "ConnectError",
        "ConnectTimeout",
        "HTTPStatusError",
        "KeyError",
        "OSError",
        "PoolTimeout",
        "ReadTimeout",
        "RuntimeError",
        "TimeoutError",
        "TypeError",
        "ValueError",
        "WriteTimeout",
    }
)


def _retention_exception_class(error: BaseException) -> str:
    name = type(error).__name__
    return name if name in _RETENTION_EXCEPTION_CLASSES else "other"


class RetentionKind(StrEnum):
    DELETE_BEFORE = "delete_before"
    PURGE_ALL = "purge_all"


class RetentionStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class RetentionConflictError(ValueError):
    """An idempotency key was reused for a different retention command."""


@dataclass(frozen=True, slots=True)
class RetentionRequest:
    kind: RetentionKind
    cutoff: datetime | None = None
    confirmation: str = ""
    idempotency_key: str = ""
    strict_confirmation: bool = False

    @property
    def fingerprint(self) -> str:
        cutoff = (
            self.cutoff.astimezone(UTC).isoformat().replace("+00:00", "Z")
            if self.cutoff is not None
            else ""
        )
        return f"{self.kind.value}:{cutoff}"


@dataclass(slots=True)
class RetentionAction:
    action_id: str
    kind: RetentionKind
    cutoff: datetime | None
    status: RetentionStatus = RetentionStatus.QUEUED
    requested_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    started_at: datetime | None = None
    completed_at: datetime | None = None
    deleted_count: int = 0
    deleted_receipt_count: int = 0
    deleted_run_count: int = 0
    target_observation_count: int = 0
    target_receipt_count: int = 0
    target_run_count: int = 0
    deletion_phase: str = "queued"
    error: str | None = None
    idempotency_key: str = ""

    @property
    def fingerprint(self) -> str:
        cutoff = (
            self.cutoff.astimezone(UTC).isoformat().replace("+00:00", "Z")
            if self.cutoff is not None
            else ""
        )
        return f"{self.kind.value}:{cutoff}"

    def to_dict(self) -> dict[str, Any]:
        return {
            "actionId": self.action_id,
            "action": self.kind.value,
            "cutoff": self.cutoff.isoformat().replace("+00:00", "Z") if self.cutoff else None,
            "status": self.status.value,
            "createdAt": self.requested_at.isoformat().replace("+00:00", "Z"),
            "startedAt": self.started_at.isoformat().replace("+00:00", "Z")
            if self.started_at
            else None,
            "finishedAt": self.completed_at.isoformat().replace("+00:00", "Z")
            if self.completed_at
            else None,
            "deletedObservationCount": self.deleted_count,
            "deletedReceiptCount": self.deleted_receipt_count,
            "deletedRunCount": self.deleted_run_count,
            "failureCode": self.error,
        }


def _validate_retention(request: RetentionRequest, *, strict_confirmation: bool = False) -> None:
    if not request.idempotency_key or len(request.idempotency_key) > 200:
        raise ValueError("idempotency key is required")
    expected = request.kind.value
    expected_wire = expected.replace("_", "-")
    allowed = (
        {expected_wire}
        if strict_confirmation
        else {
            expected,
            expected_wire,
            f"confirm_{expected}",
            f"confirm-{expected_wire}",
            "confirm",
        }
    )
    if request.confirmation.casefold() not in allowed:
        raise ValueError("explicit retention confirmation is required")
    if request.kind is RetentionKind.DELETE_BEFORE:
        if request.cutoff is None or request.cutoff.tzinfo is None:
            raise ValueError("delete_before requires a timezone-aware UTC cutoff")
        if request.cutoff.utcoffset() != timedelta(0):
            raise ValueError("cutoff must be expressed in UTC")
    elif request.cutoff is not None:
        raise ValueError("purge_all must not include a cutoff")


def _retention_from_row(row: Any, idempotency_key: str) -> RetentionAction:
    cutoff = row[2]
    requested = row[4]
    started = row[5]
    completed = row[6]
    return RetentionAction(
        str(row[0]),
        RetentionKind(str(row[1])),
        cutoff.astimezone(UTC) if cutoff is not None else None,
        RetentionStatus(str(row[3])),
        requested_at=requested.astimezone(UTC) if requested is not None else datetime.now(UTC),
        started_at=started.astimezone(UTC) if started is not None else None,
        completed_at=completed.astimezone(UTC) if completed is not None else None,
        deleted_count=int(row[7] or 0),
        deleted_receipt_count=int(row[8] or 0),
        deleted_run_count=int(row[9] or 0),
        error=str(row[10]) if row[10] else None,
        idempotency_key=str(row[11] or idempotency_key),
        target_observation_count=int(row[12] or 0) if len(row) > 12 else 0,
        target_receipt_count=int(row[13] or 0) if len(row) > 13 else 0,
        target_run_count=int(row[14] or 0) if len(row) > 14 else 0,
        deletion_phase=str(row[15] or "queued") if len(row) > 15 else "queued",
    )


# Public aliases for sibling query modules; the implementation names stay
# private so the moved code is unchanged.
retention_exception_class = _retention_exception_class
retention_from_row = _retention_from_row
validate_retention = _validate_retention
