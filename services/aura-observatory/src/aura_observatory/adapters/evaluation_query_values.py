# pyright: reportPrivateUsage=false

"""Validation of stored evaluation values read back by the evaluation query adapter.

A stored value that fails its check makes the read unavailable instead of leaking it.
"""

from __future__ import annotations

import re

from aura_observatory.evaluation_query import EvaluationUnavailable

_VERSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$")
_DIGEST = re.compile(r"^[0-9a-f]{64}$")


def _safe_version(value: object, name: str) -> str:
    if not isinstance(value, str) or _VERSION.fullmatch(value) is None:
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return value


def _safe_revision(value: object, name: str) -> str:
    if (
        not isinstance(value, str)
        or not 1 <= len(value) <= 128
        or re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:+-]*", value) is None
        or any(
            marker in value.casefold()
            for marker in (
                "owner",
                "identity",
                "credential",
                "bearer",
                "token",
                "secret",
                "password",
                "private",
                "content",
                "hash",
                "digest",
                "endpoint",
            )
        )
    ):
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return value


def _safe_digest(value: object, name: str) -> str:
    if not isinstance(value, str) or _DIGEST.fullmatch(value) is None:
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return value


def _safe_value(value: object, allowed: set[str], name: str) -> str:
    if not isinstance(value, str) or value not in allowed:
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return value


def _required_nonnegative_count(value: object, name: str) -> int:
    if type(value) is not int or value < 0:
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return value


def _required_ratio(value: object, name: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    number = float(value)
    if not 0 <= number <= 1:
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return number


def _required_enum(value: object, allowed: set[str], name: str) -> str:
    if not isinstance(value, str) or value not in allowed:
        raise EvaluationUnavailable(f"stored {name} is unavailable")
    return value


def _strict_json_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, item in pairs:
        if key in result:
            raise ValueError("duplicate cursor key")
        result[key] = item
    return result
