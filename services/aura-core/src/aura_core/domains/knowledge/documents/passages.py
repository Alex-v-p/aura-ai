"""Owner-scoped read of one cited document passage with bounded surrounding text.

A ``DocumentCitation`` locator names the stored chunk that supported an answer.
This use case reads only that chunk and its two ordinal neighbours (see
``passage_chunks``) and returns it plus a bounded slice of the neighbours, with
the deterministic chunk overlap removed so no text is shown twice.  Telemetry is
metadata-only: identifiers, outcome and dependency, never passage text,
filenames or locators.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from time import monotonic
from uuid import UUID, uuid4

from aura_core.domains.knowledge.documents.passage_chunks import passage_chunks
from aura_core.domains.knowledge.documents.ports import DocumentRepositoryUnavailable
from aura_core.domains.knowledge.documents.public import (
    DocumentChunk,
    DocumentNotFound,
    DocumentService,
    DocumentStatus,
    DocumentValidationError,
)
from aura_core.runtime.models.ports import ProviderTraceContext

MAX_PASSAGE_CHARS = 4_000
MAX_CONTEXT_CHARS = 800
MAX_OVERLAP_SCAN = 400
# Shorter matches are coincidence (for example a shared last letter), not chunk overlap;
# the production chunker always shares about CHUNK_OVERLAP characters.
MIN_OVERLAP = 8
PASSAGE_COMPONENT = "aura.knowledge.document_retrieval"
PASSAGE_OPERATION = "document.passage"
LOCATOR_PATTERN = re.compile(r"^(?:page|section):[1-9][0-9]{0,6}$")
_OWNER_RE = re.compile(r"^[^\x00\n\r]{1,1024}$")


class DocumentPassageNotFound(DocumentNotFound):
    """The document exists for the owner but no stored chunk has the locator."""


@dataclass(frozen=True, slots=True)
class DocumentPassage:
    """Bounded, owner-authorized cited passage and its surrounding text."""

    document_id: UUID
    filename: str
    locator: str
    before: str
    text: str
    after: str


def shared_overlap(previous: str, current: str, *, limit: int = MAX_OVERLAP_SCAN) -> int:
    """Return the longest suffix of ``previous`` that prefixes ``current`` (0 if too short)."""

    maximum = min(limit, len(previous), len(current))
    for size in range(maximum, MIN_OVERLAP - 1, -1):
        if previous.endswith(current[:size]):
            return size
    return 0


def context_before(previous: DocumentChunk | None, cited: DocumentChunk) -> str:
    """Return the tail of the previous chunk without the text it shares with ``cited``."""

    if previous is None:
        return ""
    overlap = shared_overlap(previous.text, cited.text)
    unique = previous.text[: len(previous.text) - overlap] if overlap else previous.text
    return unique[-MAX_CONTEXT_CHARS:].lstrip()


def context_after(cited: DocumentChunk, following: DocumentChunk | None) -> str:
    """Return the head of the next chunk without the text it shares with ``cited``."""

    if following is None:
        return ""
    overlap = shared_overlap(cited.text, following.text)
    return following.text[overlap:][:MAX_CONTEXT_CHARS].rstrip()


async def read_document_passage(
    service: DocumentService,
    issuer: str,
    subject: str,
    document_id: UUID,
    locator: str,
    *,
    context: ProviderTraceContext | None = None,
) -> DocumentPassage:
    """Return the cited chunk of a ready, owner-scoped document with bounded context.

    Raises ``DocumentNotFound`` for a missing or foreign document,
    ``DocumentPassageNotFound`` when no stored chunk carries ``locator`` and
    ``DocumentValidationError`` for an invalid locator or a document that is
    not ready.
    """

    started = monotonic()
    request_context = context or ProviderTraceContext(
        trace_id=uuid4().hex, span_id=uuid4().hex[:16]
    )

    def record(
        outcome: str, *, error_class: str | None = None, document: UUID | None = None
    ) -> None:
        service.record_metric(
            PASSAGE_COMPONENT,
            PASSAGE_OPERATION,
            started,
            outcome=outcome,
            dependency="postgresql",
            document_id=document,
            error_class=error_class,
            context=request_context,
        )

    if not _OWNER_RE.fullmatch(issuer) or not _OWNER_RE.fullmatch(subject):
        raise DocumentValidationError("invalid owner identity")
    if not LOCATOR_PATTERN.fullmatch(locator):
        record("invalid", error_class="validation")
        raise DocumentValidationError("invalid document locator")
    owner = (issuer, subject)
    try:
        document = await service.repository.get(owner, document_id)
    except DocumentRepositoryUnavailable:
        record("unavailable", error_class="persistence")
        raise
    except Exception:
        record("error", error_class="persistence")
        raise
    if document is None:
        record("not_found", error_class="not_found")
        raise DocumentNotFound("document not found")
    if document.status is not DocumentStatus.READY:
        record("conflict", error_class="validation", document=document.id)
        raise DocumentValidationError("document passage requires a ready document")
    try:
        ordered = await passage_chunks(service.repository, owner, document_id, locator)
    except DocumentRepositoryUnavailable:
        record("unavailable", error_class="persistence", document=document.id)
        raise
    except Exception:
        record("error", error_class="persistence", document=document.id)
        raise
    index = next((i for i, chunk in enumerate(ordered) if chunk.locator == locator), None)
    if index is None:
        record("not_found", error_class="not_found", document=document.id)
        raise DocumentPassageNotFound("document passage not found")
    cited = ordered[index]
    previous = ordered[index - 1] if index > 0 else None
    following = ordered[index + 1] if index + 1 < len(ordered) else None
    passage = DocumentPassage(
        document.id,
        document.filename,
        locator,
        context_before(previous, cited),
        cited.text[:MAX_PASSAGE_CHARS],
        context_after(cited, following),
    )
    record("ok", document=document.id)
    return passage


__all__ = [
    "MAX_CONTEXT_CHARS",
    "MAX_PASSAGE_CHARS",
    "DocumentPassage",
    "DocumentPassageNotFound",
    "context_after",
    "context_before",
    "read_document_passage",
    "shared_overlap",
]
