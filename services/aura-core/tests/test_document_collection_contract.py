"""Static OpenAPI, generated-client and route-parity assertions for document collections."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, cast

from aura_core.entrypoints.api.app import create_app

ROOT = Path(__file__).parents[3]
COLLECTIONS = "/api/v1/document-collections"
COLLECTION = f"{COLLECTIONS}/{{collection_id}}"
MEMBERS = f"{COLLECTION}/documents"
MEMBER = f"{MEMBERS}/{{document_id}}"

# (method, path) -> (operationId, success status, response schema or None, request schema or None)
OPERATIONS: dict[tuple[str, str], tuple[str, str, str | None, str | None]] = {
    ("get", COLLECTIONS): ("listDocumentCollections", "200", "DocumentCollectionList", None),
    ("post", COLLECTIONS): (
        "createDocumentCollection",
        "201",
        "DocumentCollection",
        "CreateDocumentCollectionRequest",
    ),
    ("patch", COLLECTION): (
        "renameDocumentCollection",
        "200",
        "DocumentCollection",
        "RenameDocumentCollectionRequest",
    ),
    ("delete", COLLECTION): ("deleteDocumentCollection", "204", None, None),
    ("post", MEMBERS): (
        "addDocumentCollectionMembers",
        "200",
        "DocumentCollection",
        "DocumentCollectionMembershipRequest",
    ),
    ("delete", MEMBER): ("removeDocumentCollectionMember", "200", "DocumentCollection", None),
}
NO_STORE = {"schema": {"type": "string", "const": "no-store"}}


def _contract() -> dict[str, Any]:
    return cast(
        dict[str, Any],
        json.loads((ROOT / "contracts/openapi/aura-v1.yaml").read_text(encoding="utf-8")),
    )


def _refs(operation: dict[str, Any], path_item: dict[str, Any]) -> set[str]:
    parameters = [*path_item.get("parameters", []), *operation.get("parameters", [])]
    return {str(item["$ref"]).rsplit("/", 1)[-1] for item in parameters if "$ref" in item}


def test_collection_operations_are_owner_scoped_csrf_protected_and_no_store() -> None:
    contract = _contract()
    paths = cast(dict[str, dict[str, Any]], contract["paths"])
    for (method, path), (operation_id, status, response, request) in OPERATIONS.items():
        path_item = paths[path]
        operation = cast(dict[str, Any], path_item[method])
        assert operation["operationId"] == operation_id
        assert operation["tags"] == ["Documents"]
        assert "security" not in operation  # inherits the global session cookie
        responses = cast(dict[str, Any], operation["responses"])
        assert responses[status]["headers"]["Cache-Control"] == NO_STORE
        if response is None:
            assert "content" not in responses[status]
        else:
            assert responses[status]["content"]["application/json"]["schema"] == {
                "$ref": f"#/components/schemas/{response}"
            }
        assert {"401", "403", "503"} <= set(responses)
        refs = _refs(operation, path_item)
        if method == "get":
            assert "CsrfToken" not in refs
        else:
            assert "CsrfToken" in refs
            assert "IdempotencyKey" not in refs
        if request is None:
            assert "requestBody" not in operation
        else:
            assert operation["requestBody"]["required"] is True
            assert operation["requestBody"]["content"]["application/json"]["schema"] == {
                "$ref": f"#/components/schemas/{request}"
            }
            assert "422" in responses
        if "{collection_id}" in path:
            assert "DocumentCollectionId" in refs
            assert "404" in responses
        if "{document_id}" in path:
            assert "DocumentId" in refs
    for method, path in (("post", COLLECTIONS), ("patch", COLLECTION)):
        assert "409" in paths[path][method]["responses"]
    assert "never deletes" in paths[COLLECTION]["delete"]["description"]

    parameter = contract["components"]["parameters"]["DocumentCollectionId"]
    assert parameter["name"] == "collection_id"
    assert parameter["in"] == "path"
    assert parameter["schema"] == {"type": "string", "format": "uuid"}


def test_list_documents_gains_an_optional_collection_filter() -> None:
    operation = _contract()["paths"]["/api/v1/documents"]["get"]
    parameters = {item.get("name"): item for item in operation["parameters"]}
    assert {"cursor", "limit", "status", "mediaType", "collectionId"} <= set(parameters)
    collection = parameters["collectionId"]
    assert collection["in"] == "query"
    assert collection["required"] is False
    assert collection["schema"] == {"type": "string", "format": "uuid"}
    assert {"404", "503"} <= set(operation["responses"])
    assert operation["responses"]["503"] == {"$ref": "#/components/responses/ServiceUnavailable"}


def test_collection_schemas_are_closed_and_bounded() -> None:
    schemas = cast(dict[str, dict[str, Any]], _contract()["components"]["schemas"])
    collection = schemas["DocumentCollection"]
    assert collection["additionalProperties"] is False
    fields = {"id", "name", "documentCount", "readyDocumentCount", "createdAt", "updatedAt"}
    assert set(collection["required"]) == fields == set(collection["properties"])
    properties = collection["properties"]
    assert properties["id"] == {"type": "string", "format": "uuid"}
    assert (properties["name"]["minLength"], properties["name"]["maxLength"]) == (1, 80)
    for count in ("documentCount", "readyDocumentCount"):
        assert properties[count]["type"] == "integer"
        assert properties[count]["minimum"] == 0
    for stamp in ("createdAt", "updatedAt"):
        assert properties[stamp] == {"type": "string", "format": "date-time"}

    listing = schemas["DocumentCollectionList"]
    assert listing["additionalProperties"] is False
    assert listing["required"] == ["items"]
    assert listing["properties"]["items"]["items"] == {
        "$ref": "#/components/schemas/DocumentCollection"
    }

    for name in ("CreateDocumentCollectionRequest", "RenameDocumentCollectionRequest"):
        request = schemas[name]
        assert request["additionalProperties"] is False
        assert request["required"] == ["name"]
        assert set(request["properties"]) == {"name"}
        assert request["properties"]["name"]["minLength"] == 1
        assert request["properties"]["name"]["maxLength"] == 80

    membership = schemas["DocumentCollectionMembershipRequest"]
    assert membership["additionalProperties"] is False
    assert membership["required"] == ["documentIds"]
    ids = membership["properties"]["documentIds"]
    assert (ids["minItems"], ids["maxItems"], ids["uniqueItems"]) == (1, 100, True)
    assert ids["items"] == {"type": "string", "format": "uuid"}


def test_generated_client_exposes_collection_operations_and_types() -> None:
    generated = (
        ROOT / "frontend/libs/platform/aura-api-client/src/lib/generated/aura-api.ts"
    ).read_text(encoding="utf-8")
    for operation_id, *_ in OPERATIONS.values():
        assert f"  {operation_id}: {{ method:" in generated
    for name in (
        "DocumentCollection",
        "DocumentCollectionList",
        "CreateDocumentCollectionRequest",
        "RenameDocumentCollectionRequest",
        "DocumentCollectionMembershipRequest",
    ):
        assert f"export type {name} = " in generated
    assert 'readonly "collectionId"?: string;' in generated


def test_every_collection_operation_is_a_registered_route() -> None:
    registered = create_app(testing=True).openapi()["paths"]
    contract_routes = {
        (method.upper(), path)
        for path, item in _contract()["paths"].items()
        if path.startswith(COLLECTIONS)
        for method in item
        if method in {"get", "post", "put", "patch", "delete"}
    }
    app_routes = {
        (method.upper(), path)
        for path, item in registered.items()
        if path.startswith(COLLECTIONS)
        for method in item
        if method in {"get", "post", "put", "patch", "delete"}
    }
    assert contract_routes == {(method.upper(), path) for method, path in OPERATIONS}
    assert app_routes == contract_routes
    list_parameters = {
        item["name"] for item in registered["/api/v1/documents"]["get"].get("parameters", [])
    }
    assert "collectionId" in list_parameters
