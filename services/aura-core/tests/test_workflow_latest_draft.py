"""``latestDraftId``: a workflow that only has a draft can be reopened."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

import pytest
from aura_core.domains.automation.workflows import drafts
from aura_core.domains.automation.workflows.public import (
    OwnerApprovalStep,
    WorkflowDefinition,
    WorkflowPage,
    WorkflowRevision,
    WorkflowRevisionStatus,
)
from aura_core.domains.automation.workflows.repository import MemoryWorkflowRepository
from aura_core.entrypoints.api.routes.workflow_payloads import definition_public

OPENAPI_PATH = Path(__file__).parents[3] / "contracts/openapi/aura-v1.yaml"


def _draft(title: str) -> WorkflowRevision:
    return WorkflowRevision(
        uuid4(), uuid4(), "issuer", "subject", title, (),
        (OwnerApprovalStep(),), status=WorkflowRevisionStatus.DRAFT,
    )  # fmt: skip


def test_contract_adds_an_optional_nullable_latest_draft_id() -> None:
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    schema = cast(dict[str, Any], spec["components"]["schemas"]["WorkflowDefinition"])
    assert schema["properties"]["latestDraftId"]["type"] == ["string", "null"]
    assert "latestDraftId" not in schema["required"]


@pytest.mark.asyncio
async def test_draft_only_workflow_exposes_its_draft_and_publish_clears_it() -> None:
    repository = MemoryWorkflowRepository()
    revision = _draft("Draft only")
    await repository.create_draft(revision, issuer="issuer", subject="subject")

    definition = cast(
        WorkflowDefinition,
        await drafts.get_definition(repository, "issuer", "subject", revision.workflow_id),
    )
    assert definition.latest_revision_id is None
    assert definition.latest_draft_id == revision.id
    assert definition_public(definition)["latestDraftId"] == str(revision.id)
    page = cast(WorkflowPage, await drafts.list_definitions(repository, "issuer", "subject"))
    assert [item.latest_draft_id for item in page.items] == [revision.id]

    published = await repository.publish(
        revision.id, expected_version=1, issuer="issuer", subject="subject"
    )
    after = cast(
        WorkflowDefinition,
        await drafts.get_definition(repository, "issuer", "subject", revision.workflow_id),
    )
    assert after.latest_revision_id == published.id
    assert after.latest_draft_id is None
    assert definition_public(after)["latestDraftId"] is None

    cloned = await repository.clone_draft(
        "issuer", "subject", published.workflow_id,
        revision_id=published.id, expected_definition_version=after.version,
    )  # fmt: skip
    reopened = cast(
        WorkflowDefinition,
        await drafts.get_definition(repository, "issuer", "subject", revision.workflow_id),
    )
    assert reopened.latest_draft_id == cloned.id


@pytest.mark.asyncio
async def test_drafts_of_other_workflows_are_not_mixed_in() -> None:
    repository = MemoryWorkflowRepository()
    first, second = _draft("First"), _draft("Second")
    for revision in (first, second):
        await repository.create_draft(revision, issuer="issuer", subject="subject")
    found = await drafts.latest_draft_ids(
        repository, "issuer", "subject", (first.workflow_id, second.workflow_id)
    )
    assert found == {first.workflow_id: first.id, second.workflow_id: second.id}
    assert await drafts.latest_draft_ids(repository, "issuer", "subject", ()) == {}
