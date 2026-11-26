# ruff: noqa: E501

"""Owner-only evaluation result, artifact, review-list and capture-authorization routes."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

import tempfile
from collections.abc import AsyncIterator, Awaitable, Callable
from time import monotonic
from typing import Any, cast

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse

from aura_observatory.evaluation_api_http import _multipart_upload, _no_store
from aura_observatory.evaluation_api_payloads import (
    _contains_prohibited_content,
    _ProhibitedContentScanner,
    _validate_artifact_upload_metadata,
)
from aura_observatory.evaluation_api_service import EvaluationApplicationService
from aura_observatory.evaluation_api_validation import _UPLOAD_MAX_BYTES, _uuid
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationNotFound,
    EvaluationQueryError,
    EvaluationUnavailable,
)
from aura_observatory.evaluation_storage import ArtifactStorageError


def register_evidence_routes(
    app: FastAPI,
    *,
    evaluation: EvaluationApplicationService,
    read_owner: Callable[[Request], Awaitable[Any]],
    admission_error_code: Callable[[int], str],
    artifact_error_dependency: Callable[[str], str],
    admission_command_headers: Callable[..., Awaitable[Any]],
    body: Callable[[Request], Awaitable[dict[str, object]]],
    collection: Callable[..., Awaitable[JSONResponse]],
) -> None:
    """Register the result, artifact, review-list and capture-authorization routes in their original order."""

    @app.get("/api/v1/evaluation/results")
    async def list_results(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        job_id: str | None = None,
        status: str | None = None,
    ) -> JSONResponse:
        return await collection(
            request, "results", cursor, page_size, {"jobId": job_id, "status": status}
        )

    @app.get("/api/v1/evaluation/artifacts")
    async def list_artifacts(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        job_id: str | None = None,
        result_id: str | None = None,
        deletion_status: str | None = None,
    ) -> JSONResponse:
        return await collection(
            request,
            "artifacts",
            cursor,
            page_size,
            {"jobId": job_id, "resultId": result_id, "deletionStatus": deletion_status},
        )

    @app.get("/api/v1/evaluation/reviews")
    async def list_reviews(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        result_id: str | None = None,
        calibration_id: str | None = None,
    ) -> JSONResponse:
        return await collection(
            request,
            "reviews",
            cursor,
            page_size,
            {"resultId": result_id, "calibrationId": calibration_id},
        )

    @app.get("/api/v1/evaluation/calibrations")
    async def list_calibrations(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        eligibility: str | None = None,
    ) -> JSONResponse:
        return await collection(
            request, "calibrations", cursor, page_size, {"eligibility": eligibility}
        )

    @app.get("/api/v1/evaluation/qualifications")
    async def list_qualifications(
        request: Request,
        cursor: str | None = None,
        page_size: str | None = None,
        state: str | None = None,
    ) -> JSONResponse:
        return await collection(request, "qualifications", cursor, page_size, {"state": state})

    @app.get("/api/v1/evaluation/results/{result_id}")
    async def get_result(result_id: str, request: Request) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource("results", _uuid(result_id, "result_id"))
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.get("/api/v1/evaluation/artifacts/{artifact_id}")
    async def get_artifact(artifact_id: str, request: Request) -> JSONResponse:
        await read_owner(request)
        try:
            result = await evaluation.get_resource(
                "artifacts", _uuid(artifact_id, "artifact_id")
            )
        except EvaluationNotFound as exc:
            raise HTTPException(status_code=404, detail="resource not found") from exc
        except EvaluationUnavailable as exc:
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        return _no_store(result)

    @app.post("/api/v1/evaluation/artifacts", status_code=201)
    async def create_artifact(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        admission_started = monotonic()
        await admission_command_headers(
            "artifact_admission", admission_started, request,
            confirmation=None, idempotency_key=idempotency_key,
        )
        try:
            _uuid(idempotency_key, "idempotency_key")
            metadata, content = await _multipart_upload(request)
        except EvaluationQueryError as exc:
            evaluation._record_admission_span(
                operation="artifact_admission", started=admission_started,
                outcome="rejected", dependency="garage", error_code="validation",
            )
            raise HTTPException(status_code=400, detail="invalid request") from exc
        except HTTPException as exc:
            evaluation._record_admission_span(
                operation="artifact_admission", started=admission_started,
                outcome="rejected", dependency="garage",
                error_code=admission_error_code(exc.status_code),
            )
            raise
        try:
            normalized = _validate_artifact_upload_metadata(metadata)
            media_type = cast(str, normalized["mediaType"])

            async def stream() -> AsyncIterator[bytes]:
                scanner = _ProhibitedContentScanner(media_type)
                with tempfile.SpooledTemporaryFile(
                    max_size=64 * 1024, mode="w+b"
                ) as staged:
                    async for chunk in content:
                        scanner.feed(chunk)
                        if scanner.rejected:
                            raise ArtifactStorageError("authorization_required")
                        staged.write(chunk)
                    scanner.finish()
                    if scanner.rejected:
                        raise ArtifactStorageError("authorization_required")
                    staged.seek(0)
                    payload = staged.read(_UPLOAD_MAX_BYTES + 1)
                    if len(payload) > _UPLOAD_MAX_BYTES:
                        raise ArtifactStorageError("artifact_limit_exceeded")
                    try:
                        if _contains_prohibited_content(payload, media_type):
                            raise ArtifactStorageError("authorization_required")
                    except EvaluationQueryError as exc:
                        raise ArtifactStorageError("authorization_required") from exc
                    staged.seek(0)
                    while True:
                        chunk = staged.read(64 * 1024)
                        if not chunk:
                            break
                        yield chunk

            result = await evaluation.create_artifact(
                normalized,
                stream(),
                idempotency_key=cast(str, idempotency_key),
            )
        except ArtifactStorageError as exc:
            evaluation._record_admission_span(operation="artifact_admission", started=admission_started, outcome="rejected", dependency=artifact_error_dependency(exc.failure_code), error_code=exc.failure_code)
            if exc.failure_code in {"artifact_limit_exceeded", "artifact_limit"}:
                raise HTTPException(status_code=413, detail="request too large") from exc
            if exc.failure_code in {"unsupported_media"}:
                raise HTTPException(status_code=415, detail="unsupported media") from exc
            if exc.failure_code in {"idempotency_conflict", "artifact_state_conflict"}:
                raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
            raise HTTPException(status_code=422, detail="invalid request") from exc
        except EvaluationUnavailable as exc:
            evaluation._record_admission_span(operation="artifact_admission", started=admission_started, outcome="unavailable", dependency="garage", error_code="dependency_unavailable")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except EvaluationQueryError as exc:
            evaluation._record_admission_span(operation="artifact_admission", started=admission_started, outcome="rejected", dependency="garage", error_code="validation")
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)

    @app.post("/api/v1/evaluation/capture-authorizations", status_code=201)
    async def create_capture_authorization(
        request: Request,
        idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    ) -> JSONResponse:
        admission_started = monotonic()
        await admission_command_headers(
            "capture_authorization_admission", admission_started, request,
            confirmation=None, idempotency_key=idempotency_key,
        )
        try:
            key = _uuid(idempotency_key, "idempotency_key")
            request_body = await body(request)
        except HTTPException as exc:
            evaluation._record_admission_span(
                operation="capture_authorization_admission", started=admission_started,
                outcome="rejected", dependency="postgresql",
                error_code=admission_error_code(exc.status_code),
            )
            raise
        except EvaluationQueryError as exc:
            evaluation._record_admission_span(
                operation="capture_authorization_admission", started=admission_started,
                outcome="rejected", dependency="postgresql", error_code="validation",
            )
            raise HTTPException(status_code=400, detail="invalid request") from exc
        try:
            result = await evaluation.create_capture_authorization(request_body, idempotency_key=key)
        except EvaluationConflict as exc:
            evaluation._record_admission_span(operation="capture_authorization_admission", started=admission_started, outcome="rejected", dependency="postgresql", error_code="idempotency_conflict")
            raise HTTPException(status_code=409, detail="request conflicts with existing state") from exc
        except EvaluationUnavailable as exc:
            evaluation._record_admission_span(operation="capture_authorization_admission", started=admission_started, outcome="unavailable", dependency="postgresql", error_code="dependency_unavailable")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except ArtifactStorageError as exc:
            evaluation._record_admission_span(operation="capture_authorization_admission", started=admission_started, outcome="rejected", dependency="postgresql", error_code="validation")
            raise HTTPException(status_code=422, detail="invalid request") from exc
        return _no_store(result, 201)
