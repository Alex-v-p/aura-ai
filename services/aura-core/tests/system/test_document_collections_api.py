"""Owner-scoped document collection API: CRUD, memberships, counts, filter and isolation."""

from __future__ import annotations

from typing import Any, cast
from uuid import UUID, uuid4

import pytest
from aura_core.domains.knowledge.documents.collection_service import (
    MAX_COLLECTIONS_PER_OWNER,
    DocumentCollectionNotFound,
    DocumentCollectionService,
)
from aura_core.domains.knowledge.documents.public import DocumentNotFound, DocumentService
from aura_core.entrypoints.worker.documents import DocumentWorker
from fastapi import FastAPI
from httpx import AsyncClient

from conftest import owner_client

BASE = "/api/v1/document-collections"
OTHER_SUBJECT = "another-subject"
COLLECTION_KEYS = {"id", "name", "documentCount", "readyDocumentCount", "createdAt", "updatedAt"}


def _headers(csrf: str) -> dict[str, str]:
    return {"X-CSRF-Token": csrf, "Origin": "https://aura.dev.example"}


def _documents(api_app: FastAPI) -> DocumentService:
    return cast(DocumentService, api_app.state.aura.document_service)


def _collections(api_app: FastAPI) -> DocumentCollectionService:
    return cast(DocumentCollectionService, api_app.state.aura.document_collections)


async def _upload(
    api_app: FastAPI, issuer: str, subject: str, name: str, *, ready: bool = True
) -> UUID:
    service = _documents(api_app)
    document = await service.upload(
        issuer,
        subject,
        filename=f"{name}.txt",
        media_type="text/plain",
        stream=f"Fictional notes about {name} for the collection tests.".encode(),
    )
    if ready:
        document = await service.process(document.id)
    return document.id


async def _create(client: AsyncClient, csrf: str, name: str) -> dict[str, Any]:
    response = await client.post(BASE, headers=_headers(csrf), json={"name": name})
    assert response.status_code == 201, response.text
    return cast(dict[str, Any], response.json())


async def _add(client: AsyncClient, csrf: str, collection_id: str, *ids: UUID) -> Any:
    return await client.post(
        f"{BASE}/{collection_id}/documents",
        headers=_headers(csrf),
        json={"documentIds": [str(item) for item in ids]},
    )


async def _listed(client: AsyncClient) -> list[dict[str, Any]]:
    response = await client.get(BASE)
    assert response.status_code == 200
    return cast(list[dict[str, Any]], response.json()["items"])


