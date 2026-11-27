"""ClickHouse reads for the conversation replay insights (ADR-0021).

``ConversationQueries`` is mixed into ``ProductionObservatoryStore`` and reuses
its bounded ``_insight_rows`` executor and ``_INSIGHT_COLUMNS`` projection, so
every statement carries the same execution/scan limits and reports hitting
one as ``partial``.  Conversation and run identifiers are typed HTTP
parameters (``{name:String}`` / ``{name:Array(String)}``) and never become SQL
source text; they are also validated as UUIDs before any read.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from aura_observatory.adapters.query_clickhouse import observation as _observation
from aura_observatory.adapters.query_clickhouse import sql as _sql
from aura_observatory.contract import MetadataObservation

# The adapters package may not import the insights package modules (module
# registry), so these mirror ``conversation_replay`` / ``insights_vocabulary``;
# tests/test_obs_conversation_replay.py pins them equal.
CONVERSATIONS_MAX_LIMIT = 50
REPLAY_MAX_LIMIT = 50
REPLAY_MAX_ROLLUP_ROWS = 10_000
REPLAY_MAX_RUNS = 1000
REPLAY_MAX_STEPS = 200
RUN_HEADER_MAX_ROWS = 200
MODEL_INFERENCE_COMPONENT = "aura.runtime.model_inference"
RUN_LIFECYCLE_METRICS = ("run_started", "run_status", "run_duration_ms")
HEADER_ONLY_METRICS = ("run_status", "run_duration_ms")
CONVERSATION_LIST_RUNS_MAX = 100
CONVERSATION_LIST_MAX_RUN_ROWS = 10_000

_UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

# Mirrors ``insights_projections.is_failure``: a non-empty closed error class,
# or an outcome (falling back to the legacy status) that normalizes to failed.
_FAILURE = (
    "(dimensions['errorClass'] != '' OR lower(if(dimensions['outcome'] != '', "
    "dimensions['outcome'], dimensions['status'])) IN ('failed', 'error'))"
)
# Mirrors ``insights_projections._model_of``.
_MODEL_KEY = (
    "if(model_id != '', model_id, if(dimensions['provider'] != '', "
    "dimensions['provider'], 'unknown'))"
)
_IS_MODEL_INFERENCE = f"component_id = {_sql(MODEL_INFERENCE_COMPONENT)}"


def _uuid_param(value: str, label: str) -> str:
    if not isinstance(value, str) or _UUID_RE.fullmatch(value) is None:
        raise ValueError(f"{label} is invalid")
    return value


def _uuid_array(values: Sequence[str], maximum: int) -> str:
    if not 1 <= len(values) <= maximum:
        raise ValueError("run identifier list is out of range")
    # Each value is a validated UUID, so the Array(String) literal sent as the
    # typed parameter cannot contain quotes or separators.
    return "[" + ",".join(f"'{_uuid_param(value, 'run identifier')}'" for value in values) + "]"


def _bounded(limit: int, maximum: int) -> int:
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= maximum:
        raise ValueError("conversation row limit is out of range")
    return limit


class ConversationQueries:
    """Bounded conversation replay reads over the ``observations`` table."""

    _INSIGHT_COLUMNS: str

    if TYPE_CHECKING:

        async def _insight_rows(
            self, statement: str, params: dict[str, object]
        ) -> tuple[list[dict[str, Any]], bool]: ...

    async def insight_conversation_runs(
        self, conversation_id: str, *, limit: int
    ) -> tuple[dict[str, Any], bool]:
        """Return ``{"summary": row | None, "runs": rows}`` for one conversation.

        ``summary`` counts every row carrying the id (and those without a run
        id); ``runs`` lists run ids with first/last time in first-seen order.
        """

        params: dict[str, object] = {
            "conversation_id": _uuid_param(conversation_id, "conversation identifier")
        }
        limit = _bounded(limit, REPLAY_MAX_RUNS + 1)
        summary, summary_partial = await self._insight_rows(
            "SELECT count() AS rows_total, countIf(run_id = '') AS orphan_rows, "
            "min(observed_at) AS first_seen, max(observed_at) AS last_seen, "
            "minIf(observed_at, run_id = '') AS first_orphan_at FROM observations "
            "WHERE conversation_id = {conversation_id:String}",
            params,
        )
        runs, runs_partial = await self._insight_rows(
            "SELECT run_id, min(observed_at) AS first_at, max(observed_at) AS last_at "
            "FROM observations WHERE conversation_id = {conversation_id:String} AND "
            "run_id != '' GROUP BY run_id ORDER BY first_at, run_id "
            f"LIMIT {limit}",
            params,
        )
        return (
            {"summary": dict(summary[0]) if summary else None, "runs": [dict(row) for row in runs]},
            summary_partial or runs_partial,
        )

    async def insight_conversation_run_observations(
        self, run_ids: Sequence[str], *, per_run_limit: int
    ) -> tuple[list[MetadataObservation], bool]:
        """Earliest ``per_run_limit`` rows of each run plus each run's header rows.

        Rows without a conversation id are included: inner spans of a run
        often carry only the run correlation.
        """

        if not run_ids:
            return [], False
        params: dict[str, object] = {"run_ids": _uuid_array(run_ids, REPLAY_MAX_LIMIT)}
        per_run_limit = _bounded(per_run_limit, REPLAY_MAX_STEPS + 1)
        order = "ORDER BY run_id, observed_at, observation_id"
        selector = f"SELECT {self._INSIGHT_COLUMNS} FROM observations WHERE "
        in_runs = "run_id IN {run_ids:Array(String)}"
        header_only = ", ".join(_sql(name) for name in HEADER_ONLY_METRICS)
        # Terminal lifecycle rows are header-only (read below), never listed steps.
        steps, steps_partial = await self._insight_rows(
            f"{selector}{in_runs} AND measurement_name NOT IN ({header_only}) {order} "
            f"LIMIT {per_run_limit} BY run_id "
            f"LIMIT {per_run_limit * len(run_ids)}",
            params,
        )
        names = ", ".join(_sql(name) for name in RUN_LIFECYCLE_METRICS)
        lifecycle, lifecycle_partial = await self._insight_rows(
            f"{selector}{in_runs} AND measurement_name IN ({names}) {order} "
            f"LIMIT {RUN_HEADER_MAX_ROWS} BY run_id LIMIT {RUN_HEADER_MAX_ROWS * len(run_ids)}",
            params,
        )
        first_errors, errors_partial = await self._insight_rows(
            f"{selector}{in_runs} AND dimensions['errorClass'] != '' {order} "
            f"LIMIT 1 BY run_id LIMIT {len(run_ids)}",
            params,
        )
        per_run: dict[object, int] = {}
        for row in lifecycle:
            per_run[row.get("run_id")] = per_run.get(row.get("run_id"), 0) + 1
        merged: dict[str, MetadataObservation] = {}
        for row in [*steps, *lifecycle, *first_errors]:
            item = _observation(row)
            merged[item.observation_id] = item
        return list(merged.values()), (
            steps_partial
            or lifecycle_partial
            or errors_partial
            or any(count >= RUN_HEADER_MAX_ROWS for count in per_run.values())
        )

    async def insight_conversation_run_rollups(
        self, run_ids: Sequence[str], *, limit: int
    ) -> tuple[list[dict[str, object]], bool]:
        """Per (run, model, provider) token sums, failures, duration and row counts."""

        if not run_ids:
            return [], False
        params: dict[str, object] = {"run_ids": _uuid_array(run_ids, REPLAY_MAX_RUNS)}
        limit = _bounded(limit, REPLAY_MAX_ROLLUP_ROWS + 1)
        tokens = {
            prefix: f"{_IS_MODEL_INFERENCE} AND measurement_name = {_sql(prefix + '_tokens')}"
            for prefix in ("input", "output")
        }
        lifecycle = ", ".join(_sql(name) for name in RUN_LIFECYCLE_METRICS)
        header_only = ", ".join(_sql(name) for name in HEADER_ONLY_METRICS)
        statement = (
            f"SELECT run_id, {_MODEL_KEY} AS model_key, "
            "dimensions['provider'] AS provider_label, "
            f"sumIf(greatest(measurement_value, 0), {tokens['input']}) AS input_total, "
            f"countIf({tokens['input']}) AS input_samples, "
            f"sumIf(greatest(measurement_value, 0), {tokens['output']}) AS output_total, "
            f"countIf({tokens['output']}) AS output_samples, "
            f"countIf({_FAILURE} AND measurement_name NOT IN ({lifecycle})) AS failures, "
            f"countIf({_FAILURE} AND measurement_name IN ({lifecycle})) AS lifecycle_failures, "
            "argMaxIf(measurement_value, observed_at, measurement_name = 'run_duration_ms') "
            "AS run_duration, countIf(measurement_name = 'run_duration_ms') AS duration_samples, "
            f"countIf(measurement_name NOT IN ({header_only})) AS steps FROM observations WHERE "
            "run_id IN {run_ids:Array(String)} GROUP BY run_id, model_key, provider_label "
            f"ORDER BY run_id, model_key, provider_label LIMIT {limit}"
        )
        rows, partial = await self._insight_rows(statement, params)
        return [dict(row) for row in rows], partial

    async def insight_recent_conversations(
        self, lower: datetime, upper: datetime, *, limit: int
    ) -> tuple[list[dict[str, object]], bool]:
        """Conversations with at least one row carrying their id in the window.

        ``failed_run_count`` and ``models`` cover every row of each listed
        conversation's runs (up to ``CONVERSATION_LIST_RUNS_MAX`` runs each;
        more is reported as partial).
        """

        limit = _bounded(limit, CONVERSATIONS_MAX_LIMIT)
        window = {
            "from_time": lower.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
            "to_time": upper.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.%f")[:-3],
        }
        in_window = (
            "observed_at >= {from_time:DateTime64(3, 'UTC')} AND "
            "observed_at < {to_time:DateTime64(3, 'UTC')}"
        )
        conversations, listing_partial = await self._insight_rows(
            "SELECT conversation_id, min(observed_at) AS first_at, max(observed_at) AS last_at, "
            "uniqExactIf(run_id, run_id != '') AS run_count, "
            "argMaxIf(run_id, observed_at, run_id != '') AS latest_run_id, "
            f"groupUniqArrayIf({CONVERSATION_LIST_RUNS_MAX})(run_id, run_id != '') AS run_ids "
            f"FROM observations WHERE {in_window} AND conversation_id != '' "
            "GROUP BY conversation_id ORDER BY last_at DESC, conversation_id DESC "
            f"LIMIT {limit}",
            window,
        )
        ids = [
            str(row.get("conversation_id"))
            for row in conversations
            if _UUID_RE.fullmatch(str(row.get("conversation_id")))
        ]
        if not ids:
            return [], listing_partial
        # Inner model and tool rows usually carry only the run id, so failed runs
        # and models come from every row of the listed conversations' runs.
        run_rows, runs_partial = await self._insight_rows(
            f"SELECT run_id, countIf({_FAILURE}) AS failures, "
            f"groupUniqArrayIf(64)({_MODEL_KEY}, {_IS_MODEL_INFERENCE}) AS models "
            "FROM observations WHERE run_id IN (SELECT run_id FROM observations WHERE "
            f"{in_window} AND conversation_id IN {{conversation_ids:Array(String)}} AND "
            "run_id != '') GROUP BY run_id ORDER BY run_id "
            f"LIMIT {CONVERSATION_LIST_MAX_RUN_ROWS + 1}",
            {**window, "conversation_ids": _uuid_array(ids, CONVERSATIONS_MAX_LIMIT)},
        )
        per_run = {str(row.get("run_id")): row for row in run_rows}
        partial = listing_partial or runs_partial or len(run_rows) > CONVERSATION_LIST_MAX_RUN_ROWS
        result: list[dict[str, object]] = []
        for row in conversations:
            raw_runs = row.get("run_ids")
            runs = [str(run) for run in raw_runs] if isinstance(raw_runs, list) else []
            try:
                run_count = int(str(row.get("run_count") or 0))
            except ValueError:
                run_count = 0
            # The run id array is bounded; more runs than it holds is partial.
            partial = partial or run_count > len(runs)
            models: set[str] = set()
            failed = 0
            for run in runs:
                found = per_run.get(run)
                if found is None:
                    continue
                try:
                    failed += 1 if int(str(found.get("failures") or 0)) > 0 else 0
                except ValueError:
                    pass
                raw_models = found.get("models")
                if isinstance(raw_models, list):
                    models.update(str(model) for model in raw_models)
            result.append(
                {
                    "conversation_id": row.get("conversation_id"),
                    "first_at": row.get("first_at"),
                    "last_at": row.get("last_at"),
                    "run_count": run_count,
                    "failed_run_count": failed,
                    "latest_run_id": row.get("latest_run_id"),
                    "models": sorted(models),
                }
            )
        return result, partial


__all__ = ["ConversationQueries"]
