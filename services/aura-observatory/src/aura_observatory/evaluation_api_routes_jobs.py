# ruff: noqa: E501

"""Owner-only evaluation evaluation job routes."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any, cast

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from aura_observatory.evaluation_api_http import _no_store
from aura_observatory.evaluation_api_service import EvaluationApplicationService
from aura_observatory.evaluation_api_validation import (
    _uuid,
    _validate_cancel_request,
    _validate_submit_request,
)
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationNotFound,
    EvaluationQueryError,
    EvaluationUnavailable,
)


def register_job_routes(
    app: FastAPI,
    *,
    evaluation: EvaluationApplicationService,
    read_owner: Callable[[Request], Awaitable[Any]],
    command_headers: Callable[..., Awaitable[Any]],
    body: Callable[[Request], Awaitable[dict[str, object]]],
    collection: Callable[..., Awaitable[JSONResponse]],
) -> None:
    """Register the evaluation job routes in their original order."""

    @app.get("/api/v1/evaluation/jobs")
    async def list_jobs(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        status: str | None = None,
        suite_id: str | None = None,
        from_time: str | None = Query(default=None, alias="from"),
        to_time: str | None = Query(default=None, alias="to"),
    ) -> JSONResponse:
        return await collection(
            request,
            "jobs",
            cursor,
            page_size,
            {"status": status, "suite": suite_id, "from": from_time, "to": to_time},
        )

    @app.post("/api/v1/evaluation/jobs", status_code=202)
    async def submit_job(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        try:
            submit_body = await body(request)
            _validate_submit_request(submit_body)
            result = await evaluation.submit_job(submit_body, cast(str, idempotency_key))
        except EvaluationConflict as exc:
            raise HTTPException(
                status_code=409, detail="request conflicts with existing state"
            ) from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 202)

    @app.get("/api/v1/evaluation/jobs/{job_id}")
    async def get_job(job_id: str, request: Request) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource("jobs", _uuid(job_id, "job_id"))
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/jobs/{job_id}/attempts")
    async def list_attempts(
        job_id: str, request: Request, cursor: str | None = None, page_size: str | None = None
    ) -> JSONResponse:
        _uuid(job_id, "job_id")
        return await collection(request, "attempts", cursor, page_size, {"jobId": job_id})

    @app.post("/api/v1/evaluation/jobs/{job_id}/cancel", status_code=202)
    async def cancel_job(
        job_id: str,
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
        confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=confirmation, idempotency_key=idempotency_key)
        if confirmation != "cancel-job":
            raise HTTPException(status_code=400, detail="invalid request")
        try:
            cancel_body = await body(request)
            _validate_cancel_request(cancel_body)
            result = await evaluation.cancel_job(
                _uuid(job_id, "job_id"),
                idempotency_key=idempotency_key,
                reason=str(cancel_body.get("reason", "")),
            )
        except EvaluationConflict as exc:
            raise HTTPException(
                status_code=409, detail="request conflicts with existing state"
            ) from exc
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 202)
