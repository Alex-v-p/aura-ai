"""Deterministic identifiers so reruns address the same demo records."""

from __future__ import annotations

import uuid

# Fixed namespace for every demo identifier. Changing it orphans earlier seeds.
DEMO_NAMESPACE = uuid.UUID("8f4c2a10-5b7e-4d3a-9c61-d3a0a5e0de00")


def demo_uuid(*parts: object) -> str:
    """Stable UUID for a named demo record, e.g. ``demo_uuid("conversation", 1)``."""

    return str(uuid.uuid5(DEMO_NAMESPACE, "/".join(str(part) for part in parts)))


def is_demo_uuid(value: str) -> bool:
    """True when a UUID was derived from the demo namespace's version-5 scheme."""

    try:
        parsed = uuid.UUID(value)
    except ValueError:
        return False
    return parsed.version == 5
