"""Owner-only overview, analytics and workflow-monitoring reads."""

from __future__ import annotations

from fastapi import HTTPException, Query, Request
from fastapi.responses import JSONResponse

from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.payloads import _overview_payload
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.entrypoints.api.validation import (
    _parse_bounded_int,
    _parse_utc_z,
    _validate_analytics_inputs,
)
from aura_observatory.query import (
    ANALYTICS_BUCKETS,
    ANALYTICS_FOCUSES,
    AnalyticsRequest,
    analytics_metric_catalogue,
)

router = RouteTable()


@router.get("/api/v1/overview")
async def overview(request: Request) -> JSONResponse:
    await context.owner_session(request)
    return JSONResponse(_overview_payload(await request.app.state.query.overview()))


@router.get("/api/v1/analytics/metrics")
async def analytics_metrics(
    request: Request, focus: str | None = Query(default=None)
) -> JSONResponse:
    await context.owner_session(request)
    if focus is not None and focus not in ANALYTICS_FOCUSES:
        raise HTTPException(status_code=400, detail="invalid request")
    return JSONResponse(analytics_metric_catalogue(focus=focus))


@router.get("/api/v1/analytics/query")
async def analytics_query(
    request: Request,
    metric: str,
    unit: str,
    aggregation: str = "average",
    focus: str = "all",
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    bucket: str = "auto",
    group_by: str = Query(default="none", alias="group_by"),
    component: str | None = None,
    component_version: str | None = None,
    operation: str | None = None,
    deployment: str | None = None,
    environment: str | None = None,
    host: str | None = None,
    service_role: str | None = Query(default=None, alias="service_role"),
    provider: str | None = None,
    outcome: str | None = None,
    error_class: str | None = Query(default=None, alias="error_class"),
    status: str | None = None,
    retrieval_stage: str | None = Query(default=None, alias="retrieval_stage"),
    series_limit: str | None = Query(default=None, alias="series_limit"),
    point_limit: str | None = Query(default=None, alias="point_limit"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_analytics_inputs(
            metric,
            unit,
            aggregation,
            focus,
            bucket,
            group_by,
            component,
            component_version,
            operation,
            deployment,
            environment,
            host,
            service_role,
            provider,
            outcome,
            error_class,
            status,
            retrieval_stage,
        )
        filters = {
            key: value
            for key, value in {
                "component": component,
                "component_version": component_version,
                "operation": operation,
                "deployment": deployment,
                "environment": environment,
                "host": host,
                "service_role": service_role,
                "provider": provider,
                "outcome": outcome,
                "error_class": error_class,
                "status": status,
                "retrieval_stage": retrieval_stage,
            }.items()
            if value is not None
        }
        result = await request.app.state.query.analytics(
            AnalyticsRequest(
                metric=metric,
                unit=unit,
                aggregation=aggregation,
                focus=focus,
                from_time=_parse_utc_z(from_time),
                to_time=_parse_utc_z(to_time),
                bucket=bucket,
                group_by=group_by,
                filters=filters,
                series_limit=_parse_bounded_int(series_limit, default=12, minimum=1, maximum=12),
                point_limit=_parse_bounded_int(point_limit, default=200, minimum=1, maximum=200),
            )
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="invalid analytics query") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/automation/workflows/monitoring")
async def workflow_monitoring(
    request: Request,
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    bucket: str = "auto",
    series_limit: str | None = Query(default=None, alias="series_limit"),
    point_limit: str | None = Query(default=None, alias="point_limit"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        if bucket != "auto" and bucket not in ANALYTICS_BUCKETS:
            raise ValueError("invalid workflow monitoring bucket")
        result = await request.app.state.query.workflow_monitoring(
            from_time=_parse_utc_z(from_time),
            to_time=_parse_utc_z(to_time),
            bucket=bucket,
            series_limit=_parse_bounded_int(series_limit, default=12, minimum=1, maximum=12),
            point_limit=_parse_bounded_int(point_limit, default=200, minimum=1, maximum=200),
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="invalid workflow monitoring query") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})
