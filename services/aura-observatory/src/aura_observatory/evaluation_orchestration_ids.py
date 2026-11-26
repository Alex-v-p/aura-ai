"""Deterministic identities and timestamp formatting for evaluation orchestration.

These pure helpers derive the stable job, attempt, cancellation and namespaced
UUIDs used by the orchestration service and its PostgreSQL adapter, and format
UTC timestamps for transport envelopes.  They are re-exported from
:mod:`aura_observatory.evaluation_orchestration`.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from uuid import UUID


def format_timestamp(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def deterministic_job_id(idempotency_key: str) -> str:
    return str(
        UUID(bytes=hashlib.sha256(f"aura-observatory-job:{idempotency_key}".encode()).digest()[:16])
    )


def deterministic_attempt_id(job_id: str, number: int) -> str:
    return str(
        UUID(
            bytes=hashlib.sha256(f"aura-observatory-attempt:{job_id}:{number}".encode()).digest()[
                :16
            ]
        )
    )


def deterministic_cancel_id(job_id: str, attempt_id: str) -> str:
    return str(
        UUID(
            bytes=hashlib.sha256(
                f"aura-observatory-cancel:{job_id}:{attempt_id}".encode()
            ).digest()[:16]
        )
    )


def deterministic_uuid(namespace: str, value: str) -> str:
    return str(UUID(bytes=hashlib.sha256(f"{namespace}:{value}".encode()).digest()[:16]))


__all__ = [
    "deterministic_attempt_id",
    "deterministic_cancel_id",
    "deterministic_job_id",
    "deterministic_uuid",
    "format_timestamp",
]
