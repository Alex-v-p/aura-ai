"""Owner-only run, run-evidence and trace routes."""
# ruff: noqa: E501

from __future__ import annotations

import hashlib
import tempfile
from collections.abc import AsyncIterator
from typing import cast

from fastapi import Header, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, StreamingResponse

from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.payloads import (
    _run_detail_payload,
    _run_page_payload,
    _trace_payload,
)
from aura_observatory.entrypoints.api.routing import RouteTable
from aura_observatory.entrypoints.api.validation import (
    _parse_bounded_int,
    _parse_detail_limit,
    _parse_limit,
    _parse_time,
    _validate_cursor,
    _validate_run_filter_inputs,
    _validate_trace_id,
    _validate_uuid,
)
from aura_observatory.query import RunFilters
from aura_observatory.run_evidence import (
    MAX_EVIDENCE_BYTES,
    EvidenceUnavailable,
    record_component_span,
)

router = RouteTable()


@router.get("/api/v1/runs")
async def runs(
    request: Request,
    status_filter: str | None = Query(default=None, alias="status"),
    component: str | None = None,
    model: str | None = None,
    deployment: str | None = None,
    from_time: str | None = Query(default=None, alias="from"),
    to_time: str | None = Query(default=None, alias="to"),
    cursor: str | None = None,
    limit: str | None = Query(default=None),
    page_size: str | None = Query(default=None, alias="page_size"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_run_filter_inputs(status_filter, component, model, deployment)
        filters = RunFilters(
            status=status_filter,
            component=component,
            model=model,
            deployment=deployment,
            from_time=_parse_time(from_time),
            to_time=_parse_time(to_time),
        )
        raw_limit = page_size if page_size is not None else limit
        requested_limit = _parse_limit(raw_limit)
        _validate_cursor(cursor)
        result = await request.app.state.query.runs(filters, cursor=cursor, limit=requested_limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    return JSONResponse(_run_page_payload(result))

@router.get("/api/v1/runs/{run_id}")
async def run_detail(
    run_id: str,
    request: Request,
    cursor: str | None = None,
    page_size: str | None = Query(default=None, alias="page_size"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_uuid(run_id, "run identifier")
        _validate_cursor(cursor)
        result = await request.app.state.query.run_detail(
            run_id, cursor=cursor, limit=_parse_detail_limit(page_size)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="run not found")
    return JSONResponse(_run_detail_payload(result))

@router.get("/api/v1/runs/{run_id}/inspection")
async def run_inspection(
    run_id: str,
    request: Request,
    cursor: str | None = None,
    page_size: str | None = Query(default=None, alias="page_size"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_uuid(run_id, "run identifier")
        result = await request.app.state.run_evidence.inspect(
            run_id, cursor=cursor, page_size=_parse_bounded_int(page_size, default=250, minimum=1, maximum=1000)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    except (EvidenceUnavailable, RuntimeError) as exc:
        raise HTTPException(status_code=503, detail="service unavailable") from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail="service unavailable") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="run not found")
    return JSONResponse(result, headers={"Cache-Control": "no-store"})

@router.get("/api/v1/runs/{run_id}/evidence/{evidence_id}")
async def run_evidence(
    run_id: str, evidence_id: str, request: Request
) -> StreamingResponse:
    await context.owner_session(request)
    manifest = None
    stream_started = context.monotonic()
    try:
        _validate_uuid(run_id, "run identifier")
        _validate_uuid(evidence_id, "evidence identifier")
        manifest, stream = await request.app.state.run_evidence_repository.stream(run_id, evidence_id)
        if manifest.digest is None or manifest.byte_count < 0 or manifest.byte_count > MAX_EVIDENCE_BYTES:
            raise ValueError("invalid evidence manifest")
        spool = tempfile.SpooledTemporaryFile(max_size=MAX_EVIDENCE_BYTES, mode="w+b")
        total = 0
        hasher = hashlib.sha256()
        async for chunk in stream:
            if not isinstance(chunk, bytes) or len(chunk) > 64 * 1024:
                raise ValueError("invalid evidence stream")
            total += len(chunk)
            if total > manifest.byte_count or total > MAX_EVIDENCE_BYTES:
                raise ValueError("evidence stream exceeds manifest")
            hasher.update(chunk)
            spool.write(chunk)
        if total != manifest.byte_count or "sha256:" + hasher.hexdigest() != manifest.digest:
            raise ValueError("evidence digest mismatch")
        spool.seek(0)
        record_component_span(getattr(getattr(request.app.state, "query", None), "metrics", None), component_id="aura.observatory.run_evidence_storage", operation="run_evidence.object_stream", duration_ms=(context.monotonic() - stream_started) * 1000.0, outcome="success", dependency="garage", trace_id=manifest.trace_id, parent_span_id=manifest.parent_span_id, run_id=run_id)
    except FileNotFoundError as exc:
        if manifest is not None:
            record_component_span(getattr(getattr(request.app.state, "query", None), "metrics", None), component_id="aura.observatory.run_evidence_storage", operation="run_evidence.object_stream", duration_ms=(context.monotonic() - stream_started) * 1000.0, outcome="unavailable", dependency="garage", error_code="object_store_unavailable", trace_id=manifest.trace_id, parent_span_id=manifest.parent_span_id, run_id=run_id)
        raise HTTPException(status_code=410, detail="evidence was deleted") from exc
    except KeyError as exc:
        record_component_span(getattr(getattr(request.app.state, "query", None), "metrics", None), component_id="aura.observatory.run_evidence_storage", operation="run_evidence.object_stream", duration_ms=(context.monotonic() - stream_started) * 1000.0, outcome="unavailable", dependency="postgresql", run_id=run_id)
        raise HTTPException(status_code=404, detail="evidence not found") from exc
    except (EvidenceUnavailable, OSError, RuntimeError) as exc:
        record_component_span(getattr(getattr(request.app.state, "query", None), "metrics", None), component_id="aura.observatory.run_evidence_storage", operation="run_evidence.object_stream", duration_ms=(context.monotonic() - stream_started) * 1000.0, outcome="unavailable", dependency="garage", error_code="object_store_unavailable", trace_id=manifest.trace_id if manifest is not None else None, parent_span_id=manifest.parent_span_id if manifest is not None else None, run_id=run_id)
        raise HTTPException(status_code=503, detail="service unavailable") from exc
    except Exception as exc:
        record_component_span(getattr(getattr(request.app.state, "query", None), "metrics", None), component_id="aura.observatory.run_evidence_storage", operation="run_evidence.object_stream", duration_ms=(context.monotonic() - stream_started) * 1000.0, outcome="failure", dependency="garage", error_code="digest_mismatch", trace_id=manifest.trace_id if manifest is not None else None, parent_span_id=manifest.parent_span_id if manifest is not None else None, run_id=run_id)
        raise HTTPException(status_code=503, detail="service unavailable") from exc
    async def bounded_stream() -> AsyncIterator[bytes]:
        try:
            while True:
                chunk = spool.read(64 * 1024)
                if not chunk:
                    break
                yield chunk
        finally:
            spool.close()

    return StreamingResponse(
        bounded_stream(),
        media_type=manifest.media_type,
        headers={
            "Cache-Control": "no-store",
            "Content-Length": str(manifest.byte_count),
            "X-Observatory-Evidence-Digest": manifest.digest or "sha256:" + "0" * 64,
            "X-Content-Type-Options": "nosniff",
        },
    )

@router.delete("/api/v1/runs/{run_id}/evidence", status_code=status.HTTP_202_ACCEPTED)
async def delete_run_evidence(
    run_id: str,
    request: Request,
    csrf: str | None = Header(default=None, alias="X-Observatory-CSRF"),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
) -> JSONResponse:
    session = await context.owner_session(request)
    try:
        _validate_uuid(run_id, "run identifier")
        _validate_uuid(idempotency_key, "idempotency key")
        if confirmation != "DELETE_RUN_EVIDENCE":
            raise ValueError("confirmation required")
        context.auth(request).require_csrf(session, csrf, origin=request.headers.get("origin"))
        result = await request.app.state.run_evidence_deletion.delete(
            run_id, cast(str, idempotency_key)
        )
    except PermissionError as exc:
        raise HTTPException(status_code=403, detail="request not permitted") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    except (EvidenceUnavailable, RuntimeError) as exc:
        raise HTTPException(status_code=503, detail="service unavailable") from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail="service unavailable") from exc
    return JSONResponse(result.as_dict(), status_code=status.HTTP_202_ACCEPTED, headers={"Cache-Control": "no-store"})

@router.get("/api/v1/traces/{trace_id}")
async def trace_detail(
    trace_id: str,
    request: Request,
    cursor: str | None = None,
    page_size: str | None = Query(default=None, alias="page_size"),
) -> JSONResponse:
    await context.owner_session(request)
    try:
        _validate_trace_id(trace_id)
        _validate_cursor(cursor)
        result = await request.app.state.query.trace_detail(
            trace_id, cursor=cursor, limit=_parse_detail_limit(page_size)
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid request") from exc
    if result is None:
        raise HTTPException(status_code=404, detail="trace not found")
    return JSONResponse(_trace_payload(result))