@pytest.mark.asyncio
async def test_collection_create_list_rename_delete_and_never_cached(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        empty = await client.get(BASE)
        assert empty.status_code == 200
        assert empty.headers["cache-control"] == "no-store"
        assert empty.json() == {"items": []}

        response = await client.post(
            BASE, headers=_headers(session.csrf_token), json={"name": "  beta trips  "}
        )
        assert response.status_code == 201
        assert response.headers["cache-control"] == "no-store"
        beta = response.json()
        assert set(beta) == COLLECTION_KEYS
        assert beta["name"] == "beta trips"
        assert beta["documentCount"] == 0
        assert beta["readyDocumentCount"] == 0
        UUID(beta["id"])
        await _create(client, session.csrf_token, "Alpha recipes")
        await _create(client, session.csrf_token, "gamma garden")
        assert [item["name"] for item in await _listed(client)] == [
            "Alpha recipes",
            "beta trips",
            "gamma garden",
        ]

        renamed = await client.patch(
            f"{BASE}/{beta['id']}", headers=_headers(session.csrf_token), json={"name": "Zeta"}
        )
        assert renamed.status_code == 200
        assert renamed.headers["cache-control"] == "no-store"
        assert renamed.json()["name"] == "Zeta"
        assert renamed.json()["id"] == beta["id"]
        assert renamed.json()["createdAt"] == beta["createdAt"]
        assert renamed.json()["updatedAt"] >= beta["updatedAt"]
        # Changing only the case of its own name is not a conflict.
        recased = await client.patch(
            f"{BASE}/{beta['id']}", headers=_headers(session.csrf_token), json={"name": "ZETA"}
        )
        assert recased.status_code == 200
        assert recased.json()["name"] == "ZETA"
        assert [item["name"] for item in await _listed(client)][-1] == "ZETA"

        deleted = await client.delete(f"{BASE}/{beta['id']}", headers=_headers(session.csrf_token))
        assert deleted.status_code == 204
        assert deleted.headers["cache-control"] == "no-store"
        assert deleted.content == b""
        assert beta["id"] not in {item["id"] for item in await _listed(client)}
        again = await client.delete(f"{BASE}/{beta['id']}", headers=_headers(session.csrf_token))
        assert again.status_code == 404
        assert again.json()["detail"] == "collection not found"
        gone = await client.patch(
            f"{BASE}/{beta['id']}", headers=_headers(session.csrf_token), json={"name": "Back"}
        )
        assert gone.status_code == 404
        assert gone.json()["detail"] == "collection not found"
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_collection_names_are_trimmed_bounded_and_unique_ignoring_case(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    headers = _headers(session.csrf_token)
    try:
        for invalid in ({"name": "   "}, {"name": ""}, {"name": "x" * 81}, {}, {"name": 4}):
            response = await client.post(BASE, headers=headers, json=invalid)
            assert response.status_code == 422, invalid
            assert response.headers["cache-control"] == "no-store"
        extra = await client.post(BASE, headers=headers, json={"name": "Ok", "color": "red"})
        assert extra.status_code == 422
        assert (await _create(client, session.csrf_token, "x" * 80))["name"] == "x" * 80

        trip = await _create(client, session.csrf_token, "Summer Trip")
        duplicate = await client.post(BASE, headers=headers, json={"name": "  summer trip "})
        assert duplicate.status_code == 409
        assert duplicate.json()["detail"] == "collection name already used"
        other = await _create(client, session.csrf_token, "Winter")
        clash = await client.patch(
            f"{BASE}/{other['id']}", headers=headers, json={"name": "SUMMER TRIP"}
        )
        assert clash.status_code == 409
        assert clash.json()["detail"] == "collection name already used"
        blank = await client.patch(f"{BASE}/{trip['id']}", headers=headers, json={"name": "  "})
        assert blank.status_code == 422
        assert [item["name"] for item in await _listed(client)].count("Summer Trip") == 1
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_collection_limit_is_one_hundred_per_owner(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        service = _collections(api_app)
        for index in range(MAX_COLLECTIONS_PER_OWNER):
            await service.create(session.principal.issuer, session.principal.subject, f"c{index}")
        # Another owner's collections never count towards this owner's limit.
        await service.create(session.principal.issuer, OTHER_SUBJECT, "elsewhere")
        response = await client.post(
            BASE, headers=_headers(session.csrf_token), json={"name": "one more"}
        )
        assert response.status_code == 409
        assert response.json()["detail"] == "collection limit reached"
        assert len(await _listed(client)) == MAX_COLLECTIONS_PER_OWNER
        assert len(await service.list(session.principal.issuer, OTHER_SUBJECT)) == 1
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_collection_routes_require_session_owner_and_csrf(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    stranger, _ = await owner_client(api_app, subject=OTHER_SUBJECT)
    anonymous, _ = await owner_client(api_app)
    anonymous.cookies.clear()
    try:
        collection = await _create(client, session.csrf_token, "Guarded")
        document_id = await _upload(
            api_app, session.principal.issuer, session.principal.subject, "guarded"
        )
        path = f"{BASE}/{collection['id']}"
        mutations: list[tuple[str, str, dict[str, Any] | None]] = [
            ("POST", BASE, {"name": "Nope"}),
            ("PATCH", path, {"name": "Nope"}),
            ("DELETE", path, None),
            ("POST", f"{path}/documents", {"documentIds": [str(document_id)]}),
            ("DELETE", f"{path}/documents/{document_id}", None),
        ]
        for method, url, body in mutations:
            missing = await client.request(method, url, json=body)
            assert missing.status_code == 403, (method, url)
            assert missing.headers["cache-control"] == "no-store"
            wrong_origin = await client.request(
                method,
                url,
                json=body,
                headers={"X-CSRF-Token": session.csrf_token, "Origin": "https://evil.example"},
            )
            assert wrong_origin.status_code == 403, (method, url)
        for method, url, body in [("GET", BASE, None), *mutations]:
            assert (await anonymous.request(method, url, json=body)).status_code in {401, 403}
            assert (await stranger.request(method, url, json=body)).status_code == 403
        assert (await anonymous.get(BASE)).status_code == 401
        listed = await _listed(client)
        assert [item["name"] for item in listed] == ["Guarded"]
        assert listed[0]["documentCount"] == 0
    finally:
        await client.aclose()
        await stranger.aclose()
        await anonymous.aclose()


@pytest.mark.asyncio
async def test_members_add_idempotently_remove_as_noop_and_count_ready(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    issuer, subject = session.principal.issuer, session.principal.subject
    csrf = session.csrf_token
    try:
        first = await _upload(api_app, issuer, subject, "first")
        second = await _upload(api_app, issuer, subject, "second")
        queued = await _upload(api_app, issuer, subject, "queued", ready=False)
        collection = await _create(client, csrf, "Reading")
        cid = collection["id"]

        added = await _add(client, csrf, cid, first, second)
        assert added.status_code == 200
        assert added.headers["cache-control"] == "no-store"
        assert set(added.json()) == COLLECTION_KEYS
        assert (added.json()["documentCount"], added.json()["readyDocumentCount"]) == (2, 2)
        again = await _add(client, csrf, cid, first, queued)
        assert again.status_code == 200
        assert (again.json()["documentCount"], again.json()["readyDocumentCount"]) == (3, 2)
        replay = await _add(client, csrf, cid, first)
        assert (replay.json()["documentCount"], replay.json()["readyDocumentCount"]) == (3, 2)

        invalid_bodies: list[dict[str, object]] = [
            {"documentIds": []},
            {"documentIds": [str(first), str(first)]},
            {"documentIds": [str(uuid4()) for _ in range(101)]},
            {"documentIds": ["not-a-uuid"]},
            {"documentIds": [str(first)], "extra": True},
        ]
        for body in invalid_bodies:
            invalid = await client.post(
                f"{BASE}/{cid}/documents", headers=_headers(csrf), json=body
            )
            assert invalid.status_code == 422

        removed = await client.delete(f"{BASE}/{cid}/documents/{second}", headers=_headers(csrf))
        assert removed.status_code == 200
        assert removed.headers["cache-control"] == "no-store"
        assert (removed.json()["documentCount"], removed.json()["readyDocumentCount"]) == (2, 1)
        noop = await client.delete(f"{BASE}/{cid}/documents/{second}", headers=_headers(csrf))
        assert noop.status_code == 200
        assert (noop.json()["documentCount"], noop.json()["readyDocumentCount"]) == (2, 1)
        unknown = await client.delete(f"{BASE}/{uuid4()}/documents/{first}", headers=_headers(csrf))
        assert unknown.status_code == 404
        assert unknown.json()["detail"] == "collection not found"
        missing = await _add(client, csrf, str(uuid4()), first)
        assert missing.status_code == 404
        assert missing.json()["detail"] == "collection not found"
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_member_add_is_atomic_for_unknown_foreign_and_deleting_documents(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    issuer, subject = session.principal.issuer, session.principal.subject
    csrf = session.csrf_token
    try:
        mine = await _upload(api_app, issuer, subject, "mine")
        doomed = await _upload(api_app, issuer, subject, "doomed")
        theirs = await _upload(api_app, issuer, OTHER_SUBJECT, "theirs")
        cid = (await _create(client, csrf, "Atomic"))["id"]
        deleting = await client.request(
            "DELETE",
            f"/api/v1/documents/{doomed}",
            headers={**_headers(csrf), "Idempotency-Key": str(uuid4())},
            json={
                "expectedVersion": (await _documents(api_app).get(issuer, subject, doomed)).version
            },
        )
        assert deleting.status_code == 202

        for batch in ((mine, uuid4()), (mine, theirs), (mine, doomed), (theirs,)):
            response = await _add(client, csrf, cid, *batch)
            assert response.status_code == 404
            assert response.json()["detail"] == "document not found"
        listed = await _listed(client)
        assert (listed[0]["documentCount"], listed[0]["readyDocumentCount"]) == (0, 0)
        members = await client.get("/api/v1/documents", params={"collectionId": cid})
        assert members.json()["items"] == []
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_counts_exclude_deleting_and_settled_deletion_leaves_the_collection(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    issuer, subject = session.principal.issuer, session.principal.subject
    csrf = session.csrf_token
    try:
        kept = await _upload(api_app, issuer, subject, "kept")
        removed = await _upload(api_app, issuer, subject, "removed")
        cid = (await _create(client, csrf, "Shrinking"))["id"]
        await _add(client, csrf, cid, kept, removed)
        version = (await _documents(api_app).get(issuer, subject, removed)).version
        accepted = await client.request(
            "DELETE",
            f"/api/v1/documents/{removed}",
            headers={**_headers(csrf), "Idempotency-Key": str(uuid4())},
            json={"expectedVersion": version},
        )
        assert accepted.status_code == 202

        listed = (await _listed(client))[0]
        assert (listed["documentCount"], listed["readyDocumentCount"]) == (1, 1)

        await DocumentWorker(_documents(api_app)).delete(removed)
        members = await client.get("/api/v1/documents", params={"collectionId": cid})
        assert [item["id"] for item in members.json()["items"]] == [str(kept)]
        listed = (await _listed(client))[0]
        assert (listed["documentCount"], listed["readyDocumentCount"]) == (1, 1)

        # A collection whose files were all deleted stays, empty.
        version = (await _documents(api_app).get(issuer, subject, kept)).version
        await _documents(api_app).delete(issuer, subject, kept, expected_version=version)
        await DocumentWorker(_documents(api_app)).delete(kept)
        listed = (await _listed(client))[0]
        assert (listed["id"], listed["documentCount"], listed["readyDocumentCount"]) == (cid, 0, 0)
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_deleting_a_collection_keeps_its_documents(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    issuer, subject = session.principal.issuer, session.principal.subject
    csrf = session.csrf_token
    try:
        first = await _upload(api_app, issuer, subject, "stays-one")
        second = await _upload(api_app, issuer, subject, "stays-two")
        doomed = (await _create(client, csrf, "Doomed"))["id"]
        sibling = (await _create(client, csrf, "Sibling"))["id"]
        await _add(client, csrf, doomed, first, second)
        await _add(client, csrf, sibling, first)

        assert (await client.delete(f"{BASE}/{doomed}", headers=_headers(csrf))).status_code == 204
        for document_id in (first, second):
            detail = await client.get(f"/api/v1/documents/{document_id}")
            assert detail.status_code == 200
            assert detail.json()["status"] == "ready"
        library = await client.get("/api/v1/documents")
        assert {item["id"] for item in library.json()["items"]} == {str(first), str(second)}
        gone = await client.get("/api/v1/documents", params={"collectionId": doomed})
        assert gone.status_code == 404
        assert gone.json()["detail"] == "collection not found"
        assert gone.headers["cache-control"] == "no-store"
        listed = await _listed(client)
        assert [(item["id"], item["documentCount"]) for item in listed] == [(sibling, 1)]
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_document_list_filters_by_collection_with_status_and_pagination(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    issuer, subject = session.principal.issuer, session.principal.subject
    csrf = session.csrf_token
    try:
        ready = [await _upload(api_app, issuer, subject, f"ready-{index}") for index in range(3)]
        queued = await _upload(api_app, issuer, subject, "waiting", ready=False)
        outsider = await _upload(api_app, issuer, subject, "outsider")
        cid = (await _create(client, csrf, "Filtered"))["id"]
        await _add(client, csrf, cid, *ready, queued)

        response = await client.get("/api/v1/documents", params={"collectionId": cid})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        ids = {item["id"] for item in response.json()["items"]}
        assert ids == {str(item) for item in (*ready, queued)}
        assert str(outsider) not in ids
        assert response.json()["nextCursor"] is None

        only_ready = await client.get(
            "/api/v1/documents", params={"collectionId": cid, "status": "ready"}
        )
        assert {item["id"] for item in only_ready.json()["items"]} == {str(item) for item in ready}
        by_type = await client.get(
            "/api/v1/documents", params={"collectionId": cid, "mediaType": "application/pdf"}
        )
        assert by_type.json()["items"] == []

        seen: list[str] = []
        cursor: str | None = None
        for _ in range(5):
            params = {"collectionId": cid, "status": "ready", "limit": "1"}
            if cursor:
                params["cursor"] = cursor
            page = await client.get("/api/v1/documents", params=params)
            assert page.status_code == 200
            seen.extend(item["id"] for item in page.json()["items"])
            cursor = page.json()["nextCursor"]
            if cursor is None:
                break
        assert sorted(seen) == sorted(str(item) for item in ready)

        # A cursor is bound to its collection filter.
        library_page = await client.get("/api/v1/documents", params={"limit": "1"})
        library_cursor = library_page.json()["nextCursor"]
        assert library_cursor
        rebound = await client.get(
            "/api/v1/documents", params={"collectionId": cid, "cursor": library_cursor}
        )
        assert rebound.status_code == 400
        collection_page = await client.get(
            "/api/v1/documents", params={"collectionId": cid, "limit": "1"}
        )
        unbound = await client.get(
            "/api/v1/documents", params={"cursor": collection_page.json()["nextCursor"]}
        )
        assert unbound.status_code == 400

        unknown = await client.get("/api/v1/documents", params={"collectionId": str(uuid4())})
        assert unknown.status_code == 404
        assert unknown.json()["detail"] == "collection not found"
        malformed = await client.get("/api/v1/documents", params={"collectionId": "nope"})
        assert malformed.status_code == 422
        unfiltered = await client.get("/api/v1/documents")
        assert len(unfiltered.json()["items"]) == 5
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_other_owners_collections_and_documents_are_indistinguishable_from_missing(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    issuer, subject = session.principal.issuer, session.principal.subject
    csrf = session.csrf_token
    service = _collections(api_app)
    try:
        mine = await _upload(api_app, issuer, subject, "owned")
        theirs = await _upload(api_app, issuer, OTHER_SUBJECT, "foreign")
        foreign = await service.create(issuer, OTHER_SUBJECT, "Shared name")
        await service.add_documents(issuer, OTHER_SUBJECT, foreign.id, [theirs])
        # The same name is free for a different owner.
        own = await _create(client, csrf, "Shared name")

        assert [item["id"] for item in await _listed(client)] == [own["id"]]
        path = f"{BASE}/{foreign.id}"
        attempts = [
            await client.patch(path, headers=_headers(csrf), json={"name": "Taken over"}),
            await client.delete(path, headers=_headers(csrf)),
            await _add(client, csrf, str(foreign.id), mine),
            await client.delete(f"{path}/documents/{theirs}", headers=_headers(csrf)),
            await client.get("/api/v1/documents", params={"collectionId": str(foreign.id)}),
        ]
        for response in attempts:
            assert response.status_code == 404
            assert response.json()["detail"] == "collection not found"
            assert "Shared name" not in response.text
        stolen = await _add(client, csrf, own["id"], theirs)
        assert stolen.status_code == 404
        assert stolen.json()["detail"] == "document not found"

        # The other owner, through the same use cases, cannot reach this owner's data either.
        own_id = UUID(own["id"])
        with pytest.raises(DocumentCollectionNotFound):
            await service.rename(issuer, OTHER_SUBJECT, own_id, "Mine now")
        with pytest.raises(DocumentCollectionNotFound):
            await service.delete(issuer, OTHER_SUBJECT, own_id)
        with pytest.raises(DocumentCollectionNotFound):
            await service.add_documents(issuer, OTHER_SUBJECT, own_id, [theirs])
        with pytest.raises(DocumentCollectionNotFound):
            await service.remove_document(issuer, OTHER_SUBJECT, own_id, mine)
        with pytest.raises(DocumentCollectionNotFound):
            await service.list_documents(issuer, OTHER_SUBJECT, own_id)
        with pytest.raises(DocumentNotFound):
            await service.add_documents(issuer, OTHER_SUBJECT, foreign.id, [mine])
        with pytest.raises(DocumentCollectionNotFound):
            await service.list_documents("https://other-issuer.example", subject, own_id)

        foreign_view = await service.list(issuer, OTHER_SUBJECT)
        assert [(item.id, item.name, item.document_count) for item in foreign_view] == [
            (foreign.id, "Shared name", 1)
        ]
        listed = (await _listed(client))[0]
        assert (listed["name"], listed["documentCount"]) == ("Shared name", 0)
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_collection_operations_emit_metadata_only_spans(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    csrf = session.csrf_token
    marker = "PRIVATE-COLLECTION-MARKER"
    try:
        document_id = await _upload(
            api_app, session.principal.issuer, session.principal.subject, "observed"
        )
        before = len(api_app.state.aura.metrics.snapshot())
        created = await _create(client, csrf, marker)
        await _add(client, csrf, created["id"], document_id)
        await client.get(BASE)
        await client.get("/api/v1/documents", params={"collectionId": created["id"]})
        await client.post(BASE, headers=_headers(csrf), json={"name": marker.lower()})
        records = api_app.state.aura.metrics.snapshot()[before:]
        rendered = [repr(record) for record in records]
        assert any("document.collection.write" in item for item in rendered)
        assert any("document.collection.read" in item for item in rendered)
        assert {record.component_id for record in records} == {"aura.knowledge.document_retrieval"}
        assert all(marker.casefold() not in item.casefold() for item in rendered)
        assert all("observed.txt" not in item for item in rendered)
    finally:
        await client.aclose()
