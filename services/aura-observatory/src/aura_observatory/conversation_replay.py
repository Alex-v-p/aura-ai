"""Conversation replay: one chat's runs and steps, metadata only (ADR-0021).

A conversation is the set of runs whose observations carry its
``conversationId`` correlation.  The replay lists those runs in the order they
were first seen (turn 1, 2, ...) with every observed step of each run, the
run header (status, timing, model, first failure), tokens and cost from the
``aura.runtime.model_inference`` token measurements, and honest gaps where the
telemetry is incomplete.

Nothing here reads or returns content: every field is a closed metadata field
(component, operation, measurement name, outcome, closed error class, ids and
times).  Error text comes only from the fixed ``ERROR_SUMMARIES`` catalogue.
Storage adapters supply narrow, bounded rows; the in-memory reference store is
projected through the same pure builders so both paths share one semantics.
"""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import math
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta

from aura_observatory.contract import MetadataObservation
from aura_observatory.insights_pricing import ModelPriceTable
from aura_observatory.insights_projections import (
    _cost,
    _failure_payload,
    _iso,
    _log_level,
    _model_of,
    _number,
    _parse_time,
    _safe_label,
    _safe_model,
    _utc,
    is_failure,
    project_runs,
)
from aura_observatory.insights_vocabulary import (
    _RUN_ID_RE,
    CAPTURE_POLICY,
    MODEL_INFERENCE_COMPONENT,
    RUN_LIFECYCLE_METRICS,
    error_summary,
)
from aura_observatory.query import _normalize_outcome

# ---------------------------------------------------------------------------
# Bounds
# ---------------------------------------------------------------------------

CONVERSATIONS_DEFAULT_WINDOW = timedelta(days=7)
CONVERSATIONS_MAX_WINDOW = timedelta(days=31)
CONVERSATIONS_DEFAULT_LIMIT = 20
CONVERSATIONS_MAX_LIMIT = 50
CONVERSATION_MODELS_MAX = 16
REPLAY_DEFAULT_LIMIT = 20
REPLAY_MAX_LIMIT = 50
REPLAY_MAX_RUNS = 1000
REPLAY_MAX_STEPS = 200
REPLAY_RUN_GAPS_MAX = 50
REPLAY_GAPS_MAX = 200
REPLAY_MAX_ROLLUP_ROWS = 10_000
REPLAY_MAX_PAGE_ROWS = REPLAY_MAX_LIMIT * (REPLAY_MAX_STEPS + 1)
CONVERSATION_LIST_RUNS_MAX = 100
CONVERSATION_LIST_MAX_RUN_ROWS = 10_000
# Terminal lifecycle rows feed the run header (status, finish, duration) and
# are never listed as steps; ``run_started`` stays as the turn's "run" step.
HEADER_ONLY_METRICS = ("run_status", "run_duration_ms")

# ---------------------------------------------------------------------------
# Closed step categories (unknown components fall back to "other")
# ---------------------------------------------------------------------------

STEP_CATEGORIES: Mapping[str, str] = {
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
}
STEP_CATEGORY_VALUES = (
    "message",
    "run",
    "model_call",
    "tool_call",
    "approval",
    "policy",
    "delivery",
    "other",
)
GAP_KINDS = (
    "missing_parent",
    "missing_lifecycle",
    "missing_steps",
    "steps_truncated",
    "no_run_id",
    "storage_limit",
)
_DURATION_UNITS = frozenset({"milliseconds", "ms"})


def step_category(item: MetadataObservation) -> str:
    """Closed category of one step; run lifecycle metrics win over components."""

    if item.measurement.name in RUN_LIFECYCLE_METRICS:
        return "run"
    return STEP_CATEGORIES.get(item.component.id, "other")


# ---------------------------------------------------------------------------
# Cursor: opaque URL-safe base64 of the next run offset bound to one conversation
# ---------------------------------------------------------------------------

_CURSOR_VERSION = "r1"
_CURSOR_RE = re.compile(r"^[A-Za-z0-9_-]{16,1024}$")


def _conversation_digest(conversation_id: str) -> str:
    return hashlib.sha256(conversation_id.encode("ascii")).hexdigest()[:16]


