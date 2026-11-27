"""Trace, span and UUID identifier generation and validation for telemetry.

Moved out of ``telemetry.py``; that module re-imports these names so existing
callers keep importing them from ``aura_core.platform.telemetry``.
"""

from __future__ import annotations

import secrets
from uuid import UUID


def new_span_id() -> str:
    return secrets.token_hex(8)


def root_span_id(trace_id: str) -> str:
    if not _valid_trace_id(trace_id):
        raise ValueError("trace id must be 32 lowercase hex characters")
    return trace_id[:16]


def _valid_uuid(value: str) -> bool:
    try:
        UUID(value)
    except ValueError, AttributeError:
        return False
    return True


def _looks_like_uuid(value: str) -> bool:
    return _valid_uuid(value)


def _valid_trace_id(value: str) -> bool:
    return len(value) == 32 and all(character in "0123456789abcdef" for character in value)


def _valid_span_id(value: str) -> bool:
    return len(value) == 16 and all(character in "0123456789abcdef" for character in value)
