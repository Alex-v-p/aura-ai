"""Owner-facing operational insights over Observatory-owned metadata (ADR-0021).

This module answers the redesigned Observatory's landing questions -- is Aura
healthy right now, what is it using and what does it cost, and what went
wrong -- from the metadata observations Observatory already owns.  Every
projection is bounded, content-free and derived only from closed metadata
fields: component, operation, measurement, closed dimensions, correlation and
execution markers.  Error summaries come from a fixed catalogue keyed by the
closed ``errorClass`` vocabulary, so no producer text can ever reach them.

Storage adapters supply narrow inputs through :class:`InsightsSourcePort`; the
in-memory reference store is projected through the same pure builders so both
paths share one implementation of the semantics.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from functools import wraps
from time import monotonic
from typing import Any, cast

from aura_observatory.contract import MetadataObservation
from aura_observatory.contract import MetadataObservationV2 as MetadataObservationV2
from aura_observatory.conversation_replay import (
    CONVERSATIONS_DEFAULT_LIMIT,
    CONVERSATIONS_DEFAULT_WINDOW,
    CONVERSATIONS_MAX_LIMIT,
    CONVERSATIONS_MAX_WINDOW,
    REPLAY_DEFAULT_LIMIT,
    REPLAY_MAX_LIMIT,
    REPLAY_MAX_ROLLUP_ROWS,
    REPLAY_MAX_RUNS,
    REPLAY_MAX_STEPS,
    build_conversation_list,
    build_conversation_replay,
    conversation_index_from_observations,
    conversation_index_from_rows,
    decode_replay_cursor,
    recent_conversation_rows_from_observations,
    run_rollup_rows_from_observations,
)
from aura_observatory.insights_pricing import (
    ModelPrice,
    ModelPriceTable,
    load_price_table,
    parse_price_table,
)
from aura_observatory.insights_pricing import (
    _price_value as _price_value,
)
from aura_observatory.insights_projections import (
    InsightsSourcePort,
    _utc,
    background_rows_from_observations,
    bounded_window,
    build_failure_page,
    build_health_summary,
    build_run_log,
    build_usage_report,
    component_rows_from_observations,
    is_failure,
    run_header_rows,
    usage_rows_from_observations,
)
from aura_observatory.insights_projections import (
    RunHeader as RunHeader,
)
from aura_observatory.insights_projections import (
    _cost as _cost,
)
from aura_observatory.insights_projections import (
    _failure_payload as _failure_payload,
)
from aura_observatory.insights_projections import (
    _iso as _iso,
)
from aura_observatory.insights_projections import (
    _log_level as _log_level,
)
from aura_observatory.insights_projections import (
    _model_of as _model_of,
)
from aura_observatory.insights_projections import (
    _number as _number,
)
from aura_observatory.insights_projections import (
    _parse_time as _parse_time,
)
from aura_observatory.insights_projections import (
    _part_state as _part_state,
)
from aura_observatory.insights_projections import (
    _percentile as _percentile,
)
from aura_observatory.insights_projections import (
    _safe_label as _safe_label,
)
from aura_observatory.insights_projections import (
    _safe_model as _safe_model,
)
from aura_observatory.insights_projections import (
    project_runs as project_runs,
)
from aura_observatory.insights_vocabulary import (
    _CURRENCY_RE as _CURRENCY_RE,
)
from aura_observatory.insights_vocabulary import (
    _LABEL_RE as _LABEL_RE,
)
from aura_observatory.insights_vocabulary import (
    _MODEL_RE as _MODEL_RE,
)
from aura_observatory.insights_vocabulary import (
    _RUN_ID_RE,
    BACKGROUND_MAX,
    BACKGROUND_METRICS,
    BACKGROUND_WINDOW,
    ERROR_SUMMARIES,
    FAILURES_DEFAULT_WINDOW,
    FAILURES_MAX_LIMIT,
    FAILURES_MAX_WINDOW,
    FIRST_REPLY_METRIC,
    INSIGHT_MAX_SOURCE_ROWS,
    PARTS_MAX,
    PARTS_WINDOW,
    RUN_LIFECYCLE_METRICS,
    RUN_LOG_DEFAULT_LIMIT,
    RUN_LOG_MAX_LIMIT,
    SELF_TELEMETRY_PREFIX,
    USAGE_DEFAULT_WINDOW,
    USAGE_MAX_ROWS,
    USAGE_MAX_WINDOW,
    USAGE_METRICS,
    error_summary,
)
from aura_observatory.insights_vocabulary import (
    CAPTURE_POLICY as CAPTURE_POLICY,
)
from aura_observatory.insights_vocabulary import (
    FAILED_OUTCOME_VALUES as FAILED_OUTCOME_VALUES,
)
from aura_observatory.insights_vocabulary import (
    GENERIC_ERROR_SUMMARY as GENERIC_ERROR_SUMMARY,
)
from aura_observatory.insights_vocabulary import (
    LOCAL_PROVIDERS as LOCAL_PROVIDERS,
)
from aura_observatory.insights_vocabulary import (
    MODEL_INFERENCE_COMPONENT as MODEL_INFERENCE_COMPONENT,
)
from aura_observatory.insights_vocabulary import (
    NEEDS_LOOK_MAX as NEEDS_LOOK_MAX,
)
from aura_observatory.insights_vocabulary import (
    PART_FAILING_MIN_FAILURES as PART_FAILING_MIN_FAILURES,
)
from aura_observatory.insights_vocabulary import (
    PART_FAILING_RATIO as PART_FAILING_RATIO,
)
from aura_observatory.insights_vocabulary import (
    PRICE_MAX_PER_MILLION as PRICE_MAX_PER_MILLION,
)
from aura_observatory.insights_vocabulary import (
    PRICE_TABLE_MAX_MODELS as PRICE_TABLE_MAX_MODELS,
)
from aura_observatory.insights_vocabulary import (
    RUN_HEADER_MAX_ROWS as RUN_HEADER_MAX_ROWS,
)
from aura_observatory.insights_vocabulary import (
    STALE_AFTER as STALE_AFTER,
)
from aura_observatory.insights_vocabulary import (
    STUCK_AFTER as STUCK_AFTER,
)
from aura_observatory.insights_vocabulary import (
    TOKEN_ESTIMATOR as TOKEN_ESTIMATOR,
)
from aura_observatory.insights_vocabulary import (
    WORDS_PER_TOKEN as WORDS_PER_TOKEN,
)
from aura_observatory.query import (
    ObservatoryQueryService,
)
from aura_observatory.query import (
    _normalize_outcome as _normalize_outcome,
)
from aura_observatory.query import (
    run_projection as run_projection,
)

# ---------------------------------------------------------------------------
# Application service
# ---------------------------------------------------------------------------


def _insight_resource(name: str) -> Any:
    def decorate(function: Any) -> Any:
        @wraps(function)
        async def wrapped(self: ObservatoryInsightsService, *args: Any, **kwargs: Any) -> Any:
            started = monotonic()
            try:
                result = await function(self, *args, **kwargs)
            except Exception:
                self._record(name, started, "failed")
                raise
            self._record(name, started, "succeeded")
            return result

        return wrapped

    return decorate


class ObservatoryInsightsService:
    """Owner-facing health, usage, failure and run-log use cases."""

    def __init__(
        self,
        query: ObservatoryQueryService,
        prices: ModelPriceTable | None = None,
        *,
        source: InsightsSourcePort | None = None,
    ) -> None:
        self.query = query
        self.prices = prices or ModelPriceTable(models={})
        candidate = source if source is not None else query.query_port
        self.source: InsightsSourcePort | None = (
            cast(InsightsSourcePort, candidate)
            if candidate is not None and hasattr(candidate, "insight_observations")
            else None
        )

    def _record(self, resource: str, started: float, outcome: str) -> None:
        metrics = self.query.metrics
        try:
            metrics.record(
                "observatory_query_duration_ms",
                (monotonic() - started) * 1000.0,
                {"resource": resource},
            )
            metrics.record(
                "observatory_query_outcome",
                labels={"resource": resource, "outcome": outcome},
            )
        except Exception:
            # Instrumentation is best effort and never changes a read.
            return

    async def _reference(self) -> list[MetadataObservation]:
        return list(await self.query.store.list_observations())

    async def _observations(
        self,
        lower: datetime,
        upper: datetime,
        *,
        metrics: Sequence[str],
        include_failures: bool,
    ) -> tuple[list[MetadataObservation], bool]:
        limit = INSIGHT_MAX_SOURCE_ROWS
        storage_partial = False
        if self.source is not None:
            rows, storage_partial = await self.source.insight_observations(
                lower, upper, metrics=metrics, include_failures=include_failures, limit=limit + 1
            )
        else:
            rows = [
                item
                for item in await self._reference()
                if lower <= _utc(item.observed_at) < upper
                and (item.measurement.name in metrics or (include_failures and is_failure(item)))
            ]
        # Keep the NEWEST rows when the cap is hit: the landing page and the
        # failure list are about recent activity.  Re-sort ascending after.
        rows = sorted(rows, key=lambda item: (item.observed_at, item.observation_id), reverse=True)
        kept = sorted(rows[:limit], key=lambda item: (item.observed_at, item.observation_id))
        return kept, storage_partial or len(rows) > limit

    async def _usage_rows(
        self, lower: datetime, upper: datetime
    ) -> tuple[list[dict[str, object]], bool]:
        storage_partial = False
        if self.source is not None:
            rows, storage_partial = await self.source.insight_usage_rows(
                lower, upper, limit=USAGE_MAX_ROWS + 1
            )
        else:
            rows = usage_rows_from_observations(await self._reference(), lower, upper)
        return rows[:USAGE_MAX_ROWS], storage_partial or len(rows) > USAGE_MAX_ROWS

    @_insight_resource("usage")
    async def usage(
        self, from_time: datetime | None = None, to_time: datetime | None = None
    ) -> dict[str, object]:
        lower, upper = bounded_window(
            from_time, to_time, default=USAGE_DEFAULT_WINDOW, maximum=USAGE_MAX_WINDOW
        )
        rows, truncated = await self._usage_rows(lower, upper)
        return build_usage_report(rows, self.prices, lower=lower, upper=upper, truncated=truncated)

    @_insight_resource("model_prices")
    async def price_table(self) -> dict[str, object]:
        return self.prices.to_payload()

    @_insight_resource("failures")
    async def failures(
        self,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        *,
        limit: int = 20,
    ) -> dict[str, object]:
        if not 1 <= limit <= FAILURES_MAX_LIMIT:
            raise ValueError("limit is out of range")
        lower, upper = bounded_window(
            from_time, to_time, default=FAILURES_DEFAULT_WINDOW, maximum=FAILURES_MAX_WINDOW
        )
        rows, truncated = await self._observations(
            lower, upper, metrics=RUN_LIFECYCLE_METRICS, include_failures=True
        )
        return build_failure_page(rows, lower=lower, upper=upper, limit=limit, truncated=truncated)

    @_insight_resource("run_log")
    async def run_log(
        self, run_id: str, *, limit: int = RUN_LOG_DEFAULT_LIMIT
    ) -> dict[str, object] | None:
        if _RUN_ID_RE.fullmatch(run_id) is None:
            raise ValueError("run identifier is invalid")
        if not 1 <= limit <= RUN_LOG_MAX_LIMIT:
            raise ValueError("limit is out of range")
        if self.source is not None:
            rows, page_partial = await self.source.insight_run_observations(run_id, limit=limit + 1)
            header_rows, header_partial = await self.source.insight_run_header_observations(run_id)
        else:
            reference = await self._reference()
            rows = [
                item for item in reference if item.correlation and item.correlation.run_id == run_id
            ]
            header_rows = run_header_rows(reference, run_id)
            page_partial = header_partial = False
        return build_run_log(
            run_id,
            rows,
            limit=limit,
            header_observations=header_rows,
            partial=page_partial or header_partial,
        )

    def _conversation_source(self) -> InsightsSourcePort | None:
        source = self.source
        return (
            source if source is not None and hasattr(source, "insight_conversation_runs") else None
        )

    @_insight_resource("conversations")
    async def recent_conversations(
        self,
        from_time: datetime | None = None,
        to_time: datetime | None = None,
        *,
        limit: int = CONVERSATIONS_DEFAULT_LIMIT,
    ) -> dict[str, object]:
        if isinstance(limit, bool) or not 1 <= limit <= CONVERSATIONS_MAX_LIMIT:
            raise ValueError("limit is out of range")
        lower, upper = bounded_window(
            from_time,
            to_time,
            default=CONVERSATIONS_DEFAULT_WINDOW,
            maximum=CONVERSATIONS_MAX_WINDOW,
        )
        source = self._conversation_source()
        partial = False
        if source is not None:
            rows, partial = await source.insight_recent_conversations(lower, upper, limit=limit)
        else:
            rows = recent_conversation_rows_from_observations(await self._reference(), lower, upper)
        return build_conversation_list(rows, lower=lower, upper=upper, limit=limit, partial=partial)

    @_insight_resource("conversation_replay")
    async def conversation_replay(
        self,
        conversation_id: str,
        *,
        cursor: str | None = None,
        limit: int = REPLAY_DEFAULT_LIMIT,
    ) -> dict[str, object] | None:
        if _RUN_ID_RE.fullmatch(conversation_id) is None:
            raise ValueError("conversation identifier is invalid")
        if isinstance(limit, bool) or not 1 <= limit <= REPLAY_MAX_LIMIT:
            raise ValueError("limit is out of range")
        offset = decode_replay_cursor(cursor, conversation_id)
        source = self._conversation_source()
        if source is not None:
            found, index_partial = await source.insight_conversation_runs(
                conversation_id, limit=REPLAY_MAX_RUNS + 1
            )
            index = conversation_index_from_rows(
                conversation_id, found.get("summary"), found.get("runs") or []
            )
            if index is None:
                return None
            all_ids = [ref.run_id for ref in index.runs]
            page_ids = all_ids[offset : offset + limit]
            rollups, rollup_partial = await source.insight_conversation_run_rollups(
                all_ids, limit=REPLAY_MAX_ROLLUP_ROWS + 1
            )
            rows, rows_partial = await source.insight_conversation_run_observations(
                page_ids, per_run_limit=REPLAY_MAX_STEPS + 1
            )
            partial = (
                index_partial
                or rollup_partial
                or rows_partial
                or len(rollups) > REPLAY_MAX_ROLLUP_ROWS
            )
            rollups = rollups[:REPLAY_MAX_ROLLUP_ROWS]
        else:
            reference = await self._reference()
            index = conversation_index_from_observations(reference, conversation_id)
            if index is None:
                return None
            page_ids = [ref.run_id for ref in index.runs[offset : offset + limit]]
            wanted = set(page_ids)
            rows = [
                item for item in reference if item.correlation and item.correlation.run_id in wanted
            ]
            rollups = run_rollup_rows_from_observations(
                reference, (ref.run_id for ref in index.runs)
            )
            partial = False
        return build_conversation_replay(
            index,
            offset=offset,
            limit=limit,
            rollup_rows=rollups,
            observations=rows,
            prices=self.prices,
            partial=partial,
        )

    @_insight_resource("health_summary")
    async def health_summary(
        self, *, utc_offset_minutes: int = 0, now: datetime | None = None
    ) -> dict[str, object]:
        if not -840 <= utc_offset_minutes <= 840:
            raise ValueError("utc offset is out of range")
        current = _utc(now or datetime.now(UTC))
        offset = timedelta(minutes=utc_offset_minutes)
        local = current + offset
        day_start = datetime(local.year, local.month, local.day, tzinfo=UTC) - offset
        lower = min(day_start, current - timedelta(hours=24))
        upper = current + timedelta(milliseconds=1)
        run_rows, truncated = await self._observations(
            lower,
            upper,
            metrics=(*RUN_LIFECYCLE_METRICS, FIRST_REPLY_METRIC),
            include_failures=True,
        )
        parts_lower = current - PARTS_WINDOW
        background_lower = current - BACKGROUND_WINDOW
        storage_partial = False
        if self.source is not None:
            component_rows, parts_partial = await self.source.insight_component_rows(
                parts_lower, upper, limit=PARTS_MAX + 1
            )
            background_rows, background_partial = await self.source.insight_background_rows(
                background_lower, upper, metrics=BACKGROUND_METRICS, limit=BACKGROUND_MAX + 1
            )
            latest, latest_partial = await self.source.insight_latest_observed_at()
            storage_partial = parts_partial or background_partial or latest_partial
        else:
            reference = await self._reference()
            component_rows = component_rows_from_observations(reference, parts_lower, upper)
            background_rows = background_rows_from_observations(
                reference, background_lower, upper, BACKGROUND_METRICS
            )
            # Observatory's own self-telemetry must not make Core data look fresh.
            latest = max(
                (
                    _utc(item.observed_at)
                    for item in reference
                    if not item.component.id.startswith(SELF_TELEMETRY_PREFIX)
                ),
                default=None,
            )
        try:
            overview = await self.query.overview()
            health_value = overview.get("health")
            health = (
                cast(Mapping[str, object], health_value)
                if isinstance(health_value, Mapping)
                else None
            )
        except Exception:
            health = None
        usage_lower = current - USAGE_DEFAULT_WINDOW
        usage_rows, usage_truncated = await self._usage_rows(usage_lower, upper)
        usage = build_usage_report(
            usage_rows, self.prices, lower=usage_lower, upper=upper, truncated=usage_truncated
        )
        return build_health_summary(
            now=current,
            day_start=day_start,
            run_observations=run_rows,
            component_rows=component_rows,
            background_rows=background_rows,
            latest_observed_at=latest,
            observatory_health=health,
            usage=usage,
            truncated=truncated or storage_partial or len(component_rows) > PARTS_MAX,
        )


__all__ = [
    "BACKGROUND_METRICS",
    "ERROR_SUMMARIES",
    "InsightsSourcePort",
    "ModelPrice",
    "ModelPriceTable",
    "ObservatoryInsightsService",
    "RUN_LIFECYCLE_METRICS",
    "USAGE_METRICS",
    "build_failure_page",
    "build_health_summary",
    "build_run_log",
    "build_usage_report",
    "error_summary",
    "run_header_rows",
    "load_price_table",
    "parse_price_table",
]
