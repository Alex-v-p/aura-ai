"""BUGS-8: memory model routes use the shared ``require_session`` error mapping."""

from __future__ import annotations

import httpx
import pytest
from aura_core.entrypoints.api.app import create_app
from aura_core.entrypoints.api.routes import models as model_routes
from aura_core.platform.auth import Principal, Settings
from fastapi import FastAPI

ISSUER = "https://authentik.dev.example"
OWNER = "owner-subject"
ORIGIN = "https://aura.dev.example"
MEMORY_SESSION_ROUTES = ("/api/v1/memory-model-configuration", "/api/v1/memory-reindex")


def _app(owner_subject: str) -> FastAPI:
    return create_app(
        Settings(
            public_origin=ORIGIN,
            oidc_issuer=ISSUER,
            owner_subject=owner_subject,
            default_model="fake",
            secure_cookies=False,
        ),
        testing=True,
    )


async def _client(app: FastAPI, subject: str) -> httpx.AsyncClient:
    session_id, _session = await app.state.aura.sessions.create(
        Principal(ISSUER, subject, "Caller")
    )
    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ORIGIN)
    client.cookies.set(app.state.aura.settings.session_cookie.name, session_id)
    return client


def test_drifted_memory_session_copy_is_gone() -> None:
    assert not hasattr(model_routes, "require_memory_session")


@pytest.mark.asyncio
@pytest.mark.parametrize("path", MEMORY_SESSION_ROUTES)
async def test_memory_routes_fail_closed_when_owner_subject_is_unconfigured(path: str) -> None:
    # An empty configured owner must never be matched by a session's subject.
    app = _app(owner_subject="")
    client = await _client(app, subject="")
    try:
        response = await client.get(path)
    finally:
        await client.aclose()
    assert response.status_code == 503


@pytest.mark.asyncio
@pytest.mark.parametrize("path", MEMORY_SESSION_ROUTES)
async def test_memory_routes_forbid_non_owner_like_other_owner_routes(path: str) -> None:
    app = _app(owner_subject=OWNER)
    client = await _client(app, subject="someone-else")
    try:
        response = await client.get(path)
        reference = await client.get("/api/v1/memories")
    finally:
        await client.aclose()
    assert reference.status_code == 403
    assert response.status_code == 403


@pytest.mark.asyncio
@pytest.mark.parametrize("path", MEMORY_SESSION_ROUTES)
async def test_memory_routes_require_authentication(path: str) -> None:
    app = _app(owner_subject=OWNER)
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ORIGIN) as client:
        response = await client.get(path)
    assert response.status_code == 401
