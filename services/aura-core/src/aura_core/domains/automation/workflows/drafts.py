"""Expose a workflow definition's newest unpublished draft (``latestDraftId``).

A workflow that only has a draft must be reopenable, so definition reads carry
the newest owner-scoped revision still in ``draft`` status (a draft's id is its
revision id).  Publishing turns that revision into ``published``, so after a
publish the field is null until a new draft is cloned.  The lookup lives here
because ``repository.py`` and ``public.py`` are at their size ceilings.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import replace
from typing import Any
from uuid import UUID

from sqlalchemy import select

from .persistence import WorkflowDraftRow, WorkflowRevisionRow
from .public import WorkflowDefinition, WorkflowPage, WorkflowRevisionStatus
from .repository import MemoryWorkflowRepository, SqlWorkflowRepository


async def latest_draft_ids(
    repository: object, issuer: str, subject: str, workflow_ids: Iterable[UUID]
) -> dict[UUID, UUID]:
    """Map each workflow id to its newest live draft id (absent when none)."""

    wanted = set(workflow_ids)
    if not wanted:
        return {}
    if isinstance(repository, MemoryWorkflowRepository):
        revisions = repository._revisions  # pyright: ignore[reportPrivateUsage]
        drafts = repository._drafts  # pyright: ignore[reportPrivateUsage]
        found: dict[UUID, UUID] = {}
        for draft_id in drafts:  # insertion order: the newest draft comes last
            revision = revisions.get(draft_id)
            # ``wanted`` comes from an owner-scoped definition read.
            if (
                revision is not None
                and revision.workflow_id in wanted
                and revision.status is WorkflowRevisionStatus.DRAFT
            ):
                found[revision.workflow_id] = draft_id
        return found
    if isinstance(repository, SqlWorkflowRepository):
        query = (
            select(WorkflowRevisionRow.workflow_id, WorkflowRevisionRow.id)
            .join(WorkflowDraftRow, WorkflowDraftRow.id == WorkflowRevisionRow.id)
            .where(
                WorkflowRevisionRow.workflow_id.in_(wanted),
                WorkflowRevisionRow.principal_issuer == issuer,
                WorkflowRevisionRow.principal_subject == subject,
                WorkflowRevisionRow.status == WorkflowRevisionStatus.DRAFT.value,
                WorkflowDraftRow.deleted_at.is_(None),
            )
            .order_by(
                WorkflowRevisionRow.workflow_id,
                WorkflowRevisionRow.revision_number.desc(),
                WorkflowRevisionRow.created_at.desc(),
            )
        )
        async with repository.sessions() as session:
            rows = (await session.execute(query)).all()
        newest: dict[UUID, UUID] = {}
        for workflow_id, draft_id in rows:
            newest.setdefault(workflow_id, draft_id)
        return newest
    return {}


def _with_draft(item: object, drafts: dict[UUID, UUID]) -> object:
    if isinstance(item, WorkflowDefinition):
        return replace(item, latest_draft_id=drafts.get(item.id))
    return item


async def list_definitions(repository: Any, issuer: str, subject: str, **kwargs: object) -> object:
    page = await repository.list_definitions(issuer, subject, **kwargs)
    if not isinstance(page, WorkflowPage):
        return page
    drafts = await latest_draft_ids(repository, issuer, subject, (x.id for x in page.items))
    items = tuple(_with_draft(item, drafts) for item in page.items)
    return replace(page, items=items)  # type: ignore[arg-type]


async def get_definition(repository: Any, issuer: str, subject: str, workflow_id: UUID) -> object:
    item = await repository.get_definition(issuer, subject, workflow_id)
    drafts = await latest_draft_ids(repository, issuer, subject, (workflow_id,))
    return _with_draft(item, drafts)


__all__ = ["get_definition", "latest_draft_ids", "list_definitions"]
