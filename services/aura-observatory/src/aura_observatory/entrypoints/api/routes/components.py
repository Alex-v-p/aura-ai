"""Owner-only component, run-comparison and deployment reads."""

from __future__ import annotations

import json
from typing import Any, cast

from fastapi import HTTPException, Query, Request
from fastapi.responses import JSONResponse

from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.payloads import (
    _component_collection_payload,
    _deployment_collection_payload,
    _now_iso,
)
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.entrypoints.api.validation import (
    _parse_bounded_int,
    _parse_limit,
    _parse_time,
    _validate_component_id,
    _validate_cursor,
    _validate_safe_label,
    _validate_uuid,
)

router = RouteTable()


@router.get("/api/v1/components")
async def components(
    request: Request,
    cursor: str | None = None,
    page_size: str | None = Query(default=None, alias="page_size"),
    definition_state: str | None = Query(default=None, alias="definition_state"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_cursor(cursor)
        if definition_state is not None and definition_state not in {
            "declared",
            "observed_only",
            "missing",
        }:
            raise ValueError("invalid definition state")
        collection = await request.app.state.query.component_collection(
            definition_state=definition_state,
            cursor=cursor,
            limit=_parse_limit(page_size),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    values = cast(list[dict[str, Any]], collection.get("items", []))
    health = {
        str(value["componentId"]): await request.app.state.query.component_health(
            str(value["componentId"])
        )
        for value in values
    }
    payload = _component_collection_payload(values, health)
    payload["nextCursor"] = collection.get("nextCursor")
    payload["snapshotAt"] = collection.get("snapshotAt") or _now_iso()
    return JSONResponse(payload)


@router.get("/api/v1/components/{component_id:path}/definitions/{component_version}")
async def component_definition(
    component_id: str, component_version: str, request: Request
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_component_id(component_id)
        _validate_safe_label(component_version, "component version")
        definition = await request.app.state.query.component_definition(
            component_id, component_version
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if definition is None:
        raise HTTPException(status_code=404, detail="component definition not found")
    return JSONResponse(definition)


@router.get("/api/v1/components/{component_id:path}/definitions/{component_version}/dependencies")
async def component_dependencies(
    component_id: str,
    component_version: str,
    request: Request,
    depth: str | None = None,
    max_nodes: str | None = Query(default=None, alias="max_nodes"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_component_id(component_id)
        _validate_safe_label(component_version, "component version")
        requested_depth = _parse_bounded_int(depth, default=1, minimum=1, maximum=4)
        requested_nodes = _parse_bounded_int(max_nodes, default=100, minimum=1, maximum=200)
        topology = await request.app.state.query.component_dependencies(
            component_id,
            component_version,
            depth=requested_depth,
            max_nodes=requested_nodes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if topology is None:
        raise HTTPException(status_code=404, detail="component definition not found")
    return JSONResponse(topology)


@router.get("/api/v1/components/{component_id:path}/health")
async def component_health(
    component_id: str,
    request: Request,
    component_version: str | None = Query(default=None, alias="component_version"),
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    point_limit: str | None = Query(default=None, alias="point_limit"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_component_id(component_id)
        _validate_safe_label(component_version, "component version")
        health = await request.app.state.query.component_health(
            component_id,
            from_time=_parse_time(from_time),
            to_time=_parse_time(to_time),
            component_version=component_version,
            point_limit=_parse_bounded_int(point_limit, default=200, minimum=1, maximum=1000),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if health is None:
        raise HTTPException(status_code=404, detail="component not found")
    return JSONResponse(health)


@router.post("/api/v1/run-comparisons/query")
async def compare_runs(request: Request) -> JSONResponse:
    """Return an ephemeral, bounded owner-only comparison snapshot."""

    await context.owner_session(request)
    try:
        body = await request.json()
    except (TypeError, ValueError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if not isinstance(body, dict):
        raise HTTPException(status_code=422, detail="invalid request")
    comparison_body = cast(dict[str, object], body)
    if set(comparison_body) != {"leftRunId", "rightRunId"}:
        raise HTTPException(status_code=422, detail="invalid request")
    left_run_id = comparison_body.get("leftRunId")
    right_run_id = comparison_body.get("rightRunId")
    if not isinstance(left_run_id, str) or not isinstance(right_run_id, str):
        raise HTTPException(status_code=422, detail="invalid request")
    try:
        _validate_uuid(left_run_id, "left run identifier")
        _validate_uuid(right_run_id, "right run identifier")
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=422, detail="invalid request") from exc
    if left_run_id == right_run_id:
        raise HTTPException(status_code=422, detail="invalid request")
    result = await request.app.state.query.compare_runs(left_run_id, right_run_id)
    if result is None:
        raise HTTPException(status_code=404, detail="run not found")
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


@router.get("/api/v1/deployments")
async def deployments(request: Request) -> JSONResponse:
    await context.owner_session(request)
    return JSONResponse(_deployment_collection_payload(await request.app.state.query.deployments()))