def encode_replay_cursor(conversation_id: str, offset: int) -> str:
    raw = f"{_CURSOR_VERSION}.{offset}.{_conversation_digest(conversation_id)}"
    return base64.urlsafe_b64encode(raw.encode("ascii")).decode("ascii").rstrip("=")


def decode_replay_cursor(cursor: str | None, conversation_id: str) -> int:
    """Return the run offset a cursor points at; reject garbled or foreign ones."""

    if cursor is None:
        return 0
    if not isinstance(cursor, str) or _CURSOR_RE.fullmatch(cursor) is None:
        raise ValueError("invalid cursor")
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode("ascii")
    except (binascii.Error, UnicodeDecodeError, ValueError) as exc:
        raise ValueError("invalid cursor") from exc
    parts = raw.split(".")
    if (
        len(parts) != 3
        or parts[0] != _CURSOR_VERSION
        or not re.fullmatch(r"[0-9]{1,4}", parts[1])
        or not 1 <= int(parts[1]) <= REPLAY_MAX_RUNS
    ):
        raise ValueError("invalid cursor")
    if not hmac.compare_digest(parts[2], _conversation_digest(conversation_id)):
        raise ValueError("cursor belongs to another conversation")
    return int(parts[1])


# ---------------------------------------------------------------------------
# Conversation index: which runs belong to a conversation, in turn order
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class ConversationRunRef:
    run_id: str
    first_at: datetime | None
    last_at: datetime | None


@dataclass(frozen=True, slots=True)
class ConversationIndex:
    conversation_id: str
    first_at: datetime | None
    last_at: datetime | None
    runs: tuple[ConversationRunRef, ...]
    orphan_rows: int
    first_orphan_at: datetime | None
    truncated: bool


def conversation_index_from_rows(
    conversation_id: str,
    summary: Mapping[str, object] | None,
    run_rows: Sequence[Mapping[str, object]],
    *,
    limit: int = REPLAY_MAX_RUNS,
) -> ConversationIndex | None:
    """Assemble the index from one summary row and per-run first/last rows.

    ``summary`` carries ``rows_total``, ``orphan_rows`` (rows without a run id),
    ``first_seen``, ``last_seen`` and ``first_orphan_at``.  ``None`` means no
    observation carries the conversation id at all.
    """

    if summary is None or int(_number(summary.get("rows_total"))) <= 0:
        return None
    refs = [
        ConversationRunRef(
            run_id=str(row.get("run_id")),
            first_at=_parse_time(row.get("first_at")),
            last_at=_parse_time(row.get("last_at")),
        )
        for row in run_rows
        if isinstance(row.get("run_id"), str) and _RUN_ID_RE.fullmatch(str(row.get("run_id")))
    ]
    earliest = datetime.min.replace(tzinfo=UTC)
    refs.sort(key=lambda ref: (ref.first_at is None, ref.first_at or earliest, ref.run_id))
    orphans = max(0, int(_number(summary.get("orphan_rows"))))
    return ConversationIndex(
        conversation_id=conversation_id,
        first_at=_parse_time(summary.get("first_seen")),
        last_at=_parse_time(summary.get("last_seen")),
        runs=tuple(refs[:limit]),
        orphan_rows=orphans,
        first_orphan_at=_parse_time(summary.get("first_orphan_at")) if orphans else None,
        truncated=len(refs) > limit,
    )


def conversation_index_from_observations(
    observations: Iterable[MetadataObservation],
    conversation_id: str,
    *,
    limit: int = REPLAY_MAX_RUNS,
) -> ConversationIndex | None:
    """Reference equivalent of the adapter's two index reads."""

    own = [
        item
        for item in observations
        if item.correlation and item.correlation.conversation_id == conversation_id
    ]
    if not own:
        return None
    times: dict[str, list[datetime]] = defaultdict(list)
    orphan_times: list[datetime] = []
    for item in own:
        when = _utc(item.observed_at)
        run_id = item.correlation.run_id if item.correlation else None
        if run_id:
            times[run_id].append(when)
        else:
            orphan_times.append(when)
    every = [_utc(item.observed_at) for item in own]
    return conversation_index_from_rows(
        conversation_id,
        {
            "rows_total": len(own),
            "orphan_rows": len(orphan_times),
            "first_seen": min(every),
            "last_seen": max(every),
            "first_orphan_at": min(orphan_times) if orphan_times else None,
        },
        [
            {"run_id": run_id, "first_at": min(values), "last_at": max(values)}
            for run_id, values in times.items()
        ],
        limit=limit,
    )


