"""Problem responses, fail-closed exception handlers and request trace context."""

from __future__ import annotations

from typing import Any, cast
from uuid import uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from aura_observatory.adapters.query import StorageUnavailableError
from aura_observatory.entrypoints.api import context
from aura_observatory.entrypoints.api.validation import _TRACE_ID_RE


def install_problem_handling(app: FastAPI) -> None:
    """Install the trace middleware and the four Problem handlers, in that order."""

    app.middleware("http")(request_trace_context)
    app.exception_handler(HTTPException)(problem_response)
    app.exception_handler(StorageUnavailableError)(storage_unavailable_response)
    app.exception_handler(Exception)(protected_runtime_problem)
    app.exception_handler(RequestValidationError)(request_validation_problem)


def _request_trace_id(request: Request) -> str:
    """Return the bounded request trace propagated to Problems and spans."""

    existing = getattr(request.state, "trace_id", None)
    if isinstance(existing, str) and _TRACE_ID_RE.fullmatch(existing):
        return existing

    candidate = request.headers.get("x-trace-id")
    if candidate is None:
        traceparent = request.headers.get("traceparent", "")
        parts = traceparent.split("-")
        candidate = parts[1] if len(parts) == 4 else None
    if candidate is not None and _TRACE_ID_RE.fullmatch(candidate):
        request.state.trace_id = candidate
        return candidate
    request.state.trace_id = uuid4().hex
    return request.state.trace_id


async def request_trace_context(request: Request, call_next: Any) -> Response:
    metrics = getattr(getattr(request.app.state, "query", None), "metrics", None)
    trace_context = getattr(metrics, "trace_context", None)
    if callable(trace_context):
        context_manager = cast(Any, trace_context)(_request_trace_id(request))
        with context_manager:
            return await call_next(request)
    return await call_next(request)


async def problem_response(request: Request, exc: HTTPException) -> JSONResponse:
    if request.url.path.startswith("/api/v1/"):
        code = {
            400: "bad_request",
            401: "unauthorized",
            403: "forbidden",
            404: "not_found",
            409: "conflict",
            503: "service_unavailable",
        }.get(exc.status_code, "request_failed")
        detail = {
            400: "invalid request",
            401: "authentication required",
            403: "request not permitted",
            404: "resource not found",
            409: "request conflicts with existing state",
            503: "service unavailable",
        }.get(exc.status_code, "request failed")
        headers = (
            {"Cache-Control": "no-store"}
            if "/inspection" in request.url.path or "/evidence" in request.url.path
            else None
        )
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "code": code,
                "message": detail,
                "retryable": exc.status_code >= 500,
                "traceId": _request_trace_id(request),
            },
            headers=headers,
        )
    return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})


async def storage_unavailable_response(
    request: Request, _exc: StorageUnavailableError
) -> JSONResponse:
    if request.url.path.startswith("/api/v1/"):
        headers = (
            {"Cache-Control": "no-store"}
            if "/inspection" in request.url.path or "/evidence" in request.url.path
            else None
        )
        return JSONResponse(
            status_code=503,
            content={
                "code": "service_unavailable",
                "message": "service unavailable",
                "retryable": True,
                "traceId": _request_trace_id(request),
            },
            headers=headers,
        )
    return JSONResponse(status_code=503, content={"detail": "service unavailable"})


async def protected_runtime_problem(request: Request, _exc: Exception) -> JSONResponse:
    """Fail closed when auth/storage/framework code raises unexpectedly."""

    if request.url.path.startswith("/api/v1/"):
        protected_evidence = "/inspection" in request.url.path or "/evidence" in request.url.path
        return JSONResponse(
            status_code=503,
            content={
                "code": "service_unavailable",
                "message": "service unavailable",
                "retryable": True,
                "traceId": _request_trace_id(request),
            },
            headers={"Cache-Control": "no-store"} if protected_evidence else None,
        )
    raise _exc


async def request_validation_problem(
    request: Request, _exc: RequestValidationError
) -> JSONResponse:
    """Translate framework validation without serializing submitted values."""

    if request.url.path.startswith("/api/v1/"):
        protected = (
            request.url.path == "/api/v1/overview"
            or request.url.path.startswith("/api/v1/runs")
            or request.url.path.startswith("/api/v1/traces")
            or request.url.path.startswith("/api/v1/components")
            or request.url.path.startswith("/api/v1/deployments")
            or request.url.path.startswith("/api/v1/analytics")
            or request.url.path == "/api/v1/automation/workflows/monitoring"
            or request.url.path == "/api/v1/run-comparisons/query"
            or request.url.path == "/api/v1/events"
            or request.url.path.startswith("/api/v1/retention")
        )
        if protected:
            resolved = context.settings(request)
            auth_service = context.auth(request)
            session_id = request.cookies.get(resolved.effective_session_cookie_name)
            session = await auth_service.get_session(session_id)
            if session is None:
                return JSONResponse(
                    status_code=401,
                    content={
                        "code": "unauthorized",
                        "message": "authentication required",
                        "retryable": False,
                        "traceId": _request_trace_id(request),
                    },
                    headers={"Cache-Control": "no-store"}
                    if "/inspection" in request.url.path or "/evidence" in request.url.path
                    else None,
                )
            if resolved.owner_subject and session.principal.subject != resolved.owner_subject:
                return JSONResponse(
                    status_code=403,
                    content={
                        "code": "forbidden",
                        "message": "owner authorization required",
                        "retryable": False,
                        "traceId": _request_trace_id(request),
                    },
                    headers={"Cache-Control": "no-store"}
                    if "/inspection" in request.url.path or "/evidence" in request.url.path
                    else None,
                )
        return JSONResponse(
            status_code=422,
            content={
                "code": "invalid_request",
                "message": "request validation failed",
                "retryable": False,
                "traceId": _request_trace_id(request),
            },
            headers={"Cache-Control": "no-store"}
            if "/inspection" in request.url.path or "/evidence" in request.url.path
            else None,
        )
    return JSONResponse(status_code=422, content={"detail": "request validation failed"})
