# ruff: noqa: E501

"""Core public application API for immutable generated text artifacts."""

from __future__ import annotations

import hashlib
import json
import logging
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from time import monotonic
from typing import Any, Protocol, cast
from uuid import UUID, uuid4, uuid5

from aura_core.domains.artifacts.generated.content import (
    COMPONENT_RE as COMPONENT_RE,
)
from aura_core.domains.artifacts.generated.content import (
    KINDS as KINDS,
)
from aura_core.domains.artifacts.generated.content import (
    MAX_ARTIFACT_BYTES,
    GeneratedArtifactConflict,
    GeneratedArtifactError,
    GeneratedArtifactNotFound,
    GeneratedArtifactStorageError,
    GeneratedArtifactValidationError,
    _creator_component,
    _kind,
    _matches_integrity,
    _media_type,
    _owner,
    _title,
    canonicalize_content,
    sanitize_preview,
)
from aura_core.domains.artifacts.generated.content import (
    MAX_FILENAME_LENGTH as MAX_FILENAME_LENGTH,
)
from aura_core.domains.artifacts.generated.content import (
    MAX_PREVIEW_CHARS as MAX_PREVIEW_CHARS,
)
from aura_core.domains.artifacts.generated.content import (
    MAX_TITLE_LENGTH as MAX_TITLE_LENGTH,
)
from aura_core.domains.artifacts.generated.content import (
    MEDIA_TYPES as MEDIA_TYPES,
)
from aura_core.domains.artifacts.generated.content import (
    OWNER_RE as OWNER_RE,
)
from aura_core.domains.artifacts.generated.content import (
    GeneratedArtifactCleanupError as GeneratedArtifactCleanupError,
)
from aura_core.domains.artifacts.generated.content import (
    safe_filename as safe_filename,
)
from aura_core.domains.artifacts.generated.ports import (
    GeneratedArtifactCleanupUnknown,
    GeneratedArtifactObjectStore,
    GeneratedArtifactObjectStoreError,
    GeneratedArtifactRepository,
)
from aura_core.platform.logging import log_swallowed

LOGGER = logging.getLogger(__name__)
ARTIFACT_ID_NAMESPACE = UUID("3c6d24c6-8707-4e31-a403-2bd9d8f6ed7f")
#: Creator component recorded on a revision that restores an earlier revision's content.
RESTORE_COMPONENT = "aura.artifacts.restore@1"


class GeneratedArtifactLifecycle(StrEnum):
    ACTIVE = "active"
    DELETION_PENDING = "deletion_pending"
    DELETION_FAILED = "deletion_failed"
    CLEANUP_UNKNOWN = "cleanup_unknown"
    DELETED = "deleted"


def _valid_trace_id(value: str) -> bool:
    return len(value) == 32 and all(char in "0123456789abcdef" for char in value)


def _valid_span_id(value: str) -> bool:
    return len(value) == 16 and all(char in "0123456789abcdef" for char in value)


@dataclass(frozen=True, slots=True)
class GeneratedArtifactTraceContext:
    """Admitted request lineage forwarded to one artifact operation."""

    trace_id: str
    parent_span_id: str | None = None
    link_span_ids: tuple[str, ...] = ()

    def __post_init__(self) -> None:
        if not _valid_trace_id(self.trace_id):
            raise ValueError("invalid artifact trace context")
        if self.parent_span_id is not None and not _valid_span_id(self.parent_span_id):
            raise ValueError("invalid artifact trace context")
        if len(self.link_span_ids) > 4 or any(not _valid_span_id(link) for link in self.link_span_ids):
            raise ValueError("invalid artifact trace context")


def _trace_kwargs(trace_context: GeneratedArtifactTraceContext | None) -> dict[str, Any]:
    """Metric span context for an operation; empty lineage when none was admitted."""
    if trace_context is None:
        return {"trace_id": None, "parent_span_id": None, "link_span_ids": ()}
    return {
        "trace_id": trace_context.trace_id,
        "parent_span_id": trace_context.parent_span_id,
        "link_span_ids": trace_context.link_span_ids,
    }


@dataclass(frozen=True, slots=True)
class GeneratedArtifactLineage:
    task_id: UUID | None = None
    run_id: UUID | None = None
    conversation_id: UUID | None = None
    workspace_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class GeneratedArtifactStoredRevision:
    """Internal revision carrying the opaque Garage object reference.

    This type never crosses a transport or module boundary.  Keeping the
    storage key here prevents accidental disclosure through public DTOs.
    """
    artifact_id: UUID
    revision: int
    media_type: str
    sha256: str
    byte_count: int
    object_key: str
    creator_component: str
    previous_revision: int | None
    created_at: datetime

    def metadata(self) -> dict[str, object]:
        return {
            "revision": self.revision,
            "mediaType": self.media_type,
            "sha256": self.sha256,
            "byteCount": self.byte_count,
            "creatorComponent": self.creator_component,
            "previousRevision": self.previous_revision,
            "createdAt": self.created_at.isoformat(),
        }