# ---------------------------------------------------------------------------
# Per-run rollups: tokens, failures, duration and observation counts
# ---------------------------------------------------------------------------


def run_rollup_rows_from_observations(
    observations: Iterable[MetadataObservation], run_ids: Iterable[str]
) -> list[dict[str, object]]:
    """Reference aggregation equal to the adapter's rollup GROUP BY.

    One row per (run, model, provider) with token sums and samples from the
    model inference component, error-level step counts (``failures`` outside
    and ``lifecycle_failures`` on run lifecycle rows), the latest run duration
    and the number of listable steps (every row except ``HEADER_ONLY_METRICS``).
    """

    wanted = set(run_ids)
    groups: dict[tuple[str, str, str], dict[str, object]] = {}
    latest_duration: dict[tuple[str, str, str], MetadataObservation] = {}
    for item in observations:
        run_id = item.correlation.run_id if item.correlation else None
        if run_id is None or run_id not in wanted:
            continue
        key = (run_id, _model_of(item), item.dimensions.get("provider", ""))
        row = groups.setdefault(
            key,
            {
                "run_id": run_id,
                "model_key": key[1],
                "provider_label": key[2],
                "input_total": 0.0,
                "input_samples": 0,
                "output_total": 0.0,
                "output_samples": 0,
                "failures": 0,
                "lifecycle_failures": 0,
                "run_duration": None,
                "duration_samples": 0,
                "steps": 0,
            },
        )
        name = item.measurement.name
        if name not in HEADER_ONLY_METRICS:
            row["steps"] = int(_number(row["steps"])) + 1
        if is_failure(item):
            bucket = "lifecycle_failures" if name in RUN_LIFECYCLE_METRICS else "failures"
            row[bucket] = int(_number(row[bucket])) + 1
        if item.component.id == MODEL_INFERENCE_COMPONENT and name in (
            "input_tokens",
            "output_tokens",
        ):
            prefix = "input" if name == "input_tokens" else "output"
            row[f"{prefix}_total"] = _number(row[f"{prefix}_total"]) + max(
                0.0, item.measurement.value
            )
            row[f"{prefix}_samples"] = int(_number(row[f"{prefix}_samples"])) + 1
        if name == "run_duration_ms":
            row["duration_samples"] = int(_number(row["duration_samples"])) + 1
            current = latest_duration.get(key)
            if current is None or (item.observed_at, item.observation_id) > (
                current.observed_at,
                current.observation_id,
            ):
                latest_duration[key] = item
                row["run_duration"] = item.measurement.value
    return [groups[key] for key in sorted(groups)]


@dataclass(slots=True)
class _RunRollup:
    input_tokens: float = 0.0
    input_samples: int = 0
    output_tokens: float = 0.0
    output_samples: int = 0
    cost: float = 0.0
    unpriced: bool = False
    failures: int = 0
    lifecycle_failures: int = 0
    duration_ms: float | None = None
    steps: int = 0
    model_tokens: dict[str, float] = field(default_factory=dict)

    @property
    def errors(self) -> int:
        """Error-level steps outside the run lifecycle; a run that failed only on
        its lifecycle rows counts once, so one failure never reads as three."""

        if self.failures:
            return self.failures
        return 1 if self.lifecycle_failures else 0

    @property
    def has_tokens(self) -> bool:
        return self.input_samples + self.output_samples > 0

    def cost_or_none(self) -> float | None:
        if not self.has_tokens or self.unpriced:
            return None
        return round(self.cost, 6)

    def best_model(self) -> str | None:
        ranked = sorted(
            ((tokens, model) for model, tokens in self.model_tokens.items() if model != "unknown"),
            key=lambda pair: (-pair[0], pair[1]),
        )
        return ranked[0][1] if ranked else None


