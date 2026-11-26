"""Unauthenticated liveness and scrape routes."""

from __future__ import annotations

from fastapi import Request
from fastapi.responses import PlainTextResponse

from aura_observatory.entrypoints.api.routing import RouteTable

router = RouteTable()


@router.get("/health")
async def health(request: Request) -> dict[str, str]:
    return {"status": "ok", "service": "aura-observatory"}


@router.get("/metrics", include_in_schema=False)
async def metrics(request: Request) -> PlainTextResponse:
    """Supported scrape surface; values contain metadata-only labels."""

    query = request.app.state.query
    local = query.metrics.prometheus(
        exclude_names={
            "observatory_retention_action_count",
            "observatory_retention_deleted_count",
            "observatory_retention_failure_count",
        }
    )
    persisted = await query.persisted_metric_series()
    return PlainTextResponse(local + query.metrics.prometheus_for_series(persisted))
