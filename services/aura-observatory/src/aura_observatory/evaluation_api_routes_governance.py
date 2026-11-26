# ruff: noqa: E501

"""Owner-only evaluation score, review, qualification, history and deletion routes."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any, cast

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from aura_observatory.evaluation_api_http import _no_store
from aura_observatory.evaluation_api_service import EvaluationApplicationService
from aura_observatory.evaluation_api_validation import (
    _uuid,
    _validate_deletion_request,
    _validate_query_parameters,
)
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationNotFound,
    EvaluationQueryError,
    EvaluationUnavailable,
)


def register_governance_routes(
    app: FastAPI,
    *,
    evaluation: EvaluationApplicationService,
    read_owner: Callable[[Request], Awaitable[Any]],
    command_headers: Callable[..., Awaitable[Any]],
    body: Callable[[Request], Awaitable[dict[str, object]]],
    collection: Callable[..., Awaitable[JSONResponse]],
) -> None:
    """Register the score, review, qualification, history and deletion routes in their original order."""

    @app.get("/api/v1/evaluation/results/{result_id}/scores")
    async def list_scores(
        result_id: str,
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        evaluator_id: str | None = None,
    ) -> JSONResponse:
        _uuid(result_id, "result_id")
        return await collection(
            request,
            "scores",
            cursor,
            page_size,
            {"resultId": result_id, "evaluatorId": evaluator_id},
        )

    @app.post("/api/v1/evaluation/reviews", status_code=201)
    async def create_review(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        try:
            result = await evaluation.create_review(
                await body(request), idempotency_key=idempotency_key
            )
        except EvaluationConflict as exc:
            raise HTTPException(
                status_code=409, detail="request conflicts with existing state"
            ) from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.post("/api/v1/evaluation/qualifications", status_code=201)
    async def qualify(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
        confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=confirmation, idempotency_key=idempotency_key)
        if confirmation != "qualify-judge":
            raise HTTPException(status_code=400, detail="invalid request")
        try:
            result = await evaluation.create_qualification(
                await body(request), idempotency_key=idempotency_key
            )
        except EvaluationConflict as exc:
            raise HTTPException(
                status_code=409, detail="request conflicts with existing state"
            ) from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.post("/api/v1/evaluation/qualifications/{qualification_id}/revoke")
    async def revoke(
        qualification_id: str,
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
        confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=confirmation, idempotency_key=idempotency_key)
        if confirmation != "revoke-qualification":
            raise HTTPException(status_code=400, detail="invalid request")
        try:
            revoke_body = await body(request)
            result = await evaluation.revoke_qualification(
                _uuid(qualification_id, "qualification_id"),
                idempotency_key=cast(str, idempotency_key),
                authorization_record_id=str(revoke_body.get("authorizationRecordId")),
                revoked_at=revoke_body.get("revokedAt"),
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
        return _no_store(result)

    @app.get("/api/v1/evaluation/history")
    async def history(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        resource_type: str | None = None,
        resource_id: str | None = None,
    ) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(
                request, frozenset({"cursor", "page_size", "resource_type", "resource_id"})
            )
            if cursor is not None and len(cursor) > 256:
                raise EvaluationQueryError("cursor is invalid")
            if page_size is not None and len(page_size) > 8:
                raise EvaluationQueryError("page size is invalid")
            if resource_type is not None and len(resource_type) > 128:
                raise EvaluationQueryError("resource type is invalid")
            if resource_id is not None:
                _uuid(resource_id, "resource_id")
            result = await evaluation.list_history(
                cursor=cursor,
                limit=min(200, max(1, int(page_size or "50"))),
                resource_type=resource_type,
                resource_id=resource_id,
            )
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (ValueError, EvaluationQueryError) as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    @app.post("/api/v1/evaluation/deletion-actions", status_code=202)
    async def create_deletion(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
        confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=confirmation, idempotency_key=idempotency_key)
        value = await body(request)
        if confirmation != "DELETE_EVALUATION_ARTIFACTS":
            raise HTTPException(status_code=400, detail="invalid request")
        try:
            _validate_deletion_request(value)
            result = await evaluation.create_deletion(value, cast(str, idempotency_key))
        except EvaluationConflict as exc:
            raise HTTPException(
                status_code=409, detail="request conflicts with existing state"
            ) from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 202)

    @app.get("/api/v1/evaluation/deletion-actions/{action_id}")
    async def get_deletion(action_id: str, request: Request) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource("deletions", _uuid(action_id, "action_id"))
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    # AURA-0096 immutable experiment resources.  These routes deliberately
    # use the same owner/CSRF/idempotency boundary as the existing evaluation
    # commands; the service accepts only closed metadata references.