def _rollups(
    rows: Sequence[Mapping[str, object]], prices: ModelPriceTable
) -> dict[str, _RunRollup]:
    result: dict[str, _RunRollup] = {}
    for row in rows:
        run_id = row.get("run_id")
        if not isinstance(run_id, str) or _RUN_ID_RE.fullmatch(run_id) is None:
            continue
        rollup = result.setdefault(run_id, _RunRollup())
        model = _safe_model(row.get("model_key"))
        provider = _safe_label(row.get("provider_label"), "")
        input_total = max(0.0, _number(row.get("input_total")))
        output_total = max(0.0, _number(row.get("output_total")))
        input_samples = max(0, int(_number(row.get("input_samples"))))
        output_samples = max(0, int(_number(row.get("output_samples"))))
        rollup.steps += max(0, int(_number(row.get("steps"))))
        rollup.failures += max(0, int(_number(row.get("failures"))))
        rollup.lifecycle_failures += max(0, int(_number(row.get("lifecycle_failures"))))
        if int(_number(row.get("duration_samples"))) > 0:
            duration = _number(row.get("run_duration"))
            if math.isfinite(duration) and duration >= 0:
                rollup.duration_ms = max(rollup.duration_ms or 0.0, duration)
        if input_samples + output_samples == 0:
            continue
        rollup.input_tokens += input_total
        rollup.input_samples += input_samples
        rollup.output_tokens += output_total
        rollup.output_samples += output_samples
        rollup.model_tokens[model] = rollup.model_tokens.get(model, 0.0) + (
            input_total + output_total
        )
        _, price = prices.classify(model, provider)
        cost = _cost(price, input_total, output_total)
        if cost is None:
            rollup.unpriced = True
        else:
            rollup.cost += cost
    return result


# ---------------------------------------------------------------------------
# Recent conversations
# ---------------------------------------------------------------------------


def recent_conversation_rows_from_observations(
    observations: Iterable[MetadataObservation], lower: datetime, upper: datetime
) -> list[dict[str, object]]:
    """Reference equivalent of the adapter's two recent-conversation reads.

    A conversation is listed when a row carrying its id lies in the window; its
    runs are the run ids on those rows.  Failed runs and models then come from
    every row of those runs, because inner model and tool rows usually carry
    only the run id.
    """

    every = list(observations)
    grouped: dict[str, list[MetadataObservation]] = defaultdict(list)
    by_run: dict[str, list[MetadataObservation]] = defaultdict(list)
    for item in every:
        correlation = item.correlation
        if correlation and correlation.run_id:
            by_run[correlation.run_id].append(item)
        if correlation and correlation.conversation_id and lower <= _utc(item.observed_at) < upper:
            grouped[correlation.conversation_id].append(item)
    rows: list[dict[str, object]] = []
    for conversation_id, items in grouped.items():
        runs = [item for item in items if item.correlation and item.correlation.run_id]
        latest = max(runs, key=lambda item: (item.observed_at, item.observation_id), default=None)
        run_ids = sorted({str(item.correlation.run_id) for item in runs if item.correlation})
        rows.append(
            {
                "conversation_id": conversation_id,
                "first_at": min(_utc(item.observed_at) for item in items),
                "last_at": max(_utc(item.observed_at) for item in items),
                "run_count": len(run_ids),
                "failed_run_count": sum(
                    1 for run_id in run_ids if any(is_failure(row) for row in by_run[run_id])
                ),
                "latest_run_id": (
                    latest.correlation.run_id if latest and latest.correlation else None
                ),
                "models": sorted(
                    {
                        _model_of(row)
                        for run_id in run_ids
                        for row in by_run[run_id]
                        if row.component.id == MODEL_INFERENCE_COMPONENT
                    }
                ),
            }
        )
    return rows


