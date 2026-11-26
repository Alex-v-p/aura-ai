"""ARCH-6, Core side: Core's real emitter output conforms to the versioned contracts.

This file imports Aura Core only (never Observatory). It checks that

* Core's OTLP exporter output, projected to the telemetry v2 envelope with the
  attribute mapping the OTLP profile documents, validates against
  ``contracts/telemetry/v2`` (including the ``input_tokens`` measurement), and
* Core run events validate against ``contracts/events/runs/v1/run-events.schema.json``.

The Observatory side lives in ``test_observatory_otlp_fixture_schema.py`` and
decodes the recorded fixture ``fixtures/core-otlp-v2.json``.

Regenerate the fixture after an intended emitter change (from the repository root)::

    uv run python contracts/tests/test_core_emitter_schema.py --regenerate
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from typing import Any
from uuid import uuid4

ROOT = Path(__file__).parents[2]
# Services are not installed packages; mirror Core's own conftest path set-up.
sys.path.insert(0, str(ROOT / "services" / "aura-core" / "src"))

from aura_core.domains.execution.runs.events import new_event  # noqa: E402
from aura_core.platform.telemetry import (  # noqa: E402
    DeploymentMetadata,
    MetadataMetrics,
    OtlpHttpTelemetryExporter,
)
from jsonschema import Draft202012Validator  # noqa: E402

TELEMETRY_V2 = ROOT / "contracts/telemetry/v2/metadata-observation.schema.json"
RUN_EVENTS = ROOT / "contracts/events/runs/v1/run-events.schema.json"
FIXTURE = ROOT / "contracts/tests/fixtures/core-otlp-v2.json"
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


def emit_otlp() -> dict[str, dict[str, Any]]:
    """Return Core's OTLP payloads keyed by signal (``metrics`` and ``traces``)."""

    return asyncio.run(_emit())


def _attrs(entries: list[dict[str, Any]]) -> dict[str, str]:
    return {entry["key"]: entry["value"]["stringValue"] for entry in entries}


_DEPLOYMENT_KEYS = {
    "deployment.id": "deploymentId",
    "deployment.git_commit": "gitCommit",
    "deployment.environment": "environment",
    "host.id": "hostId",
    "deployment.image_version": "imageVersion",
    "deployment.configuration_version": "configurationVersion",
}
_EXECUTION_KEYS = {
    "model_id": "modelId",
    "model_version": "modelVersion",
    "agent_revision": "agentRevision",
    "prompt_bundle_revision": "promptBundleRevision",
    "policy_revision": "policyRevision",
}
_DIMENSION_NAMES = {"token_estimator": "tokenEstimator"}


def _envelope(
    resource: dict[str, Any],
    attributes: list[dict[str, Any]],
    *,
    kind: str,
    value: float,
    observed_at: str,
    trace: dict[str, Any] | None,
) -> dict[str, Any]:
    res = _attrs(resource["attributes"])
    attrs = _attrs(attributes)
    dimensions = {}
    for key, item in attrs.items():
        if key.startswith("aura.dimension."):
            name = key.removeprefix("aura.dimension.")
            dimensions[_DIMENSION_NAMES.get(name, name)] = item
    execution = {
        _EXECUTION_KEYS[key.removeprefix("aura.execution.")]: v
        for key, v in attrs.items()
        if key.startswith("aura.execution.")
    }
    correlation = {
        name: attrs[key]
        for key, name in (("aura.run_id", "runId"), ("aura.conversation_id", "conversationId"))
        if key in attrs
    }
    envelope: dict[str, Any] = {
        "schemaVersion": 2,
        "observationId": attrs["aura.observation_id"],
        "observedAt": observed_at,
        "kind": kind,
        "component": {
            "id": attrs["aura.component_id"],
            "version": attrs["aura.component_version"],
        },
        "operation": attrs["aura.operation"],
        "measurement": {"name": attrs["aura.metric_name"], "value": value},
        "dimensions": dimensions,
        "deployment": {name: res[key] for key, name in _DEPLOYMENT_KEYS.items() if key in res},
        "serviceRole": res["service.role"],
        "capturePolicy": attrs["aura.capture_policy"],
    }
    if trace is not None:
        envelope["trace"] = trace
    if correlation:
        envelope["correlation"] = correlation
    if execution:
        envelope["execution"] = execution
    return envelope


def _project(payloads: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    resource_metrics = payloads["metrics"]["resourceMetrics"][0]
    assert resource_metrics["schemaUrl"] == json.loads(TELEMETRY_V2.read_text("utf-8"))["$id"]
    for metric in resource_metrics["scopeMetrics"][0]["metrics"]:
        for point in metric["gauge"]["dataPoints"]:
            result.append(
                _envelope(
                    resource_metrics["resource"],
                    point["attributes"],
                    kind="metric",
                    value=point["asDouble"],
                    observed_at="2026-01-01T00:00:00Z",
                    trace=None,
                )
            )
    resource_spans = payloads["traces"]["resourceSpans"][0]
    for span in resource_spans["scopeSpans"][0]["spans"]:
        result.append(
            _envelope(
                resource_spans["resource"],
                span["attributes"],
                kind="span",
                value=2.0,
                observed_at="2026-01-01T00:00:00Z",
                trace={"traceId": span["traceId"], "spanId": span["spanId"]},
            )
        )
    return result


def test_core_otlp_output_projects_to_schema_valid_v2_observations() -> None:
    validator = _validator(TELEMETRY_V2)
    observations = _project(emit_otlp())
    assert len(observations) == 3
    for observation in observations:
        errors = [error.message for error in validator.iter_errors(observation)]
        assert errors == [], errors


def test_input_tokens_metric_is_emitted_as_valid_observation() -> None:
    validator = _validator(TELEMETRY_V2)
    (observation,) = [
        item for item in _project(emit_otlp()) if item["measurement"]["name"] == "input_tokens"
    ]
    assert observation["kind"] == "metric"
    assert observation["component"]["id"] == "aura.runtime.model_inference"
    assert observation["measurement"]["value"] == 42
    assert observation["dimensions"]["tokenEstimator"] == "chars_div_4_ceil"
    assert observation["execution"]["modelId"] == "fixture-chat"
    assert observation["execution"]["policyRevision"] == POLICY_REVISION
    assert observation["deployment"]["imageVersion"] == "image-1.0.0"
    assert list(validator.iter_errors(observation)) == []


def test_v2_schema_still_rejects_content_bearing_additions() -> None:
    validator = _validator(TELEMETRY_V2)
    valid = _project(emit_otlp())[0]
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


def test_recorded_fixture_matches_the_current_emitter_shape() -> None:
    """The committed fixture and a fresh emission use the same attribute keys."""

    recorded = json.loads(FIXTURE.read_text(encoding="utf-8"))
    fresh = emit_otlp()

    def keys(payloads: dict[str, dict[str, Any]]) -> set[str]:
        found: set[str] = set()

        def walk(node: Any) -> None:
            if isinstance(node, dict):
                if "key" in node and "value" in node:
                    found.add(node["key"])
                for child in node.values():
                    walk(child)
            elif isinstance(node, list):
                for child in node:
                    walk(child)

        walk(payloads)
        return found

    assert keys(recorded) == keys(fresh), "fixture is stale; regenerate it"


if __name__ == "__main__":
    if "--regenerate" not in sys.argv:
        raise SystemExit("pass --regenerate to rewrite fixtures/core-otlp-v2.json")
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(json.dumps(emit_otlp(), indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"wrote {FIXTURE}")
