"""Memory response payload shaping for the memory HTTP routes.

Payloads are derived only from durable record state (plus the bounded
``currentRelevance`` clock value), so idempotent mutation replays re-serialize
the same stored record into the same body.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from datetime import UTC, datetime
from hashlib import sha256
from uuid import uuid5

from aura_core.domains.knowledge.memory.public import (
    MemoryProvenance,
    MemoryRecord,
    MemoryRevision,
    MemoryScope,
    encode_memory_cursor,
)

_PROVENANCE_TYPES = frozenset({"manual", "conversation_message", "run", "system", "import"})


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _uuid_text(value: object | None) -> str | None:
    return str(value) if value else None


def _provenance_type(source: MemoryProvenance) -> str:
    return source.source_type if source.source_type in _PROVENANCE_TYPES else "system"


def _observed(source: MemoryProvenance) -> datetime:
    return source.observed_at or source.created_at


def scope_payload(scope: MemoryScope) -> dict[str, object]:
    payload: dict[str, object] = {"type": scope.type.value}
    if scope.agent_profile_id is not None:
        payload["agentProfileId"] = str(scope.agent_profile_id)
    return payload


def revision_payload(item: MemoryRecord, revision: MemoryRevision) -> dict[str, object]:
    return {
        "id": str(revision.id),
        "memoryId": str(item.id),
        "revision": revision.revision,
        "kind": revision.kind.value,
        "content": revision.content,
        "confidence": revision.confidence,
        "importance": revision.importance,
        "halfLifeDays": revision.half_life_days,
        "observedAt": _iso(revision.observed_at),
        "validFrom": _iso(revision.valid_from),
        "validTo": _iso(revision.valid_to),
        "createdAt": revision.created_at.isoformat(),
        "correctionReason": revision.correction_reason,
    }


def _provenance_payload(source: MemoryProvenance, revision: MemoryRevision) -> dict[str, object]:
    return {
        "id": str(source.id),
        "memoryRevisionId": str(revision.id),
        "type": _provenance_type(source),
        "sourceId": _uuid_text(source.source_id),
        "sourceContentDigest": source.evidence_digest,
        "observedAt": _iso(source.observed_at),
        "createdAt": source.created_at.isoformat(),
        "evidence": source.evidence,
        "conversationId": _uuid_text(source.conversation_id),
        "messageId": _uuid_text(source.message_id),
        "runId": _uuid_text(source.run_id),
    }


def memory_origin(item: MemoryRecord) -> MemoryProvenance | None:
    """Return the memory's earliest provenance record, or ``None`` without one.

    The provenance attached to the lowest revision wins (earliest observation,
    then id for determinism); unattached records are the fallback.
    """

    if not item.provenance:
        return None

    def order(source: MemoryProvenance) -> tuple[datetime, str]:
        return (_observed(source), str(source.id))

    by_id = {source.id: source for source in item.provenance}
    for revision in sorted(item.revisions, key=lambda value: value.revision):
        attached = [by_id[key] for key in revision.provenance_ids if key in by_id]
        if attached:
            return min(attached, key=order)
    return min(item.provenance, key=order)


def _source_payload(item: MemoryRecord) -> dict[str, object] | None:
    # Identifiers only: evidence text and digests stay on the detail provenance.
    origin = memory_origin(item)
    if origin is None:
        return None
    return {
        "type": _provenance_type(origin),
        "conversationId": _uuid_text(origin.conversation_id),
        "messageId": _uuid_text(origin.message_id),
        "runId": _uuid_text(origin.run_id),
        "observedAt": _observed(origin).isoformat(),
    }


def memory_summary(item: MemoryRecord) -> dict[str, object]:
    revision = item.current_revision
    return {
        "id": str(item.id),
        "scope": scope_payload(item.scope),
        "status": item.status.value,
        "pinned": item.pinned,
        "currentRevision": revision_payload(item, revision),
        "version": item.version,
        "reinforcedAt": _iso(item.reinforced_at),
        "dormantAt": _iso(item.dormant_at),
        "archivedAt": _iso(item.archived_at),
        "createdAt": item.created_at.isoformat(),
        "updatedAt": item.updated_at.isoformat(),
        "source": _source_payload(item),
        # Keep idempotent mutation receipts byte-stable while exposing the
        # bounded, current relevance value to clients.
        "currentRelevance": round(item.relevance(datetime.now(UTC)), 6),
    }


def memory_detail(item: MemoryRecord) -> dict[str, object]:
    payload = memory_summary(item)
    payload.update(
        {
            "revisions": [revision_payload(item, revision) for revision in item.revisions],
            "provenance": [
                _provenance_payload(source, revision)
                for revision in item.revisions
                for source in item.provenance
                if source.id in revision.provenance_ids
            ],
            "embeddings": [
                {
                    "id": str(embedding.id),
                    "memoryRevisionId": str(embedding.revision_id),
                    "generationId": str(
                        embedding.generation_id or uuid5(item.id, str(embedding.generation))
                    ),
                    "modelId": embedding.model_id,
                    "modelRevision": embedding.model_revision,
                    "digest": embedding.digest
                    if len(embedding.digest) == 64
                    else uuid5(item.id, embedding.digest).hex,
                    "dimension": embedding.dimension,
                    "modelDigest": embedding.model_digest,
                    "generation": embedding.generation,
                    "createdAt": embedding.created_at.isoformat(),
                }
                for embedding in item.embeddings
            ],
            "embeddingGenerations": [
                {
                    "id": str(generation.id),
                    "generation": generation.generation,
                    "modelId": generation.model_id,
                    "modelRevision": generation.model_revision,
                    "dimension": generation.dimension,
                    "status": generation.status,
                    "createdAt": generation.created_at.isoformat(),
                    "activatedAt": _iso(generation.activated_at),
                }
                for generation in item.embedding_generations
            ],
            "relations": [
                {
                    "type": relation.relation,
                    "memoryId": str(relation.memory_id),
                    "createdAt": relation.created_at.isoformat(),
                }
                for relation in item.relations
            ],
        }
    )
    return payload


def filter_fingerprint(values: Mapping[str, object]) -> str:
    return sha256(
        json.dumps(values, default=str, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def memory_page(
    values: list[MemoryRecord],
    *,
    issuer: str,
    subject: str,
    fingerprint: str,
    limit: int,
) -> dict[str, object]:
    has_more = len(values) > limit
    page = values[:limit]
    next_cursor = None
    if has_more and page:
        last = page[-1]
        next_cursor = encode_memory_cursor(issuer, subject, fingerprint, last.updated_at, last.id)
    return {"items": [memory_summary(item) for item in page], "nextCursor": next_cursor}


__all__ = [
    "filter_fingerprint",
    "memory_detail",
    "memory_origin",
    "memory_page",
    "memory_summary",
    "revision_payload",
    "scope_payload",
]
