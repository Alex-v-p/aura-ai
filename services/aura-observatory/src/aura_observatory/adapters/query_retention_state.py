"""Retention state and catalogue reads for the production query adapter.

``RetentionStateAdapter`` owns the connection state, the PostgreSQL
retention action state (idempotency, leases and the active action guard)
and the small compatibility catalogue reads (``components``,
``deployments``, ``ingest_overview``).  The guarded multi-store deletion
and its visibility settlement extend it in
:mod:`aura_observatory.adapters.query_retention`.
"""

from __future__ import annotations

from datetime import datetime
from time import monotonic
from typing import Any, cast

import httpx
import psycopg

from aura_observatory.adapters.query_clickhouse import (
    QUERY_TELEMETRY_OPERATION as _QUERY_TELEMETRY_OPERATION,
)
from aura_observatory.adapters.query_clickhouse import StorageUnavailableError
from aura_observatory.adapters.query_clickhouse import (
    clickhouse_progress_read_rows as _clickhouse_progress_read_rows,
)
from aura_observatory.adapters.query_clickhouse import commit_connection as _commit_connection
from aura_observatory.adapters.query_clickhouse import (
    decode_clickhouse_rows as _decode_clickhouse_rows,
)
from aura_observatory.adapters.query_clickhouse import raise_for_clickhouse as _raise_for_clickhouse
from aura_observatory.contract import MetadataObservation
from aura_observatory.metrics import ObservatoryMetrics
from aura_observatory.ports import (
    ExperimentRegressionFactStore,
    ExperimentRetentionPort,
    NullObservatoryHealthPort,
    ObservatoryHealthPort,
)
from aura_observatory.query import (
    RetentionAction,
    RetentionStatus,
    canonical_measurement_unit,
    iso,
    retention_from_row,
)

_RETENTION_RETRY_DELAY_SECONDS = 5