@dataclass(frozen=True, slots=True)
class GeneratedArtifactRevision:
    """Public revision metadata; storage references are intentionally absent."""

    artifact_id: UUID
    revision: int
    media_type: str
    sha256: str
    byte_count: int
    creator_component: str
    previous_revision: int | None
    created_at: datetime

    def metadata(self) -> dict[str, object]:
        return {
            "revision": self.revision,
            "mediaType": self.media_type,
            "sha256": self.sha256,
            "byteCount": self.byte_count,
            "creatorComponent": self.creator_component,
            "previousRevision": self.previous_revision,
            "createdAt": self.created_at.isoformat(),
        }


@dataclass(frozen=True, slots=True)
class GeneratedArtifactIntegrity:
    revision: int
    sha256: str
    byte_count: int
    created_at: datetime


@dataclass(frozen=True, slots=True)
class GeneratedArtifactCleanupWork:
    artifact_id: UUID
    operation: str
    expected_version: int
    status: str
    fingerprint: str
    idempotency_key: str
    claim_token: str | None = None
    lease_expires_at: datetime | None = None


@dataclass(frozen=True, slots=True)
class GeneratedArtifact:
    id: UUID
    issuer: str
    subject: str
    kind: str
    title: str | None
    lifecycle: GeneratedArtifactLifecycle
    current_revision: int | None
    version: int
    created_at: datetime
    updated_at: datetime
    lineage: GeneratedArtifactLineage = GeneratedArtifactLineage()
    revision: GeneratedArtifactRevision | None = None
    integrity: GeneratedArtifactIntegrity | None = None
    deletion_audit_id: UUID | None = None
    failure_code: str | None = None

    @property
    def owner(self) -> tuple[str, str]:
        return self.issuer, self.subject

    @property
    def available(self) -> bool:
        return self.lifecycle is GeneratedArtifactLifecycle.ACTIVE


@dataclass(frozen=True, slots=True)
class GeneratedArtifactLifecycleEvent:
    artifact_id: UUID
    artifact_version: int
    lifecycle: GeneratedArtifactLifecycle
    current_revision: int | None
    occurred_at: datetime
    event_type: str
    correlation_id: UUID
    causation_id: UUID

    @property
    def event_id(self) -> UUID:
        return uuid5(
            ARTIFACT_ID_NAMESPACE,
            f"event:{self.artifact_id}:{self.artifact_version}:{self.event_type}",
        )

    def payload(self) -> dict[str, object]:
        return {
            "schemaVersion": 1,
            "eventId": str(self.event_id),
            "eventType": self.event_type,
            "artifactId": str(self.artifact_id),
            "artifactVersion": self.artifact_version,
            "lifecycle": self.lifecycle.value,
            "currentRevision": self.current_revision,
            "occurredAt": self.occurred_at.isoformat(),
            "correlationId": str(self.correlation_id),
            "causationId": str(self.causation_id),
        }


class GeneratedArtifactMetrics(Protocol):
    def increment(self, component: str, name: str, **attributes: str) -> None: ...

    def observe(self, component: str, name: str, value: float, **attributes: str) -> None: ...

    def record_span(self, component: str, operation: str, duration_ms: float, **attributes: object) -> None: ...


