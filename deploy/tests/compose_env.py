"""Hermetic inputs for `docker compose config` in the deploy tests.

Rendering must not depend on a developer's gitignored `.env` (CI has none), so the tests
read the tracked `.env.example` and supply fixtures for the values it leaves empty.
"""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
ENV_FILE_ARGS = ("--env-file", str(ROOT / ".env.example"))


def compose_environment() -> dict[str, str]:
    environment = os.environ.copy()
    environment.setdefault("AURA_OWNER_SUBJECT", "local-owner")
    environment.setdefault("AURA_OBSERVATORY_OWNER_SUBJECT", "local-owner")
    return environment
