"""Request-scoped accessors for collaborators composed by ``create_app``.

Routes are module-level functions, so they read the services that
``create_app`` composed from ``request.app.state`` instead of closures.
"""

from __future__ import annotations

import importlib
from types import ModuleType
from typing import Any

from fastapi import Request

from aura_observatory.auth import ObservatoryAuth
from aura_observatory.settings import Settings

# Route modules log under the composition root's logger name so existing log
# routing and diagnostics keep the same source.
LOGGER_NAME = "aura_observatory.entrypoints.api.app"


def app_module() -> ModuleType:
    """Return the composition root module (already imported when serving)."""

    return importlib.import_module(LOGGER_NAME)


def monotonic() -> float:
    """Read the clock through the composition root so it stays patchable there."""

    return app_module().monotonic()


def settings(request: Request) -> Settings:
    return request.app.state.settings


def auth(request: Request) -> ObservatoryAuth:
    return request.app.state.auth


async def owner_session(request: Request) -> Any:
    """Require the configured owner's server-side session (401/403 otherwise)."""

    return await request.app.state.owner_session(request)