def build_conversation_list(
    rows: Sequence[Mapping[str, object]],
    *,
    lower: datetime,
    upper: datetime,
    limit: int,
    partial: bool = False,
) -> dict[str, object]:
    """Newest-first recent conversations with run counts and models used.

    ``partial`` means only that a bounded storage read stopped early; showing
    ``limit`` of more conversations is not partial.
    """

    items: list[dict[str, object]] = []
    for row in rows:
        conversation_id = row.get("conversation_id")
        first_at = _parse_time(row.get("first_at"))
        last_at = _parse_time(row.get("last_at"))
        if (
            not isinstance(conversation_id, str)
            or _RUN_ID_RE.fullmatch(conversation_id) is None
            or first_at is None
            or last_at is None
        ):
            continue
        latest = row.get("latest_run_id")
        raw_models = row.get("models")
        models = sorted(
            {
                _safe_model(model)
                for model in (raw_models if isinstance(raw_models, (list, tuple)) else ())
            }
            - {"unknown"}
        )
        items.append(
            {
                "conversationId": conversation_id,
                "firstAt": _iso(first_at),
                "lastAt": _iso(last_at),
                "runCount": max(0, int(_number(row.get("run_count")))),
                "failedRunCount": max(0, int(_number(row.get("failed_run_count")))),
                "latestRunId": (
                    latest if isinstance(latest, str) and _RUN_ID_RE.fullmatch(latest) else None
                ),
                "models": models[:CONVERSATION_MODELS_MAX],
            }
        )
    items.sort(key=lambda item: (str(item["lastAt"]), str(item["conversationId"])), reverse=True)
    return {
        "window": {"from": _iso(lower), "to": _iso(upper)},
        "items": items[:limit],
        "partial": partial,
        "capturePolicy": CAPTURE_POLICY,
    }


# ---------------------------------------------------------------------------
# Conversation replay
# ---------------------------------------------------------------------------


def _gap(
    kind: str,
    *,
    run_id: str | None = None,
    span_id: str | None = None,
    at: datetime | None = None,
) -> dict[str, object]:
    return {"kind": kind, "runId": run_id, "spanId": span_id, "at": _iso(at)}


def _step_duration(item: MetadataObservation) -> float | None:
    unit = (item.measurement.unit or "").casefold()
    if unit not in _DURATION_UNITS:
        return None
    if item.kind != "span" and not item.measurement.name.endswith("duration_ms"):
        return None
    value = item.measurement.value
    return round(value, 3) if math.isfinite(value) and value >= 0 else None


def _step_payload(item: MetadataObservation, started_at: datetime | None) -> dict[str, object]:
    category = step_category(item)
    when = _utc(item.observed_at)
    offset = (when - started_at).total_seconds() * 1000.0 if started_at is not None else None
    model = _safe_model(_model_of(item)) if category == "model_call" else "unknown"
    is_tokens = item.component.id == MODEL_INFERENCE_COMPONENT
    name = item.measurement.name
    tokens = int(round(max(0.0, item.measurement.value)))
    error_class = item.dimensions.get("errorClass")
    return {
        "stepId": item.observation_id,
        "at": _iso(when),
        "offsetMs": round(offset, 3) if offset is not None and offset >= 0 else None,
        "durationMs": _step_duration(item),
        "category": category,
        "level": _log_level(item),
        "componentId": item.component.id,
        "operation": item.operation,
        "model": None if model == "unknown" else model,
        "inputTokens": tokens if is_tokens and name == "input_tokens" else None,
        "outputTokens": tokens if is_tokens and name == "output_tokens" else None,
        "outcome": _normalize_outcome(item),
        "errorClass": _safe_label(error_class) if error_class else None,
        "errorSummary": error_summary(_safe_label(error_class)) if error_class else None,
        "spanId": item.trace.span_id if item.trace else None,
        "parentSpanId": item.trace.parent_span_id if item.trace else None,
    }


