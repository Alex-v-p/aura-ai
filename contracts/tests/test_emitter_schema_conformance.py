"""ARCH-6: real emitter output validates against the versioned contract schemas.

Telemetry: Core's OTLP exporter output, decoded by Observatory's OTLP adapter,
must produce observations that satisfy ``contracts/telemetry/v2``. Events: Core
run events must satisfy ``contracts/events/runs/v1/run-events.schema.json``.
These tests fail when an emitter and its schema diverge.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any
from uuid import uuid4

ROOT = Path(__file__).parents[2]
# Services are not installed packages; mirror their own conftest path set-up.
for _service in ("aura-core", "aura-observatory"):
    sys.path.insert(0, str(ROOT / "services" / _service / "src"))

from aura_core.domains.execution.runs.events import new_event  # noqa: E402
from aura_core.platform.telemetry import (  # noqa: E402
    DeploymentMetadata,
    MetadataMetrics,
    OtlpHttpTelemetryExporter,
)
from aura_observatory.otlp import metrics_to_observations, traces_to_observations  # noqa: E402
from jsonschema import Draft202012Validator  # noqa: E402

TELEMETRY_V2 = ROOT / "contracts/telemetry/v2/metadata-observation.schema.json"
RUN_EVENTS = ROOT / "contracts/events/runs/v1/run-events.schema.json"
TRACE_ID = "0123456789abcdef0123456789abcdef"
POLICY_REVISION = str(uuid4())


def _validator(path: Path) -> Draft202012Validator:
    schema = json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


class _CapturingTransport:
    def __init__(self) -> None:
        self.requests: list[tuple[str, dict[str, Any]]] = []

    async def send(
        self, endpoint: str, payload: bytes, credential: str | None, timeout: float
    ) -> None:
        self.requests.append((endpoint, json.loads(payload)))


def _record(metrics: MetadataMetrics) -> None:
    run_id = str(uuid4())
    metrics.observe(
        "aura.runtime.model_inference",
        "input_tokens",
        42,
        token_estimator="chars_div_4_ceil",
        provider="ollama",
        model_id="fixture-chat",
        trace_id=TRACE_ID,
        run_id=run_id,
        conversation_id=str(uuid4()),
        policy_revision_id=POLICY_REVISION,
    )
    metrics.increment(
        "aura.runtime.model_routing",
        "model_routed",
        trace_id=TRACE_ID,
        run_id=run_id,
        provider="ollama",
        model_id="fixture-chat",
    )
    metrics.record_span(
        "aura.runtime.model_routing",
        "model.route",
        2.0,
        trace_id=TRACE_ID,
        span_id="0123456789abcdef",
        parent_span_id=None,
        dependency="model_provider",
        outcome="ok",
        run_id=run_id,
    )


async def _emit() -> dict[str, dict[str, Any]]:
    transport = _CapturingTransport()
    exporter = OtlpHttpTelemetryExporter(
        "http://collector.invalid/v1/observations",
        transport=transport,
        deployment=DeploymentMetadata(
            deployment_id="deploy-contract-test",
            git_commit="0123456789abcdef",
            environment="test",
            host_id="host-a",
            service_role="worker",
            image_version="image-1.0.0",
            configuration_version="config-7",
        ),
    )
    metrics = MetadataMetrics(exporter=exporter)
    _record(metrics)
    await exporter.start()
    assert await metrics.flush() is True
    await exporter.stop()
    return {endpoint.rsplit("/", 1)[-1]: body for endpoint, body in transport.requests}


def _observations() -> list[dict[str, Any]]:
    payloads = asyncio.run(_emit())
    return [
        *metrics_to_observations(payloads["metrics"]),
        *traces_to_observations(payloads["traces"]),
    ]


def test_core_otlp_output_decodes_to_schema_valid_v2_observations() -> None:
    validator = _validator(TELEMETRY_V2)
    observations = _observations()
    assert len(observations) == 3
    for observation in observations:
        assert observation["schemaVersion"] == 2
        assert list(validator.iter_errors(observation)) == []


def test_input_tokens_metric_is_emitted_as_valid_observation() -> None:
    validator = _validator(TELEMETRY_V2)
    (observation,) = [
        item for item in _observations() if item["measurement"]["name"] == "input_tokens"
    ]
    assert observation["kind"] == "metric"
    assert observation["measurement"]["value"] == 42
    assert observation["dimensions"]["tokenEstimator"] == "chars_div_4_ceil"
    assert observation["execution"]["modelId"] == "fixture-chat"
    assert observation["execution"]["policyRevision"] == POLICY_REVISION
    assert observation["deployment"]["imageVersion"] == "image-1.0.0"
    assert list(validator.iter_errors(observation)) == []


def test_v2_schema_still_rejects_content_bearing_additions() -> None:
    validator = _validator(TELEMETRY_V2)
    valid = _observations()[0]
    for mutate in (
        lambda value: value.update(prompt="hello"),
        lambda value: value["dimensions"].update(prompt="hello"),
        lambda value: value.setdefault("execution", {}).update(promptHash="abc"),
        lambda value: value.update(capturePolicy="full"),
    ):
        candidate = json.loads(json.dumps(valid))
        mutate(candidate)
        assert list(validator.iter_errors(candidate)), "mutation should be rejected"


def _event_payloads() -> list[dict[str, Any]]:
    run_id, conversation_id = uuid4(), uuid4()
    specs: list[tuple[str, dict[str, Any]]] = [
        (
            "run.status",
            {
                "status": "running",
                "startedAt": "2026-01-01T00:00:00+00:00",
                "finishedAt": None,
            },
        ),
        ("assistant.delta", {"messageId": str(uuid4()), "offset": 0, "text": "Hi"}),
        ("model.thinking.delta", {"offset": 0, "text": "thinking"}),
        (
            "tool.status",
            {
                "callId": str(uuid4()),
                "toolId": "memory.search",
                "toolVersion": 1,
                "status": "completed",
                "resultCount": 2,
            },
        ),
        (
            "memory.activity",
            {
                "id": str(uuid4()),
                "action": "created",
                "status": "completed",
                "scope": {"type": "user"},
                "candidateId": None,
                "memoryId": str(uuid4()),
                "memoryRevisionId": None,
                "policyRevisionId": None,
                "embeddingGenerationId": None,
                "reconciliationStatus": "pending",
                "occurredAt": "2026-01-01T00:00:00+00:00",
            },
        ),
    ]
    return [
        new_event(event_type, run_id, conversation_id, sequence, data).payload()
        for sequence, (event_type, data) in enumerate(specs, start=1)
    ]


def test_core_run_events_validate_against_run_events_schema() -> None:
    validator = _validator(RUN_EVENTS)
    payloads = _event_payloads()
    assert len(payloads) == 5
    for payload in payloads:
        errors = [error.message for error in validator.iter_errors(payload)]
        assert errors == [], (payload["eventType"], errors)


def test_run_events_schema_rejects_unknown_envelope_and_data_fields() -> None:
    validator = _validator(RUN_EVENTS)
    status = next(p for p in _event_payloads() if p["eventType"] == "run.status")
    for mutate in (
        lambda value: value.update(prompt="x"),
        lambda value: value["data"].update(prompt="x"),
        lambda value: value.update(schemaVersion=2),
    ):
        candidate = json.loads(json.dumps(status))
        mutate(candidate)
        assert list(validator.iter_errors(candidate))