def _command_fingerprint(
    *,
    artifact_id: UUID,
    owner: tuple[str, str],
    kind: str,
    title: str | None,
    media_type: str,
    creator_component: str,
    lineage: GeneratedArtifactLineage,
    expected_version: int,
    digest: str,
    byte_count: int,
) -> str:
    payload = {
        "artifactId": str(artifact_id),
        "owner": [owner[0], owner[1]],
        "kind": kind,
        "title": title,
        "mediaType": media_type,
        "creatorComponent": creator_component,
        "lineage": {
            "taskId": str(lineage.task_id) if lineage.task_id else None,
            "runId": str(lineage.run_id) if lineage.run_id else None,
            "conversationId": str(lineage.conversation_id) if lineage.conversation_id else None,
            "workspaceId": str(lineage.workspace_id) if lineage.workspace_id else None,
        },
        "version": expected_version,
        "sha256": digest,
        "byteCount": byte_count,
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()


class GeneratedArtifactService:
    """Owner-authorized reads and internal system-generated write use cases."""

    component = "aura.artifacts.persistence@1"
    deletion_component = "aura.artifacts.deletion@1"

    def __init__(
        self,
        repository: GeneratedArtifactRepository,
        object_store: GeneratedArtifactObjectStore,
        *,
        metrics: GeneratedArtifactMetrics | None = None,
        clock: Callable[[], datetime] | None = None,
        lifecycle_sink: Callable[[GeneratedArtifactLifecycleEvent], object] | None = None,
    ) -> None:
        self.repository = repository
        self.object_store = object_store
        self.metrics = metrics
        self.clock = clock or (lambda: datetime.now(UTC))
        self.lifecycle_sink = lifecycle_sink
        self.lifecycle_events: list[GeneratedArtifactLifecycleEvent] = []

    def _metric(
        self,
        action: str,
        outcome: str,
        elapsed_ms: float,
        *,
        deletion: bool = False,
        error_class: str | None = None,
        dependency: str = "core_postgresql",
        trace_id: str | None = None,
        parent_span_id: str | None = None,
        link_span_ids: tuple[str, ...] = (),
        operation: str | None = None,
    ) -> None:
        component = self.deletion_component if deletion else self.component
        metric = "artifact_deletion_outcome_count" if deletion else "artifact_write_outcome_count"
        duration = "artifact_deletion_latency_ms" if deletion else "artifact_write_latency_ms"
        if self.metrics is not None:
            try:
                attributes = {
                    "operation": action,
                    "outcome": outcome,
                    "dependency": dependency,
                }
                if error_class is not None:
                    attributes["error_class"] = error_class
                self.metrics.increment(component, metric, **attributes)
                self.metrics.observe(component, duration, elapsed_ms, **attributes)
                self.metrics.record_span(
                    component, action, elapsed_ms,
                    # The metadata sink accepts fixed-width identifiers.  A
                    # single operation's metric and span share this context;
                    # callers that already have a trace can override it via
                    # the explicit context arguments added at this boundary.
                    # A caller that has not admitted lineage gets the
                    # platform's explicit zero trace sentinel, never a
                    # disconnected random root.  Admitted operations always
                    # provide their validated trace context above.
                    trace_id=trace_id or "0" * 32,
                    span_id=secrets.token_hex(8),
                    parent_span_id=parent_span_id,
                    dependency=dependency, outcome=outcome,
                    error_class=error_class,
                    link_span_ids=link_span_ids,
                )
            except Exception as exc:
                # Metadata telemetry is advisory; it must never fail the artifact operation.
                log_swallowed(LOGGER, "artifacts.generated.metric", exc)

    async def _emit(self, event: GeneratedArtifactLifecycleEvent) -> None:
        self.lifecycle_events.append(event)
        if self.lifecycle_sink is not None:
            result = self.lifecycle_sink(event)
            if hasattr(result, "__await__"):
                await result  # type: ignore[misc]

    async def create_generated_artifact(
        self,
        issuer: str,
        subject: str,
        *,
        kind: str,
        title: str,
        media_type: str,
        content: bytes | str | object,
        creator_component: str,
        lineage: GeneratedArtifactLineage | None = None,
        artifact_id: UUID | None = None,
        idempotency_key: str | None = None,
        trace_context: GeneratedArtifactTraceContext | None = None,
    ) -> GeneratedArtifact:
        started = monotonic()
        result: GeneratedArtifact | None = None
        error_class: str | None = None
        dependency = "garage_port"
        phase = "persistence"
        try:
            owner = _owner(issuer, subject)
            _kind(kind)
            _title(title)
            _creator_component(creator_component)
            encoded = canonicalize_content(content, media_type)
        except GeneratedArtifactValidationError:
            self._metric("artifact.revision_write", "rejected", (monotonic() - started) * 1000, operation="validation", error_class="validation_failed", **_trace_kwargs(trace_context))
            raise
        aid = artifact_id or (
            uuid5(ARTIFACT_ID_NAMESPACE, f"create:{issuer}:{subject}:{idempotency_key}")
            if idempotency_key
            else uuid4()
        )
        now = self.clock().astimezone(UTC)
        digest = hashlib.sha256(encoded).hexdigest()
        stored_revision = GeneratedArtifactStoredRevision(aid, 1, media_type, digest, len(encoded), f"artifact/{aid}/1/{digest}", creator_component, None, now)
        revision = GeneratedArtifactRevision(aid, 1, media_type, digest, len(encoded), creator_component, None, now)
        artifact = GeneratedArtifact(aid, owner[0], owner[1], kind, _title(title), GeneratedArtifactLifecycle.ACTIVE, 1, 1, now, now, lineage or GeneratedArtifactLineage(), revision=revision)
        command_fingerprint = _command_fingerprint(
            artifact_id=aid, owner=owner, kind=kind, title=artifact.title,
            media_type=media_type, creator_component=creator_component,
            lineage=artifact.lineage, expected_version=1, digest=digest,
            byte_count=len(encoded),
        )
        try:
            admitted = await self.repository.admit_create(artifact, stored_revision, idempotency_key=idempotency_key, idempotency_fingerprint=command_fingerprint)
            if admitted is not None:
                result = cast(GeneratedArtifact, admitted)
                phase = "replay"
                return result
            await self._publish_object(stored_revision, encoded)
            publish = getattr(self.repository, "publish_create", None)
            stored = await publish(artifact, stored_revision, idempotency_key=idempotency_key, idempotency_fingerprint=command_fingerprint) if publish is not None else await self.repository.create(artifact, stored_revision, idempotency_key=idempotency_key, idempotency_fingerprint=command_fingerprint)
            result = cast(GeneratedArtifact, stored)
            if result.id == artifact.id and result.version == artifact.version:
                try:
                    await self._emit(self._event(result, "artifact.created"))
                except Exception:
                    result = None
                    error_class = "delivery_failed"
                    dependency = "transactional_outbox"
                    raise
            return result
        except GeneratedArtifactConflict:
            error_class = "conflict"
            dependency = "core_postgresql"
            raise
        except GeneratedArtifactStorageError:
            if error_class is None:
                error_class = "storage_unavailable"
            dependency = "garage_port"
            raise
        except GeneratedArtifactObjectStoreError as exc:
            error_class = "storage_unavailable"
            dependency = "garage_port"
            raise GeneratedArtifactStorageError("artifact storage unavailable") from exc
        except Exception:
            if error_class is None:
                error_class = "settlement_unknown"
            dependency = "core_postgresql"
            raise
        finally:
            self._metric(
                "artifact.revision_write", "success" if result is not None else "failed",
                (monotonic() - started) * 1000, dependency=dependency,
                **_trace_kwargs(trace_context),
                operation=phase, error_class=error_class,
            )

    async def append_revision(
        self,
        issuer: str,
        subject: str,
        artifact_id: UUID,
        *,
        expected_version: int,
        media_type: str,
        content: bytes | str | object,
        creator_component: str,
        idempotency_key: str | None = None,
        trace_context: GeneratedArtifactTraceContext | None = None,
    ) -> GeneratedArtifact:
        started = monotonic()
        try:
            owner = _owner(issuer, subject)
            if expected_version < 1:
                raise GeneratedArtifactValidationError("expected version is required")
            _creator_component(creator_component)
            encoded = canonicalize_content(content, media_type)
        except GeneratedArtifactValidationError:
            self._metric("artifact.revision_write", "rejected", (monotonic() - started) * 1000, operation="validation", error_class="validation_failed", **_trace_kwargs(trace_context))
            raise
        try:
            current = cast(GeneratedArtifact | None, await self.repository.get(owner, artifact_id))
        except TimeoutError:
            self._metric("artifact.revision_write", "timeout", (monotonic() - started) * 1000, operation="persistence", error_class="timeout", dependency="core_postgresql", **_trace_kwargs(trace_context))
            raise
        except Exception:
            self._metric("artifact.revision_write", "failed", (monotonic() - started) * 1000, operation="persistence", error_class="settlement_unknown", dependency="core_postgresql", **_trace_kwargs(trace_context))
            raise
        if current is None:
            self._metric("artifact.revision_write", "rejected", (monotonic() - started) * 1000, operation="persistence", error_class="conflict", dependency="core_postgresql", **_trace_kwargs(trace_context))
            raise GeneratedArtifactNotFound("artifact not found")
        if not current.available or current.current_revision is None:
            self._metric("artifact.revision_write", "rejected", (monotonic() - started) * 1000, operation="persistence", error_class="conflict", dependency="core_postgresql", **_trace_kwargs(trace_context))
            raise GeneratedArtifactConflict("artifact version is not appendable")
        now = self.clock().astimezone(UTC)
        next_revision = current.current_revision + 1
        digest = hashlib.sha256(encoded).hexdigest()
        stored_revision = GeneratedArtifactStoredRevision(artifact_id, next_revision, media_type, digest, len(encoded), f"artifact/{artifact_id}/{next_revision}/{digest}", creator_component, current.current_revision, now)
        command_fingerprint = _command_fingerprint(
            artifact_id=artifact_id, owner=owner, kind=current.kind, title=current.title,
            media_type=media_type, creator_component=creator_component,
            lineage=current.lineage, expected_version=expected_version, digest=digest,
            byte_count=len(encoded),
        )
        if current.version != expected_version:
            if idempotency_key is not None:
                replay = await self.repository.replay_append(
                    owner, artifact_id, idempotency_key=idempotency_key,
                    idempotency_fingerprint=command_fingerprint,
                )
                if replay is not None:
                    self._metric("artifact.revision_write", "success", (monotonic() - started) * 1000, operation="replay", dependency="core_postgresql", **_trace_kwargs(trace_context))
                    return cast(GeneratedArtifact, replay)
            self._metric("artifact.revision_write", "rejected", (monotonic() - started) * 1000, operation="persistence", error_class="conflict", dependency="core_postgresql", **_trace_kwargs(trace_context))
            raise GeneratedArtifactConflict("artifact version is not appendable")
        result: GeneratedArtifact | None = None
        error_class: str | None = None
        dependency = "garage_port"
        phase = "persistence"
        try:
            admitted = await self.repository.admit_append(artifact_id, stored_revision, owner=owner, expected_version=expected_version, idempotency_key=idempotency_key, idempotency_fingerprint=command_fingerprint)
            if admitted is not None:
                result = cast(GeneratedArtifact, admitted)
                phase = "replay"
                return result
            await self._publish_object(stored_revision, encoded)
            publish = getattr(self.repository, "publish_append", None)
            result = cast(GeneratedArtifact, await publish(artifact_id, stored_revision, owner=owner, expected_version=expected_version, idempotency_key=idempotency_key, idempotency_fingerprint=command_fingerprint) if publish is not None else await self.repository.append_revision(artifact_id, stored_revision, owner=owner, expected_version=expected_version, idempotency_key=idempotency_key, idempotency_fingerprint=command_fingerprint))
            try:
                await self._emit(self._event(result, "artifact.revision_published"))
            except Exception:
                result = None
                error_class = "delivery_failed"
                dependency = "transactional_outbox"
                raise
            return result
        except GeneratedArtifactConflict:
            error_class = "conflict"
            dependency = "core_postgresql"
            raise
        except GeneratedArtifactStorageError:
            if error_class is None:
                error_class = "storage_unavailable"
            dependency = "garage_port"
            raise
        except GeneratedArtifactObjectStoreError as exc:
            error_class = "storage_unavailable"
            dependency = "garage_port"
            raise GeneratedArtifactStorageError("artifact storage unavailable") from exc
        except Exception:
            if error_class is None:
                error_class = "settlement_unknown"
            dependency = "core_postgresql"
            raise
        finally:
            self._metric(
                "artifact.revision_write", "success" if result else "failed",
                (monotonic() - started) * 1000, dependency=dependency,
                **_trace_kwargs(trace_context),
                operation=phase, error_class=error_class,
            )

    async def restore_revision(
        self,
        issuer: str,
        subject: str,
        artifact_id: UUID,
        *,
        revision: int,
        expected_version: int,
        idempotency_key: str,
        trace_context: GeneratedArtifactTraceContext | None = None,
    ) -> GeneratedArtifact:
        """Publish an earlier revision's verified bytes as a new latest revision; history is never rewritten."""
        started = monotonic()

        def rejected(outcome: str, error_class: str, dependency: str = "core_postgresql") -> None:
            self._metric("artifact.revision_write", outcome, (monotonic() - started) * 1000, operation="restore", error_class=error_class, dependency=dependency, **_trace_kwargs(trace_context))

        try:
            owner = _owner(issuer, subject)
            if revision < 1 or expected_version < 1 or not idempotency_key:
                raise GeneratedArtifactValidationError("restore revision, expected version and idempotency key are required")
            current = await self.get(issuer, subject, artifact_id)
            if current.version != expected_version:
                # Replay a settled restore from metadata alone, so a retry never depends on reading content.
                stored = cast(GeneratedArtifactStoredRevision | None, await self.repository.get_revision(owner, artifact_id, revision))
                if stored is not None:
                    fingerprint = _command_fingerprint(
                        artifact_id=artifact_id, owner=owner, kind=current.kind, title=current.title,
                        media_type=stored.media_type, creator_component=RESTORE_COMPONENT,
                        lineage=current.lineage, expected_version=expected_version,
                        digest=stored.sha256, byte_count=stored.byte_count,
                    )
                    replay = await self.repository.replay_append(owner, artifact_id, idempotency_key=idempotency_key, idempotency_fingerprint=fingerprint)
                    if replay is not None:
                        self._metric("artifact.revision_write", "success", (monotonic() - started) * 1000, operation="replay", dependency="core_postgresql", **_trace_kwargs(trace_context))
                        return cast(GeneratedArtifact, replay)
            item, source, content = await self._verified_content(issuer, subject, artifact_id, revision)
            if revision == item.current_revision and item.version == expected_version:
                raise GeneratedArtifactConflict("revision is already current")
        except GeneratedArtifactValidationError:
            rejected("rejected", "validation_failed")
            raise
        except (GeneratedArtifactConflict, GeneratedArtifactNotFound):
            rejected("rejected", "conflict")
            raise
        except GeneratedArtifactStorageError:
            rejected("failed", "storage_unavailable", "garage_port")
            raise
        except GeneratedArtifactObjectStoreError as exc:
            rejected("failed", "storage_unavailable", "garage_port")
            raise GeneratedArtifactStorageError("artifact storage unavailable") from exc
        except TimeoutError:
            rejected("timeout", "timeout")
            raise
        return await self.append_revision(
            issuer, subject, artifact_id, expected_version=expected_version,
            media_type=source.media_type, content=content, creator_component=RESTORE_COMPONENT,
            idempotency_key=idempotency_key, trace_context=trace_context,
        )

    async def get(self, issuer: str, subject: str, artifact_id: UUID) -> GeneratedArtifact:
        item = cast(GeneratedArtifact | None, await self.repository.get(_owner(issuer, subject), artifact_id))
        if item is None:
            raise GeneratedArtifactNotFound("artifact not found")
        return item

    async def list(self, issuer: str, subject: str, *, limit: int = 25, media_type: str | None = None, offset: int = 0) -> list[GeneratedArtifact]:
        if not 1 <= limit <= 100:
            raise GeneratedArtifactValidationError("invalid artifact page limit")
        if media_type is not None:
            _media_type(media_type)
        return [cast(GeneratedArtifact, item) for item in await self.repository.list(_owner(issuer, subject), limit=limit, offset=offset, media_type=media_type)]

    async def revisions(self, issuer: str, subject: str, artifact_id: UUID) -> list[GeneratedArtifactRevision]:
        await self.get(issuer, subject, artifact_id)
        return [
            _public_revision(item)
            for item in await self.repository.revisions(_owner(issuer, subject), artifact_id)
        ]

    async def preview(self, issuer: str, subject: str, artifact_id: UUID, revision: int | None = None) -> tuple[GeneratedArtifact, str, bool]:
        item, _, text, truncated = await self.preview_with_revision(issuer, subject, artifact_id, revision)
        return item, text, truncated

    async def preview_with_revision(self, issuer: str, subject: str, artifact_id: UUID, revision: int | None = None) -> tuple[GeneratedArtifact, GeneratedArtifactRevision, str, bool]:
        item, row, content = await self._verified_content(issuer, subject, artifact_id, revision)
        text, truncated = sanitize_preview(content, row.media_type)
        return item, row, text, truncated

    async def content(self, issuer: str, subject: str, artifact_id: UUID, revision: int | None = None) -> tuple[GeneratedArtifact, GeneratedArtifactRevision, bytes]:
        return await self._verified_content(issuer, subject, artifact_id, revision)

    async def _verified_content(self, issuer: str, subject: str, artifact_id: UUID, revision: int | None) -> tuple[GeneratedArtifact, GeneratedArtifactRevision, bytes]:
        """Load an available revision's bytes and verify them against its recorded integrity."""
        item = await self.get(issuer, subject, artifact_id)
        if not item.available:
            raise GeneratedArtifactConflict("artifact content is unavailable")
        row = cast(GeneratedArtifactStoredRevision | None, await self.repository.get_revision(_owner(issuer, subject), artifact_id, revision))
        if row is None:
            raise GeneratedArtifactNotFound("artifact revision not found")
        content = await self._read(row.object_key)
        if not _matches_integrity(content, row.sha256, row.byte_count):
            raise GeneratedArtifactStorageError("artifact integrity verification failed")
        return item, _public_revision(row), content

    @staticmethod
    def _cleanup_fingerprint(owner: tuple[str, str], artifact_id: UUID, expected_version: int, operation: str) -> str:
        return hashlib.sha256(json.dumps({
            "artifactId": str(artifact_id), "owner": list(owner),
            "operation": operation, "expectedVersion": expected_version,
        }, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()

    async def admit_delete(self, issuer: str, subject: str, artifact_id: UUID, *, expected_version: int, idempotency_key: str, trace_context: GeneratedArtifactTraceContext | None = None) -> GeneratedArtifact:
        """Admit deletion and return; object-store work is executed by the worker."""

        async def admit() -> object:
            owner = _owner(issuer, subject)
            fingerprint = self._cleanup_fingerprint(owner, artifact_id, expected_version, "delete")
            return await self.repository.begin_delete(
                owner, artifact_id, expected_version=expected_version,
                idempotency_key=idempotency_key, idempotency_fingerprint=fingerprint,
            )

        return await self._admission(admit, trace_context)

    async def admit_retry_cleanup(self, issuer: str, subject: str, artifact_id: UUID, *, expected_version: int, idempotency_key: str, trace_context: GeneratedArtifactTraceContext | None = None) -> GeneratedArtifact:
        return await self._admit_cleanup(issuer, subject, artifact_id, "retry_cleanup", expected_version=expected_version, idempotency_key=idempotency_key, trace_context=trace_context)

    async def admit_reconcile_cleanup(self, issuer: str, subject: str, artifact_id: UUID, *, expected_version: int, idempotency_key: str, trace_context: GeneratedArtifactTraceContext | None = None) -> GeneratedArtifact:
        return await self._admit_cleanup(issuer, subject, artifact_id, "reconcile_cleanup", expected_version=expected_version, idempotency_key=idempotency_key, trace_context=trace_context)

    async def _admit_cleanup(self, issuer: str, subject: str, artifact_id: UUID, operation: str, *, expected_version: int, idempotency_key: str, trace_context: GeneratedArtifactTraceContext | None) -> GeneratedArtifact:
        async def admit() -> object:
            owner = _owner(issuer, subject)
            fingerprint = self._cleanup_fingerprint(owner, artifact_id, expected_version, operation)
            return await self.repository.admit_cleanup(
                owner, artifact_id, expected_version=expected_version,
                operation=operation, idempotency_key=idempotency_key,
                idempotency_fingerprint=fingerprint,
            )

        return await self._admission(admit, trace_context)

    async def _admission(self, admit: Callable[[], Awaitable[object]], trace_context: GeneratedArtifactTraceContext | None) -> GeneratedArtifact:
        """Run one deletion admission and record its single admission metric."""
        started = monotonic()
        result: GeneratedArtifact | None = None
        error_class: str | None = None
        outcome = "rejected"
        try:
            result = cast(GeneratedArtifact, await admit())
            return result
        except TimeoutError:
            outcome = "timeout"
            error_class = "timeout"
            raise
        except GeneratedArtifactConflict:
            error_class = "conflict"
            raise
        except GeneratedArtifactValidationError:
            error_class = "validation_failed"
            raise
        except Exception:
            outcome = "unknown"
            error_class = "settlement_unknown"
            raise
        finally:
            self._metric("artifact.delete", "success" if result is not None else outcome, (monotonic() - started) * 1000, deletion=True, dependency="core_postgresql", error_class=error_class, **_trace_kwargs(trace_context), operation="admission")

    async def resume_pending_cleanup(self, issuer: str, subject: str, *, limit: int = 20, trace_context: GeneratedArtifactTraceContext | None = None) -> list[GeneratedArtifact]:
        """Claim durable cleanup admissions and execute them after a restart."""
        started = monotonic()
        results: list[GeneratedArtifact] = []
        error_class: str | None = None
        outcome = "success"
        try:
            owner = _owner(issuer, subject)
            works = await self.repository.claim_pending_cleanup(owner, limit=limit)
            for work in works:
                if work.claim_token is None:
                    raise GeneratedArtifactConflict("cleanup claim is missing a token")
                results.append(await self._settle_cleanup(
                    issuer, subject, work.artifact_id, expected_version=work.expected_version,
                    idempotency_key=work.idempotency_key, operation=work.operation,
                    idempotency_fingerprint=work.fingerprint,
                    claim_token=work.claim_token, trace_context=trace_context,
                ))
            return results
        except TimeoutError:
            outcome = "timeout"
            error_class = "timeout"
            raise
        except GeneratedArtifactConflict:
            outcome = "rejected"
            error_class = "conflict"
            raise
        except Exception:
            outcome = "unknown"
            error_class = "settlement_unknown"
            raise
        finally:
            self._metric("artifact.delete", outcome if error_class is not None else "success", (monotonic() - started) * 1000, deletion=True, dependency="core_postgresql", error_class=error_class, **_trace_kwargs(trace_context), operation="claim")

    async def _settle_cleanup(
        self,
        issuer: str,
        subject: str,
        artifact_id: UUID,
        *,
        expected_version: int,
        idempotency_key: str,
        operation: str,
        idempotency_fingerprint: str | None = None,
        claim_token: str,
        trace_context: GeneratedArtifactTraceContext | None = None,
    ) -> GeneratedArtifact:
        started = monotonic()
        outcome = "failed"
        error_class: str | None = None
        dependency = "garage_port"
        phase = "reconciliation" if operation == "reconcile_cleanup" else "settlement"
        owner = _owner(issuer, subject)

        async def settle_state(lifecycle: str, failure_code: str | None) -> GeneratedArtifact:
            """Settle via the repository; the outer boundary owns telemetry."""

            return cast(
                GeneratedArtifact,
                await self.repository.set_cleanup_state(
                    owner,
                    artifact_id,
                    expected_version=expected_version,
                    lifecycle=lifecycle,
                    failure_code=failure_code,
                    idempotency_key=idempotency_key,
                    operation=operation,
                    idempotency_fingerprint=idempotency_fingerprint
                    or f"{operation}:{expected_version}",
                    claim_token=claim_token,
                ),
            )
        item: GeneratedArtifact | None = None
        try:
            # Fence the worker before any replay or provider access.  A
            # terminal receipt never bypasses claim ownership or lease expiry
            # checks; the provider fences below are repeated immediately
            # before every read/delete because claims may be replaced while a
            # worker is running.
            await self.repository.renew_cleanup_claim(
                owner, artifact_id, operation=operation, claim_token=claim_token,
            )
            item = await self.get(issuer, subject, artifact_id)
            if item.lifecycle is GeneratedArtifactLifecycle.DELETED:
                outcome = "success"
                return item
            revisions = [cast(GeneratedArtifactStoredRevision, row) for row in await self.repository.revisions(owner, artifact_id)]
            for row in revisions:
                try:
                    if operation == "reconcile_cleanup":
                        try:
                            await self.repository.renew_cleanup_claim(
                                owner, artifact_id, operation=operation,
                                claim_token=claim_token,
                            )
                            existing = await self._read(row.object_key)
                        except GeneratedArtifactNotFound:
                            continue
                        if not _matches_integrity(existing, row.sha256, row.byte_count):
                            raise GeneratedArtifactStorageError("artifact integrity verification failed")
                        # Reconciliation is deliberately read-only.  A present
                        # object means the provider state is not settled; only
                        # an explicitly admitted retry may issue destructive I/O.
                        raise GeneratedArtifactStorageError("cleanup object still exists")
                    await self.repository.renew_cleanup_claim(
                        owner, artifact_id, operation=operation,
                        claim_token=claim_token,
                    )
                    await self.object_store.delete(row.object_key)
                except FileNotFoundError:
                    continue
            outcome = "success"
            item = await settle_state(GeneratedArtifactLifecycle.DELETED.value, None)
        except GeneratedArtifactCleanupUnknown:
            outcome = "unknown"
            error_class = "cleanup_unknown"
            item = await settle_state(GeneratedArtifactLifecycle.CLEANUP_UNKNOWN.value, "cleanup_unknown")
        except TimeoutError:
            outcome = "failed"
            # A provider timeout leaves a bounded deletion failure admission;
            # the cleanup worker must not claim a terminal lifecycle success.
            outcome = "timeout"
            error_class = "timeout"
            item = await settle_state(GeneratedArtifactLifecycle.DELETION_FAILED.value, "deletion_failed")
        except (GeneratedArtifactStorageError, GeneratedArtifactObjectStoreError, OSError):
            outcome = "failed"
            error_class = "storage_unavailable"
            item = await settle_state(GeneratedArtifactLifecycle.DELETION_FAILED.value, "deletion_failed")
        except (GeneratedArtifactConflict, GeneratedArtifactNotFound):
            error_class = "conflict"
            dependency = "core_postgresql"
            self._metric(
                "artifact.delete", "rejected", (monotonic() - started) * 1000,
                deletion=True, error_class=error_class, dependency=dependency,
                **_trace_kwargs(trace_context),
                operation=phase,
            )
            raise
        except Exception:
            outcome = "unknown"
            error_class = "settlement_unknown"
            dependency = "core_postgresql"
            self._metric(
                "artifact.delete", outcome, (monotonic() - started) * 1000,
                deletion=True, error_class=error_class, dependency=dependency,
                **_trace_kwargs(trace_context),
                operation=phase,
            )
            raise
        try:
            resolved = item
            await self._emit(self._event(resolved, "artifact.deletion_changed"))
            return resolved
        except Exception:
            # Lifecycle delivery is a terminal failure even when the SQL
            # mutation committed; the transactional outbox remains the source
            # of truth for recovery and the invocation must not be reported as
            # a successful delivery.
            outcome = "failed"
            error_class = "delivery_failed"
            raise
        finally:
            self._metric(
                "artifact.delete",
                outcome,
                (monotonic() - started) * 1000,
                deletion=True,
                error_class=error_class,
                dependency="transactional_outbox" if error_class == "delivery_failed" else dependency,
                **_trace_kwargs(trace_context),
                operation=phase,
            )

    async def _read(self, key: str) -> bytes:
        chunks: list[bytes] = []
        total = 0
        try:
            async for chunk in self.object_store.get(key):
                total += len(chunk)
                if total > MAX_ARTIFACT_BYTES:
                    raise GeneratedArtifactStorageError("stored artifact exceeds safety limit")
                chunks.append(chunk)
        except FileNotFoundError as exc:
            raise GeneratedArtifactNotFound("artifact object not found") from exc
        except GeneratedArtifactObjectStoreError:
            raise
        return b"".join(chunks)

    async def _publish_object(self, revision: GeneratedArtifactStoredRevision, encoded: bytes) -> None:
        """Publish immutably and reconcile a provider timeout by verifying a read."""
        put_if_absent = getattr(self.object_store, "put_if_absent", None)
        try:
            if put_if_absent is not None:
                await put_if_absent(
                    revision.object_key,
                    _one(encoded),
                    content_type=revision.media_type,
                    sha256=revision.sha256,
                    byte_count=revision.byte_count,
                )
            else:
                await self.object_store.put_stream(revision.object_key, _one(encoded), content_type=revision.media_type)
        except (GeneratedArtifactObjectStoreError, TimeoutError, OSError, ValueError) as exc:
            try:
                existing = await self._read(revision.object_key)
            except (GeneratedArtifactError, FileNotFoundError) as read_exc:
                raise GeneratedArtifactStorageError("artifact storage unavailable") from read_exc
            if not _matches_integrity(existing, revision.sha256, revision.byte_count):
                raise GeneratedArtifactStorageError("artifact integrity verification failed") from exc
            return
        try:
            existing = await self._read(revision.object_key)
        except GeneratedArtifactError as exc:
            raise GeneratedArtifactStorageError("artifact storage unavailable") from exc
        if not _matches_integrity(existing, revision.sha256, revision.byte_count):
            raise GeneratedArtifactStorageError("artifact integrity verification failed")

    @staticmethod
    def _event(item: GeneratedArtifact, event_type: str) -> GeneratedArtifactLifecycleEvent:
        correlation = uuid5(ARTIFACT_ID_NAMESPACE, f"correlation:{item.id}")
        return GeneratedArtifactLifecycleEvent(item.id, item.version, item.lifecycle, item.current_revision, item.updated_at, event_type, correlation, uuid5(ARTIFACT_ID_NAMESPACE, f"causation:{item.id}:{item.version}"))


def _public_revision(row: GeneratedArtifactStoredRevision) -> GeneratedArtifactRevision:
    """Project a stored revision onto public metadata, dropping the object key."""
    return GeneratedArtifactRevision(
        row.artifact_id, row.revision, row.media_type, row.sha256, row.byte_count,
        row.creator_component, row.previous_revision, row.created_at,
    )


async def _one(value: bytes) -> AsyncIterator[bytes]:
    yield value
