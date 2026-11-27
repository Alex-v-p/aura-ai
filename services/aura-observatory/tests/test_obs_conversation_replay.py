"""Observatory conversation replay: recent chats, turn-by-turn replay, run log link.

Fictional, metadata-only data.  A "conversation" here is a made-up chat about
planning a picnic; nothing in the telemetry (or this file) carries any text.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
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
from aura_observatory.conversation_replay import (
    GAP_KINDS,
    REPLAY_MAX_STEPS,
    STEP_CATEGORY_VALUES,
    conversation_index_from_observations,
    conversation_index_from_rows,
    decode_replay_cursor,
    encode_replay_cursor,
    recent_conversation_rows_from_observations,
    run_rollup_rows_from_observations,
    step_category,
)
from aura_observatory.entrypoints.api.app import create_app
from aura_observatory.insights import (
    ERROR_SUMMARIES,
    GENERIC_ERROR_SUMMARY,
    ObservatoryInsightsService,
    parse_price_table,
    run_header_rows,
)
from aura_observatory.query import ObservatoryQueryService
from aura_observatory.settings import Settings
from test_s8_insights import _OPENAPI, ISSUER, OWNER, _conforms

CHAT = "00000000-0000-4000-8000-0000000000c1"
OTHER_CHAT = "00000000-0000-4000-8000-0000000000c2"
RUN_1 = "00000000-0000-4000-8000-0000000000a1"
RUN_2 = "00000000-0000-4000-8000-0000000000a2"
RUN_3 = "00000000-0000-4000-8000-0000000000a3"
RUN_4 = "00000000-0000-4000-8000-0000000000a4"
RUN_X = "00000000-0000-4000-8000-0000000000b1"
TRACE = "0123456789abcdef0123456789abcdef"
# Closed dimensions accept bounded tokens; these markers must never leave the
# server because the replay only exposes closed metadata fields.
MARKERS = ("picnicMarker-7f3", "basketMarker-91c", "sunnyMarker-22d")
_counter = iter(range(1, 1_000_000))

STEP_KEYS = {
    "stepId",
    "at",
    "offsetMs",
    "durationMs",
    "category",
    "level",
    "componentId",
    "operation",
    "model",
    "inputTokens",
    "outputTokens",
    "outcome",
    "errorClass",
    "errorSummary",
    "spanId",
    "parentSpanId",
}
RUN_KEYS = {
    "runId",
    "turn",
    "status",
    "startedAt",
    "finishedAt",
    "durationMs",
    "model",
    "traceId",
    "inputTokens",
    "outputTokens",
    "cost",
    "failure",
    "steps",
    "stepCount",
    "partial",
    "gaps",
}
REPLAY_KEYS = {
    "conversationId",
    "firstAt",
    "lastAt",
    "runCount",
    "totals",
    "runs",
    "nextCursor",
    "partial",
    "gaps",
    "capturePolicy",
}


def _obs(
    at: datetime,
    *,
    component: str = "aura.runtime.model_inference",
    operation: str = "model.infer",
    name: str = "output_tokens",
    value: float = 1.0,
    unit: str = "count",
    kind: str = "metric",
    dimensions: dict[str, str] | None = None,
    run_id: str | None = RUN_1,
    conversation_id: str | None = None,
    model_id: str | None = "qwen3:8b",
    span: str | None = None,
    parent: str | None = None,
) -> MetadataObservation:
    payload: dict[str, Any] = {
        "schemaVersion": 2,
        "observationId": f"00000000-0000-4000-8000-{next(_counter):012d}",
        "observedAt": at.isoformat().replace("+00:00", "Z"),
        "kind": kind,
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
    correlation: dict[str, str] = {}
    if run_id:
        correlation["runId"] = run_id
    if conversation_id:
        correlation["conversationId"] = conversation_id
    if correlation:
        payload["correlation"] = correlation
    if model_id:
        payload["execution"] = {"modelId": model_id}
    if span:
        payload["trace"] = {"traceId": TRACE, "spanId": span}
        if parent:
            payload["trace"]["parentSpanId"] = parent
    return MetadataObservation.from_payload(payload)


def _lifecycle(
    run_id: str,
    start: datetime,
    *,
    status: str = "completed",
    conversation_id: str | None = CHAT,
    seconds: int = 4,
) -> tuple[list[MetadataObservation], list[MetadataObservation]]:
    lifecycle = {
        "component": "aura.runtime.run_coordinator",
        "operation": "run.execute",
        "run_id": run_id,
        "conversation_id": conversation_id,
    }
    head = [_obs(start, name="run_started", dimensions={"status": "running"}, **lifecycle)]
    end = start + timedelta(seconds=seconds)
    tail = [
        _obs(end, name="run_status", dimensions={"status": status}, **lifecycle),
        _obs(
            end,
            name="run_duration_ms",
            value=seconds * 1000,
            unit="milliseconds",
            dimensions={"status": status},
            **lifecycle,
        ),
    ]
    return head, tail


def _picnic_chat(start: datetime) -> list[MetadataObservation]:
    """Three turns: a good answer, a failed answer, and one with no lifecycle."""

    head, tail = _lifecycle(RUN_1, start)
    turn_1 = [
        *head,
        # A message step carries the conversation id; inner rows carry only the run.
        _obs(
            start + timedelta(milliseconds=100),
            component="aura.interaction.conversation_persistence",
            operation="conversation.persist",
            name="persistence_duration_ms",
            value=12,
            unit="milliseconds",
            conversation_id=CHAT,
            dimensions={"outcome": "succeeded"},
        ),
        _obs(
            start + timedelta(seconds=1),
            name="input_tokens",
            value=1_000_000,
            model_id="gpt-picnic",
            dimensions={"provider": "remote"},
        ),
        _obs(
            start + timedelta(seconds=2),
            name="output_tokens",
            value=500_000,
            model_id="gpt-picnic",
            dimensions={"provider": "remote"},
        ),
        _obs(
            start + timedelta(seconds=3),
            component="aura.runtime.tool_execution",
            operation="tool.execute",
            name="tool_duration_ms",
            value=250,
            unit="milliseconds",
            kind="span",
            span="1111111111111111",
            parent="2222222222222222",
            dimensions={"outcome": "succeeded", "dependency": MARKERS[0]},
        ),
        *tail,
    ]
    start_2 = start + timedelta(minutes=5)
    head, tail = _lifecycle(RUN_2, start_2, status="failed")
    turn_2 = [
        *head,
        _obs(start_2 + timedelta(seconds=1), name="input_tokens", value=400, run_id=RUN_2),
        _obs(
            start_2 + timedelta(seconds=2),
            component="aura.runtime.model_inference",
            name="provider_errors",
            run_id=RUN_2,
            dimensions={
                "outcome": "failed",
                "errorClass": "provider_unavailable",
                "dependency": MARKERS[1],
                "scopeType": MARKERS[2],
            },
        ),
        *tail,
    ]
    start_3 = start + timedelta(minutes=9)
    turn_3 = [
        _obs(
            start_3,
            component="aura.runtime.stream_delivery",
            operation="stream.deliver",
            name="stream_chunks",
            run_id=RUN_3,
            conversation_id=CHAT,
        ),
    ]
    orphan = [
        _obs(
            start + timedelta(seconds=30),
            component="aura.interaction.conversation_persistence",
            operation="conversation.persist",
            name="persistence_duration_ms",
            value=9,
            unit="milliseconds",
            run_id=None,
            conversation_id=CHAT,
        )
    ]
    return turn_1 + turn_2 + turn_3 + orphan


async def _store(rows: list[MetadataObservation]) -> MemoryObservatoryStore:
    store = MemoryObservatoryStore()
    for row in rows:
        await store.insert_observation(row)
    return store


PRICES = parse_price_table(
    {"models": {"gpt-picnic": {"inputPerMillion": 2.0, "outputPerMillion": 8.0}}}
)


async def _service(rows: list[MetadataObservation]) -> ObservatoryInsightsService:
    return ObservatoryInsightsService(ObservatoryQueryService(await _store(rows)), PRICES)


def _runs(payload: dict[str, object]) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], payload["runs"])


def _kinds(gaps: object) -> list[str]:
    return [gap["kind"] for gap in cast(list[dict[str, Any]], gaps)]


def test_step_categories_are_a_closed_table() -> None:
    at = datetime(2026, 11, 20, tzinfo=UTC)
    cases = {
        "aura.interaction.conversation_persistence": "message",
        "aura.runtime.model_inference": "model_call",
        "aura.runtime.structured_inference": "model_call",
        "aura.runtime.model_routing": "model_call",
        "aura.runtime.prompt_compilation": "model_call",
        "aura.runtime.embedding_gateway": "model_call",
        "aura.runtime.tool_selection": "tool_call",
        "aura.runtime.tool_execution": "tool_call",
        "aura.governance.approval_workflow": "approval",
        "aura.runtime.policy_evaluation": "policy",
        "aura.runtime.stream_delivery": "delivery",
        "aura.runtime.something_new": "other",
    }
    for component, category in cases.items():
        assert step_category(_obs(at, component=component, name="calls")) == category
    # Run lifecycle metrics are "run" whatever component emitted them.
    for name in ("run_started", "run_status", "run_duration_ms"):
        assert step_category(_obs(at, component="aura.runtime.tool_execution", name=name)) == "run"
    assert set(cases.values()) | {"run"} == set(STEP_CATEGORY_VALUES)


@pytest.mark.asyncio
async def test_replay_groups_runs_in_turn_order_with_tokens_cost_and_failures() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    service = await _service(_picnic_chat(start))
    replay = await service.conversation_replay(CHAT)
    assert replay is not None
    assert set(replay) == REPLAY_KEYS
    runs = _runs(replay)
    assert [run["runId"] for run in runs] == [RUN_1, RUN_2, RUN_3]
    assert [run["turn"] for run in runs] == [1, 2, 3]
    assert replay["runCount"] == 3 and replay["nextCursor"] is None
    for run in runs:
        assert set(run) == RUN_KEYS
        ats = [step["at"] for step in run["steps"]]
        assert ats == sorted(ats)

    first, second, third = runs
    # Inner rows without the conversation id still belong to their run.
    # run_status / run_duration_ms only shape the header; they are not steps.
    assert first["stepCount"] == 5 and len(first["steps"]) == 5
    assert first["status"] == "succeeded" and first["durationMs"] == 4000
    assert first["finishedAt"] is not None
    assert first["inputTokens"] == 1_000_000 and first["outputTokens"] == 500_000
    assert first["cost"] == 6.0 and first["model"] == "gpt-picnic"
    categories = [step["category"] for step in first["steps"]]
    assert categories == ["run", "message", "model_call", "model_call", "tool_call"]
    tool = first["steps"][4]
    assert tool["durationMs"] == 250 and tool["offsetMs"] == 3000
    assert tool["model"] is None and tool["spanId"] == "1111111111111111"
    model_step = first["steps"][2]
    assert model_step["inputTokens"] == 1_000_000 and model_step["outputTokens"] is None
    assert model_step["model"] == "gpt-picnic"

    # Local model: priced at zero.  A failed run keeps its catalogue summary.
    assert second["status"] == "failed" and second["cost"] == 0.0
    assert second["inputTokens"] == 400 and second["outputTokens"] is None
    failure = cast(dict[str, Any], second["failure"])
    assert failure["errorClass"] == "provider_unavailable"
    assert failure["errorSummary"] == ERROR_SUMMARIES["provider_unavailable"]
    error_step = next(step for step in second["steps"] if step["errorClass"])
    assert error_step["level"] == "error"
    assert error_step["errorSummary"] == ERROR_SUMMARIES["provider_unavailable"]

    # No tokens at all: tokens and cost stay unknown, never zero.
    assert third["inputTokens"] is None and third["cost"] is None
    assert third["failure"] is None and third["stepCount"] == 1

    totals = cast(dict[str, Any], replay["totals"])
    assert totals["inputTokens"] == 1_000_400 and totals["outputTokens"] == 500_000
    assert totals["cost"] == 6.0 and totals["currency"] == "USD"
    assert totals["durationMs"] == 8000
    assert totals["firstErrorRunId"] == RUN_2
    # One provider error; its failed lifecycle rows do not add to the count.
    assert totals["errorCount"] == 1
    assert replay["capturePolicy"] == "metadata_only"


@pytest.mark.asyncio
async def test_a_failed_tool_step_counts_once_and_lifecycle_rows_are_not_steps() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    head, tail = _lifecycle(RUN_1, start, status="failed")
    tool = _obs(
        start + timedelta(seconds=2),
        component="aura.runtime.tool_execution",
        operation="tool.execute",
        name="tool_duration_ms",
        value=900,
        unit="milliseconds",
        dimensions={"outcome": "failed", "errorClass": "timeout"},
    )
    replay = await (await _service([*head, tool, *tail])).conversation_replay(CHAT)
    assert replay is not None
    run = _runs(replay)[0]
    assert [step["category"] for step in run["steps"]] == ["run", "tool_call"]
    assert run["stepCount"] == 2 and run["status"] == "failed"
    assert run["durationMs"] == 4000 and run["finishedAt"] is not None
    assert cast(dict[str, Any], run["failure"])["errorClass"] == "timeout"
    totals = cast(dict[str, Any], replay["totals"])
    assert totals["errorCount"] == 1 and totals["firstErrorRunId"] == RUN_1
    assert _kinds(run["gaps"]) == []

    # A run that failed only on its lifecycle rows still counts as one error.
    head, tail = _lifecycle(RUN_2, start, status="failed")
    only = await (await _service([*head, *tail])).conversation_replay(CHAT)
    assert only is not None
    assert cast(dict[str, Any], only["totals"])["errorCount"] == 1
    assert cast(dict[str, Any], only["totals"])["firstErrorRunId"] == RUN_2
    lone = _runs(only)[0]
    assert [step["category"] for step in lone["steps"]] == ["run"]
    assert lone["stepCount"] == 1 and _kinds(lone["gaps"]) == ["missing_steps"]


@pytest.mark.asyncio
async def test_unpriced_model_makes_cost_unknown() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    head, tail = _lifecycle(RUN_1, start)
    rows = [
        *head,
        _obs(
            start + timedelta(seconds=1),
            name="input_tokens",
            value=10,
            model_id="mystery-model",
            dimensions={"provider": "remote"},
        ),
        *tail,
    ]
    replay = await (await _service(rows)).conversation_replay(CHAT)
    assert replay is not None
    run = _runs(replay)[0]
    assert run["inputTokens"] == 10 and run["cost"] is None
    assert cast(dict[str, Any], replay["totals"])["cost"] is None
    assert cast(dict[str, Any], replay["totals"])["firstErrorRunId"] is None


@pytest.mark.asyncio
async def test_gaps_are_reported_honestly() -> None:
    start = datetime.now(UTC) - timedelta(hours=2)
    rows = _picnic_chat(start)
    # Turn 4: lifecycle only, no other steps.
    head, tail = _lifecycle(RUN_4, start + timedelta(minutes=20))
    rows += head + tail
    replay = await (await _service(rows)).conversation_replay(CHAT)
    assert replay is not None
    runs = {run["runId"]: run for run in _runs(replay)}
    assert _kinds(runs[RUN_1]["gaps"]) == ["missing_parent"]
    gap = runs[RUN_1]["gaps"][0]
    assert gap["spanId"] == "1111111111111111" and gap["runId"] == RUN_1
    assert _kinds(runs[RUN_3]["gaps"]) == ["missing_lifecycle"]
    assert _kinds(runs[RUN_4]["gaps"]) == ["missing_steps"]
    assert _kinds(runs[RUN_2]["gaps"]) == []
    # The persisted message without a run id is reported once, at its time.
    assert _kinds(replay["gaps"]) == ["no_run_id"]
    orphan_at = cast(list[dict[str, Any]], replay["gaps"])[0]["at"]
    assert orphan_at.startswith((start + timedelta(seconds=30)).strftime("%Y-%m-%dT%H:%M:%S"))
    assert replay["partial"] is False
    for gap in [*cast(list[Any], replay["gaps"]), *(g for r in runs.values() for g in r["gaps"])]:
        assert gap["kind"] in GAP_KINDS


@pytest.mark.asyncio
async def test_long_runs_are_capped_and_marked_truncated() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    head, tail = _lifecycle(RUN_1, start, seconds=600)
    many = [
        _obs(start + timedelta(seconds=1 + index), name="output_tokens", value=1)
        for index in range(REPLAY_MAX_STEPS + 10)
    ]
    replay = await (await _service(head + many + tail)).conversation_replay(CHAT)
    assert replay is not None
    run = _runs(replay)[0]
    assert len(run["steps"]) == REPLAY_MAX_STEPS
    assert run["stepCount"] == REPLAY_MAX_STEPS + 11
    assert run["partial"] is True and replay["partial"] is True
    assert "steps_truncated" in _kinds(run["gaps"])
    # The header still sees the terminal status beyond the step cap.
    assert run["status"] == "succeeded" and run["outputTokens"] == REPLAY_MAX_STEPS + 10


@pytest.mark.asyncio
async def test_unknown_conversation_and_runless_conversation() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    service = await _service(_picnic_chat(start))
    assert await service.conversation_replay(OTHER_CHAT) is None
    with pytest.raises(ValueError):
        await service.conversation_replay("not-a-chat")
    with pytest.raises(ValueError):
        await service.conversation_replay(CHAT, limit=51)

    # A chat whose only telemetry has no run id: found, zero runs, honest gap.
    lonely = await _service(
        [_obs(start, run_id=None, conversation_id=OTHER_CHAT, name="persistence_duration_ms")]
    )
    replay = await lonely.conversation_replay(OTHER_CHAT)
    assert replay is not None
    assert replay["runs"] == [] and replay["runCount"] == 0
    assert _kinds(replay["gaps"]) == ["no_run_id"]
    totals = cast(dict[str, Any], replay["totals"])
    assert totals["inputTokens"] is None and totals["cost"] is None
    assert totals["errorCount"] == 0 and totals["durationMs"] is None


@pytest.mark.asyncio
async def test_pagination_cursor_is_bound_to_its_conversation() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    service = await _service(_picnic_chat(start))
    first = await service.conversation_replay(CHAT, limit=2)
    assert first is not None
    assert [run["turn"] for run in _runs(first)] == [1, 2]
    cursor = cast(str, first["nextCursor"])
    assert len(cursor) >= 16 and cursor.replace("-", "").replace("_", "").isalnum()
    second = await service.conversation_replay(CHAT, cursor=cursor, limit=2)
    assert second is not None
    assert [(run["runId"], run["turn"]) for run in _runs(second)] == [(RUN_3, 3)]
    assert second["nextCursor"] is None and second["runCount"] == 3
    # Totals and the first error cover the whole conversation on every page.
    assert second["totals"] == first["totals"]

    with pytest.raises(ValueError):
        decode_replay_cursor(cursor, OTHER_CHAT)
    for garbled in ("short", "A" * 20, cursor[:-2] + "zz", encode_replay_cursor(CHAT, 0)):
        with pytest.raises(ValueError):
            decode_replay_cursor(garbled, CHAT)
    assert decode_replay_cursor(encode_replay_cursor(CHAT, 40), CHAT) == 40
    with pytest.raises(ValueError):
        await service.conversation_replay(CHAT, cursor=encode_replay_cursor(OTHER_CHAT, 2))


@pytest.mark.asyncio
async def test_recent_conversations_window_order_and_limit() -> None:
    now = datetime.now(UTC)
    rows = _picnic_chat(now - timedelta(hours=3))
    head, tail = _lifecycle(RUN_X, now - timedelta(minutes=30), conversation_id=OTHER_CHAT)
    rows += head + tail
    # Outside the default 7-day window.
    old_chat = "00000000-0000-4000-8000-0000000000c3"
    rows.append(_obs(now - timedelta(days=9), conversation_id=old_chat, run_id=None))
    service = await _service(rows)
    listing = await service.recent_conversations()
    items = cast(list[dict[str, Any]], listing["items"])
    assert [item["conversationId"] for item in items] == [OTHER_CHAT, CHAT]
    chat = items[1]
    assert chat["runCount"] == 3 and chat["failedRunCount"] == 1
    assert chat["latestRunId"] == RUN_3
    # Models come from the runs' inner rows, which carry only the run id.
    assert chat["models"] == ["gpt-picnic", "qwen3:8b"]
    assert items[0]["models"] == [] and items[0]["failedRunCount"] == 0
    assert listing["partial"] is False and listing["capturePolicy"] == "metadata_only"

    # Showing fewer chats than exist is not partial; only storage limits are.
    limited = await service.recent_conversations(limit=1)
    assert len(cast(list[Any], limited["items"])) == 1 and limited["partial"] is False
    wide = await service.recent_conversations(now - timedelta(days=31), now)
    assert old_chat in [item["conversationId"] for item in cast(list[Any], wide["items"])]
    with pytest.raises(ValueError):
        await service.recent_conversations(now - timedelta(days=32), now)
    with pytest.raises(ValueError):
        await service.recent_conversations(limit=0)
    with pytest.raises(ValueError):
        await service.recent_conversations(limit=51)


@pytest.mark.asyncio
async def test_no_field_carries_anything_but_closed_metadata() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    rows = _picnic_chat(start)
    rows.append(
        _obs(
            start + timedelta(minutes=5, seconds=3),
            run_id=RUN_2,
            name="provider_errors",
            dimensions={"errorClass": "never_heard_of_it", "dependency": MARKERS[0]},
        )
    )
    service = await _service(rows)
    replay = await service.conversation_replay(CHAT)
    listing = await service.recent_conversations()
    serialized = json.dumps([replay, listing])
    for marker in MARKERS:
        assert marker not in serialized
    assert "dependency" not in serialized and "dimensions" not in serialized
    assert replay is not None
    summaries = {
        step["errorSummary"]
        for run in _runs(replay)
        for step in run["steps"]
        if step["errorSummary"] is not None
    }
    assert summaries <= set(ERROR_SUMMARIES.values()) | {GENERIC_ERROR_SUMMARY}
    assert GENERIC_ERROR_SUMMARY in summaries
    for run in _runs(replay):
        for step in run["steps"]:
            assert set(step) == STEP_KEYS
            assert step["category"] in STEP_CATEGORY_VALUES


@pytest.mark.asyncio
async def test_run_log_carries_its_conversation_id() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    rows = _picnic_chat(start)
    head, tail = _lifecycle(RUN_X, start, conversation_id=None)
    rows += head + tail
    service = await _service(rows)
    log = await service.run_log(RUN_1)
    assert log is not None and log["conversationId"] == CHAT
    # Taken from the header rows even when the event page does not reach it.
    lone = await service.run_log(RUN_X)
    assert lone is not None and lone["conversationId"] is None


class _ReferenceSource:
    """Mimics the adapter contract over in-memory rows, with optional limits."""

    def __init__(self, rows: list[MetadataObservation], *, partial: bool = False) -> None:
        self.rows = rows
        self.partial = partial
        self.calls: list[str] = []

    async def insight_observations(self, *args: Any, **kwargs: Any) -> Any:
        return [], False

    async def insight_conversation_runs(self, conversation_id: str, *, limit: int) -> Any:
        self.calls.append("runs")
        index = conversation_index_from_observations(self.rows, conversation_id)
        if index is None:
            return {"summary": None, "runs": []}, self.partial
        summary = {
            "rows_total": 1,
            "orphan_rows": index.orphan_rows,
            "first_seen": index.first_at,
            "last_seen": index.last_at,
            "first_orphan_at": index.first_orphan_at,
        }
        runs = [
            {"run_id": ref.run_id, "first_at": ref.first_at, "last_at": ref.last_at}
            for ref in index.runs
        ]
        return {"summary": summary, "runs": runs}, self.partial

    async def insight_conversation_run_observations(
        self, run_ids: list[str], *, per_run_limit: int
    ) -> Any:
        self.calls.append(f"rows:{len(run_ids)}:{per_run_limit}")
        result: list[MetadataObservation] = []
        for run_id in run_ids:
            own = sorted(
                (
                    item
                    for item in self.rows
                    if item.correlation and item.correlation.run_id == run_id
                ),
                key=lambda item: (item.observed_at, item.observation_id),
            )
            result += own[:per_run_limit] + run_header_rows(self.rows, run_id)
        return result, False

    async def insight_conversation_run_rollups(self, run_ids: list[str], *, limit: int) -> Any:
        self.calls.append(f"rollups:{len(run_ids)}")
        return run_rollup_rows_from_observations(self.rows, run_ids), False

    async def insight_recent_conversations(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> Any:
        self.calls.append(f"recent:{limit}")
        return recent_conversation_rows_from_observations(self.rows, lower, upper), self.partial


@pytest.mark.asyncio
async def test_source_path_matches_reference_and_reports_storage_limits() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    rows = _picnic_chat(start)
    reference = await (await _service(rows)).conversation_replay(CHAT)
    source = _ReferenceSource(rows)
    service = ObservatoryInsightsService(
        ObservatoryQueryService(MemoryObservatoryStore()), PRICES, source=cast(Any, source)
    )
    assert await service.conversation_replay(CHAT) == reference
    assert source.calls == ["runs", "rollups:3", f"rows:3:{REPLAY_MAX_STEPS + 1}"]
    assert (await service.recent_conversations())["items"] == (
        await (await _service(rows)).recent_conversations()
    )["items"]

    limited = ObservatoryInsightsService(
        ObservatoryQueryService(MemoryObservatoryStore()),
        PRICES,
        source=cast(Any, _ReferenceSource(rows, partial=True)),
    )
    replay = await limited.conversation_replay(CHAT)
    assert replay is not None and replay["partial"] is True
    assert "storage_limit" in _kinds(replay["gaps"])
    assert (await limited.recent_conversations())["partial"] is True


def test_index_from_clickhouse_shaped_rows() -> None:
    index = conversation_index_from_rows(
        CHAT,
        {
            "rows_total": "5",
            "orphan_rows": "0",
            "first_seen": "2026-11-20 10:00:00.000",
            "last_seen": "2026-11-20 10:09:00.000",
            "first_orphan_at": "1970-01-01 00:00:00.000",
        },
        [
            {"run_id": RUN_2, "first_at": "2026-11-20 10:05:00.000", "last_at": "x"},
            {"run_id": RUN_1, "first_at": "2026-11-20 10:00:00.000", "last_at": "x"},
            {"run_id": "not-a-run", "first_at": "2026-11-20 10:01:00.000", "last_at": "x"},
        ],
        limit=1,
    )
    assert index is not None
    assert [ref.run_id for ref in index.runs] == [RUN_1]
    assert index.truncated is True and index.first_orphan_at is None
    assert conversation_index_from_rows(CHAT, {"rows_total": "0"}, []) is None
    assert conversation_index_from_rows(CHAT, None, []) is None


@pytest.mark.asyncio
async def test_clickhouse_conversation_reads_are_parameterized_and_bounded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    statements: list[tuple[str, dict[str, object]]] = []

    async def fake_rows(
        self: ProductionObservatoryStore, statement: str, *, params: dict[str, object] | None = None
    ) -> list[dict[str, Any]]:
        statements.append((statement, dict(params or {})))
        if "AS rows_total" in statement:
            return [
                {
                    "rows_total": "3",
                    "orphan_rows": "1",
                    "first_seen": "2026-11-20 10:00:00.000",
                    "last_seen": "2026-11-20 10:05:00.000",
                    "first_orphan_at": "2026-11-20 10:00:30.000",
                }
            ]
        if "GROUP BY run_id ORDER BY first_at" in statement:
            return [{"run_id": RUN_1, "first_at": "2026-11-20 10:00:00.000", "last_at": "x"}]
        if "AS run_ids" in statement:
            return [
                {
                    "conversation_id": CHAT,
                    "first_at": "2026-11-20 10:00:00.000",
                    "last_at": "2026-11-20 10:05:00.000",
                    "run_count": "2",
                    "latest_run_id": RUN_2,
                    "run_ids": [RUN_1, RUN_2],
                }
            ]
        if "countIf(" in statement and "AS models" in statement:
            return [
                {"run_id": RUN_1, "failures": "0", "models": ["qwen3:8b"]},
                {"run_id": RUN_2, "failures": "3", "models": ["gpt-picnic", "qwen3:8b"]},
            ]
        return []

    monkeypatch.setattr(ProductionObservatoryStore, "_rows", fake_rows)
    store = ProductionObservatoryStore(
        lambda: None, "http://clickhouse.test", database="db", user="u", password="p"
    )
    found, partial = await store.insight_conversation_runs(CHAT, limit=1001)
    index = conversation_index_from_rows(CHAT, found["summary"], found["runs"])
    assert index is not None and partial is False
    assert [ref.run_id for ref in index.runs] == [RUN_1] and index.orphan_rows == 1
    await store.insight_conversation_run_observations([RUN_1, RUN_2], per_run_limit=201)
    await store.insight_conversation_run_rollups([RUN_1, RUN_2], limit=10_001)
    lower = datetime(2026, 11, 20, tzinfo=UTC)
    recent, recent_partial = await store.insight_recent_conversations(
        lower, lower + timedelta(days=1), limit=21
    )
    assert recent_partial is False
    assert recent[0]["failed_run_count"] == 1 and recent[0]["run_count"] == 2
    assert recent[0]["models"] == ["gpt-picnic", "qwen3:8b"]
    assert len(statements) == 8
    for statement, params in statements:
        # Identifiers travel as typed parameters, never as SQL text.
        assert CHAT not in statement and RUN_1 not in statement
        assert "max_execution_time" in statement
        assert "max_rows_to_read = 1000000" in statement
        assert "read_overflow_mode = 'break'" in statement
        for value in params.values():
            assert "'" not in str(value) or str(value).startswith("[")
    assert statements[0][1] == {"conversation_id": CHAT}
    row_reads = [s for s, p in statements if "run_ids" in p]
    assert all("{run_ids:Array(String)}" in statement for statement in row_reads)
    assert "LIMIT 201 BY run_id LIMIT 402" in row_reads[0]
    assert "LIMIT 1 BY run_id" in row_reads[2]
    assert "GROUP BY run_id, model_key, provider_label" in row_reads[3]
    assert statements[2][1]["run_ids"] == f"['{RUN_1}','{RUN_2}']"
    listing_sql, run_sql = statements[-2][0], statements[-1][0]
    assert "GROUP BY conversation_id ORDER BY last_at DESC" in listing_sql
    assert "LIMIT 21 " in listing_sql  # exactly the requested page, no look-ahead
    # Failed runs and models are aggregated over every row of the listed runs.
    assert "conversation_id IN {conversation_ids:Array(String)}" in run_sql
    assert "GROUP BY run_id" in run_sql
    assert statements[-1][1]["conversation_ids"] == f"['{CHAT}']"
    # Rows without a conversation id are read for each run (no conversation filter).
    assert "conversation_id" not in row_reads[0].split("WHERE", 1)[1]
    # Terminal lifecycle rows are header rows, not listed steps.
    assert "measurement_name NOT IN ('run_status', 'run_duration_ms')" in row_reads[0]
    assert "AS lifecycle_failures" in row_reads[3] and "AS steps" in row_reads[3]

    assert await store.insight_conversation_run_observations([], per_run_limit=5) == ([], False)
    for call in (
        lambda: store.insight_conversation_runs("x' OR 1=1", limit=10),
        lambda: store.insight_conversation_runs(CHAT, limit=10**6),
        lambda: store.insight_conversation_run_observations(["x' OR 1=1"], per_run_limit=5),
        lambda: store.insight_conversation_run_observations([RUN_1] * 51, per_run_limit=5),
        lambda: store.insight_conversation_run_observations([RUN_1], per_run_limit=10**6),
        lambda: store.insight_conversation_run_rollups([RUN_1], limit=0),
        lambda: store.insight_recent_conversations(lower, lower, limit=10**6),
        lambda: store.insight_recent_conversations(lower, lower, limit=51),
    ):
        with pytest.raises(ValueError):
            await call()


async def _clients(store: MemoryObservatoryStore) -> tuple[Any, Any, Settings, str, str]:
    settings = Settings(owner_subject=OWNER)
    auth = ObservatoryAuth(settings, MemorySessionBackend(), MemoryLoginStateBackend())
    owner_session, _ = await auth.create_session(Principal(ISSUER, OWNER, "Owner"))
    stranger_session, _ = await auth.create_session(Principal(ISSUER, "someone-else", "Guest"))
    app = create_app(settings, auth=auth, query_store=store, testing=True)
    return app, auth, settings, owner_session, stranger_session


def _schema(path: str) -> dict[str, Any] | None:
    operation = _OPENAPI["paths"].get(path, {}).get("get")
    if operation is None:
        return None
    return operation["responses"]["200"]["content"]["application/json"]["schema"]


@pytest.mark.asyncio
async def test_conversation_routes_are_owner_only_validated_and_no_store() -> None:
    start = datetime.now(UTC) - timedelta(hours=1)
    store = await _store(_picnic_chat(start))
    app, _auth, settings, owner_session, stranger_session = await _clients(store)
    replay_path = f"/api/v1/insights/conversations/{CHAT}/replay"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=settings.public_origin,
        cookies={settings.effective_session_cookie_name: owner_session},
    ) as client:
        for path, contract_path in (
            ("/api/v1/insights/conversations", "/api/v1/insights/conversations"),
            (replay_path, "/api/v1/insights/conversations/{conversation_id}/replay"),
            (f"/api/v1/runs/{RUN_1}/log", "/api/v1/runs/{run_id}/log"),
        ):
            response = await client.get(path)
            assert response.status_code == 200, path
            assert response.headers["cache-control"] == "no-store"
            schema = _schema(contract_path)
            assert schema is not None, f"contract lacks {contract_path}"
            _conforms(response.json(), schema)
            if "/insights/" in path:
                # The run log shows its closed ``dependency`` label by design;
                # the conversation reads expose no dimension values at all.
                for marker in MARKERS:
                    assert marker not in response.text
        page = (await client.get(f"{replay_path}?limit=1")).json()
        assert page["runs"][0]["turn"] == 1
        nxt = await client.get(f"{replay_path}?limit=1&cursor={page['nextCursor']}")
        assert nxt.status_code == 200 and nxt.json()["runs"][0]["turn"] == 2
        assert nxt.headers["cache-control"] == "no-store"
        other_cursor = encode_replay_cursor(OTHER_CHAT, 1)
        for bad in (
            "/api/v1/insights/conversations/not-a-uuid/replay",
            f"{replay_path}?limit=0",
            f"{replay_path}?limit=51",
            f"{replay_path}?limit=ten",
            f"{replay_path}?cursor=bad",
            f"{replay_path}?cursor={other_cursor}",
            f"{replay_path}?cursor={'A' * 24}",
            "/api/v1/insights/conversations?limit=51",
            "/api/v1/insights/conversations?from=2026-01-01T00:00:00Z&to=2026-03-01T00:00:00Z",
            "/api/v1/insights/conversations?from=yesterday",
        ):
            response = await client.get(bad)
            assert response.status_code == 400, bad
        missing = await client.get(f"/api/v1/insights/conversations/{OTHER_CHAT}/replay")
        assert missing.status_code == 404
        assert CHAT not in missing.text and OTHER_CHAT not in missing.text
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url=settings.public_origin,
        cookies={settings.effective_session_cookie_name: stranger_session},
    ) as client:
        for path in ("/api/v1/insights/conversations", replay_path):
            assert (await client.get(path)).status_code == 403, path
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url=settings.public_origin
    ) as client:
        for path in ("/api/v1/insights/conversations", replay_path):
            assert (await client.get(path)).status_code == 401, path


def test_adapter_bounds_mirror_the_replay_vocabulary() -> None:
    import aura_observatory.adapters.query_conversations as adapter
    import aura_observatory.conversation_replay as replay
    import aura_observatory.insights_vocabulary as vocabulary

    for name in (
        "CONVERSATIONS_MAX_LIMIT",
        "CONVERSATION_LIST_MAX_RUN_ROWS",
        "CONVERSATION_LIST_RUNS_MAX",
        "HEADER_ONLY_METRICS",
        "REPLAY_MAX_LIMIT",
        "REPLAY_MAX_ROLLUP_ROWS",
        "REPLAY_MAX_RUNS",
        "REPLAY_MAX_STEPS",
    ):
        assert getattr(adapter, name) == getattr(replay, name), name
    for name in ("RUN_HEADER_MAX_ROWS", "MODEL_INFERENCE_COMPONENT", "RUN_LIFECYCLE_METRICS"):
        assert getattr(adapter, name) == getattr(vocabulary, name), name
