# ruff: noqa: E501

"""Owner-only evaluation dataset, suite and evaluator definition routes."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Awaitable, Callable
from time import monotonic
from typing import Any, cast

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from aura_observatory.evaluation_api_http import _no_store
from aura_observatory.evaluation_api_service import EvaluationApplicationService
from aura_observatory.evaluation_api_validation import _uuid, _version
from aura_observatory.evaluation_judges import JudgeError
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationNotFound,
    EvaluationQueryError,
    EvaluationUnavailable,
)


def register_definition_routes(
    app: FastAPI,
    *,
    evaluation: EvaluationApplicationService,
    read_owner: Callable[[Request], Awaitable[Any]],
    command_headers: Callable[..., Awaitable[Any]],
    admission_error_code: Callable[[int], str],
    admission_command_headers: Callable[..., Awaitable[Any]],
    body: Callable[[Request], Awaitable[dict[str, object]]],
    collection: Callable[..., Awaitable[JSONResponse]],
) -> None:
    """Register the dataset, suite and evaluator definition routes in their original order."""

    @app.get("/api/v1/evaluation/datasets")
    async def list_datasets(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
    ) -> JSONResponse:
        return await collection(request, "datasets", cursor, page_size)

    @app.post("/api/v1/evaluation/datasets", status_code=201)
    async def create_dataset(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        value = await body(request)
        try:
            result = await evaluation.create_definition(
                "dataset", value, idempotency_key=idempotency_key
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

    @app.get("/api/v1/evaluation/datasets/{dataset_id}/versions/{resource_version}")
    async def get_dataset(dataset_id: str, resource_version: str, request: Request) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource(
                "datasets",
                _uuid(dataset_id, "dataset_id"),
                _version(resource_version, "resource_version"),
            )
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/datasets/{dataset_id}/versions/{resource_version}/cases")
    async def list_cases(
        dataset_id: str,
        resource_version: str,
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
    ) -> JSONResponse:
        await read_owner(request)
        _uuid(dataset_id, "dataset_id")
        _version(resource_version, "resource_version")
        return await collection(
            request,
            "cases",
            cursor,
            page_size,
            {"dataset": dataset_id, "datasetVersion": resource_version},
        )

    @app.get("/api/v1/evaluation/suites")
    async def list_suites(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        dataset_id: str | None = None,
    ) -> JSONResponse:
        return await collection(request, "suites", cursor, page_size, {"dataset": dataset_id})

    @app.post("/api/v1/evaluation/suites", status_code=201)
    async def create_suite(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        try:
            result = await evaluation.create_definition(
                "suite", await body(request), idempotency_key=idempotency_key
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

    @app.get("/api/v1/evaluation/suites/{suite_id}/versions/{resource_version}")
    async def get_suite(suite_id: str, resource_version: str, request: Request) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource(
                "suites",
                _uuid(suite_id, "suite_id"),
                _version(resource_version, "resource_version"),
            )
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/evaluators")
    async def list_evaluators(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        kind: str | None = None,
    ) -> JSONResponse:
        return await collection(request, "evaluators", cursor, page_size, {"kind": kind})

    @app.post("/api/v1/evaluation/evaluators", status_code=201)
    async def create_local_judge_evaluator(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        admission_started = monotonic()
        await admission_command_headers(
            "local_judge_admission", admission_started, request,
            confirmation=None, idempotency_key=idempotency_key,
        )
        try:
            _uuid(idempotency_key, "idempotency_key")
        except EvaluationQueryError as exc:
            evaluation._record_admission_span(
                operation="local_judge_admission", started=admission_started,
                outcome="rejected", dependency="postgresql", error_code="validation",
            )
            raise HTTPException(status_code=400, detail="invalid request") from exc
        try:
            result = await evaluation.create_local_judge_evaluator(
                await body(request), idempotency_key=cast(str, idempotency_key)
            )
        except HTTPException as exc:
            evaluation._record_admission_span(
                operation="local_judge_admission", started=admission_started,
                outcome="rejected", dependency="postgresql",
                error_code=admission_error_code(exc.status_code),
            )
            raise
        except EvaluationConflict as exc:
            evaluation._record_admission_span(operation="local_judge_admission", started=admission_started, outcome="rejected", dependency="postgresql", error_code="idempotency_conflict")
            raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
        except EvaluationUnavailable as exc:
            evaluation._record_admission_span(operation="local_judge_admission", started=admission_started, outcome="unavailable", dependency="postgresql", error_code="dependency_unavailable")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (EvaluationQueryError, JudgeError) as exc:
            evaluation._record_admission_span(
                operation="local_judge_admission", started=admission_started,
                outcome="rejected", dependency="postgresql", error_code="validation",
            )
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.get("/api/v1/evaluation/evaluators/{evaluator_id}/versions/{resource_version}")
    async def get_evaluator(
        evaluator_id: str, resource_version: str, request: Request
    ) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource(
                "evaluators",
                _uuid(evaluator_id, "evaluator_id"),
                _version(resource_version, "resource_version"),
            )
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)
