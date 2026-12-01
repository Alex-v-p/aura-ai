"""HTTP contract coverage for conversation pinning and save-to-Library."""

from typing import Any, cast
from uuid import UUID, uuid4

import httpx
import pytest
from aura_core.domains.execution.runs.dto import RunStatus
from aura_core.domains.interaction.conversations.dto import MessageState
from aura_core.entrypoints.api.state import AppState
from aura_core.platform.auth import Session
from fastapi import FastAPI

from conftest import owner_client

JsonObject = dict[str, Any]
ANSWER = "# Packing list\n\nTent, stove and a spare torch."


def _aura(api_app: FastAPI) -> AppState:
    return cast(AppState, api_app.state.aura)


def _headers(session: Session, key: str | None = None) -> dict[str, str]:
    result = {"X-CSRF-Token": session.csrf_token}
    if key is not None:
        result["Idempotency-Key"] = key
    return result


async def _create(client: httpx.AsyncClient, session: Session, message: str = "hi") -> JsonObject:
    response = await client.post(
        "/api/v1/conversations",
        headers=_headers(session, str(uuid4())),
        json={"message": message, "modelId": "chat"},
    )
    assert response.status_code == 202, response.text
    return cast(JsonObject, response.json()["conversation"])


async def _answer(api_app: FastAPI, conversation: JsonObject, *, finish: bool = True) -> UUID:
    store = _aura(api_app).store
    run_id = UUID(conversation["currentRun"]["id"])
    await store.start_run(run_id)
    assistant = await store.append_assistant(run_id, ANSWER, MessageState.PARTIAL)
    if finish:
        await store.finish_run(run_id, RunStatus.COMPLETED)
    return assistant.id


@pytest.mark.asyncio
async def test_pin_round_trip_and_pinned_list_filter(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        first = await _create(client, session, "first")
        second = await _create(client, session, "second")
        assert first["pinned"] is False and first["pinnedAt"] is None

        pinned = await client.patch(
            f"/api/v1/conversations/{first['id']}/metadata",
            headers=_headers(session, "pin-1"),
            json={"pinned": True, "version": first["version"]},
        )
        assert pinned.status_code == 200, pinned.text
        body = pinned.json()
        assert body["pinned"] is True and body["pinnedAt"]
        assert body["version"] == first["version"] + 1

        only_pinned = await client.get("/api/v1/conversations", params={"pinned": "true"})
        assert [item["id"] for item in only_pinned.json()["items"]] == [first["id"]]
        unpinned = await client.get("/api/v1/conversations", params={"pinned": "false"})
        assert [item["id"] for item in unpinned.json()["items"]] == [second["id"]]

        detail = (await client.get(f"/api/v1/conversations/{first['id']}")).json()
        assert detail["pinned"] is True

        unpin = await client.patch(
            f"/api/v1/conversations/{first['id']}/metadata",
            headers=_headers(session, "unpin-1"),
            json={"pinned": False, "version": body["version"]},
        )
        assert unpin.status_code == 200, unpin.text
        assert unpin.json()["pinned"] is False and unpin.json()["pinnedAt"] is None
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_metadata_patch_still_requires_a_field(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        conversation = await _create(client, session)
        empty = await client.patch(
            f"/api/v1/conversations/{conversation['id']}/metadata",
            headers=_headers(session, "empty"),
            json={"version": conversation["version"]},
        )
        assert empty.status_code == 422
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_save_to_library_creates_and_replays_artifact(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        conversation = await _create(client, session)
        message_id = await _answer(api_app, conversation)
        url = f"/api/v1/conversations/{conversation['id']}/messages/{message_id}/save-to-library"

        created = await client.post(url, headers=_headers(session, "save-1"))
        assert created.status_code == 201, created.text
        payload = created.json()
        assert set(payload) == {"artifactId", "title", "createdAt"}
        assert payload["title"] == "Packing list"

        replay = await client.post(url, headers=_headers(session, "save-1"))
        assert replay.status_code == 201
        assert replay.json()["artifactId"] == payload["artifactId"]

        artifact = await _aura(api_app).artifact_service.get(
            session.principal.issuer, session.principal.subject, UUID(payload["artifactId"])
        )
        assert artifact.kind == "generated_text"
        assert artifact.lineage.conversation_id == UUID(conversation["id"])
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_save_to_library_errors(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        conversation = await _create(client, session)
        base = f"/api/v1/conversations/{conversation['id']}/messages"
        message_id = await _answer(api_app, conversation, finish=False)

        streaming = await client.post(
            f"{base}/{message_id}/save-to-library", headers=_headers(session, "s")
        )
        assert streaming.status_code == 409

        unknown = await client.post(
            f"{base}/{uuid4()}/save-to-library", headers=_headers(session, "u")
        )
        assert unknown.status_code == 404

        detail = (await client.get(f"/api/v1/conversations/{conversation['id']}")).json()
        user_message = next(item for item in detail["messages"] if item["role"] == "user")
        not_answer = await client.post(
            f"{base}/{user_message['id']}/save-to-library", headers=_headers(session, "n")
        )
        assert not_answer.status_code == 404

        no_csrf = await client.post(
            f"{base}/{message_id}/save-to-library", headers={"Idempotency-Key": "c"}
        )
        assert no_csrf.status_code == 403

        other, other_session = await owner_client(api_app, subject="someone-else")
        try:
            foreign = await other.post(
                f"{base}/{message_id}/save-to-library", headers=_headers(other_session, "f")
            )
            assert foreign.status_code in {403, 404}
        finally:
            await other.aclose()
    finally:
        await client.aclose()