def _run_gaps(
    run_id: str,
    items: Sequence[MetadataObservation],
    listable: Sequence[MetadataObservation],
    steps: Sequence[MetadataObservation],
    step_count: int,
    first_at: datetime | None,
) -> tuple[list[dict[str, object]], bool]:
    gaps: list[dict[str, object]] = []
    has_lifecycle = any(item.measurement.name in RUN_LIFECYCLE_METRICS for item in items)
    has_other = any(item.measurement.name not in RUN_LIFECYCLE_METRICS for item in items)
    start = _utc(items[0].observed_at) if items else first_at
    if not has_lifecycle:
        gaps.append(_gap("missing_lifecycle", run_id=run_id, at=start))
    elif not has_other and step_count <= len(listable):
        gaps.append(_gap("missing_steps", run_id=run_id, at=start))
    truncated = step_count > len(steps)
    if truncated:
        last = _utc(steps[-1].observed_at) if steps else start
        gaps.append(_gap("steps_truncated", run_id=run_id, at=last))
    else:
        # Parents can lie beyond a truncated page, so only complete runs are
        # checked; ``steps_truncated`` already says that run is incomplete.
        spans = {item.trace.span_id for item in items if item.trace and item.trace.span_id}
        reported: set[str] = set()
        for item in steps:
            parent = item.trace.parent_span_id if item.trace else None
            if parent and parent not in spans and parent not in reported:
                reported.add(parent)
                gaps.append(
                    _gap(
                        "missing_parent",
                        run_id=run_id,
                        span_id=item.trace.span_id if item.trace else None,
                        at=_utc(item.observed_at),
                    )
                )
    cut = len(gaps) > REPLAY_RUN_GAPS_MAX
    return gaps[:REPLAY_RUN_GAPS_MAX], truncated or cut


