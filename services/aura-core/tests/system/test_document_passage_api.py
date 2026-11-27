"""GET /api/v1/documents/{document_id}/passages (getDocumentPassage)."""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest
from aura_core.domains.knowledge.documents.chunking import chunk_text
from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import (
    DocumentChunk,
    DocumentService,
    MemoryDocumentObjectStore,
    MemoryDocumentRepository,
)
from fastapi import FastAPI

from conftest import owner_client

# Fictional, distinct words so every slice of the document is unique.
SAMPLE = " ".join(f"meadow{index:04d}" for index in range(600))


async def _ready(api_app: FastAPI, issuer: str, subject: str, text: str = SAMPLE) -> UUID:
    service = api_app.state.aura.document_service
    document = await service.upload(
        issuer, subject, filename="meadow-notes.txt", media_type="text/plain", stream=text.encode()
    )
    ready = await service.process(document.id)
    return ready.id


@pytest.mark.asyncio
async def test_passage_returns_cited_chunk_with_context_and_is_not_cached(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    try:
        document_id = await _ready(api_app, session.principal.issuer, session.principal.subject)
        chunks = chunk_text(SAMPLE)
        before_metrics = len(api_app.state.aura.metrics.snapshot())

        response = await client.get(
            f"/api/v1/documents/{document_id}/passages", params={"locator": "section:2"}
        )

        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        payload = response.json()
        assert set(payload) == {"documentId", "filename", "locator", "before", "text", "after"}
        assert payload["documentId"] == str(document_id)
        assert payload["filename"] == "meadow-notes.txt"
        assert payload["locator"] == "section:2"
        assert payload["text"] == chunks[1].text
        assert 0 < len(payload["before"]) <= 800
        assert 0 < len(payload["after"]) <= 800
        assert payload["before"] + payload["text"] + payload["after"] in SAMPLE

        first = await client.get(
            f"/api/v1/documents/{document_id}/passages", params={"locator": "section:1"}
        )
        last = await client.get(
            f"/api/v1/documents/{document_id}/passages",
            params={"locator": f"section:{len(chunks)}"},
        )
        assert first.status_code == 200
        assert first.json()["before"] == ""
        assert last.status_code == 200
        assert last.json()["after"] == ""

        spans = [
            record
            for record in api_app.state.aura.metrics.snapshot()[before_metrics:]
            if record.kind == "span"
            and record.component_id == "aura.knowledge.document_retrieval"
            and dict(record.trace_attributes).get("operation") == "document.passage"
        ]
        assert len(spans) == 3
        assert all("meadow" not in repr(record) for record in spans)
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_passage_errors_map_to_contract_statuses(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        issuer = session.principal.issuer
        document_id = await _ready(api_app, issuer, session.principal.subject)
        foreign_id = await _ready(api_app, issuer, "someone-else")
        pending = await api_app.state.aura.document_service.upload(
            issuer,
            session.principal.subject,
            filename="pending.txt",
            media_type="text/plain",
            stream=b"Fictional text still waiting to be processed.",
        )

        def url(target: object) -> str:
            return f"/api/v1/documents/{target}/passages"

        foreign = await client.get(url(foreign_id), params={"locator": "section:1"})
        missing = await client.get(url(uuid4()), params={"locator": "section:1"})
        not_ready = await client.get(url(pending.id), params={"locator": "section:1"})
        unknown = await client.get(url(document_id), params={"locator": "section:999"})
        page = await client.get(url(document_id), params={"locator": "page:1"})

        assert foreign.status_code == 404
        assert "meadow" not in foreign.text
        assert missing.status_code == 404
        assert not_ready.status_code == 409
        assert unknown.status_code == 404
        assert page.status_code == 404

        for bad in ("section:0", "chapter:2", "section:abc", "section:12345678", ""):
            invalid = await client.get(url(document_id), params={"locator": bad})
            assert invalid.status_code == 422, bad
        no_locator = await client.get(url(document_id))
        assert no_locator.status_code == 422
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_passage_repository_unavailability_is_safe_503(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:

        class UnavailableRepository(MemoryDocumentRepository):
            async def preview_chunks(
                self, owner: tuple[str, str], document_id: UUID
            ) -> list[DocumentChunk]:
                del owner, document_id
                raise DocumentRepositoryUnavailable("private database detail")

        service = DocumentService(UnavailableRepository(), MemoryDocumentObjectStore())
        api_app.state.aura.document_service = service
        document = await service.upload(
            session.principal.issuer,
            session.principal.subject,
            filename="unavailable.txt",
            media_type="text/plain",
            stream=b"Fictional private passage.",
        )
        await service.process(document.id)

        response = await client.get(
            f"/api/v1/documents/{document.id}/passages", params={"locator": "section:1"}
        )

        assert response.status_code == 503
        assert response.headers["cache-control"] == "no-store"
        assert "private database detail" not in response.text
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_passage_requires_an_owner_session(api_app: FastAPI) -> None:
    client, _ = await owner_client(api_app, subject="another-subject")
    try:
        response = await client.get(
            f"/api/v1/documents/{uuid4()}/passages", params={"locator": "section:1"}
        )
        assert response.status_code == 403
    finally:
        await client.aclose()
