"""Tiny SQL literal helpers; the seed only ever interpolates its own constants."""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from datetime import datetime
from typing import Any


def lit(value: Any) -> str:
    """Render a Python value as a safe SQL literal."""

    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, datetime):
        return f"'{value.isoformat()}'::timestamptz"
    if isinstance(value, (Mapping, list, tuple)):
        return "'" + json.dumps(value).replace("'", "''") + "'::jsonb"
    return "'" + str(value).replace("'", "''") + "'"


def insert(table: str, *, _skip_existing: bool = False, **columns: Any) -> str:
    names = ", ".join(columns)
    values = ", ".join(lit(value) for value in columns.values())
    tail = " on conflict do nothing" if _skip_existing else ""
    return f"insert into {table} ({names}) values ({values}){tail};"


def in_list(values: Iterable[str]) -> str:
    items = ", ".join(lit(value) for value in values)
    return f"({items})" if items else "(NULL)"
