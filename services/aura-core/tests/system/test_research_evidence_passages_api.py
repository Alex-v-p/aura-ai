"""GET /api/v1/research/{research_id}/evidence/{source_id} (getResearchEvidencePassages)."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
from aura_core.domains.knowledge.research.public import (
    DEFAULT_BUDGETS,
    ResearchContentState,
    ResearchEvidence,
    ResearchMode,
    ResearchOutcome,
    ResearchStage,
    ResearchTask,
)
from fastapi import FastAPI

from conftest import owner_client

NOW = datetime(2026, 11, 20, 9, tzinfo=UTC)


def _evidence(task_id: UUID, excerpts: tuple[str, ...], *, label: str) -> ResearchEvidence:
    return ResearchEvidence(
        uuid4(),
        task_id,
        label,
        "https://example.com/orchard-report",
        "Example Orchard Review",
        NOW,
        "text/html",
        "static",
        None,
        excerpts,
        "a" * 64,
        "#harvest",
    )


def _store(
    api_app: FastAPI,
    issuer: str,
    subject: str,
    evidence_excerpts: tuple[tuple[str, ...], ...],
    *,
    state: ResearchContentState = ResearchContentState.ACTIVE,
) -> ResearchTask:
    task_id = uuid4()
    evidence = tuple(
        _evidence(task_id, excerpts, label=f"Orchard source {index}")
        for index, excerpts in enumerate(evidence_excerpts)
    )
    task = ResearchTask(
        task_id,
        issuer,
        subject,
        "How did the fictional orchard harvest go?",
        ResearchMode.AUTO,
        ResearchStage.TERMINAL,
        ResearchOutcome.COMPLETED,
        state,
        4,
        NOW,
        NOW,
        NOW,
        DEFAULT_BUDGETS[ResearchMode.AUTO],
        evidence=evidence,
    )
    api_app.state.aura.research_service.repository.tasks[task.id] = task
    return task


@pytest.mark.asyncio
async def test_source_excerpts_are_returned_for_the_owner_and_not_cached(
    api_app: FastAPI,
) -> None:
    client, session = await owner_client(api_app)
    try:
        task = _store(
            api_app,
            session.principal.issuer,
            session.principal.subject,
            (("Apples ripened early.",), ("  Pears were late.  ", "", "Plums were sweet.")),
        )
        source = task.evidence[1]

        response = await client.get(f"/api/v1/research/{task.id}/evidence/{source.source_id}")

        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json() == {
            "sourceId": str(source.source_id),
            "label": "Orchard source 1",
            "url": "https://example.com/orchard-report",
            "publisher": "Example Orchard Review",
            "retrievedAt": NOW.isoformat(),
            "locator": "#harvest",
            "excerpts": ["Pears were late.", "Plums were sweet."],
            "truncated": False,
        }
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_source_excerpts_are_bounded_and_flag_truncation(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        owner = (session.principal.issuer, session.principal.subject)
        many = tuple(f"Fictional orchard note {index}." for index in range(10))
        long = ("x" * 5_000, "Short note.")
        within = tuple(f"Note {index}." for index in range(8))
        task = _store(api_app, *owner, (many, long, within))

        def url(index: int) -> str:
            return f"/api/v1/research/{task.id}/evidence/{task.evidence[index].source_id}"

        dropped = (await client.get(url(0))).json()
        cut = (await client.get(url(1))).json()
        exact = (await client.get(url(2))).json()

        assert dropped["excerpts"] == list(many[:8])
        assert dropped["truncated"] is True
        assert [len(item) for item in cut["excerpts"]] == [4_000, len("Short note.")]
        assert cut["truncated"] is True
        assert exact["excerpts"] == list(within)
        assert exact["truncated"] is False
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_unknown_foreign_and_deleted_sources_are_not_found(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        issuer, subject = session.principal.issuer, session.principal.subject
        task = _store(api_app, issuer, subject, (("Apples ripened early.",),))
        foreign = _store(api_app, issuer, "someone-else", (("Private foreign note.",),))
        deleted = _store(
            api_app,
            issuer,
            subject,
            (("Deleted orchard note.",),),
            state=ResearchContentState.DELETED,
        )

        unknown_source = await client.get(f"/api/v1/research/{task.id}/evidence/{uuid4()}")
        unknown_task = await client.get(
            f"/api/v1/research/{uuid4()}/evidence/{task.evidence[0].source_id}"
        )
        foreign_source = await client.get(
            f"/api/v1/research/{foreign.id}/evidence/{foreign.evidence[0].source_id}"
        )
        cross_task = await client.get(
            f"/api/v1/research/{task.id}/evidence/{foreign.evidence[0].source_id}"
        )
        deleted_source = await client.get(
            f"/api/v1/research/{deleted.id}/evidence/{deleted.evidence[0].source_id}"
        )
        bad_id = await client.get(f"/api/v1/research/{task.id}/evidence/not-a-uuid")

        for response in (unknown_source, unknown_task, foreign_source, cross_task, deleted_source):
            assert response.status_code == 404
            assert "note" not in response.text.casefold()
        assert unknown_source.json().get("detail") == "research source not found"
        assert deleted_source.json().get("detail") == "research source not found"
        assert bad_id.status_code == 422
    finally:
        await client.aclose()


@pytest.mark.asyncio
async def test_source_excerpt_dependency_failure_is_safe_503(api_app: FastAPI) -> None:
    client, session = await owner_client(api_app)
    try:
        task = _store(
            api_app,
            session.principal.issuer,
            session.principal.subject,
            (("Apples ripened early.",),),
        )

        async def unavailable(*_: object, **__: object) -> list[ResearchEvidence]:
            raise RuntimeError("private database detail")

        api_app.state.aura.research_service.evidence = unavailable

        response = await client.get(
            f"/api/v1/research/{task.id}/evidence/{task.evidence[0].source_id}"
        )

        assert response.status_code == 503
        assert response.json().get("detail") == "research operation failed"
        assert "private database detail" not in response.text
        assert "Apples" not in response.text
    finally:
        await client.aclose()
