# ruff: noqa: E501

"""Owner-only evaluation experiment, baseline, quality and regression routes."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Awaitable, Callable
from datetime import datetime
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from aura_observatory.evaluation_api_http import _no_store
from aura_observatory.evaluation_api_service import EvaluationApplicationService
from aura_observatory.evaluation_api_validation import _uuid, _validate_query_parameters, _version
from aura_observatory.evaluation_experiments import (
    ExperimentConflict,
    ExperimentError,
    ExperimentNotFound,
    ExperimentUnavailable,
)
from aura_observatory.evaluation_query import EvaluationQueryError, EvaluationUnavailable
from aura_observatory.quality_rollup import collect_quality_rollup


def register_experiment_routes(
    app: FastAPI,
    *,
    evaluation: EvaluationApplicationService,
    read_owner: Callable[[Request], Awaitable[Any]],
    command_headers: Callable[..., Awaitable[Any]],
    body: Callable[[Request], Awaitable[dict[str, object]]],
) -> None:
    """Register the experiment, baseline, quality and regression routes in their original order."""

    @app.get("/api/v1/evaluation/experiments")
    async def list_experiments(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        suite_id: str | None = None,
        state: str | None = None,
    ) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"cursor", "page_size", "suite_id", "state"}))
            if suite_id is not None:
                _uuid(suite_id, "suite_id")
            if state is not None and state not in {"active", "superseded", "deleted"}:
                raise EvaluationQueryError("state is invalid")
            result = await evaluation.experiment_service.list_resources(
                "experiments", cursor=cursor, limit=min(200, max(1, int(page_size or "50"))),
                filters={"suite": suite_id, "state": state},
            )
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (ValueError, ExperimentError) as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    @app.post("/api/v1/evaluation/experiments", status_code=201)
    async def create_experiment(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        try:
            result = await evaluation.create_experiment(await body(request), idempotency_key=idempotency_key)
        except ExperimentConflict as exc:
            raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.get("/api/v1/evaluation/experiments/{experiment_id}")
    async def get_experiment(experiment_id: str, request: Request, version: str) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"version"}))
            _version(version, "version")
            result = await evaluation.experiment_service.get_resource("experiments", experiment_id, version)
        except ExperimentNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/baselines")
    async def list_baselines(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        suite_id: str | None = None,
        experiment_id: str | None = None,
        state: str | None = None,
    ) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"cursor", "page_size", "suite_id", "experiment_id", "state"}))
            for key, value in (("suite_id", suite_id), ("experiment_id", experiment_id)):
                if value is not None:
                    _uuid(value, key)
            if state is not None and state not in {"candidate", "promoted"}:
                raise ExperimentError("state is invalid")
            result = await evaluation.experiment_service.list_resources(
                "baselines", cursor=cursor, limit=min(200, max(1, int(page_size or "50"))),
                filters={"suite": suite_id, "experiment": experiment_id, "state": state},
            )
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (ValueError, ExperimentError) as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    @app.post("/api/v1/evaluation/baselines", status_code=201)
    async def create_baseline(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        try:
            result = await evaluation.create_baseline(await body(request), idempotency_key=idempotency_key)
        except ExperimentConflict as exc:
            raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.get("/api/v1/evaluation/baselines/{baseline_id}")
    async def get_baseline(baseline_id: str, request: Request, version: str) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"version"}))
            _version(version, "version")
            result = await evaluation.experiment_service.get_resource("baselines", baseline_id, version)
        except ExperimentNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.post("/api/v1/evaluation/baselines/{baseline_id}/promotion")
    async def promote_baseline(
        baseline_id: str,
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
        confirmation: str | None = Header(default=None, alias="X-Observatory-Confirmation"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=confirmation, idempotency_key=idempotency_key)
        if confirmation != "PROMOTE_IMMUTABLE_BASELINE":
            raise HTTPException(status_code=400, detail="invalid request")
        try:
            result = await evaluation.promote_baseline(baseline_id, await body(request), idempotency_key=idempotency_key)
        except ExperimentNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except ExperimentConflict as exc:
            raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/quality")
    async def quality_rollup(
        request: Request,
        from_time: str | None = Query(default=None, alias="from"),
        to_time: str | None = Query(default=None, alias="to"),
        bucket: str = "day",
    ) -> JSONResponse:
        """ADR-0021 read-only pass-rate trend and "got worse" rollup."""

        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"from", "to", "bucket"}))
            bounds: list[datetime | None] = []
            for label, value in (("from", from_time), ("to", to_time)):
                if value is None:
                    bounds.append(None)
                    continue
                if len(value) > 40 or not value.endswith("Z"):
                    raise EvaluationQueryError(f"{label} is invalid")
                bounds.append(datetime.fromisoformat(value.replace("Z", "+00:00")))
            result = await collect_quality_rollup(
                evaluation, from_time=bounds[0], to_time=bounds[1], bucket=bucket
            )
            evaluation.record_api_metric("success")
        except (EvaluationUnavailable, ExperimentUnavailable) as exc:
            evaluation.record_api_metric("unavailable")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (ValueError, EvaluationQueryError, ExperimentError) as exc:
            evaluation.record_api_metric("invalid")
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/regressions")
    async def list_regressions(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        experiment_id: str | None = None,
        baseline_id: str | None = None,
        decision: str | None = None,
    ) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"cursor", "page_size", "experiment_id", "baseline_id", "decision"}))
            for key, value in (("experiment_id", experiment_id), ("baseline_id", baseline_id)):
                if value is not None:
                    _uuid(value, key)
            if decision is not None and decision not in {"regressed", "unchanged", "inconclusive", "unavailable", "incompatible"}:
                raise ExperimentError("decision is invalid")
            result = await evaluation.experiment_service.list_resources(
                "regressions", cursor=cursor, limit=min(200, max(1, int(page_size or "50"))),
                filters={"experiment": experiment_id, "baseline": baseline_id, "decision": decision},
            )
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (ValueError, ExperimentError) as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    @app.post("/api/v1/evaluation/regressions", status_code=201)
    async def create_regression(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        await command_headers(request, confirmation=None, idempotency_key=idempotency_key)
        try:
            result = await evaluation.create_regression(await body(request), idempotency_key=idempotency_key)
        except ExperimentConflict as exc:
            raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.get("/api/v1/evaluation/regressions/{regression_id}")
    async def get_regression(regression_id: str, request: Request, version: str) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"version"}))
            _version(version, "version")
            result = await evaluation.experiment_service.get_resource(
                "regressions", regression_id, version
            )
        except ExperimentNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=400, detail="invalid request") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/regressions/{regression_id}/attribution")
    async def get_regression_attribution(
        regression_id: str, request: Request, version: str
    ) -> JSONResponse:
        await read_owner(request)
        try:
            _validate_query_parameters(request, frozenset({"version"}))
            _version(version, "version")
            result = await evaluation.experiment_service.attribution(regression_id, version)
        except ExperimentNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except ExperimentError as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except ExperimentUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)
