"""Deliberate additive evolutions of pre-existing aura-v1 paths and schemas.

The baseline tests compare with ``origin/dev``. Instead of exempting an evolved path or
schema as a whole, they remove exactly the additions listed here from both documents and
compare the rest byte for byte.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any

# path -> names of the optional query parameters added to its GET
ADDED_PARAMETERS = {
    "/api/v1/conversations": ("pinned",),
    "/api/v1/memories": ("pinned",),
    "/api/v1/documents": ("collectionId",),
}
# path -> error responses added to its GET
ADDED_RESPONSES = {"/api/v1/documents": ("404", "503")}
# schema -> optional properties added to it
ADDED_PROPERTIES = {
    "SearchMemoriesRequest": ("pinned",),
    "MemorySummary": ("source",),
    "MemoryDetail": ("source",),
    "MemoryProvenance": ("messageId", "runId", "conversationId"),
    "UpdateConversationMetadataRequest": ("pinned",),
    "ConversationSummary": ("pinned", "pinnedAt"),
    "WorkflowDefinition": ("latestDraftId",),
    "BriefingOccurrence": ("trigger",),
}
_METADATA_PATH = "/api/v1/conversations/{conversation_id}/metadata"


def without_authorized_additions(document: dict[str, Any]) -> dict[str, Any]:
    stripped = deepcopy(document)
    paths = stripped["paths"]
    for path, names in ADDED_PARAMETERS.items():
        operation = paths.get(path, {}).get("get")
        if operation is not None:
            operation["parameters"] = [
                item for item in operation["parameters"] if item.get("name") not in names
            ]
    for path, statuses in ADDED_RESPONSES.items():
        for status in statuses:
            paths.get(path, {}).get("get", {}).get("responses", {}).pop(status, None)
    # Pinning widened one response description and the request's "at least one of" rule.
    if _METADATA_PATH in paths:
        paths[_METADATA_PATH]["patch"]["responses"]["200"].pop("description")
    schemas = stripped["components"]["schemas"]
    for name, properties in ADDED_PROPERTIES.items():
        for item in properties:
            schemas.get(name, {}).get("properties", {}).pop(item, None)
    request = schemas.get("UpdateConversationMetadataRequest", {})
    if "anyOf" in request:
        request["anyOf"] = [rule for rule in request["anyOf"] if rule != {"required": ["pinned"]}]
    return stripped
