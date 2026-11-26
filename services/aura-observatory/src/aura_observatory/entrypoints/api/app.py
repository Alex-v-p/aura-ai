"""Thin FastAPI composition root for private metadata ingestion.

``create_app`` composes the services onto ``app.state`` and includes the route
groups from ``entrypoints/api/routes`` in a fixed order; route functions read
their collaborators from ``request.app.state``.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncGenerator, Awaitable, Callable
from contextlib import asynccontextmanager

# Route clocks read ``monotonic`` through this module (see ``context.monotonic``).
from time import monotonic  # noqa: F401
from typing import Any, cast

from fastapi import FastAPI, HTTPException, Request, Response

from aura_observatory.adapters.memory import MemoryObservatoryStore
from aura_observatory.auth import ObservatoryAuth
from aura_observatory.composition import (
    build_auth,
    build_evaluation_api_service,
    build_health_projector,
    build_ingest_service,
)
from aura_observatory.entrypoints.api.payloads import _query_live_event_payload  # noqa: F401
from aura_observatory.entrypoints.api.problems import install_problem_handling
from aura_observatory.entrypoints.api.routes import (
    analytics,
    components,
    events,
    ingest,
    insights,
    operations,
    retention,
    runs,
    system,
)
from aura_observatory.entrypoints.api.routes import auth as auth_routes
from aura_observatory.evaluation_api import register_evaluation_routes
from aura_observatory.ingest import TelemetryIngestService
from aura_observatory.insights import ObservatoryInsightsService, load_price_table
from aura_observatory.query import ObservatoryHealthProjector, ObservatoryQueryService
from aura_observatory.run_evidence import (
    MemoryRunEvidenceRepository,
    RunEvidenceDeletionService,
    RunEvidenceIngestionService,
    RunInspectionService,
)
from aura_observatory.settings import Settings


def create_app(
    settings: Settings | None = None,
    *,
    ingest_service: TelemetryIngestService | None = None,
    auth: ObservatoryAuth | None = None,
    query_store: object | None = None,
    evaluation_service: object | None = None,
    run_evidence_repository: object | None = None,
    run_evidence_ingest: object | None = None,
    run_inspection_service: object | None = None,
    testing: bool = False,
) -> FastAPI:
    """Build the API with an explicit service dependency for deterministic tests."""

    resolved = settings or Settings()
    service, memory_store = _select_ingest_service(resolved, ingest_service, testing=testing)
    auth_service = auth or build_auth(resolved, testing=testing)

    app = FastAPI(title="Aura Observatory API", version="1.0.0", lifespan=lifespan)
    app.state.ingest = service
    app.state.auth = auth_service
    app.state.settings = resolved
    app.state.owner_session = _owner_session_guard(resolved, auth_service)
    install_problem_handling(app)

    _configure_query(app, resolved, query_store, memory_store, testing=testing)
    _configure_run_evidence(
        app,
        resolved,
        run_evidence_repository,
        run_evidence_ingest,
        run_inspection_service,
        testing=testing,
    )
    # Health projection belongs to the API lifecycle, independently of the
    # ingest worker.  Testing compositions opt out by default so unit tests
    # never leak a background task; lifecycle tests can enable it explicitly.
    app.state.health_projector = (
        ObservatoryHealthProjector(app.state.query.health_port)
        if testing or query_store is not None
        else build_health_projector(resolved)
    )
    app.state.background_tasks_enabled = not testing
    app.state.testing = testing
    app.state.health_projector_stop = None
    app.state.health_projector_task = None

    _include_routes(app, resolved, auth_service, evaluation_service, testing=testing)
    return app


@asynccontextmanager
async def lifespan(live_app: FastAPI) -> AsyncGenerator[None]:
    if live_app.state.background_tasks_enabled:
        if live_app.state.health_projector_task is None:
            stop = asyncio.Event()
            live_app.state.health_projector_stop = stop
            live_app.state.health_projector_task = asyncio.create_task(
                live_app.state.health_projector.run(stop)
            )
    try:
        yield
    finally:
        stop = live_app.state.health_projector_stop
        task = live_app.state.health_projector_task
        if stop is not None and task is not None:
            stop.set()
            try:
                await asyncio.wait_for(task, timeout=5.0)
            except TimeoutError, asyncio.CancelledError:
                task.cancel()
                try:
                    await task
                except asyncio.CancelledError:
                    pass
            finally:
                live_app.state.health_projector_stop = None
                live_app.state.health_projector_task = None


def _select_ingest_service(
    resolved: Settings, ingest_service: TelemetryIngestService | None, *, testing: bool
) -> tuple[TelemetryIngestService, MemoryObservatoryStore | None]:
    memory_store: MemoryObservatoryStore | None = None
    if ingest_service is not None:
        service = ingest_service
    elif testing:
        memory_store = MemoryObservatoryStore()
        service = TelemetryIngestService(
            memory_store,
            memory_store,
            credential=resolved.ingest_credential(),
            max_batch_size=resolved.ingest_max_batch_size,
        )
    else:
        service = build_ingest_service(resolved)
    return service, memory_store


def _owner_session_guard(
    resolved: Settings, auth_service: ObservatoryAuth
) -> Callable[[Request], Awaitable[Any]]:
    async def owner_session(request: Request):
        session_id = request.cookies.get(resolved.effective_session_cookie_name)
        session = await auth_service.get_session(session_id)
        if session is None:
            raise HTTPException(status_code=401, detail="authentication required")
        if resolved.owner_subject and session.principal.subject != resolved.owner_subject:
            raise HTTPException(status_code=403, detail="owner authorization required")
        return session

    return owner_session


def _configure_query(
    app: FastAPI,
    resolved: Settings,
    query_store: object | None,
    memory_store: MemoryObservatoryStore | None,
    *,
    testing: bool,
) -> None:
    if query_store is None:
        if testing:
            query_store = memory_store or MemoryObservatoryStore()
            app.state.query = ObservatoryQueryService(query_store)
        else:
            from aura_observatory.composition import build_query_service

            app.state.query = build_query_service(resolved)
    else:
        app.state.query = ObservatoryQueryService(query_store)  # type: ignore[arg-type]
    app.state.insights = ObservatoryInsightsService(
        app.state.query,
        load_price_table(resolved.model_price_table_file, resolved.model_price_table_json),
    )


def _configure_run_evidence(
    app: FastAPI,
    resolved: Settings,
    run_evidence_repository: object | None,
    run_evidence_ingest: object | None,
    run_inspection_service: object | None,
    *,
    testing: bool,
) -> None:
    metrics = app.state.query.metrics
    if run_evidence_repository is not None:
        evidence_repository = run_evidence_repository
        app.state.run_evidence_ingest = run_evidence_ingest or RunEvidenceIngestionService(
            evidence_repository, metrics=metrics
        )
        app.state.run_evidence = run_inspection_service or RunInspectionService(
            evidence_repository, query=app.state.query, metrics=metrics
        )
        app.state.run_evidence_repository = evidence_repository
        app.state.run_evidence_deletion = RunEvidenceDeletionService(
            evidence_repository, metrics=metrics
        )
    elif testing:
        evidence_repository = MemoryRunEvidenceRepository()
        app.state.run_evidence_ingest = RunEvidenceIngestionService(
            evidence_repository, metrics=metrics
        )
        app.state.run_evidence = RunInspectionService(
            evidence_repository, query=app.state.query, metrics=metrics
        )
        app.state.run_evidence_repository = evidence_repository
        app.state.run_evidence_deletion = RunEvidenceDeletionService(
            evidence_repository, metrics=metrics
        )
    else:
        from aura_observatory.composition import build_run_evidence_services

        ingestion_service, inspection_service = build_run_evidence_services(resolved)
        app.state.run_evidence_ingest = ingestion_service
        app.state.run_evidence = inspection_service
        app.state.run_evidence_repository = inspection_service.repository
        app.state.run_evidence_deletion = RunEvidenceDeletionService(
            inspection_service.repository, metrics=metrics
        )


def _include_routes(
    app: FastAPI,
    resolved: Settings,
    auth_service: ObservatoryAuth,
    evaluation_service: object | None,
    *,
    testing: bool,
) -> None:
    """Include every route group; the order is the public route table order."""

    system.router.register(app)
    auth_routes.router.register(app)
    # Evaluation resources reuse the owner-session guard so every route shares
    # the same BFF authorization and CSRF boundary.  The application service
    # remains replaceable for production composition and deterministic test
    # fixtures.  Production always uses the durable PostgreSQL/ClickHouse query
    # port.  Missing optional object-store credentials disable artifact
    # commands at the application boundary; they must never select an
    # in-memory read model.
    selected_evaluation_service = (
        evaluation_service
        if evaluation_service is not None
        else build_evaluation_api_service(resolved)
        if not testing
        else None
    )
    register_evaluation_routes(
        app,
        owner_session=app.state.owner_session,
        auth_service=auth_service,
        service=cast(Any, selected_evaluation_service),
        resolved=resolved,
    )
    _register_operations_routes(app, resolved, testing=testing)
    for group in (analytics, insights, runs, components, events, retention, ingest):
        group.router.register(app)


def _register_operations_routes(app: FastAPI, resolved: Settings, *, testing: bool) -> None:
    """Register additive owner-only operations without widening legacy routes."""
    from aura_observatory.composition import build_operations_services

    app.state.operations = build_operations_services(resolved, testing=testing)
    operations.router.register(app)


def _set_session_cookie(response: Response, settings: Settings, session_id: str) -> None:
    response.set_cookie(
        settings.effective_session_cookie_name,
        session_id,
        max_age=settings.session_ttl_seconds,
        httponly=True,
        secure=settings.secure_cookies,
        samesite="lax",
        path="/",
    )


app = create_app()

__all__ = ["app", "create_app"]
