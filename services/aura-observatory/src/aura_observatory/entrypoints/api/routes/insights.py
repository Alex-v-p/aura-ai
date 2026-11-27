"""ADR-0021 owner-facing insights, run log and health history reads."""

from __future__ import annotations

from fastapi import HTTPException, Query, Request
from fastapi.responses import JSONResponse

from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.payloads import _health_history_payload
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.entrypoints.api.validation import (
    _parse_bounded_int,
    _parse_history_limit,
    _parse_time,
    _parse_utc_z,
    _validate_cursor,
    _validate_health_cursor,
    _validate_uuid,
)

router = RouteTable()


# ADR-0021 owner-facing insights.  Every response is bounded,
# metadata-only and no-store; error text comes only from a fixed catalogue.
@router.get("/api/v1/insights/health")
async def insights_health(
    request: Request,
    utc_offset_minutes: str | None = Query(default=None, alias="utc_offset_minutes"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        result = await request.app.state.insights.health_summary(
            utc_offset_minutes=_parse_bounded_int(
                utc_offset_minutes, default=0, minimum=-840, maximum=840
            )
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/insights/usage")
async def insights_usage(
    request: Request,
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        result = await request.app.state.insights.usage(
            _parse_utc_z(from_time), _parse_utc_z(to_time)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/insights/model-prices")
async def insights_model_prices(request: Request) -> JSONResponse:
    await context.owner_session(request)
    return JSONResponse(
        await request.app.state.insights.price_table(), headers={"Cache-Control": "no-store"}
    )


@router.get("/api/v1/insights/failures")
async def insights_failures(
    request: Request,
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    limit: str | None = None,
) -> JSONResponse:
    await context.owner_session(request)
    try:
        result = await request.app.state.insights.failures(
            _parse_utc_z(from_time),
            _parse_utc_z(to_time),
            limit=_parse_bounded_int(limit, default=20, minimum=1, maximum=50),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/insights/conversations")
async def insights_conversations(
    request: Request,
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    limit: str | None = None,
) -> JSONResponse:
    await context.owner_session(request)
    try:
        result = await request.app.state.insights.recent_conversations(
            _parse_utc_z(from_time),
            _parse_utc_z(to_time),
            limit=_parse_bounded_int(limit, default=20, minimum=1, maximum=50),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/insights/conversations/{conversation_id}/replay")
async def insights_conversation_replay(
    conversation_id: str,
    request: Request,
    cursor: str | None = None,
    limit: str | None = None,
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_uuid(conversation_id, "conversation identifier")
        _validate_cursor(cursor)
        result = await request.app.state.insights.conversation_replay(
            conversation_id,
            cursor=cursor,
            limit=_parse_bounded_int(limit, default=20, minimum=1, maximum=50),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="conversation not found")
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/runs/{run_id}/log")
async def run_log(run_id: str, request: Request, limit: str | None = None) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_uuid(run_id, "run identifier")
        result = await request.app.state.insights.run_log(
            run_id, limit=_parse_bounded_int(limit, default=200, minimum=1, maximum=500)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="run not found")
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/health/history")
async def health_history(
    request: Request,
    cursor: str | None = None,
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    limit: str | None = None,
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_health_cursor(cursor)
        requested_limit = _parse_history_limit(limit)
        result = await request.app.state.query.health_history(
            cursor=cursor,
            from_time=_parse_time(from_time),
            to_time=_parse_time(to_time),
            limit=requested_limit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    return JSONResponse(_health_history_payload(result))
