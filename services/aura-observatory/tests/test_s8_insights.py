"""ADR-0021 Observatory insights: usage/cost, failures, run log, health, quality."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

import httpx
import pytest
from aura_observatory.adapters.memory import MemoryObservatoryStore
from aura_observatory.adapters.query import ProductionObservatoryStore
from aura_observatory.auth import (
    MemoryLoginStateBackend,
    MemorySessionBackend,
    ObservatoryAuth,
    Principal,
)
from aura_observatory.contract import MetadataObservation
from aura_observatory.entrypoints.api.app import create_app
from aura_observatory.insights import (
    ERROR_SUMMARIES,
    GENERIC_ERROR_SUMMARY,
    ModelPriceTable,
    ObservatoryInsightsService,
    build_usage_report,
    error_summary,
    parse_price_table,
    usage_rows_from_observations,
)
from aura_observatory.quality_rollup import build_quality_rollup, collect_quality_rollup
from aura_observatory.query import ObservatoryQueryService
from aura_observatory.settings import Settings

OWNER = "owner-subject"
ISSUER = "https://identity.example.invalid/application/o/aura-observatory/"
RUN_A = "00000000-0000-4000-8000-00000000000a"
RUN_B = "00000000-0000-4000-8000-00000000000b"
SECRET_TEXT = "my private question about taxes"
_counter = iter(range(1, 1_000_000))


def _obs(
    at: datetime,
    *,
    component: str = "aura.runtime.model_inference",
    operation: str = "model.infer",
    name: str = "output_tokens",
    value: float = 1.0,
    unit: str = "count",
    dimensions: dict[str, str] | None = None,
    run_id: str | None = RUN_A,
    model_id: str | None = "qwen3:8b",
) -> MetadataObservation:
    payload: dict[str, Any] = {
        "schemaVersion": 2,
        "observationId": f"00000000-0000-4000-8000-{next(_counter):012d}",
        "observedAt": at.isoformat().replace("+00:00", "Z"),
        "kind": "metric",
        "component": {"id": component, "version": "1.0.0"},
        "operation": operation,
        "measurement": {"name": name, "value": value, "unit": unit},
        "dimensions": dimensions if dimensions is not None else {"provider": "ollama"},
        "deployment": {
            "deploymentId": "dev",
            "gitCommit": "abcdef1",
            "environment": "test",
            "hostId": "host",
        },
        "serviceRole": "worker",
        "capturePolicy": "metadata_only",
    }
    if run_id:
        payload["correlation"] = {"runId": run_id}
    if model_id:
        payload["execution"] = {"modelId": model_id}
    return MetadataObservation.from_payload(payload)


def _run(run_id: str, start: datetime, *, failed: bool) -> list[MetadataObservation]:
    status = "failed" if failed else "completed"
    rows = [
        _obs(
            start,
            component="aura.runtime.run_coordinator",
            operation="run.execute",
            name="run_started",
            dimensions={"status": "running"},
            run_id=run_id,
        ),
        _obs(start + timedelta(seconds=1), name="input_tokens", value=400, run_id=run_id),
        _obs(start + timedelta(seconds=2), name="output_tokens", value=100, run_id=run_id),
    ]
    if failed:
        rows.append(
            _obs(
                start + timedelta(seconds=3),
                name="provider_errors",
                dimensions={
                    "outcome": "failed",
                    "errorClass": "provider_unavailable",
                    "dependency": "model_provider",
                },
                run_id=run_id,
            )
        )
    rows += [
        _obs(
            start + timedelta(seconds=4),
            component="aura.runtime.run_coordinator",
            operation="run.execute",
            name="run_status",
            dimensions={"status": status},
            run_id=run_id,
        ),
        _obs(
            start + timedelta(seconds=4),
            component="aura.runtime.run_coordinator",
            operation="run.execute",
            name="run_duration_ms",
            value=4000,
            unit="milliseconds",
            dimensions={"status": status},
            run_id=run_id,
        ),
    ]
    return rows


async def _store(rows: list[MetadataObservation]) -> MemoryObservatoryStore:
    store = MemoryObservatoryStore()
    for row in rows:
        await store.insert_observation(row)
    return store


def test_price_table_is_closed_and_local_models_are_free() -> None:
    table = parse_price_table(
        {"currency": "EUR", "models": {"gpt-x": {"inputPerMillion": 2, "outputPerMillion": 8}}}
    )
    assert table.classify("gpt-x", "openai")[0] == "priced"
    assert table.classify("qwen3:8b", "ollama")[0] == "local"
    assert table.classify("other", "remote")[0] == "unpriced"
    for bad in (
        {"models": {"gpt-x": {"inputPerMillion": -1, "outputPerMillion": 1}}},
        {"models": {"Bad Model": {"inputPerMillion": 1, "outputPerMillion": 1}}},
        {"models": {"gpt-x": {"inputPerMillion": 1}}},
        {"currency": "euro"},
        {"endpoint": "https://example.invalid"},
    ):
        with pytest.raises(ValueError):
            parse_price_table(bad)


def test_usage_report_costs_per_day_and_model() -> None:
    day = datetime(2026, 11, 20, 10, tzinfo=UTC)
    rows = [
        _obs(
            day,
            name="input_tokens",
            value=1_000_000,
            model_id="gpt-x",
            dimensions={"provider": "remote"},
        ),
        _obs(
            day,
            name="output_tokens",
            value=500_000,
            model_id="gpt-x",
            dimensions={"provider": "remote"},
        ),
        _obs(day, name="input_tokens", value=1000),
        _obs(
            day + timedelta(days=1),
            name="output_tokens",
            value=10,
            model_id="mystery",
            dimensions={"provider": "remote"},
        ),
        # Non-usage rows never count.
        _obs(day, name="inference_duration_ms", value=99, unit="milliseconds"),
    ]
    lower, upper = day - timedelta(days=1), day + timedelta(days=3)
    usage = usage_rows_from_observations(rows, lower, upper)
    table = parse_price_table(
        {"models": {"gpt-x": {"inputPerMillion": 2.0, "outputPerMillion": 8.0}}}
    )
    report = build_usage_report(usage, table, lower=lower, upper=upper)
    models = {item["model"]: item for item in cast(list[dict[str, Any]], report["models"])}
    assert models["gpt-x"]["cost"] == 6.0
    assert models["gpt-x"]["pricing"] == "priced"
    assert models["qwen3:8b"]["pricing"] == "local"
    assert models["qwen3:8b"]["cost"] == 0.0
    assert models["mystery"]["cost"] is None
    totals = cast(dict[str, Any], report["totals"])
    assert totals["costComplete"] is False
    assert totals["unpricedModels"] == ["mystery"]
    assert [item["day"] for item in cast(list[dict[str, Any]], report["days"])] == [
        "2026-11-20",
        "2026-11-21",
    ]
    assert report["capturePolicy"] == "metadata_only"


def test_error_summaries_are_fixed_sentences() -> None:
    assert error_summary("provider_unavailable") == ERROR_SUMMARIES["provider_unavailable"]
    assert error_summary("never-seen-class") == GENERIC_ERROR_SUMMARY
    assert error_summary(None) is None
    assert all(value.endswith(".") and len(value) < 120 for value in ERROR_SUMMARIES.values())


@pytest.mark.asyncio
async def test_failures_run_log_and_health_from_reference_store() -> None:
    now = datetime.now(UTC)
    rows = _run(RUN_A, now - timedelta(minutes=10), failed=True)
    rows += _run(RUN_B, now - timedelta(minutes=5), failed=False)
    service = ObservatoryInsightsService(ObservatoryQueryService(await _store(rows)))

    failures = await service.failures()
    items = cast(list[dict[str, Any]], failures["items"])
    assert [item["runId"] for item in items] == [RUN_A]
    assert items[0]["errorClass"] == "provider_unavailable"
    assert items[0]["errorSummary"] == ERROR_SUMMARIES["provider_unavailable"]

    log = await service.run_log(RUN_A, limit=3)
    assert log is not None
    assert log["partial"] is True and log["eventCount"] == 3
    full = await service.run_log(RUN_A)
    assert full is not None
    levels = [event["level"] for event in cast(list[dict[str, Any]], full["events"])]
    assert "error" in levels
    assert cast(dict[str, Any], full["failure"])["errorClass"] == "provider_unavailable"
    assert await service.run_log("00000000-0000-4000-8000-0000000000ff") is None
    with pytest.raises(ValueError):
        await service.run_log("not-a-run")

    health = await service.health_summary(now=now)
    assert health["verdict"] == "needs_look"
    assert "high_failure_rate" in cast(list[str], health["reasons"])
    assert health["today"] == {"answers": 1, "failures": 1, "cancelled": 0}
    assert cast(dict[str, Any], health["speed"])["p50Ms"] == 4000
    assert cast(dict[str, Any], health["freshness"])["stale"] is False
    usage = cast(dict[str, Any], health["usageLast7Days"])
    assert cast(dict[str, Any], usage["totals"])["inputTokens"] == 800
    assert len(cast(list[object], health["needsLook"])) <= 3
    serialized = json.dumps([failures, full, health])
    assert SECRET_TEXT not in serialized
    assert "prompt" not in serialized


@pytest.mark.asyncio
async def test_health_cannot_check_without_fresh_data() -> None:
    service = ObservatoryInsightsService(ObservatoryQueryService(MemoryObservatoryStore()))
    health = await service.health_summary()
    assert health["verdict"] == "cannot_check"
    assert "stale_data" in cast(list[str], health["reasons"])


_OPENAPI = json.loads(
    (Path(__file__).parents[3] / "contracts/openapi/observatory-v1.yaml").read_text(
        encoding="utf-8"
    )
)


def _conforms(value: object, schema: dict[str, Any], path: str = "$") -> None:
    """Small structural checker for the closed shapes these routes return."""

    if "$ref" in schema:
        name = schema["$ref"].rsplit("/", 1)[-1]
        _conforms(value, _OPENAPI["components"]["schemas"][name], path)
        return
    if "oneOf" in schema:
        errors = []
        for option in schema["oneOf"]:
            try:
                _conforms(value, option, path)
                return
            except AssertionError as exc:
                errors.append(str(exc))
        raise AssertionError(f"{path}: no oneOf branch matched: {errors}")
    if "const" in schema:
        assert value == schema["const"], path
    if "enum" in schema:
        assert value in schema["enum"], f"{path}: {value!r}"
    kind = schema.get("type")
    kinds = kind if isinstance(kind, list) else [kind] if kind else []
    if "null" in kinds and value is None:
        return
    if "object" in kinds:
        assert isinstance(value, dict), path
        props = schema.get("properties", {})
        assert set(schema.get("required", [])) <= set(value), f"{path}: missing keys"
        if schema.get("additionalProperties") is False:
            assert set(value) <= set(props), f"{path}: extra {set(value) - set(props)}"
        for key, item in value.items():
            if key in props:
                _conforms(item, props[key], f"{path}.{key}")
    elif "array" in kinds:
        assert isinstance(value, list), path
        assert len(value) <= schema.get("maxItems", 10**9), path
        for index, item in enumerate(value):
            _conforms(item, schema["items"], f"{path}[{index}]")
    elif "string" in kinds:
        assert isinstance(value, str), path
        if "pattern" in schema:
            assert re.fullmatch(schema["pattern"], value) or re.search(schema["pattern"], value), (
                f"{path}: {value!r}"
            )
    elif "integer" in kinds:
        assert isinstance(value, int) and not isinstance(value, bool), path
    elif "number" in kinds:
        assert isinstance(value, (int, float)) and not isinstance(value, bool), path
    elif "boolean" in kinds:
        assert isinstance(value, bool), path


def _response_schema(path: str) -> dict[str, Any]:
    operation = _OPENAPI["paths"][path]["get"]
    return operation["responses"]["200"]["content"]["application/json"]["schema"]


@pytest.mark.asyncio
async def test_insight_routes_are_owner_only_bounded_and_no_store() -> None:
    now = datetime.now(UTC)
    store = await _store(_run(RUN_A, now - timedelta(minutes=3), failed=True))
    settings = Settings(owner_subject=OWNER)
    auth = ObservatoryAuth(settings, MemorySessionBackend(), MemoryLoginStateBackend())
    session_id, _ = await auth.create_session(Principal(ISSUER, OWNER, "Owner"))
    app = create_app(settings, auth=auth, query_store=store, testing=True)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=settings.public_origin,
        cookies={settings.effective_session_cookie_name: session_id},
    ) as client:
        for path, contract_path in (
            ("/api/v1/insights/health", None),
            ("/api/v1/insights/usage", None),
            ("/api/v1/insights/model-prices", None),
            ("/api/v1/insights/failures", None),
            (f"/api/v1/runs/{RUN_A}/log", "/api/v1/runs/{run_id}/log"),
        ):
            response = await client.get(path)
            assert response.status_code == 200, path
            assert response.headers["cache-control"] == "no-store"
            _conforms(response.json(), _response_schema(contract_path or path))
            assert SECRET_TEXT not in response.text
        assert (await client.get("/api/v1/insights/failures?limit=51")).status_code == 400
        assert (await client.get("/api/v1/runs/not-a-uuid/log")).status_code == 400
        missing = "00000000-0000-4000-8000-0000000000ff"
        assert (await client.get(f"/api/v1/runs/{missing}/log")).status_code == 404
        wide = "/api/v1/insights/usage?from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z"
        assert (await client.get(wide)).status_code == 400
    anonymous = create_app(settings, query_store=MemoryObservatoryStore(), testing=True)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=anonymous), base_url=settings.public_origin
    ) as client:
        assert (await client.get("/api/v1/insights/health")).status_code == 401


@pytest.mark.asyncio
async def test_clickhouse_insight_reads_are_parameterized_and_bounded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    statements: list[tuple[str, dict[str, object]]] = []

    async def fake_rows(
        self: ProductionObservatoryStore, statement: str, *, params: dict[str, object] | None = None
    ) -> list[dict[str, Any]]:
        statements.append((statement, dict(params or {})))
        if "GROUP BY day" in statement:
            return [
                {
                    "day": "2026-11-20",
                    "model_id": "qwen3:8b",
                    "provider": "ollama",
                    "measurement_name": "input_tokens",
                    "total": 12,
                    "samples": 2,
                }
            ]
        return []

    monkeypatch.setattr(ProductionObservatoryStore, "_rows", fake_rows)
    store = ProductionObservatoryStore(
        lambda: None, "http://clickhouse.test", database="db", user="u", password="p"
    )
    lower = datetime(2026, 11, 20, tzinfo=UTC)
    upper = lower + timedelta(days=1)
    run_id = "00000000-0000-4000-8000-000000000001' OR 1=1"
    await store.insight_run_observations(run_id, limit=10)
    await store.insight_observations(
        lower, upper, metrics=("run_status",), include_failures=True, limit=11
    )
    usage = await store.insight_usage_rows(lower, upper, limit=5)
    await store.insight_component_rows(lower, upper, limit=5)
    await store.insight_background_rows(lower, upper, metrics=("backlog",), limit=5)
    assert await store.insight_latest_observed_at() is None
    assert usage[0]["total"] == 12
    run_statement, run_params = statements[0]
    assert run_id not in run_statement and run_params["run_id"] == run_id
    assert all("LIMIT" in statement for statement, _ in statements[:-1])
    assert statements[1][1]["from_time"] == "2026-11-20 00:00:00.000"
    with pytest.raises(ValueError):
        await store.insight_observations(
            lower, upper, metrics=("run_status",), include_failures=False, limit=10**9
        )
    service = ObservatoryInsightsService(
        ObservatoryQueryService(MemoryObservatoryStore(), query_port=cast(Any, store)),
        ModelPriceTable(models={}),
    )
    assert service.source is store


def _score(
    at: datetime, outcome: str, suite: str = "11111111-1111-4111-8111-111111111111"
) -> dict[str, Any]:
    return {
        "createdAt": at.isoformat().replace("+00:00", "Z"),
        "outcome": outcome,
        "provenance": {
            "suite": {"resourceId": suite, "resourceVersion": "1"},
            "model": {"modelId": "qwen3", "modelVersion": "8b", "modelDigest": "d"},
        },
    }


def test_quality_rollup_trend_and_got_worse() -> None:
    lower = datetime(2026, 11, 1, tzinfo=UTC)
    upper = lower + timedelta(days=3)
    scores = [
        _score(lower + timedelta(hours=1), "pass"),
        _score(lower + timedelta(hours=2), "pass"),
        _score(lower + timedelta(days=1, hours=1), "pass"),
        _score(lower + timedelta(days=1, hours=2), "fail"),
        _score(lower + timedelta(days=1, hours=3), "inconclusive"),
        _score(lower - timedelta(days=1), "fail"),
    ]
    regression = {
        "regressionId": "22222222-2222-4222-8222-222222222222",
        "createdAt": (lower + timedelta(days=2)).isoformat().replace("+00:00", "Z"),
        "decision": "regressed",
        "experiment": {"resourceId": "e", "resourceVersion": "1"},
        "baseline": {"resourceId": "b", "resourceVersion": "1"},
        "variant": {"variantId": "candidate", "model": {"modelId": "qwen3"}},
        "comparisons": [
            {
                "metric": "accuracy",
                "outcome": "regressed",
                "baselineValue": 0.9,
                "candidateValue": 0.7,
                "difference": -0.2,
                "direction": "higher_is_better",
            }
        ],
        "candidateResultIds": [f"r{index}" for index in range(9)],
    }
    rollup = build_quality_rollup(scores, [regression], lower=lower, upper=upper, bucket="day")
    series = cast(list[dict[str, Any]], rollup["series"])
    assert series[0]["trend"] == "worse"
    assert series[0]["latestPassRate"] == 0.5 and series[0]["previousPassRate"] == 1.0
    assert series[0]["inconclusive"] == 1
    assert cast(dict[str, Any], rollup["overall"])["passRate"] == 0.75
    worse = cast(list[dict[str, Any]], rollup["gotWorse"])
    assert worse[0]["worst"]["metric"] == "accuracy"
    assert len(worse[0]["exampleResultIds"]) == 5
    with pytest.raises(ValueError):
        build_quality_rollup([], [], lower=lower, upper=upper, bucket="hour")


@pytest.mark.asyncio
async def test_quality_rollup_reads_only_public_ports() -> None:
    now = datetime.now(UTC)
    calls: list[str] = []

    class Experiments:
        async def list_resources(self, kind: str, **kwargs: Any) -> dict[str, object]:
            calls.append(f"list:{kind}:{kwargs['filters']['decision']}")
            return {"items": []}

    class Evaluation:
        experiment_service = Experiments()

        async def list_collection(self, kind: str, **kwargs: Any) -> dict[str, object]:
            calls.append(f"collection:{kind}")
            return {"items": [_score(now - timedelta(hours=1), "pass")], "nextCursor": None}

    rollup = await collect_quality_rollup(Evaluation(), from_time=None, to_time=None)
    assert calls == ["collection:scores", "list:regressions:regressed"]
    assert cast(dict[str, Any], rollup["overall"])["passed"] == 1


@pytest.mark.asyncio
async def test_quality_route_is_owner_only_and_validates_inputs() -> None:
    settings = Settings(owner_subject=OWNER)
    auth = ObservatoryAuth(settings, MemorySessionBackend(), MemoryLoginStateBackend())
    session_id, _ = await auth.create_session(Principal(ISSUER, OWNER, "Owner"))
    app = create_app(settings, auth=auth, query_store=MemoryObservatoryStore(), testing=True)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=settings.public_origin,
        cookies={settings.effective_session_cookie_name: session_id},
    ) as client:
        response = await client.get("/api/v1/evaluation/quality")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["series"] == []
        _conforms(response.json(), _response_schema("/api/v1/evaluation/quality"))
        assert (await client.get("/api/v1/evaluation/quality?bucket=hour")).status_code == 400
        assert (await client.get("/api/v1/evaluation/quality?extra=1")).status_code == 400
    anonymous = create_app(settings, query_store=MemoryObservatoryStore(), testing=True)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=anonymous), base_url=settings.public_origin
    ) as client:
        assert (await client.get("/api/v1/evaluation/quality")).status_code == 401
