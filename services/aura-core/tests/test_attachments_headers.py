"""BUGS-3 (Core part): attachment bytes are served with anti-sniffing headers."""

from __future__ import annotations

from types import SimpleNamespace
from uuid import UUID, uuid4

import httpx
import pytest
from aura_core.entrypoints.api.app import create_app
from aura_core.platform.auth import Principal, Settings
from fastapi import FastAPI

ISSUER = "https://authentik.dev.example"
OWNER = "owner-subject"
ORIGIN = "https://aura.dev.example"
# Bytes a browser would happily sniff as HTML if the type were not pinned.
SNIFFABLE = b"<html><script>alert(1)</script></html>"


class _AttachmentService:
    async def get(self, issuer: str, subject: str, attachment_id: UUID) -> object:
        return SimpleNamespace(id=attachment_id, media_type="image/png")

    async def content(self, issuer: str, subject: str, attachment_id: UUID) -> bytes:
        return SNIFFABLE

    async def preview(self, issuer: str, subject: str, attachment_id: UUID) -> bytes:
        return SNIFFABLE


@pytest.fixture
def app() -> FastAPI:
    application = create_app(
        Settings(
            public_origin=ORIGIN,
            oidc_issuer=ISSUER,
            owner_subject=OWNER,
            default_model="fake",
            secure_cookies=False,
        ),
        testing=True,
    )
    application.state.aura.attachment_service = _AttachmentService()
    return application


async def _client(app: FastAPI) -> httpx.AsyncClient:
    session_id, _session = await app.state.aura.sessions.create(Principal(ISSUER, OWNER, "Owner"))
    client = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ORIGIN)
    client.cookies.set(app.state.aura.settings.session_cookie.name, session_id)
    return client


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("suffix", "media_type", "disposition"),
    (
        ("content", "application/octet-stream", "attachment"),
        ("preview", "image/png", "inline"),
    ),
)
async def test_attachment_bytes_are_not_sniffable(
    app: FastAPI, suffix: str, media_type: str, disposition: str
) -> None:
    client = await _client(app)
    try:
        response = await client.get(f"/api/v1/attachments/{uuid4()}/{suffix}")
    finally:
        await client.aclose()
    assert response.status_code == 200
    assert response.content == SNIFFABLE
    assert response.headers["content-type"] == media_type
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["content-disposition"] == disposition
    assert response.headers["cache-control"] == "no-store"
