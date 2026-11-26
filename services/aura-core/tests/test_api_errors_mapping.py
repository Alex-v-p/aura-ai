"""Shared API error mapping: domain errors keep their status, internal errors become 500.

Regression for BACK-1 (routes mapped internal ValueError/TypeError to 422 with ``str(exc)``)
and BACK-2 (``unhandled_exception_handler`` never logged).
"""

from __future__ import annotations

import logging
from types import ModuleType, SimpleNamespace
from typing import Any
from uuid import uuid4

import pytest
from aura_core.domains.automation.notifications.public import NotificationNotFound
from aura_core.domains.automation.reminders.public import ReminderValidationError
from aura_core.domains.automation.workflows.public import WorkflowValidationError
from aura_core.entrypoints.api.errors import (
    DomainErrorRule,
    install_error_handlers,
    map_domain_error,
)
from aura_core.entrypoints.api.routes import (
    approvals,
    briefings,
    memories,
    notifications,
    reminders,
    tasks,
    workflows,
)
from aura_core.entrypoints.api.routes.dependencies import require_csrf, require_session
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

INTERNAL_DETAIL = "internal invariant: owner_scope_id mismatch in repository row 42"
ERRORS_LOGGER = "aura_core.entrypoints.api.errors"
ROUTE_MODULES: tuple[ModuleType, ...] = (
    approvals,
    briefings,
    memories,
    notifications,
    reminders,
    tasks,
    workflows,
)


def _session() -> Any:
    return SimpleNamespace(
        principal=SimpleNamespace(issuer="https://issuer.example", subject="owner"),
        csrf_token="csrf",
    )


def _app(state: object) -> FastAPI:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(notifications.router)
    app.include_router(reminders.router)
    app.include_router(workflows.router)
    app.state.aura = state
    app.dependency_overrides[require_session] = _session
    app.dependency_overrides[require_csrf] = _session
    return app


def _client(app: FastAPI) -> TestClient:
    # Starlette re-raises after the 500 handler responds; keep the response instead.
    return TestClient(app, raise_server_exceptions=False)


class _NotificationService:
    def __init__(self, error: Exception) -> None:
        self.error = error
        self.list_calls = 0

    async def list(self, *args: object, **kwargs: object) -> object:
        self.list_calls += 1
        raise self.error

    async def get(self, *args: object, **kwargs: object) -> object:
        raise self.error


class _ReminderService:
    def __init__(self, error: Exception) -> None:
        self.error = error

    async def list(self, *args: object, **kwargs: object) -> object:
        raise self.error


@pytest.mark.parametrize("module", ROUTE_MODULES, ids=lambda module: module.__name__)
@pytest.mark.parametrize("error_type", [ValueError, TypeError, RuntimeError])
def test_route_error_helpers_do_not_translate_internal_errors(
    module: ModuleType, error_type: type[Exception]
) -> None:
    error = error_type(INTERNAL_DETAIL)

    with pytest.raises(error_type) as raised:
        module._error(error)  # pyright: ignore[reportPrivateUsage]

    assert raised.value is error


def test_map_domain_error_keeps_documented_status_and_public_detail() -> None:
    class Missing(LookupError):
        pass

    class Invalid(ValueError):
        pass

    rules = (
        DomainErrorRule((Missing,), 404, "thing not found"),
        DomainErrorRule((Invalid,), 422),
    )

    missing = map_domain_error(Missing("row 7 absent in shard b"), rules)
    invalid = map_domain_error(Invalid("dueAt must be in the future"), rules)

    assert (missing.status_code, missing.detail) == (404, "thing not found")
    assert (invalid.status_code, invalid.detail) == (422, "dueAt must be in the future")
    with pytest.raises(ValueError, match="owner_scope_id"):
        map_domain_error(ValueError(INTERNAL_DETAIL), rules)