def build_conversation_replay(
    index: ConversationIndex,
    *,
    offset: int,
    limit: int,
    rollup_rows: Sequence[Mapping[str, object]],
    observations: Sequence[MetadataObservation],
    prices: ModelPriceTable,
    partial: bool = False,
) -> dict[str, object]:
    """Bounded, metadata-only replay page of one conversation.

    ``observations`` holds the earliest rows of each run on this page plus each
    run's lifecycle rows and first error row (the run-header read), so the
    header of a long run is right even when its end lies beyond the step cap.
    ``rollup_rows`` cover every run of the conversation and give exact token,
    failure, duration and step counts independent of the step cap.

    Steps are every row of a run except ``run_status`` / ``run_duration_ms``,
    which only set the header (status, finishedAt, durationMs); ``stepCount``
    counts those listable steps.  ``errorCount`` sums each run's error-level
    steps outside the run lifecycle, counting a run that failed only on its
    lifecycle rows once; ``firstErrorRunId`` is the first such run.
    """

    page = index.runs[offset : offset + limit]
    page_ids = {ref.run_id for ref in page}
    grouped: dict[str, dict[str, MetadataObservation]] = defaultdict(dict)
    for item in observations:
        run_id = item.correlation.run_id if item.correlation else None
        if run_id in page_ids:
            grouped[str(run_id)][item.observation_id] = item
    rollups = _rollups(rollup_rows, prices)

    runs: list[dict[str, object]] = []
    any_run_partial = False
    for position, ref in enumerate(page):
        items = sorted(
            grouped.get(ref.run_id, {}).values(),
            key=lambda item: (item.observed_at, item.observation_id),
        )
        headers = project_runs(items)
        header = headers[0] if headers else None
        rollup = rollups.get(ref.run_id)
        # Terminal lifecycle rows only shape the header; every other row is a step.
        listable = [item for item in items if item.measurement.name not in HEADER_ONLY_METRICS]
        step_count = max(rollup.steps if rollup else 0, len(listable))
        steps = listable[:REPLAY_MAX_STEPS]
        started = (header.started_at if header else None) or ref.first_at
        gaps, run_partial = _run_gaps(ref.run_id, items, listable, steps, step_count, ref.first_at)
        run_partial = run_partial or partial
        any_run_partial = any_run_partial or run_partial
        model = (rollup.best_model() if rollup else None) or (header.model if header else None)
        safe_model = _safe_model(model) if model else "unknown"
        duration = header.duration_ms if header else None
        runs.append(
            {
                "runId": ref.run_id,
                "turn": offset + position + 1,
                "status": header.status if header else "unknown",
                "startedAt": _iso(started),
                "finishedAt": _iso(header.finished_at if header else None),
                "durationMs": (
                    round(duration, 3)
                    if duration is not None and math.isfinite(duration) and duration >= 0
                    else None
                ),
                "model": None if safe_model == "unknown" else safe_model,
                "traceId": header.trace_id if header else None,
                "inputTokens": (
                    int(round(rollup.input_tokens)) if rollup and rollup.input_samples else None
                ),
                "outputTokens": (
                    int(round(rollup.output_tokens)) if rollup and rollup.output_samples else None
                ),
                "cost": rollup.cost_or_none() if rollup else None,
                "failure": _failure_payload(header.failure if header else None),
                "steps": [_step_payload(item, started) for item in steps],
                "stepCount": step_count,
                "partial": run_partial,
                "gaps": gaps,
            }
        )

    known = [rollups[ref.run_id] for ref in index.runs if ref.run_id in rollups]
    with_input = [rollup for rollup in known if rollup.input_samples]
    with_output = [rollup for rollup in known if rollup.output_samples]
    with_tokens = [rollup for rollup in known if rollup.has_tokens]
    durations = [rollup.duration_ms for rollup in known if rollup.duration_ms is not None]
    first_error = next(
        (
            ref.run_id
            for ref in index.runs
            if ref.run_id in rollups and rollups[ref.run_id].errors > 0
        ),
        None,
    )
    total_cost: float | None = None
    if with_tokens and not any(rollup.unpriced for rollup in with_tokens):
        total_cost = round(sum(rollup.cost for rollup in with_tokens), 6)

    gaps: list[dict[str, object]] = []
    if index.orphan_rows:
        gaps.append(_gap("no_run_id", at=index.first_orphan_at))
    storage_limited = partial or index.truncated
    if storage_limited:
        gaps.append(_gap("storage_limit"))
    next_offset = offset + limit
    return {
        "conversationId": index.conversation_id,
        "firstAt": _iso(index.first_at),
        "lastAt": _iso(index.last_at),
        "runCount": len(index.runs),
        "totals": {
            "durationMs": round(sum(durations), 3) if durations else None,
            "inputTokens": (
                int(round(sum(rollup.input_tokens for rollup in with_input)))
                if with_input
                else None
            ),
            "outputTokens": (
                int(round(sum(rollup.output_tokens for rollup in with_output)))
                if with_output
                else None
            ),
            "cost": total_cost,
            "currency": prices.currency,
            "errorCount": sum(rollup.errors for rollup in known),
            "firstErrorRunId": first_error,
        },
        "runs": runs,
        "nextCursor": (
            encode_replay_cursor(index.conversation_id, next_offset)
            if next_offset < len(index.runs)
            else None
        ),
        "partial": storage_limited or any_run_partial,
        "gaps": gaps[:REPLAY_GAPS_MAX],
        "capturePolicy": CAPTURE_POLICY,
    }


__all__ = [
    "CONVERSATION_LIST_MAX_RUN_ROWS",
    "CONVERSATION_LIST_RUNS_MAX",
    "CONVERSATIONS_DEFAULT_LIMIT",
    "CONVERSATIONS_DEFAULT_WINDOW",
    "CONVERSATIONS_MAX_LIMIT",
    "CONVERSATIONS_MAX_WINDOW",
    "ConversationIndex",
    "ConversationRunRef",
    "GAP_KINDS",
    "HEADER_ONLY_METRICS",
    "REPLAY_DEFAULT_LIMIT",
    "REPLAY_MAX_LIMIT",
    "REPLAY_MAX_PAGE_ROWS",
    "REPLAY_MAX_ROLLUP_ROWS",
    "REPLAY_MAX_RUNS",
    "REPLAY_MAX_STEPS",
    "STEP_CATEGORIES",
    "STEP_CATEGORY_VALUES",
    "build_conversation_list",
    "build_conversation_replay",
    "conversation_index_from_observations",
    "conversation_index_from_rows",
    "decode_replay_cursor",
    "encode_replay_cursor",
    "recent_conversation_rows_from_observations",
    "run_rollup_rows_from_observations",
    "step_category",
]
