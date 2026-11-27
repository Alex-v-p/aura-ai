"""Memory origin (``source``), provenance identifiers and the pinned browse filter.

Exercises the assembled API against the in-process memory store and checks the
payloads against the versioned ``aura-v1`` schemas. All content is fictional.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

import httpx
import pytest
from aura_core.domains.knowledge.memory.public import (
    MemoryAction,
    MemoryCandidate,
    MemoryKind,
    MemoryProcessingJob,
    MemoryProvenance,
    MemoryRecord,
    MemoryScope,
    MemoryScopeType,
)
from aura_core.entrypoints.api.app import create_app
from aura_core.entrypoints.api.routes.memory_payloads import memory_origin
from aura_core.platform.auth import Principal, Session, Settings
from fastapi import FastAPI

REPOSITORY = Path(__file__).parents[3]
OPENAPI_PATH = REPOSITORY / "contracts/openapi/aura-v1.yaml"
ISSUER = "https://authentik.dev.example"
OWNER = "owner-subject"
JsonObject = dict[str, Any]


@pytest.fixture
def app() -> FastAPI:
    settings = Settings(
        public_origin="https://aura.dev.example",
        oidc_issuer=ISSUER,
        oidc_client_id="aura-web",
        oidc_audience="aura-web",
        oidc_redirect_uri="https://aura.dev.example/api/v1/auth/callback",
        owner_subject=OWNER,
        default_model="chat",
        secure_cookies=False,
    )
    return create_app(settings, testing=True)


async def _client(app: FastAPI) -> tuple[httpx.AsyncClient, Session]:
    session_id, session = await app.state.aura.sessions.create(
        Principal(ISSUER, OWNER, "Test user")
    )
    client = httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="https://aura.dev.example",
        headers={"Origin": "https://aura.dev.example"},
    )
    client.cookies.set(app.state.aura.settings.session_cookie.name, session_id)
    return client, session


def _headers(session: Session) -> dict[str, str]:
    return {"X-CSRF-Token": session.csrf_token, "Idempotency-Key": str(uuid4())}


def _schemas() -> dict[str, Any]:
    return json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))["components"]["schemas"]


def _assert_matches(payload: JsonObject, schema_name: str) -> None:
    """Shallow contract check: required keys present, no undeclared keys."""

    schema = _schemas()[schema_name]
    assert set(schema["required"]) <= set(payload), schema_name
    if schema.get("additionalProperties") is False:
        assert set(payload) <= set(schema["properties"]), schema_name


async def _manual(client: httpx.AsyncClient, session: Session, content: str) -> JsonObject:
    response = await client.post(
        "/api/v1/memories",
        headers=_headers(session),
        json={
            "content": content,
            "kind": "preference",
            "scope": {"type": "user"},
            "confidence": 0.9,
            "importance": 0.8,
            "halfLifeDays": 30,
        },
    )
    assert response.status_code == 201, response.text
    return cast(JsonObject, response.json())


async def _seed(app: FastAPI, content: str, provenance: list[MemoryProvenance]) -> MemoryRecord:
    return await app.state.aura.memory_repository.create_memory(
        ISSUER,
        OWNER,
        content=content,
        kind=MemoryKind.PREFERENCE,
        scope=MemoryScope(MemoryScopeType.USER),
        confidence=0.8,
        importance=0.5,
        half_life_days=30,
        provenance=provenance,
    )


@pytest.mark.asyncio
async def test_list_and_detail_expose_identifier_only_memory_source(app: FastAPI) -> None:
    client, session = await _client(app)
    conversation_id, run_id, message_id = uuid4(), uuid4(), uuid4()
    evidence = "The owner mentioned enjoying long walks by the harbour."
    try:
        manual = await _manual(client, session, "The owner prefers green tea.")
        assert manual["source"]["type"] == "manual"
        assert manual["source"]["conversationId"] is None
        chat = await _seed(
            app,
            "The owner enjoys harbour walks.",
            [
                MemoryProvenance(
                    uuid4(),
                    "conversation_message",
                    source_id=message_id,
                    conversation_id=conversation_id,
                    run_id=run_id,
                    message_id=message_id,
                    evidence=evidence,
                )
            ],
        )
        orphan = await _seed(app, "The owner likes quiet mornings.", [])

        listed = await client.get("/api/v1/memories")
        assert listed.status_code == 200, listed.text
        by_id = {item["id"]: item for item in listed.json()["items"]}
        for item in by_id.values():
            _assert_matches(item, "MemorySummary")
        assert by_id[manual["id"]]["source"]["type"] == "manual"
        assert by_id[str(chat.id)]["source"] == {
            "type": "conversation_message",
            "conversationId": str(conversation_id),
            "messageId": str(message_id),
            "runId": str(run_id),
            "observedAt": chat.provenance[0].observed_at.isoformat(),
        }
        assert by_id[str(orphan.id)]["source"] is None
        _assert_matches(by_id[str(chat.id)]["source"], "MemorySource")
        # The origin summary never carries evidence text.
        assert evidence not in json.dumps(by_id[str(chat.id)]["source"])

        detail = await client.get(f"/api/v1/memories/{chat.id}")
        assert detail.status_code == 200, detail.text
        body = detail.json()
        _assert_matches(body, "MemoryDetail")
        assert body["source"] == by_id[str(chat.id)]["source"]
        (provenance,) = body["provenance"]
        _assert_matches(provenance, "MemoryProvenance")
        assert provenance["conversationId"] == str(conversation_id)
        assert provenance["messageId"] == str(message_id)
        assert provenance["runId"] == str(run_id)
        orphan_detail = await client.get(f"/api/v1/memories/{orphan.id}")
        assert orphan_detail.json()["source"] is None
        assert orphan_detail.json()["provenance"] == []
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_source_prefers_the_lowest_revision_then_earliest_observation(
    app: FastAPI,
) -> None:
    client, session = await _client(app)
    base = datetime(2026, 1, 5, 9, tzinfo=UTC)
    early, late, first_message = uuid4(), uuid4(), uuid4()
    try:
        record = await _seed(
            app,
            "The owner keeps a herb garden.",
            [
                MemoryProvenance(late, "run", run_id=uuid4(), observed_at=base + timedelta(1)),
                MemoryProvenance(
                    early,
                    "conversation_message",
                    message_id=first_message,
                    observed_at=base,
                ),
            ],
        )
        revised = await client.post(
            f"/api/v1/memories/{record.id}/revisions",
            headers=_headers(session),
            json={
                "content": "The owner keeps a small herb garden.",
                "reason": "More precise",
                "expectedVersion": record.version,
                "observedAt": (base - timedelta(days=30)).isoformat(),
            },
        )
        assert revised.status_code == 201, revised.text
        # The newer manual correction is observed earlier, but the origin stays
        # with the provenance attached to the first revision.
        assert revised.json()["source"]["type"] == "conversation_message"
        assert revised.json()["source"]["messageId"] == str(first_message)
        current = await app.state.aura.memory_repository.get_memory(ISSUER, OWNER, record.id)
        origin = memory_origin(current)
        assert origin is not None and origin.id == early
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_pinned_filter_applies_to_list_and_search_and_binds_cursors(app: FastAPI) -> None:
    client, session = await _client(app)
    try:
        created = [await _manual(client, session, f"Fictional fact number {n}.") for n in range(3)]
        pinned_ids = {created[0]["id"], created[2]["id"]}
        for item in created:
            if item["id"] in pinned_ids:
                response = await client.patch(
                    f"/api/v1/memories/{item['id']}/pin",
                    headers=_headers(session),
                    json={"pinned": True, "expectedVersion": item["version"]},
                )
                assert response.status_code == 200, response.text

        async def listed(params: dict[str, Any]) -> list[str]:
            response = await client.get("/api/v1/memories", params=params)
            assert response.status_code == 200, response.text
            return [item["id"] for item in response.json()["items"]]

        assert set(await listed({"pinned": "true"})) == pinned_ids
        assert set(await listed({"pinned": "false"})) == {created[1]["id"]}
        assert len(await listed({})) == 3

        async def searched(body: dict[str, Any]) -> httpx.Response:
            return await client.post(
                "/api/v1/memories/search",
                headers={"X-CSRF-Token": session.csrf_token},
                json={"query": "fictional fact", **body},
            )

        only_pinned = await searched({"pinned": True})
        assert only_pinned.status_code == 200, only_pinned.text
        assert {item["id"] for item in only_pinned.json()["items"]} == pinned_ids
        unpinned = await searched({"pinned": False})
        assert [item["id"] for item in unpinned.json()["items"]] == [created[1]["id"]]

        # A cursor minted for one pinned value cannot page another selection.
        first_page = await client.get("/api/v1/memories", params={"pinned": "true", "limit": 1})
        cursor = first_page.json()["nextCursor"]
        assert cursor
        same = await client.get(
            "/api/v1/memories", params={"pinned": "true", "limit": 1, "cursor": cursor}
        )
        assert same.status_code == 200, same.text
        assert {first_page.json()["items"][0]["id"], same.json()["items"][0]["id"]} == pinned_ids
        for other in ({"pinned": "false"}, {}):
            rebound = await client.get(
                "/api/v1/memories", params={**other, "limit": 1, "cursor": cursor}
            )
            assert rebound.status_code in {400, 422}, rebound.text
        search_page = await searched({"pinned": True, "limit": 1})
        search_cursor = search_page.json()["nextCursor"]
        assert search_cursor
        rebound_search = await searched({"pinned": False, "limit": 1, "cursor": search_cursor})
        assert rebound_search.status_code in {400, 422}, rebound_search.text

        # A cursor issued without ``pinned`` keeps paging without it.
        unfiltered = await client.get("/api/v1/memories", params={"limit": 1})
        unfiltered_cursor = unfiltered.json()["nextCursor"]
        assert unfiltered_cursor
        next_page = await client.get(
            "/api/v1/memories", params={"limit": 1, "cursor": unfiltered_cursor}
        )
        assert next_page.status_code == 200, next_page.text
        assert next_page.json()["items"][0]["id"] != unfiltered.json()["items"][0]["id"]
    finally:
        await client.aclose()


async def _approved_source(
    app: FastAPI,
    client: httpx.AsyncClient,
    session: Session,
    *,
    content: str,
    user_message_ids: tuple[UUID, ...],
    grounded_message_ids: tuple[UUID, ...],
) -> tuple[MemoryProcessingJob, UUID, JsonObject]:
    job = MemoryProcessingJob(
        uuid4(), ISSUER, OWNER, uuid4(), uuid4(), user_message_ids=user_message_ids
    )
    repository = app.state.aura.memory_repository
    await repository.enqueue_processing_job(job)
    candidate = MemoryCandidate(
        uuid4(),
        job.id,
        ISSUER,
        OWNER,
        MemoryAction.CREATE,
        content,
        MemoryKind.PREFERENCE,
        MemoryScope(MemoryScopeType.USER),
        0.9,
        0.7,
        30.0,
        grounded_message_ids=grounded_message_ids,
    )
    await repository.persist_candidate(candidate)
    approved = await client.post(
        f"/api/v1/memory-candidates/{candidate.id}/approve",
        headers=_headers(session),
        json={"expectedVersion": 1},
    )
    assert approved.status_code == 200, approved.text
    memory_id = approved.json()["candidate"]["memoryId"]
    detail = await client.get(f"/api/v1/memories/{memory_id}")
    assert detail.status_code == 200, detail.text
    return job, candidate.id, cast(JsonObject, detail.json())


@pytest.mark.asyncio
async def test_candidate_approval_provenance_carries_run_conversation_and_message(
    app: FastAPI,
) -> None:
    client, session = await _client(app)
    first, second = sorted((uuid4(), uuid4()), key=str)
    try:
        job, _candidate_id, detail = await _approved_source(
            app,
            client,
            session,
            content="The owner prefers window seats.",
            user_message_ids=(first, second),
            # Stored order wins over id order: the later-sorting id is first.
            grounded_message_ids=(second, first),
        )
        (provenance,) = detail["provenance"]
        assert provenance["type"] == "run"
        assert provenance["runId"] == str(job.run_id)
        assert provenance["conversationId"] == str(job.conversation_id)
        assert provenance["messageId"] == str(second)
        assert detail["source"]["messageId"] == str(second)
        assert detail["source"]["conversationId"] == str(job.conversation_id)

        # Without grounded messages the job's first stored user message is the origin.
        fallback_job, _, fallback = await _approved_source(
            app,
            client,
            session,
            content="The owner prefers aisle seats on trains.",
            user_message_ids=(second, first),
            grounded_message_ids=(),
        )
        assert fallback["source"] == {
            "type": "run",
            "conversationId": str(fallback_job.conversation_id),
            "messageId": str(second),
            "runId": str(fallback_job.run_id),
            "observedAt": fallback["provenance"][0]["observedAt"],
        }
    finally:
        await client.aclose()
