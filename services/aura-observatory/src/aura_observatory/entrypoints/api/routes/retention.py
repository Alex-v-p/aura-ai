"""Owner-only retention commands and status reads."""

from __future__ import annotations

import logging
import re
from typing import Any, cast

from fastapi import Header, HTTPException, Request, status
from fastapi.responses import JSONResponse

from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.entrypoints.api.validation import _parse_utc_z, _validate_uuid
from aura_observatory.query import RetentionConflictError, RetentionKind, RetentionRequest

_LOGGER = logging.getLogger(context.LOGGER_NAME)

router = RouteTable()


@router.post("/api/v1/retention/actions", status_code=status.HTTP_202_ACCEPTED)
async def create_retention_action(
    request: Request,
    csrf: str | None = Header(default=None, alias="X-CSRF-Token"),
    legacy_csrf: str | None = Header(default=None, alias="X-Observatory-CSRF"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
) -> JSONResponse:
    session = await context.owner_session(request)
    try:
        context.auth(request).require_csrf(
            session, csrf or legacy_csrf, origin=request.headers.get("origin")
        )
        if (
            idempotency_key is None
            or not 16 <= len(idempotency_key) <= 128
            or re.fullmatch(r"[A-Za-z0-9._:-]+", idempotency_key) is None
        ):
            raise ValueError("a valid idempotency key is required")
        raw_body: Any = await request.json()
        if not isinstance(raw_body, dict):
            raise ValueError("retention body contains unsupported fields")
        body = cast(dict[str, Any], raw_body)
        if set(body) - {"action", "cutoff"}:
            raise ValueError("retention body contains unsupported fields")
        action_value = body.get("action")
        if action_value not in {"delete_before", "purge_all"}:
            raise ValueError("retention action is invalid")
        kind = RetentionKind(action_value)
        expected_confirmation = (
            "delete-before" if kind is RetentionKind.DELETE_BEFORE else "purge-all"
        )
        if confirmation is None or confirmation != expected_confirmation:
            raise ValueError("retention confirmation is invalid")
        if kind is RetentionKind.DELETE_BEFORE and "cutoff" not in body:
            raise ValueError("retention cutoff is required")
        if kind is RetentionKind.PURGE_ALL and "cutoff" in body:
            raise ValueError("retention body contains unsupported fields")
        cutoff = _parse_utc_z(body.get("cutoff"))
        action = await request.app.state.query.retention(
            RetentionRequest(
                kind,
                cutoff,
                confirmation,
                idempotency_key or "",
                strict_confirmation=True,
            )
        )
    except RetentionConflictError as exc:
        raise HTTPException(
            status_code=409, detail="idempotency key conflicts with command"
        ) from exc
    except (ValueError, TypeError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="invalid CSRF token") from exc
    except Exception as exc:
        # Storage/provider exceptions may contain SQL, host, or schema
        # details. Keep the browser response fixed and content-free.
        _LOGGER.error("retention action storage failure")
        raise HTTPException(status_code=503, detail="retention storage unavailable") from exc
    return JSONResponse(action.to_dict(), status_code=status.HTTP_202_ACCEPTED)


@router.get("/api/v1/retention/actions/{action_id}")
async def retention_status(action_id: str, request: Request) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_uuid(action_id, "retention action identifier")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    action = await request.app.state.query.retention_status(action_id)
    if action is None:
        raise HTTPException(status_code=404, detail="retention action not found")
    return JSONResponse(action.to_dict())