class RetentionStateAdapter:
    """Connection, retention-state and catalogue reads over Observatory storage."""

    def __init__(
        self,
        connection_factory: Any,
        clickhouse_url: str,
        *,
        database: str,
        user: str,
        password: str,
        health_port: ObservatoryHealthPort | None = None,
        experiment_projections_enabled: bool = False,
        experiment_retention_port: ExperimentRetentionPort | None = None,
        experiment_regression_fact_store: ExperimentRegressionFactStore | None = None,
        metrics: ObservatoryMetrics | None = None,
    ) -> None:
        self._connection_factory = connection_factory
        self._endpoint = clickhouse_url.rstrip("/")
        self._database = database
        self._user = user
        self._password = password
        self._health_port = health_port or NullObservatoryHealthPort()
        # The production composition opts into the AURA-0096 projection phase
        # after its forward migration has been applied.  Keeping the default
        # disabled preserves compatibility for isolated legacy adapter users
        # that intentionally run against pre-0096 schemas.
        self._experiment_projections_enabled = experiment_projections_enabled
        self._experiment_retention_port = experiment_retention_port
        self._experiment_regression_fact_store = experiment_regression_fact_store
        self._metrics = metrics
        # PostgreSQL is authoritative for retention state and idempotency.
        # Keep only the currently attached action needed while its guarded
        # multi-store deletion is in progress; never retain a process-lifetime
        # cache of historical actions or keys.
        self._active_retention_action: RetentionAction | None = None
        self._active_retention_action_id: str | None = None
        self._retention_guard: tuple[Any, Any] | None = None
        self._response_body_unavailable = False
        self._clickhouse_progress_available = False
        self._clickhouse_progress_read_rows: int | None = None
        self._retention_phase = "target_capture"

    async def find_retention_by_key(self, key: str) -> RetentionAction | None:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT action_id, action_kind, requested_cutoff, status, requested_at, "
                "started_at, completed_at, deleted_count, deleted_receipt_count, "
                "deleted_run_count, error_code, idempotency_key, "
                "target_observation_count, target_receipt_count, target_run_count, deletion_phase "
                "FROM observatory_retention_actions "
                "WHERE idempotency_key = %s",
                (key,),
            )
            row = await result.fetchone()
        if row is None:
            return None
        return retention_from_row(row, key)

    async def save_retention(self, action: RetentionAction) -> bool:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "INSERT INTO observatory_retention_actions "
                "(action_id, requested_cutoff, action_kind, status, idempotency_key, "
                "command_fingerprint, confirmation) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL "
                "DO NOTHING RETURNING action_id",
                (
                    action.action_id,
                    action.cutoff,
                    action.kind.value,
                    action.status.value,
                    action.idempotency_key,
                    action.fingerprint,
                    action.kind.value.replace("_", "-"),
                ),
            )
            row = await result.fetchone()
            return row is not None

    async def enqueue_retention(self, action: RetentionAction) -> None:
        """Mark a committed action for the dedicated worker poller."""

        del action

    async def attach_retention(self, action: RetentionAction) -> None:
        """Reattach a recovered action's immutable target context."""

        self._active_retention_action_id = action.action_id
        self._active_retention_action = action
        # Targeted/recovering actions already have an immutable PostgreSQL
        # target snapshot. They must not reacquire the ingest session lock
        # while replaying ClickHouse mutations; doing so can block behind an
        # active telemetry request for the entire mutation duration.
        if action.deletion_phase != "queued":
            return
        if self._retention_guard is None:
            context = self._connection_factory()
            connection = await context.__aenter__()
            try:
                # Keep the session-scoped guard alive through target capture.
                # The committed immutable target rows close the subsequent
                # target-capture/delete race without holding up telemetry
                # during ClickHouse mutations.
                await connection.execute("SELECT pg_advisory_lock(830078)")
            except BaseException:
                await context.__aexit__(None, None, None)
                self._active_retention_action_id = None
                self._active_retention_action = None
                raise
            self._retention_guard = (context, connection)

    async def _release_retention_guard(self, *, clear_action: bool = True) -> None:
        guarded = self._retention_guard
        self._retention_guard = None
        if clear_action:
            self._active_retention_action_id = None
            self._active_retention_action = None
        if guarded is None:
            return
        context, connection = guarded
        try:
            await _commit_connection(connection)
            await connection.execute("SELECT pg_advisory_unlock(830078)")
        finally:
            await context.__aexit__(None, None, None)

    async def update_retention(self, action: RetentionAction) -> None:
        try:
            async with self._connection_factory() as connection:
                await connection.execute(
                    "UPDATE observatory_retention_actions SET status = %s, started_at = %s, "
                    "completed_at = %s, deleted_count = %s, deleted_receipt_count = %s, "
                    "deleted_run_count = %s, "
                    "target_observation_count = GREATEST(target_observation_count, %s), "
                    "target_receipt_count = GREATEST(target_receipt_count, %s), "
                    "target_run_count = GREATEST(target_run_count, %s), "
                    "deletion_phase = CASE WHEN "
                    "CASE deletion_phase WHEN 'queued' THEN 0 WHEN 'targeted' THEN 1 "
                    "WHEN 'source_deleted' THEN 2 WHEN 'projection_deleted' THEN 3 "
                    "WHEN 'receipts_deleted' THEN 4 WHEN 'completed' THEN 5 ELSE 0 END > "
                    "CASE %s WHEN 'queued' THEN 0 WHEN 'targeted' THEN 1 "
                    "WHEN 'source_deleted' THEN 2 WHEN 'projection_deleted' THEN 3 "
                    "WHEN 'receipts_deleted' THEN 4 WHEN 'completed' THEN 5 ELSE 0 END "
                    "THEN deletion_phase ELSE %s END, error_code = %s WHERE action_id = %s",
                    (
                        action.status.value,
                        action.started_at,
                        action.completed_at,
                        action.deleted_count,
                        action.deleted_receipt_count,
                        action.deleted_run_count,
                        action.target_observation_count or action.deleted_count,
                        action.target_receipt_count or action.deleted_receipt_count,
                        action.target_run_count or action.deleted_run_count,
                        # Compare phase ranks so a recovered action cannot
                        # regress, while the terminal completed transition is
                        # still allowed after receipts_deleted.
                        action.deletion_phase,
                        action.deletion_phase,
                        action.error,
                        action.action_id,
                    ),
                )
                if (
                    action.status is RetentionStatus.SUCCEEDED
                    and action.deletion_phase == "completed"
                ):
                    await connection.execute(
                        "DELETE FROM observatory_retention_targets WHERE action_id = %s",
                        (action.action_id,),
                    )
        finally:
            await self._release_retention_guard()

    async def persisted_metric_series(self) -> list[dict[str, object]]:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT action_kind, status, count(*) AS actions, "
                "COALESCE(sum(deleted_count), 0) AS deleted, "
                "count(*) FILTER (WHERE status = 'failed') AS failures "
                "FROM observatory_retention_actions GROUP BY action_kind, status"
            )
            rows = cast(list[Any], await result.fetchall())
        series: list[dict[str, object]] = []
        for row in rows:
            action = str(row[0])
            status = str(row[1])
            if action not in {"delete_before", "purge_all"} or status not in {
                "queued",
                "running",
                "succeeded",
                "failed",
            }:
                continue
            series.append(
                {
                    "name": "observatory_retention_action_count",
                    "value": int(row[2] or 0),
                    "labels": {"action": action, "status": status},
                }
            )
            if int(row[3] or 0):
                series.append(
                    {
                        "name": "observatory_retention_deleted_count",
                        "value": int(row[3]),
                        "labels": {"action": action},
                    }
                )
            if int(row[4] or 0):
                series.append(
                    {
                        "name": "observatory_retention_failure_count",
                        "value": int(row[4]),
                        "labels": {"action": action, "failure_code": "storage_failure"},
                    }
                )
        series.extend(await self._health_port.metric_series())
        return series

    async def get_retention(self, action_id: str) -> RetentionAction | None:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT action_id, action_kind, requested_cutoff, status, requested_at, "
                "started_at, completed_at, deleted_count, deleted_receipt_count, "
                "deleted_run_count, "
                "error_code, idempotency_key, target_observation_count, "
                "target_receipt_count, target_run_count, deletion_phase "
                "FROM observatory_retention_actions WHERE action_id = %s",
                (action_id,),
            )
            row = await result.fetchone()
        if row is None:
            return None
        return retention_from_row(row, str(row[11] or ""))

    async def pending_retentions(self) -> list[RetentionAction]:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT action_id, action_kind, requested_cutoff, status, requested_at, "
                "started_at, completed_at, deleted_count, deleted_receipt_count, "
                "deleted_run_count, "
                "error_code, idempotency_key, target_observation_count, "
                "target_receipt_count, target_run_count, deletion_phase "
                "FROM observatory_retention_actions WHERE status IN ('queued', 'running') "
                "OR (status = 'failed' AND deletion_phase <> 'completed' AND "
                "(completed_at IS NULL OR completed_at <= CURRENT_TIMESTAMP - "
                "(%s * INTERVAL '1 second'))) "
                "ORDER BY requested_at",
                (_RETENTION_RETRY_DELAY_SECONDS,),
            )
            rows = cast(list[Any], await result.fetchall())
        return [retention_from_row(row, str(row[11] or "")) for row in rows]

    async def claim_retention(self, action_id: str, lease_seconds: int = 60) -> bool:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "UPDATE observatory_retention_actions SET status = 'running', "
                "started_at = CURRENT_TIMESTAMP, completed_at = NULL "
                "WHERE action_id = %s AND (status = 'queued' OR "
                "(status = 'failed' AND deletion_phase <> 'completed' AND "
                "(completed_at IS NULL OR completed_at <= CURRENT_TIMESTAMP - "
                "(%s * INTERVAL '1 second'))) OR "
                "(status = 'running' AND started_at <= CURRENT_TIMESTAMP - "
                "(%s * INTERVAL '1 second'))) RETURNING action_id",
                (action_id, _RETENTION_RETRY_DELAY_SECONDS, lease_seconds),
            )
            return (await result.fetchone()) is not None

    async def claim_pending_retention(self, action_id: str) -> RetentionAction | None:
        if not await self.claim_retention(action_id):
            return None
        return await self.get_retention(action_id)

    async def _rows(
        self, query: str, *, params: dict[str, object] | None = None
    ) -> list[dict[str, Any]]:
        started = monotonic()
        outcome = "success"
        error_code: str | None = None
        query_params: dict[str, str] = {"database": self._database}
        for name, value in (params or {}).items():
            # Values are sent as typed HTTP parameters.  They never become
            # SQL source text, including metacharacters and timestamps.
            query_params[f"param_{name}"] = str(value)
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                response = await client.post(
                    self._endpoint,
                    params=query_params,
                    auth=(self._user, self._password),
                    content=query + " FORMAT JSONEachRow",
                )
                _raise_for_clickhouse(response)
            self._clickhouse_progress_available = True
            self._clickhouse_progress_read_rows = _clickhouse_progress_read_rows(response)
            return _decode_clickhouse_rows(response)
        except StorageUnavailableError:
            outcome = "failure"
            error_code = "validation"
            raise
        except httpx.HTTPStatusError:
            outcome = "unavailable"
            error_code = "database_unavailable"
            raise
        except (httpx.ConnectError, httpx.TimeoutException, OSError, TimeoutError):
            outcome = "unavailable"
            error_code = "database_unavailable"
            raise
        finally:
            if self._metrics is not None:
                try:
                    self._metrics.record_component_span(
                        component_id="aura.observatory.query_api",
                        component_version="1.0.0",
                        deployment_id="observatory-api",
                        operation=_QUERY_TELEMETRY_OPERATION.get(),
                        duration_ms=min(600_000.0, max(0.0, (monotonic() - started) * 1000.0)),
                        outcome=outcome,
                        dependency="clickhouse",
                        error_code=error_code,
                    )
                except Exception:
                    pass

    async def list_observations(self) -> list[MetadataObservation]:
        rows = await self._rows(
            "SELECT observation_id, observed_at, schema_version, kind, component_id, "
            "component_version, operation, measurement_name, measurement_value, "
            "measurement_unit, dimensions, trace_id, span_id, parent_span_id, "
            "linked_span_ids, run_id, conversation_id, deployment_id, git_commit, "
            "environment, host_id, service_role, capture_policy, image_version, "
            "configuration_version, model_id, model_version, agent_revision, "
            "prompt_bundle_revision, policy_revision FROM observations"
        )
        result: list[MetadataObservation] = []
        for row in rows:
            trace = None
            if row.get("trace_id"):
                trace = {
                    "traceId": row["trace_id"],
                    "spanId": row.get("span_id") or None,
                    "parentSpanId": row.get("parent_span_id") or None,
                    "linkedSpanIds": row.get("linked_span_ids") or None,
                }
            correlation = None
            if row.get("run_id") or row.get("conversation_id"):
                correlation = {
                    "runId": row.get("run_id") or None,
                    "conversationId": row.get("conversation_id") or None,
                }
            result.append(
                MetadataObservation.from_payload(
                    {
                        "schemaVersion": int(row["schema_version"]),
                        "observationId": row["observation_id"],
                        "observedAt": str(row["observed_at"]).replace(" ", "T") + "Z",
                        "kind": row["kind"],
                        "component": {
                            "id": row["component_id"],
                            "version": row["component_version"],
                        },
                        "operation": row["operation"],
                        "measurement": {
                            "name": row["measurement_name"],
                            "value": float(row["measurement_value"]),
                            "unit": canonical_measurement_unit(
                                row["measurement_name"], row.get("measurement_unit") or None
                            ),
                        },
                        "dimensions": row.get("dimensions") or {},
                        "trace": trace,
                        "correlation": correlation,
                        "deployment": {
                            "deploymentId": row["deployment_id"],
                            "gitCommit": row["git_commit"],
                            "environment": row["environment"],
                            "hostId": row["host_id"],
                            **(
                                {"imageVersion": row["image_version"]}
                                if row.get("image_version")
                                else {}
                            ),
                            **(
                                {"configurationVersion": row["configuration_version"]}
                                if row.get("configuration_version")
                                else {}
                            ),
                        },
                        "serviceRole": row["service_role"],
                        "capturePolicy": row["capture_policy"],
                        **(
                            {
                                "execution": {
                                    key: row[name]
                                    for name, key in (
                                        ("model_id", "modelId"),
                                        ("model_version", "modelVersion"),
                                        ("agent_revision", "agentRevision"),
                                        ("prompt_bundle_revision", "promptBundleRevision"),
                                        ("policy_revision", "policyRevision"),
                                    )
                                    if row.get(name)
                                }
                            }
                            if any(
                                row.get(name)
                                for name in (
                                    "model_id",
                                    "model_version",
                                    "agent_revision",
                                    "prompt_bundle_revision",
                                    "policy_revision",
                                )
                            )
                            else {}
                        ),
                    }
                )
            )
        return result

    async def components(self) -> list[dict[str, Any]]:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT component_id, version, first_seen_at, last_seen_at "
                "FROM observatory_components ORDER BY component_id, version"
            )
            rows = cast(list[Any], await result.fetchall())
        return [
            {
                "componentId": row[0],
                "version": row[1],
                "firstSeenAt": iso(row[2]),
                "lastSeenAt": iso(row[3]),
            }
            for row in rows
        ]

    async def _component_definition_rows(self) -> list[dict[str, Any]]:
        """Read the small PostgreSQL catalogue without touching Core state."""

        try:
            async with self._connection_factory() as connection:
                result = await connection.execute(
                    """SELECT component_id, component_version, owner, category,
                    input_schema_id, output_schema_id, measurements, evaluators,
                    created_at
                    FROM observatory_component_definitions
                    ORDER BY component_id, component_version
                    LIMIT 2001"""
                )
                rows = await result.fetchall()
        except (psycopg.Error, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("PostgreSQL is unavailable") from exc
        return [
            {
                "componentId": str(row[0]),
                "componentVersion": str(row[1]),
                "owner": str(row[2]),
                "category": str(row[3]),
                "inputSchemaId": str(row[4]),
                "outputSchemaId": str(row[5]),
                "measurements": sorted(str(item) for item in cast(list[Any], row[6] or [])),
                "evaluators": sorted(str(item) for item in cast(list[Any], row[7] or [])),
                "createdAt": iso(row[8]),
            }
            for row in rows
        ]

    async def _component_definition_page(
        self, after_component_id: str, component_limit: int
    ) -> tuple[list[dict[str, Any]], bool]:
        """Read complete definition groups for one bounded component page.

        The inner query bounds component identifiers, rather than definition
        rows.  A component may have several declared versions and none of
        those versions may be silently discarded before the API page is
        assembled.
        """

        bound = component_limit + 1
        try:
            async with self._connection_factory() as connection:
                result = await connection.execute(
                    f"""WITH component_page AS (
                    SELECT component_id
                    FROM observatory_component_definitions
                    WHERE component_id > %s
                    GROUP BY component_id
                    ORDER BY component_id
                    LIMIT {bound}
                    )
                    SELECT definitions.component_id, definitions.component_version,
                    definitions.owner, definitions.category, definitions.input_schema_id,
                    definitions.output_schema_id, definitions.measurements,
                    definitions.evaluators, definitions.created_at
                    FROM component_page
                    CROSS JOIN LATERAL (
                      SELECT component_id, component_version, owner, category,
                      input_schema_id, output_schema_id, measurements, evaluators,
                      created_at
                      FROM observatory_component_definitions
                      WHERE component_id = component_page.component_id
                      ORDER BY component_version
                      LIMIT 64
                    ) AS definitions
                    ORDER BY definitions.component_id, definitions.component_version""",
                    (after_component_id,),
                )
                rows = await result.fetchall()
        except (psycopg.Error, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("PostgreSQL is unavailable") from exc
        values = [
            {
                "componentId": str(row[0]),
                "componentVersion": str(row[1]),
                "owner": str(row[2]),
                "category": str(row[3]),
                "inputSchemaId": str(row[4]),
                "outputSchemaId": str(row[5]),
                "measurements": sorted(str(item) for item in cast(list[Any], row[6] or [])),
                "evaluators": sorted(str(item) for item in cast(list[Any], row[7] or [])),
                "createdAt": iso(row[8]),
            }
            for row in rows
        ]
        has_more = len({str(item["componentId"]) for item in values}) > component_limit
        return values, has_more

    async def _component_definition_row(
        self, component_id: str, component_version: str
    ) -> dict[str, Any] | None:
        try:
            async with self._connection_factory() as connection:
                result = await connection.execute(
                    """SELECT component_id, component_version, owner, category,
                    input_schema_id, output_schema_id, measurements, evaluators
                    FROM observatory_component_definitions
                    WHERE component_id = %s AND component_version = %s""",
                    (component_id, component_version),
                )
                row = await result.fetchone()
                if row is None:
                    return None
                dependency_result = await connection.execute(
                    """SELECT dependency_id, dependency_kind, required_version
                    FROM observatory_component_dependencies
                    WHERE source_component_id = %s AND source_component_version = %s
                    ORDER BY dependency_kind, dependency_id, required_version NULLS FIRST
                    LIMIT 64""",
                    (component_id, component_version),
                )
                dependencies = cast(list[Any], await dependency_result.fetchall())
        except (psycopg.Error, OSError, TimeoutError) as exc:
            raise StorageUnavailableError("PostgreSQL is unavailable") from exc
        return {
            "componentId": str(row[0]),
            "componentVersion": str(row[1]),
            "owner": str(row[2]),
            "category": str(row[3]),
            "inputSchemaId": str(row[4]),
            "outputSchemaId": str(row[5]),
            "measurements": sorted(str(item) for item in cast(list[Any], row[6] or [])),
            "evaluators": sorted(str(item) for item in cast(list[Any], row[7] or [])),
            "dependencies": [
                {
                    "dependencyId": str(item[0]),
                    "kind": str(item[1]),
                    "requiredVersion": str(item[2]) if item[2] is not None else None,
                }
                for item in dependencies
            ],
        }

    async def deployments(self) -> list[dict[str, Any]]:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT deployment_id, git_commit, environment, host_id, service_roles, "
                "first_seen_at, last_seen_at "
                "FROM observatory_deployments ORDER BY deployment_id, git_commit"
            )
            rows = await result.fetchall()
        return [
            {
                "deploymentId": row[0],
                "gitCommit": row[1],
                "environment": row[2],
                "hostId": row[3],
                "serviceRoles": list(row[4] or []),
                "firstSeenAt": iso(row[5]),
                "lastSeenAt": iso(row[6]),
            }
            for row in rows
        ]

    async def ingest_overview(self) -> dict[str, Any]:
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT accepted_count, rejected_count, duplicate_count, malformed_count, "
                "storage_failure_count, last_ingest_at, last_accepted_at, last_failure_at "
                "FROM observatory_ingest_counters "
                "WHERE counter_key = 'global'"
            )
            row = await result.fetchone()
        if row is None:
            return {}
        return {
            "accepted": row[0],
            "rejected": row[1],
            "duplicate": row[2],
            "malformed": row[3],
            "storageFailure": row[4],
            "lastIngestAt": iso(row[5]),
            "lastAcceptedAt": iso(row[6]),
            "lastFailureAt": iso(row[7]),
            "health": await self.health_snapshot_query(),
        }

    async def health_snapshot_query(self) -> dict[str, object] | None:
        return await self._health_port.health_snapshot()

    async def health_history_query(
        self,
        *,
        cursor: str | None,
        from_time: datetime | None,
        to_time: datetime | None,
        limit: int,
    ) -> dict[str, object]:
        return await self._health_port.health_history(
            cursor=cursor, from_time=from_time, to_time=to_time, limit=limit
        )