def test_route_internal_value_error_returns_generic_500_and_logs(
    caplog: pytest.LogCaptureFixture,
) -> None:
    service = _NotificationService(ValueError(INTERNAL_DETAIL))
    client = _client(_app(SimpleNamespace(notification_service=service)))

    with caplog.at_level(logging.ERROR, logger=ERRORS_LOGGER):
        response = client.get("/api/v1/notifications")

    assert response.status_code == 500
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["code"] == "INTERNAL_ERROR"
    assert body["detail"] == "The request could not be completed."
    assert INTERNAL_DETAIL not in response.text
    records = [record for record in caplog.records if record.name == ERRORS_LOGGER]
    assert len(records) == 1
    record = records[0]
    assert record.levelno == logging.ERROR
    message = record.getMessage()
    assert "method=GET" in message
    assert "path=/api/v1/notifications" in message
    assert f"trace_id={body['traceId']}" in message
    assert "error_class=ValueError" in message
    assert record.exc_info is not None and record.exc_info[1] is service.error


def test_route_internal_type_error_returns_500_not_422() -> None:
    service = _NotificationService(TypeError(INTERNAL_DETAIL))
    client = _client(_app(SimpleNamespace(notification_service=service)))

    response = client.get(f"/api/v1/notifications/{uuid4()}")

    assert response.status_code == 500
    assert INTERNAL_DETAIL not in response.text


def test_domain_not_found_still_maps_to_404() -> None:
    service = _NotificationService(NotificationNotFound("notification row absent"))
    client = _client(_app(SimpleNamespace(notification_service=service)))

    response = client.get(f"/api/v1/notifications/{uuid4()}")

    assert response.status_code == 404
    assert response.json()["detail"] == "notification not found"


def test_domain_validation_error_still_returns_its_422() -> None:
    service = _ReminderService(ReminderValidationError("invalid reminder cursor"))
    client = _client(_app(SimpleNamespace(reminder_service=service)))

    response = client.get("/api/v1/reminders", params={"cursor": "tampered"})

    assert response.status_code == 422
    assert response.json()["detail"] == "invalid reminder cursor"


def test_malformed_client_cursor_is_rejected_before_the_service() -> None:
    service = _NotificationService(AssertionError("service must not be called"))
    client = _client(_app(SimpleNamespace(notification_service=service)))

    response = client.get("/api/v1/notifications", params={"cursor": "not-a-cursor"})

    assert response.status_code == 422
    assert response.json()["detail"] == "invalid notification cursor"
    assert service.list_calls == 0


def test_malformed_workflow_definition_is_a_public_validation_error() -> None:
    body = workflows.CreateWorkflowRequest.model_validate(
        {
            "displayName": "Broken",
            "inputFields": [{"name": "topic", "valueType": "not-a-type"}],
            "steps": [{"kind": "owner_approval"}],
        }
    )

    with pytest.raises(WorkflowValidationError, match="workflow definition is invalid"):
        workflows._workflow_parts(body)  # pyright: ignore[reportPrivateUsage]


def test_unhandled_handler_logs_calendar_paths_too(caplog: pytest.LogCaptureFixture) -> None:
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/api/v1/integrations/calendar/boom")
    async def boom() -> None:
        raise RuntimeError(INTERNAL_DETAIL)

    with caplog.at_level(logging.ERROR, logger=ERRORS_LOGGER):
        response = _client(app).get("/api/v1/integrations/calendar/boom")

    assert response.status_code == 500
    assert INTERNAL_DETAIL not in response.text
    assert [record.name for record in caplog.records].count(ERRORS_LOGGER) == 1


def test_http_exceptions_are_not_logged_as_unhandled(caplog: pytest.LogCaptureFixture) -> None:
    app = FastAPI()
    install_error_handlers(app)

    @app.get("/gone")
    async def gone() -> None:
        raise HTTPException(410, "gone")

    with caplog.at_level(logging.ERROR, logger=ERRORS_LOGGER):
        response = _client(app).get("/gone")

    assert response.status_code == 410
    assert not [record for record in caplog.records if record.name == ERRORS_LOGGER]
