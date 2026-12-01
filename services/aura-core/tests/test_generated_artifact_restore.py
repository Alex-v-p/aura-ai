"""Restoring an earlier generated artifact revision as a new latest revision."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from aura_core.bootstrap.artifact_uow import artifact_service
from aura_core.domains.artifacts.generated.ports import GeneratedArtifactObjectStoreError
from aura_core.domains.artifacts.generated.public import (
    RESTORE_COMPONENT,
    GeneratedArtifact,
    GeneratedArtifactConflict,
    GeneratedArtifactNotFound,
    GeneratedArtifactService,
    GeneratedArtifactValidationError,
)
from aura_core.entrypoints.api.errors import install_error_handlers
from aura_core.entrypoints.api.routes import artifacts
from aura_core.entrypoints.api.routes.dependencies import require_csrf, require_session
from fastapi import FastAPI
from fastapi.testclient import TestClient

ISSUER = "https://issuer.example"
SUBJECT = "owner"
TEXT = "text/plain; charset=utf-8"


class RecordingMetrics:
    def __init__(self) -> None:
        self.counts: list[tuple[str, str, dict[str, str]]] = []

    def increment(self, component: str, name: str, **attributes: str) -> None:
        self.counts.append((component, name, attributes))

    def observe(self, component: str, name: str, value: float, **attributes: str) -> None:
        return None

    def record_span(
        self, component: str, operation: str, duration_ms: float, **attributes: object
    ) -> None:
        return None


async def _three_versions(service: GeneratedArtifactService) -> GeneratedArtifact:
    created = await service.create_generated_artifact(
        ISSUER,
        SUBJECT,
        kind="generated_text",
        title="Trip plan",
        media_type=TEXT,
        content="Day one: museum.",
        creator_component="aura.research.synthesis@1",
    )
    second = await service.append_revision(
        ISSUER,
        SUBJECT,
        created.id,
        expected_version=created.version,
        media_type=TEXT,
        content="Day one: park.",
        creator_component="aura.research.synthesis@1",
    )
    return await service.append_revision(
        ISSUER,
        SUBJECT,
        created.id,
        expected_version=second.version,
        media_type=TEXT,
        content="Day one: park and lake.",
        creator_component="aura.research.synthesis@1",
    )


@pytest.mark.asyncio
async def test_restore_appends_new_latest_revision_and_keeps_history() -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    before = await service.revisions(ISSUER, SUBJECT, item.id)

    restored = await service.restore_revision(
        ISSUER,
        SUBJECT,
        item.id,
        revision=1,
        expected_version=item.version,
        idempotency_key=str(uuid4()),
    )

    assert restored.current_revision == 4
    assert restored.version == item.version + 1
    after = await service.revisions(ISSUER, SUBJECT, item.id)
    assert after[:3] == before
    assert after[3].sha256 == before[0].sha256
    assert after[3].creator_component == RESTORE_COMPONENT
    assert after[3].previous_revision == 3
    _, text, _ = await service.preview(ISSUER, SUBJECT, item.id)
    assert text == "Day one: museum."


@pytest.mark.asyncio
async def test_restore_replay_with_same_key_returns_stored_result() -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    key = str(uuid4())
    first = await service.restore_revision(
        ISSUER, SUBJECT, item.id, revision=2, expected_version=item.version, idempotency_key=key
    )
    replay = await service.restore_revision(
        ISSUER, SUBJECT, item.id, revision=2, expected_version=item.version, idempotency_key=key
    )
    assert replay.current_revision == first.current_revision == 4
    assert replay.version == first.version
    assert len(await service.revisions(ISSUER, SUBJECT, item.id)) == 4
    with pytest.raises(GeneratedArtifactConflict):
        await service.restore_revision(
            ISSUER, SUBJECT, item.id, revision=1, expected_version=item.version, idempotency_key=key
        )


@pytest.mark.asyncio
async def test_restore_replay_does_not_read_content(monkeypatch: pytest.MonkeyPatch) -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    key = str(uuid4())
    first = await service.restore_revision(
        ISSUER, SUBJECT, item.id, revision=1, expected_version=item.version, idempotency_key=key
    )

    async def unavailable(_key: str) -> bytes:
        raise GeneratedArtifactObjectStoreError("storage down")

    monkeypatch.setattr(service, "_read", unavailable)
    replay = await service.restore_revision(
        ISSUER, SUBJECT, item.id, revision=1, expected_version=item.version, idempotency_key=key
    )
    assert replay.current_revision == first.current_revision == 4
    assert replay.version == first.version
    assert len(await service.revisions(ISSUER, SUBJECT, item.id)) == 4


@pytest.mark.asyncio
async def test_restore_rejects_stale_current_missing_and_foreign() -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    with pytest.raises(GeneratedArtifactConflict):
        await service.restore_revision(
            ISSUER,
            SUBJECT,
            item.id,
            revision=1,
            expected_version=item.version - 1,
            idempotency_key=str(uuid4()),
        )
    with pytest.raises(GeneratedArtifactConflict):
        await service.restore_revision(
            ISSUER,
            SUBJECT,
            item.id,
            revision=3,
            expected_version=item.version,
            idempotency_key=str(uuid4()),
        )
    with pytest.raises(GeneratedArtifactNotFound):
        await service.restore_revision(
            ISSUER,
            SUBJECT,
            item.id,
            revision=9,
            expected_version=item.version,
            idempotency_key=str(uuid4()),
        )
    with pytest.raises(GeneratedArtifactNotFound):
        await service.restore_revision(
            "https://other.example",
            SUBJECT,
            item.id,
            revision=1,
            expected_version=item.version,
            idempotency_key=str(uuid4()),
        )
    with pytest.raises(GeneratedArtifactValidationError):
        await service.restore_revision(
            ISSUER,
            SUBJECT,
            item.id,
            revision=0,
            expected_version=item.version,
            idempotency_key=str(uuid4()),
        )
    assert len(await service.revisions(ISSUER, SUBJECT, item.id)) == 3


@pytest.mark.asyncio
async def test_restore_of_deleted_artifact_is_conflict() -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    pending = await service.admit_delete(
        ISSUER, SUBJECT, item.id, expected_version=item.version, idempotency_key=str(uuid4())
    )
    with pytest.raises(GeneratedArtifactConflict):
        await service.restore_revision(
            ISSUER,
            SUBJECT,
            item.id,
            revision=1,
            expected_version=pending.version,
            idempotency_key=str(uuid4()),
        )


@pytest.mark.asyncio
async def test_rejected_restore_records_metadata_only_metric() -> None:
    metrics = RecordingMetrics()
    service = artifact_service(testing=True, metrics=metrics)
    item = await _three_versions(service)
    metrics.counts.clear()
    with pytest.raises(GeneratedArtifactConflict):
        await service.restore_revision(
            ISSUER,
            SUBJECT,
            item.id,
            revision=3,
            expected_version=item.version,
            idempotency_key=str(uuid4()),
        )
    assert metrics.counts == [
        (
            "aura.artifacts.persistence@1",
            "artifact_write_outcome_count",
            {
                "operation": "artifact.revision_write",
                "outcome": "rejected",
                "dependency": "core_postgresql",
                "error_class": "conflict",
            },
        )
    ]
    attributes = " ".join(str(value) for _, _, attrs in metrics.counts for value in attrs.values())
    assert str(item.id) not in attributes
    assert "Trip plan" not in attributes


def _session() -> Any:
    return SimpleNamespace(
        principal=SimpleNamespace(issuer=ISSUER, subject=SUBJECT), csrf_token="csrf"
    )


def _client(service: GeneratedArtifactService) -> TestClient:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(artifacts.router)
    app.state.aura = SimpleNamespace(artifact_service=service)
    app.dependency_overrides[require_session] = _session
    app.dependency_overrides[require_csrf] = _session
    return TestClient(app, raise_server_exceptions=False)


def _url(artifact_id: UUID, revision: int | str) -> str:
    return f"/api/v1/artifacts/{artifact_id}/revisions/{revision}/restorations"


@pytest.mark.asyncio
async def test_restore_route_returns_created_detail() -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    client = _client(service)
    key = str(uuid4())
    response = client.post(
        _url(item.id, 1), json={"expectedVersion": item.version}, headers={"Idempotency-Key": key}
    )
    assert response.status_code == 201
    assert response.headers["Cache-Control"] == "no-store"
    body = response.json()
    assert body["currentRevision"] == 4
    assert body["revision"]["creatorComponent"] == RESTORE_COMPONENT
    assert "objectKey" not in str(body)
    replay = client.post(
        _url(item.id, 1), json={"expectedVersion": item.version}, headers={"Idempotency-Key": key}
    )
    assert replay.status_code == 201
    assert replay.json()["currentRevision"] == 4


@pytest.mark.asyncio
async def test_restore_route_rejects_bad_requests() -> None:
    service = artifact_service(testing=True)
    item = await _three_versions(service)
    client = _client(service)
    body = {"expectedVersion": item.version}
    key = {"Idempotency-Key": str(uuid4())}
    assert client.post(_url(item.id, 1), json=body).status_code == 422
    assert client.post(_url(item.id, 0), json=body, headers=key).status_code == 422
    assert client.post(_url(item.id, 1), json={}, headers=key).status_code == 422
    assert client.post(_url(uuid4(), 1), json=body, headers=key).status_code == 404
    assert client.post(_url(item.id, 9), json=body, headers=key).status_code == 404
    assert client.post(_url(item.id, 3), json=body, headers=key).status_code == 409
    assert len(await service.revisions(ISSUER, SUBJECT, item.id)) == 3
