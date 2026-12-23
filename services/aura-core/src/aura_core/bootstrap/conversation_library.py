"""Save-to-Library use case: copy a stored assistant answer into an artifact.

Composition-level coordination between the conversations domain (which owns
the answer) and the generated-artifacts domain (which owns the Library copy).
The answer text is always read server-side; only identifiers reach telemetry
and audit.
"""

from __future__ import annotations

import hashlib
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from time import perf_counter
from typing import Protocol
from uuid import UUID, uuid4

from aura_core.domains.artifacts.generated.public import (
    GeneratedArtifact,
    GeneratedArtifactConflict,
    GeneratedArtifactLineage,
    GeneratedArtifactNotFound,
    GeneratedArtifactService,
    GeneratedArtifactTraceContext,
    GeneratedArtifactValidationError,
)
from aura_core.domains.interaction.conversations.public import (
    LIBRARY_ARTIFACT_KIND,
    LIBRARY_CREATOR_COMPONENT,
    LIBRARY_MEDIA_TYPE,
    AnswerNotFound,
    AnswerStillStreaming,
    ConversationNotFound,
    LibraryAnswer,
)
from aura_core.platform.telemetry import new_span_id

TELEMETRY_COMPONENT = "aura.interaction.conversation_persistence"
SAVE_OPERATION = "conversation.library.save"
SAVE_METRIC = "conversation_library_save_outcome"


class LibraryAnswerSource(Protocol):
    async def library_answer(
        self, conversation_id: UUID, message_id: UUID, subject: str, issuer: str
    ) -> LibraryAnswer: ...

    async def record_auth_audit(
        self,
        action: str,
        outcome: str,
        *,
        issuer: str | None = None,
        subject: str | None = None,
        metadata: dict[str, object] | None = None,
    ) -> None: ...


class SaveMetrics(Protocol):
    def increment(self, component: str, name: str, **attributes: str) -> None: ...

    def record_span(
        self, component: str, operation: str, duration_ms: float, **attributes: object
    ) -> None: ...


@dataclass(frozen=True, slots=True)
class SavedAnswer:
    artifact_id: UUID
    title: str
    created_at: datetime


def library_idempotency_key(conversation_id: UUID, message_id: UUID, client_key: str) -> str:
    """Scope the client's key to this answer so keys never collide across answers."""

    digest = hashlib.sha256(client_key.encode("utf-8")).hexdigest()[:32]
    return f"conversation-answer:{conversation_id}:{message_id}:{digest}"


class ConversationLibraryService:
    def __init__(
        self,
        conversations: Callable[[], LibraryAnswerSource],
        artifacts: Callable[[], GeneratedArtifactService],
        *,
        metrics: SaveMetrics | None = None,
    ) -> None:
        self._conversations = conversations
        self._artifacts = artifacts
        self.metrics = metrics

    @property
    def conversations(self) -> LibraryAnswerSource:
        return self._conversations()

    @property
    def artifacts(self) -> GeneratedArtifactService:
        return self._artifacts()

    async def save_answer(
        self,
        issuer: str,
        subject: str,
        conversation_id: UUID,
        message_id: UUID,
        idempotency_key: str,
    ) -> SavedAnswer:
        trace_id = uuid4().hex
        span_id = new_span_id()
        started = perf_counter()
        error_class: str | None = None
        try:
            answer = await self.conversations.library_answer(
                conversation_id, message_id, subject, issuer
            )
            artifact: GeneratedArtifact = await self.artifacts.create_generated_artifact(
                issuer,
                subject,
                kind=LIBRARY_ARTIFACT_KIND,
                title=answer.title,
                media_type=LIBRARY_MEDIA_TYPE,
                content=answer.content,
                creator_component=LIBRARY_CREATOR_COMPONENT,
                lineage=GeneratedArtifactLineage(
                    run_id=answer.run_id, conversation_id=answer.conversation_id
                ),
                idempotency_key=library_idempotency_key(
                    conversation_id, message_id, idempotency_key
                ),
                trace_context=GeneratedArtifactTraceContext(trace_id, span_id),
            )
        except ConversationNotFound, AnswerNotFound, GeneratedArtifactNotFound:
            error_class = "not_found"
            raise
        except AnswerStillStreaming:
            error_class = "conflict"
            raise
        except GeneratedArtifactConflict:
            error_class = "conflict"
            raise
        except GeneratedArtifactValidationError:
            error_class = "validation"
            raise
        except Exception:
            error_class = "persistence"
            raise
        finally:
            self._record(trace_id, span_id, started, conversation_id, message_id, error_class)
        await self.conversations.record_auth_audit(
            "conversation.save_to_library",
            "ok",
            issuer=issuer,
            subject=subject,
            metadata={
                "conversationId": str(conversation_id),
                "messageId": str(message_id),
                "artifactId": str(artifact.id),
            },
        )
        return SavedAnswer(artifact.id, artifact.title or answer.title, artifact.created_at)

    def _record(
        self,
        trace_id: str,
        span_id: str,
        started: float,
        conversation_id: UUID,
        message_id: UUID,
        error_class: str | None,
    ) -> None:
        if self.metrics is None:
            return
        outcome = "ok" if error_class is None else "error"
        try:
            self.metrics.record_span(
                TELEMETRY_COMPONENT,
                SAVE_OPERATION,
                (perf_counter() - started) * 1000,
                trace_id=trace_id,
                span_id=span_id,
                parent_span_id=None,
                dependency="conversation_store",
                outcome=outcome,
                error_class=error_class,
                conversation_id=str(conversation_id),
                assistant_message_id=str(message_id),
            )
            attributes: dict[str, str] = {"outcome": outcome}
            if error_class is not None:
                attributes["error_class"] = error_class
            self.metrics.increment(
                TELEMETRY_COMPONENT,
                SAVE_METRIC,
                trace_id=trace_id,
                conversation_id=str(conversation_id),
                assistant_message_id=str(message_id),
                **attributes,
            )
        except Exception:
            # Telemetry never fails the owner's save.
            pass
