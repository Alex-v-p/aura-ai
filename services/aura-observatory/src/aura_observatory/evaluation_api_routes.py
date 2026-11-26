# ruff: noqa: E501

"""Owner-only evaluation HTTP registration: shared request guards and the live stream."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from time import monotonic
from typing import Any, cast

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

from aura_observatory.evaluation_api_http import _no_store
from aura_observatory.evaluation_api_routes_definitions import register_definition_routes
from aura_observatory.evaluation_api_routes_evidence import register_evidence_routes
from aura_observatory.evaluation_api_routes_experiments import register_experiment_routes
from aura_observatory.evaluation_api_routes_governance import register_governance_routes
from aura_observatory.evaluation_api_routes_jobs import register_job_routes
from aura_observatory.evaluation_api_service import EvaluationApplicationService
from aura_observatory.evaluation_api_validation import (
    _CONFIRMATIONS,
    _IDEMPOTENCY,
    _timestamp,
    _uuid,
    _validate_query_parameters,
)
from aura_observatory.evaluation_query import EvaluationQueryError, EvaluationUnavailable


def register_evaluation_routes(
    app: FastAPI,
    *,
    owner_session: Callable[[Request], Awaitable[Any]],
    auth_service: Any,
    service: EvaluationApplicationService | None = None,
    resolved: Any | None = None,
) -> EvaluationApplicationService:
    """Register the additive evaluation resources on an existing API app."""

    evaluation = service or EvaluationApplicationService()
    app.state.evaluation = evaluation
    app.state.evaluation_live = evaluation.live

    async def read_owner(request: Request) -> Any:
        return await owner_session(request)

    async def command_headers(
        request: Request, *, confirmation: str | None, idempotency_key: str | None
    ) -> Any:
        session = await owner_session(request)
        csrf = request.headers.get("X-CSRF-Token") or request.headers.get("X-Observatory-CSRF")
        try:
            auth_service.require_csrf(session, csrf, origin=request.headers.get("origin"))
        except PermissionError as exc:
            raise HTTPException(status_code=403, detail="invalid CSRF token") from exc
        if idempotency_key is None or _IDEMPOTENCY.fullmatch(idempotency_key) is None:
            raise HTTPException(status_code=400, detail="invalid request")
        if confirmation is not None and confirmation not in _CONFIRMATIONS:
            raise HTTPException(status_code=400, detail="invalid request")
        return session

    def admission_error_code(status_code: int) -> str:
        return {
            401: "authorization_required",
            403: "authorization_required",
            413: "artifact_limit",
            415: "unsupported_media",
            503: "dependency_unavailable",
        }.get(status_code, "validation")

    def artifact_error_dependency(failure_code: str) -> str:
        """Attribute bounded storage failures to their owning boundary."""

        if failure_code in {
            "authorization_mismatch",
            "artifact_deleting",
            "artifact_state_conflict",
            "database_failure",
            "idempotency_conflict",
        }:
            return "postgresql"
        return "garage"

    async def admission_command_headers(
        operation: str,
        started: float,
        request: Request,
        *,
        confirmation: str | None,
        idempotency_key: str | None,
    ) -> Any:
        try:
            return await command_headers(
                request, confirmation=confirmation, idempotency_key=idempotency_key
            )
        except HTTPException as exc:
            evaluation._record_admission_span(
                operation=operation,
                started=started,
                outcome="rejected",
                dependency="session_store",
                error_code=admission_error_code(exc.status_code),
            )
            raise

    async def body(request: Request) -> dict[str, object]:
        try:
            raw = await request.body()
            if len(raw) > 262_144:
                raise HTTPException(status_code=413, detail="request too large")
            value = json.loads(raw)
        except Exception as exc:
            if isinstance(exc, HTTPException):
                raise
            raise HTTPException(status_code=400, detail="invalid request") from exc
        if not isinstance(value, Mapping):
            raise HTTPException(status_code=422, detail="invalid request")
        return dict(cast(Mapping[str, object], value))

    @app.get("/api/v1/evaluation/events")
    async def evaluation_events(
        request: Request,
        last_event_id: str | None = Header(default=None, alias="Last-Event-ID"),
    ) -> StreamingResponse:
        """Stream only persisted evaluation metadata changes.

        The operational ``/api/v1/events`` stream deliberately remains owned
        by the Observatory health/telemetry query surface.  This dedicated
        stream pages the evaluation ledger exclusively, then keeps polling it
        with bounded heartbeats so worker-side transitions are observable.
        """

        if resolved is not None:
            origin = request.headers.get("origin")
            if origin is not None and origin != resolved.public_origin:
                raise HTTPException(status_code=403, detail="same-origin request required")
        await read_owner(request)
        if last_event_id is not None:
            try:
                _uuid(last_event_id, "last event identifier")
            except EvaluationQueryError as exc:
                raise HTTPException(status_code=400, detail="invalid request") from exc
        stream_session_id = request.cookies.get(
            getattr(resolved, "effective_session_cookie_name", "aura_session")
        )
        preflight_started = monotonic()
        try:
            prefetched_events = await evaluation.live.after(last_event_id, limit=1000)
        except EvaluationUnavailable as exc:
            evaluation.record_live_metric("poll", "unavailable")
            evaluation.record_live_span("live_page", preflight_started, "unavailable", error_code="provider_unavailable")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except Exception as exc:
            evaluation.record_live_metric("poll", "failure")
            evaluation.record_live_span("live_page", preflight_started, "failure", error_code="storage_failure")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        evaluation.record_live_metric("poll", "success")
        evaluation.record_live_span("live_page", preflight_started, "success")

        async def stream() -> AsyncIterator[str]:
            cursor = last_event_id
            pending_events: list[Any] | None = list(prefetched_events)
            # The replay fence closes only after a page smaller than the
            # bounded catch-up limit (or an empty page).  Events after that
            # point are live notifications and are counted separately.
            replaying = True

            async def authorized() -> bool:
                session = await auth_service.get_session(stream_session_id)
                return session is not None and (
                    resolved is None
                    or not resolved.owner_subject
                    or session.principal.subject == resolved.owner_subject
                )

            async def disconnected() -> bool:
                try:
                    return await request.is_disconnected()
                except RuntimeError:
                    return False

            while await authorized() and not await disconnected():
                poll_started = monotonic()
                if pending_events is not None:
                    events = pending_events
                    pending_events = None
                    evaluation.record_live_span("live_replay", poll_started, "success")
                else:
                    try:
                        events = await evaluation.live.after(cursor, limit=1000)
                    except EvaluationUnavailable:
                        evaluation.record_live_metric("poll", "unavailable")
                        evaluation.record_live_span("live_page", poll_started, "unavailable", error_code="provider_unavailable")
                        return
                    except Exception:
                        evaluation.record_live_metric("poll", "failure")
                        evaluation.record_live_span("live_page", poll_started, "failure", error_code="storage_failure")
                        return
                    evaluation.record_live_metric("poll", "success")
                    evaluation.record_live_span("live_page", poll_started, "success")
                if events:
                    for event in events:
                        if await disconnected() or not await authorized():
                            evaluation.record_live_metric("disconnect", "success")
                            return
                        cursor = event.event_id
                        if replaying:
                            evaluation.record_live_replay_metric(event.occurred_at)
                            evaluation.record_live_span("live_replay", poll_started, "success")
                        else:
                            evaluation.record_live_metric("live", "success")
                            evaluation.record_live_span("live", poll_started, "success")
                        yield (
                            f"id: {event.event_id}\n"
                            "event: evaluation.changed\n"
                            "data: "
                            + json.dumps(event.as_sse(), separators=(",", ":"))
                            + "\n\n"
                        )
                    if len(events) >= 1000:
                        continue
                    replaying = False
                else:
                    replaying = False
                if getattr(app.state, "testing", False):
                    yield ": heartbeat\n\n"
                    return
                wait_started = monotonic()
                try:
                    await evaluation.live.wait(timeout=15.0)
                    evaluation.record_live_metric("wait", "success")
                    evaluation.record_live_span("live_wait", wait_started, "success")
                except TimeoutError:
                    evaluation.record_live_metric("wait", "timeout")
                    evaluation.record_live_span("live_wait", wait_started, "timeout", error_code="timeout")
                except EvaluationUnavailable:
                    evaluation.record_live_metric("wait", "unavailable")
                    evaluation.record_live_span("live_wait", wait_started, "unavailable", error_code="provider_unavailable")
                    return
                except Exception:
                    evaluation.record_live_metric("wait", "failure")
                    evaluation.record_live_span("live_wait", wait_started, "failure", error_code="storage_failure")
                    return
                evaluation.record_live_metric("heartbeat", "success")
                if await disconnected() or not await authorized():
                    evaluation.record_live_metric("disconnect", "success")
                    evaluation.record_live_span("live_disconnect", monotonic(), "success")
                    return
                yield ": heartbeat\n\n"
                if getattr(app.state, "testing", False):
                    return

        return StreamingResponse(
            stream(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    async def collection(
        request: Request,
        kind: str,
        cursor: str | None,
        page_size: str | None,
        filters: Mapping[str, object] | None = None,
    ) -> JSONResponse:
        await read_owner(request)
        try:
            query_keys: dict[str, frozenset[str]] = {
                "datasets": frozenset({"cursor", "page_size"}),
                "cases": frozenset({"cursor", "page_size"}),
                "suites": frozenset({"cursor", "page_size", "dataset_id"}),
                "evaluators": frozenset({"cursor", "page_size", "kind"}),
                "jobs": frozenset({"cursor", "page_size", "status", "suite_id", "from", "to"}),
                "attempts": frozenset({"cursor", "page_size"}),
                "results": frozenset({"cursor", "page_size", "job_id", "status"}),
                "scores": frozenset({"cursor", "page_size", "evaluator_id"}),
                "artifacts": frozenset({"cursor", "page_size", "job_id", "result_id", "deletion_status"}),
                "reviews": frozenset({"cursor", "page_size", "result_id", "calibration_id"}),
                "calibrations": frozenset({"cursor", "page_size", "eligibility"}),
                "qualifications": frozenset({"cursor", "page_size", "state"}),
            }
            permitted_query_keys = query_keys.get(kind)
            if permitted_query_keys is None:
                raise EvaluationQueryError("resource kind is invalid")
            _validate_query_parameters(request, permitted_query_keys)
            allowed_filters: dict[str, frozenset[str]] = {
                "datasets": frozenset(),
                "cases": frozenset({"dataset", "datasetVersion"}),
                "suites": frozenset({"dataset"}),
                "evaluators": frozenset({"kind"}),
                "jobs": frozenset({"status", "suite", "from", "to"}),
                "attempts": frozenset({"jobId"}),
                "results": frozenset({"jobId", "status"}),
                "scores": frozenset({"resultId", "evaluatorId"}),
                "artifacts": frozenset({"jobId", "resultId", "deletionStatus"}),
                "reviews": frozenset({"resultId", "calibrationId"}),
                "calibrations": frozenset({"eligibility"}),
                "qualifications": frozenset({"state"}),
                "deletions": frozenset(),
            }
            permitted = allowed_filters.get(kind)
            if permitted is None or any(key not in permitted for key in (filters or {})):
                raise EvaluationQueryError("filter is invalid")
            if cursor is not None and len(cursor) > 256:
                raise EvaluationQueryError("cursor is invalid")
            if page_size is not None and len(page_size) > 8:
                raise EvaluationQueryError("page size is invalid")
            for value in (filters or {}).values():
                if isinstance(value, str) and len(value) > 256:
                    raise EvaluationQueryError("filter is invalid")
            if filters:
                for key in (
                    "dataset", "suite", "jobId", "resultId", "evaluatorId", "calibrationId"
                ):
                    if filters.get(key) is not None:
                        _uuid(filters[key], key)
                if filters.get("status") is not None and filters["status"] not in (
                    {"completed", "cancelled", "failed"}
                    if kind == "results"
                    else {"queued", "running", "succeeded", "failed", "cancelled", "deadline"}
                ):
                    raise EvaluationQueryError("status filter is invalid")
                if kind == "evaluators" and filters.get("kind") not in {
                    None, "deterministic", "local_judge", "human_review"
                }:
                    raise EvaluationQueryError("evaluator kind filter is invalid")
                if kind == "artifacts" and filters.get("deletionStatus") not in {
                    None, "retained", "deletion_queued", "deleting", "deleted", "deletion_failed"
                }:
                    raise EvaluationQueryError("artifact deletion status filter is invalid")
                if filters.get("state") is not None and filters["state"] not in {
                    "qualified", "revoked"
                }:
                    raise EvaluationQueryError("state filter is invalid")
                if filters.get("eligibility") is not None and filters["eligibility"] not in {
                    "eligible", "ineligible"
                }:
                    raise EvaluationQueryError("eligibility filter is invalid")
                for key in ("from", "to"):
                    if filters.get(key) is not None:
                        _timestamp(filters[key], key)
            limit = min(200, max(1, int(page_size or "50")))
            result = await evaluation.list_collection(
                kind, cursor=cursor, limit=limit, filters=filters
            )
            evaluation.record_api_metric("success")
        except EvaluationUnavailable as exc:
            evaluation.record_api_metric("unavailable")
            raise HTTPException(status_code=503, detail="service unavailable") from exc
        except (ValueError, EvaluationQueryError) as exc:
            evaluation.record_api_metric("invalid")
            raise HTTPException(status_code=400, detail="invalid request") from exc
        return _no_store(result)

    # Route registration order is part of the public surface; keep these calls in order.
    register_definition_routes(
        app,
        evaluation=evaluation,
        read_owner=read_owner,
        command_headers=command_headers,
        admission_error_code=admission_error_code,
        admission_command_headers=admission_command_headers,
        body=body,
        collection=collection,
    )
    register_job_routes(
        app,
        evaluation=evaluation,
        read_owner=read_owner,
        command_headers=command_headers,
        body=body,
        collection=collection,
    )
    register_evidence_routes(
        app,
        evaluation=evaluation,
        read_owner=read_owner,
        admission_error_code=admission_error_code,
        artifact_error_dependency=artifact_error_dependency,
        admission_command_headers=admission_command_headers,
        body=body,
        collection=collection,
    )
    register_governance_routes(
        app,
        evaluation=evaluation,
        read_owner=read_owner,
        command_headers=command_headers,
        body=body,
        collection=collection,
    )
    register_experiment_routes(
        app,
        evaluation=evaluation,
        read_owner=read_owner,
        command_headers=command_headers,
        body=body,
    )

    return evaluation
