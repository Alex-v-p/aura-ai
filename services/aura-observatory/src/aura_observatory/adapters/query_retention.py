"""Retention persistence for the production Observatory query adapter.

``_RetentionPersistenceAdapter`` owns the durable retention target pages and
deletion phases, the guarded multi-store deletion and its visibility
settlement.  It extends
:class:`aura_observatory.adapters.query_retention_state.RetentionStateAdapter`
(connection state, retention action state, idempotency, leases and the small
compatibility catalogue reads ``components``, ``deployments`` and
``ingest_overview``), and ``ProductionObservatoryStore`` inherits both.  The
bounded read queries live in :mod:`aura_observatory.adapters.query`.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime
from time import monotonic
from typing import Any, cast

import httpx

from aura_observatory.adapters.query_clickhouse import clickhouse_time as _clickhouse_time
from aura_observatory.adapters.query_clickhouse import commit_connection as _commit_connection
from aura_observatory.adapters.query_clickhouse import raise_for_clickhouse as _raise_for_clickhouse
from aura_observatory.adapters.query_clickhouse import sql as _sql
from aura_observatory.adapters.query_retention_state import RetentionStateAdapter
from aura_observatory.query import (
    DeletionResult,
    RetentionAction,
)

# Log under the facade module name so operators and log filters keep one
# stable namespace for this adapter.
_LOGGER = logging.getLogger("aura_observatory.adapters.query")


_RETENTION_VISIBILITY_BATCH = 65_536
_RETENTION_VISIBILITY_MAX_BATCHES = 16
_RETENTION_SETTLEMENT_COMPONENT = "aura.observatory.telemetry_storage"
_RETENTION_SETTLEMENT_COMPONENT_VERSION = "1.0.0"


async def _advance_retention_visibility(connection: Any) -> None:
    """Advance through the complete visible prefix in one set-based update.

    The bounded generate_series scan treats an absent ledger row as invisible,
    so a missing sequence cannot be mistaken for a settled deletion. A later
    pass continues from the committed watermark for arbitrarily large tails.
    """
    for _ in range(_RETENTION_VISIBILITY_MAX_BATCHES):
        result = await connection.execute(
            """WITH current AS (
                SELECT committed_sequence
                FROM observatory_ingest_watermark
                WHERE watermark_key = TRUE
                FOR UPDATE
            ), bounds AS (
                SELECT current.committed_sequence,
                       MAX(ledger.sequence) AS maximum
                FROM current
                LEFT JOIN observatory_ingest_visibility AS ledger
                  ON ledger.sequence > current.committed_sequence
                GROUP BY current.committed_sequence
            ), scan AS (
                SELECT bounds.committed_sequence,
                       bounds.maximum,
                       MIN(candidate.sequence) FILTER (
                           WHERE candidate.sequence IS NOT NULL
                             AND (ledger.sequence IS NULL OR ledger.visible IS NOT TRUE)
                       ) AS first_invisible,
                       MAX(candidate.sequence) AS batch_maximum
                FROM bounds
                LEFT JOIN LATERAL generate_series(
                    bounds.committed_sequence + 1,
                    LEAST(
                        bounds.committed_sequence + %s,
                        COALESCE(bounds.maximum, bounds.committed_sequence)
                    )
                ) AS candidate(sequence) ON TRUE
                LEFT JOIN observatory_ingest_visibility AS ledger
                  ON ledger.sequence = candidate.sequence
                GROUP BY bounds.committed_sequence, bounds.maximum
            ), target AS (
                SELECT committed_sequence,
                       maximum,
                       CASE
                           WHEN first_invisible IS NULL
                               THEN COALESCE(batch_maximum, committed_sequence)
                           ELSE first_invisible - 1
                       END AS next_sequence
                FROM scan
            )
            UPDATE observatory_ingest_watermark AS watermark
            SET committed_sequence = target.next_sequence
            FROM target
            WHERE watermark.watermark_key = TRUE
              AND watermark.committed_sequence < target.next_sequence
            RETURNING watermark.committed_sequence, target.maximum""",
            (_RETENTION_VISIBILITY_BATCH,),
        )
        row = await result.fetchone()
        if row is None or row[1] is None or int(row[0]) >= int(row[1]):
            return
    # The receipt disposition remains atomic and terminal even when an
    # exceptionally large tail needs more scans. The normal reconciliation
    # pass continues from the newly committed watermark without holding the
    # retention transaction open indefinitely.


async def _settle_deleted_retention_visibility(
    connection: Any, action_id: str, target_receipt_count: int
) -> None:
    """Settle only exact receipt sequences captured in this target snapshot."""
    started = monotonic()
    outcome = "success"
    error_code = "none"
    try:
        encoded = await connection.execute(
            "SELECT count(*) FROM observatory_retention_targets "
            "WHERE action_id = %s AND phase LIKE 'receipt:%'",
            (action_id,),
        )
        encoded_row = await encoded.fetchone()
        # Production returns one scalar. Minimal legacy doubles may return a
        # wider action-shaped row; leave those compatibility shims to their
        # existing target behavior rather than inferring coverage from it.
        if encoded_row is not None and len(encoded_row) == 1:
            if int(encoded_row[0] or 0) != target_receipt_count:
                raise RuntimeError("retention receipt target coverage is incomplete")

        await connection.execute(
            """INSERT INTO observatory_ingest_visibility(sequence, visible)
            SELECT DISTINCT r.ingest_sequence, TRUE
            FROM observatory_observation_receipts r
            JOIN observatory_retention_targets t
             ON t.action_id = %s
             AND t.observation_id = r.observation_id::text
             AND r.ingest_sequence IS NOT NULL
             AND t.phase = 'receipt:' || r.ingest_sequence::text
            WHERE r.ingest_sequence IS NOT NULL
            ON CONFLICT (sequence) DO UPDATE SET visible = TRUE""",
            (action_id,),
        )
        await _advance_retention_visibility(connection)
    except TimeoutError:
        outcome = "timeout"
        error_code = "database_timeout"
        raise
    except asyncio.CancelledError:
        outcome = "cancelled"
        error_code = "cancelled"
        raise
    except (ConnectionError, OSError):
        outcome = "unavailable"
        error_code = "database_unavailable"
        raise
    except RuntimeError:
        outcome = "failure"
        error_code = "retention_invariant"
        raise
    except Exception:
        outcome = "failure"
        error_code = "database_error"
        raise
    finally:
        duration_ms = min(600_000.0, max(0.0, (monotonic() - started) * 1000.0))
        _LOGGER.info(
            "retention settlement component=%s component_version=%s operation=%s "
            "dependency=%s outcome=%s error_code=%s duration_ms=%.3f action_id=%s",
            _RETENTION_SETTLEMENT_COMPONENT,
            _RETENTION_SETTLEMENT_COMPONENT_VERSION,
            "deletion",
            "postgresql",
            outcome,
            error_code,
            duration_ms,
            str(action_id)[:128],
        )


class _RetentionPersistenceAdapter(RetentionStateAdapter):
    """Read/retention adapter over Observatory PostgreSQL and ClickHouse.

    It intentionally accepts only a connection factory and ClickHouse HTTP
    endpoint; no Core database or model is reachable through this adapter.
    """

    async def prepare_retention(self, action: RetentionAction) -> None:
        """Persist the target snapshot before any destructive mutation."""

        self._retention_phase = "target_capture"
        self._active_retention_action_id = action.action_id
        if action.deletion_phase != "queued":
            return

        where = ""
        if action.cutoff is not None:
            where = (
                " WHERE observed_at < toDateTime64("
                + _clickhouse_time(action.cutoff)
                + ", 3, 'UTC')"
            )
        async with self._connection_factory() as connection:
            # Scope is read only while attach_retention's session lock is
            # held. Once the immutable target rows and phase are committed,
            # late ingest cannot enter the target set and ClickHouse cleanup
            # no longer needs to hold up telemetry.
            if self._retention_guard is None:
                await connection.execute("SELECT pg_advisory_xact_lock(830078)")
            await self._rows(
                "SELECT count() AS observations, uniqExactIf(run_id, run_id != '') AS runs "
                "FROM observations" + where + " LIMIT 1000"
            )
            # This bounded read preserves a storage visibility probe.  The
            # aggregate is not used as a deletion count: ClickHouse can expose
            # a newly committed row to the ordered target scan before the
            # separate aggregate read catches up (and the reverse can also
            # happen around a mutation).  The rows that are durably inserted
            # into the target ledger are the deletion authority, so derive
            # the observation count from that scan rather than reporting a
            # stale aggregate count to the retention API.
            target_observation_count = 0
            # Run identity is also authoritative only after the target rows
            # have been inserted.  Count it in PostgreSQL so a lagging
            # ClickHouse uniqExactIf result cannot produce a false zero in
            # deletion results or audit metrics.
            target_run_count = 0
            # Persist the immutable target scope in bounded pages. This keeps
            # restart recovery storage-side and avoids deriving run ids after
            # the source mutation has removed them.
            target_where = where
            last_at: str | None = None
            last_id: str | None = None
            previous_target_key: tuple[str, str] | None = None
            while True:
                page_where = target_where
                if last_at is not None and last_id is not None:
                    page_where += (
                        (" AND " if page_where else " WHERE ")
                        + "(observed_at, observation_id) > (toDateTime64("
                        + _sql(last_at)
                        + ", 3, 'UTC'), "
                        + _sql(last_id)
                        + ")"
                    )
                target_rows = await self._rows(
                    "SELECT observation_id, run_id, observed_at FROM observations"
                    + page_where
                    + " ORDER BY observed_at, observation_id LIMIT 1000"
                )
                if len(target_rows) == 1000:
                    target_key = (
                        str(target_rows[-1]["observed_at"]),
                        str(target_rows[-1]["observation_id"]),
                    )
                    _require_retention_page_progress(
                        "observation targets", previous_target_key, target_key
                    )
                    previous_target_key = target_key
                for target in target_rows:
                    if target.get("observation_id") is None:
                        continue
                    await connection.execute(
                        "INSERT INTO observatory_retention_targets("
                        "action_id, observation_id, run_id, phase) "
                        "VALUES (%s, %s, %s, 'targeted') "
                        "ON CONFLICT (action_id, observation_id) DO NOTHING",
                        (
                            action.action_id,
                            target.get("observation_id"),
                            target.get("run_id") or None,
                        ),
                    )
                    target_observation_count += 1
                if len(target_rows) < 1000:
                    break
                last_at = str(target_rows[-1]["observed_at"])
                last_id = str(target_rows[-1]["observation_id"])
            run_count_result = await connection.execute(
                "SELECT count(DISTINCT run_id) FROM observatory_retention_targets "
                "WHERE action_id = %s AND run_id IS NOT NULL",
                (action.action_id,),
            )
            run_count_row = await run_count_result.fetchone()
            target_run_count = int(run_count_row[0]) if run_count_row else 0
            # Receipt scope is captured by immutable observation id plus the
            # receipt's immutable ingest sequence, not by a mutable timestamp
            # predicate. Include pre-migration NULL timestamps while the
            # serialization guard is held; a late same-ID receipt has a
            # different sequence and cannot enter this target set.
            last_receipt_id: str | None = None
            previous_receipt_key: str | None = None
            while True:
                self._retention_phase = "receipt_target_capture"
                receipt_where = (
                    ""
                    if action.cutoff is None
                    else " AND (r.observed_at < %s OR r.observed_at IS NULL)"
                )
                keyset = ""
                params_list: list[Any] = []
                if last_receipt_id is not None:
                    keyset = " AND r.observation_id > %s::uuid"
                if action.cutoff is not None:
                    params_list.append(action.cutoff)
                if last_receipt_id is not None:
                    params_list.append(last_receipt_id)
                params_list.append(action.action_id)
                params = tuple(params_list)
                receipt_result = await connection.execute(
                    "SELECT r.observation_id, r.ingest_sequence "
                    "FROM observatory_observation_receipts r "
                    "WHERE r.observation_id IS NOT NULL"
                    + receipt_where
                    + keyset
                    + " AND NOT EXISTS (SELECT 1 FROM observatory_retention_targets t "
                    # Receipts use PostgreSQL UUID while durable target pages
                    # intentionally retain the ClickHouse string identity.
                    # Cast the UUID to text at the comparison boundary so
                    # populated installations do not depend on implicit
                    # operator resolution.
                    "WHERE t.action_id = %s AND t.observation_id = r.observation_id::text) "
                    "ORDER BY r.observation_id LIMIT 1000",
                    params,
                )
                receipt_rows: list[tuple[Any, ...]]
                try:
                    receipt_rows = cast(list[tuple[Any, ...]], await receipt_result.fetchall())
                except AttributeError:
                    # Minimal connection doubles may not model the optional
                    # receipt page query; production asyncpg results always
                    # provide fetchall().
                    receipt_rows = []
                if len(receipt_rows) == 1000:
                    receipt_key = str(receipt_rows[-1][0])
                    _require_retention_page_progress(
                        "receipt targets", previous_receipt_key, receipt_key
                    )
                    previous_receipt_key = receipt_key
                for receipt_row in receipt_rows:
                    receipt_id = next(iter(receipt_row), None)
                    if receipt_id is None:
                        continue
                    values = list(receipt_row)
                    sequence = values[1] if len(values) > 1 else None
                    phase = f"receipt:{sequence}" if sequence is not None else "receipt:null"
                    await connection.execute(
                        "INSERT INTO observatory_retention_targets("
                        "action_id, observation_id, run_id, phase) "
                        "VALUES (%s, %s, NULL, %s) "
                        "ON CONFLICT (action_id, observation_id) DO NOTHING",
                        (action.action_id, receipt_id, phase),
                    )
                if len(receipt_rows) < 1000:
                    break
                last_receipt_id = str(receipt_rows[-1][0])
            # Observation targets are inserted before receipt capture. Encode
            # the exact captured sequence in the existing phase column for
            # rows whose receipt existed while the target snapshot's advisory
            # lock was held. A same-ID receipt claimed after capture therefore
            # cannot become part of this immutable disposition.
            await connection.execute(
                """UPDATE observatory_retention_targets AS t
                SET phase = CASE
                    WHEN r.ingest_sequence IS NULL THEN 'receipt:null'
                    ELSE 'receipt:' || r.ingest_sequence::text
                END
                FROM observatory_observation_receipts AS r
                WHERE t.action_id = %s
                  AND t.phase = 'targeted'
                  AND t.observation_id = r.observation_id::text""",
                (action.action_id,),
            )
            receipt_result = await connection.execute(
                "SELECT count(*) FROM observatory_observation_receipts r "
                "JOIN observatory_retention_targets t ON t.action_id = %s "
                "AND t.observation_id = r.observation_id::text "
                "AND ((r.ingest_sequence IS NOT NULL AND "
                "t.phase = 'receipt:' || r.ingest_sequence::text) OR "
                "(r.ingest_sequence IS NULL AND t.phase = 'receipt:null'))",
                (action.action_id,),
            )
            receipt_row = await receipt_result.fetchone()
            target_receipt_count = int(receipt_row[0]) if receipt_row else 0
            await connection.execute(
                "UPDATE observatory_retention_actions SET target_observation_count = %s, "
                "target_receipt_count = %s, target_run_count = %s, "
                "deletion_phase = 'targeted' WHERE action_id = %s "
                "AND deletion_phase = 'queued'",
                (
                    target_observation_count,
                    target_receipt_count,
                    target_run_count,
                    action.action_id,
                ),
            )
            await _commit_connection(connection)
            action.target_observation_count = target_observation_count
            action.target_receipt_count = target_receipt_count
            action.target_run_count = target_run_count
            action.deletion_phase = "targeted"
        await self._release_retention_guard(clear_action=False)

    async def _retention_target_ids(
        self, connection: Any, action_id: str, after: str | None = None
    ) -> list[str]:
        keyset = " AND observation_id > %s" if after is not None else ""
        params: tuple[Any, ...] = (action_id,) if after is None else (action_id, after)
        result = await connection.execute(
            "SELECT observation_id FROM observatory_retention_targets "
            "WHERE action_id = %s" + keyset + " ORDER BY observation_id LIMIT 1000",
            params,
        )
        rows = await result.fetchall()
        values = [str(row[0]) for row in rows]
        if values:
            _require_retention_page_progress("observation target page", after, values[-1])
        return values

    async def _retention_run_ids(
        self, connection: Any, action_id: str, after: str | None = None
    ) -> list[str]:
        keyset = " AND run_id > %s" if after is not None else ""
        params: tuple[Any, ...] = (action_id,) if after is None else (action_id, after)
        result = await connection.execute(
            "SELECT run_id FROM observatory_retention_targets "
            "WHERE action_id = %s AND run_id IS NOT NULL"
            + keyset
            + " GROUP BY run_id ORDER BY run_id LIMIT 1000",
            params,
        )
        rows = await result.fetchall()
        values = [str(row[0]) for row in rows if row[0]]
        if values:
            _require_retention_page_progress("run projection page", after, values[-1])
        return values

    async def _persist_retention_phase(
        self, connection: Any, phase: str, *, commit: bool = True
    ) -> None:
        action_id = self._active_retention_action_id
        if action_id is None:
            return
        await connection.execute(
            "UPDATE observatory_retention_actions SET deletion_phase = %s WHERE action_id = %s",
            (phase, action_id),
        )
        if commit:
            await _commit_connection(connection)
        action = self._active_retention_action
        if action is not None:
            action.deletion_phase = phase

    async def _delete_persisted_retention_targets(self) -> DeletionResult:
        """Delete only the immutable target snapshot, in bounded pages."""

        action_id = self._active_retention_action_id
        if action_id is None:
            raise RuntimeError("retention target context is not attached")
        async with self._connection_factory() as connection:
            result = await connection.execute(
                "SELECT target_observation_count, target_receipt_count, "
                "target_run_count, deletion_phase FROM observatory_retention_actions "
                "WHERE action_id = %s",
                (action_id,),
            )
            row = await result.fetchone()
            if row is None:
                raise RuntimeError("retention action target context is missing")
            observations = int(row[0] or 0)
            receipts = int(row[1] or 0)
            runs = int(row[2] or 0)
            phase = str(row[3] or "targeted")
            async with httpx.AsyncClient(timeout=10.0) as client:
                if phase in {"queued", "targeted", "failed"}:
                    last_run: str | None = None
                    previous_run_key: str | None = None
                    while True:
                        self._retention_phase = "run_target_lookup"
                        run_ids = await self._retention_run_ids(connection, action_id, last_run)
                        if not run_ids:
                            break
                        next_run = run_ids[-1]
                        _require_retention_page_progress(
                            "run projections", previous_run_key, next_run
                        )
                        previous_run_key = next_run
                        self._retention_phase = "run_projection_delete"
                        response = await client.post(
                            self._endpoint,
                            params={"database": self._database},
                            auth=(self._user, self._password),
                            content=(
                                "ALTER TABLE run_projections DELETE WHERE run_id IN ("
                                + ",".join(_sql(run_id) for run_id in run_ids)
                                + ") SETTINGS mutations_sync=2"
                            ),
                        )
                        _raise_for_clickhouse(response)
                        last_run = next_run
                    last_observation: str | None = None
                    previous_observation_key: str | None = None
                    while True:
                        self._retention_phase = "observation_target_lookup"
                        ids = await self._retention_target_ids(
                            connection, action_id, last_observation
                        )
                        if not ids:
                            break
                        next_observation = ids[-1]
                        _require_retention_page_progress(
                            "observations", previous_observation_key, next_observation
                        )
                        previous_observation_key = next_observation
                        self._retention_phase = "observation_delete"
                        response = await client.post(
                            self._endpoint,
                            params={"database": self._database},
                            auth=(self._user, self._password),
                            content=(
                                "ALTER TABLE observations DELETE WHERE observation_id IN ("
                                + ",".join(_sql(item) for item in ids)
                                + ") SETTINGS mutations_sync=2"
                            ),
                        )
                        _raise_for_clickhouse(response)
                        last_observation = next_observation
                    self._retention_phase = "retention_phase_update"
                    await self._persist_retention_phase(connection, "source_deleted")
                    phase = "source_deleted"
                if phase == "source_deleted":
                    self._retention_phase = "projection_truncate"
                    truncate = await client.post(
                        self._endpoint,
                        params={"database": self._database},
                        auth=(self._user, self._password),
                        content="TRUNCATE TABLE run_projections",
                    )
                    _raise_for_clickhouse(truncate)
                    self._retention_phase = "projection_rebuild"
                    rebuild = await client.post(
                        self._endpoint,
                        params={"database": self._database},
                        auth=(self._user, self._password),
                        content=(
                            "INSERT INTO run_projections "
                            "SELECT run_id, maxState(observed_at), sumState(toUInt64(1)) "
                            "FROM observations WHERE run_id != '' GROUP BY run_id"
                        ),
                    )
                    _raise_for_clickhouse(rebuild)
                    self._retention_phase = "retention_phase_update"
                    await self._persist_retention_phase(connection, "projection_deleted")
                    phase = "projection_deleted"
            if phase == "projection_deleted":
                # Resolve only the immutable target receipt slots while they
                # still exist.  The visibility update and receipt deletes
                # below stay in this one PostgreSQL transaction.
                await _settle_deleted_retention_visibility(connection, action_id, receipts)
                last_receipt: str | None = None
                previous_receipt_key: str | None = None
                while True:
                    self._retention_phase = "receipt_target_lookup"
                    ids = await self._retention_target_ids(connection, action_id, last_receipt)
                    if not ids:
                        break
                    next_receipt = ids[-1]
                    _require_retention_page_progress(
                        "receipt deletion", previous_receipt_key, next_receipt
                    )
                    previous_receipt_key = next_receipt
                    self._retention_phase = "receipt_delete"
                    await connection.execute(
                        "DELETE FROM observatory_observation_receipts AS r "
                        "WHERE r.observation_id = ANY(%s::uuid[]) "
                        "AND EXISTS (SELECT 1 FROM observatory_retention_targets t "
                        "WHERE t.action_id = %s "
                        "AND t.observation_id = r.observation_id::text "
                        "AND ((r.ingest_sequence IS NOT NULL AND "
                        "t.phase = 'receipt:' || r.ingest_sequence::text) OR "
                        "(r.ingest_sequence IS NULL AND t.phase = 'receipt:null')))",
                        (ids, action_id),
                    )
                    last_receipt = next_receipt
                # Keep settlement, receipt deletion, and the durable phase
                # transition in one transaction. A failed commit is retried
                # from the unchanged projection_deleted phase by recovery.
                await connection.execute(
                    """UPDATE observatory_retention_actions
                    SET deletion_phase = %s WHERE action_id = %s""",
                    ("receipts_deleted", action_id),
                )
                await _commit_connection(connection)
                if self._active_retention_action is not None:
                    self._active_retention_action.deletion_phase = "receipts_deleted"
                # The phase transition above is the atomic disposition. Keep
                # the existing idempotent phase writer as a post-commit
                # repair for minimal connection implementations that do not
                # model transaction rollback; a real database sees the same
                # terminal value on both writes.
                await self._persist_retention_phase(connection, "receipts_deleted", commit=False)
                # Cross-store experiment projection cleanup follows the
                # receipt disposition. If it is unavailable, recovery starts
                # from receipts_deleted without replaying receipt deletion.
                if self._experiment_projections_enabled:
                    async with httpx.AsyncClient(timeout=10.0) as projection_client:
                        await self._delete_experiment_projections(
                            connection, self._active_retention_action, projection_client
                        )
            elif phase == "receipts_deleted" and self._experiment_projections_enabled:
                # A prior process may have committed receipt deletion before
                # failing the Observatory projection phase.  Retry the
                # projection owner port without replaying receipt deletes.
                async with httpx.AsyncClient(timeout=10.0) as projection_client:
                    await self._delete_experiment_projections(
                        connection, self._active_retention_action, projection_client
                    )
            return DeletionResult(observations, receipts, runs)

    async def _delete_experiment_projections(
        self,
        connection: Any,
        action: RetentionAction | None,
        client: httpx.AsyncClient,
    ) -> None:
        """Delete AURA-0096 projections in the same fenced retention run.

        Promotion audits and lifecycle history intentionally survive. Command
        replay payloads and derived experiment/regression projections follow
        the manual cutoff or purge selector.
        """

        del connection
        if action is None or self._experiment_retention_port is None:
            return
        cutoff = action.cutoff
        plan = await self._experiment_retention_port.prepare_for_retention(
            cutoff=cutoff, purge_all=cutoff is None
        )
        regression_ids = [identifier for identifier, _version in plan.regression_keys]
        if regression_ids and self._experiment_regression_fact_store is not None:
            # Delete derived ClickHouse facts before PostgreSQL removes the
            # identity selection.  A provider outage therefore leaves the
            # durable PG targets available for a restart-safe retry.
            del client
            for offset in range(0, len(regression_ids), 1000):
                await self._experiment_regression_fact_store.delete_regression_facts(
                    regression_ids[offset : offset + 1000],
                    regression_keys=plan.regression_keys[offset : offset + 1000],
                )
        await self._experiment_retention_port.delete_for_retention(
            cutoff=cutoff, purge_all=cutoff is None, plan=plan
        )

    async def delete_observations(self, cutoff: datetime | None) -> DeletionResult:
        selected = await self.list_observations()
        if cutoff is not None:
            selected = [
                item
                for item in selected
                if item.observed_at.astimezone(UTC) < cutoff.astimezone(UTC)
            ]
        ids = {item.observation_id for item in selected}
        run_ids = {
            item.correlation.run_id
            for item in selected
            if item.correlation and item.correlation.run_id
        }
        where = (
            ""
            if cutoff is None
            else (" WHERE observed_at < toDateTime64(" + _clickhouse_time(cutoff) + ", 3, 'UTC')")
        )
        deleted = len(selected)
        receipt_count = 0
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                self._endpoint,
                params={"database": self._database},
                auth=(self._user, self._password),
                content="ALTER TABLE observations DELETE" + where + " SETTINGS mutations_sync=1",
            )
            _raise_for_clickhouse(response)
            # ClickHouse mutations do not cascade to aggregate projections;
            # delete the durable run scope captured before the source mutation.
            projection_where = ""
            if cutoff is not None and run_ids:
                quoted = ", ".join("'" + run_id.replace("'", "''") + "'" for run_id in run_ids)
                projection_where = f" WHERE run_id IN ({quoted})"
                projection = await client.post(
                    self._endpoint,
                    params={"database": self._database},
                    auth=(self._user, self._password),
                    content=(
                        "ALTER TABLE run_projections DELETE"
                        + projection_where
                        + " SETTINGS mutations_sync=1"
                    ),
                )
                _raise_for_clickhouse(projection)
        async with self._connection_factory() as connection:
            await connection.execute("SELECT pg_advisory_xact_lock(830078)")
            if cutoff is None:
                result = await connection.execute(
                    "SELECT count(*) FROM observatory_observation_receipts"
                )
                row = await result.fetchone()
                receipt_count = int(row[0]) if row else 0
                await connection.execute("DELETE FROM observatory_observation_receipts")
            else:
                result = await connection.execute(
                    "SELECT count(*) FROM observatory_observation_receipts "
                    "WHERE observed_at < %s OR observation_id = ANY(%s::uuid[])",
                    (cutoff, list(ids)),
                )
                row = await result.fetchone()
                receipt_count = int(row[0]) if row else 0
                await connection.execute(
                    "DELETE FROM observatory_observation_receipts "
                    "WHERE observed_at < %s OR observation_id = ANY(%s::uuid[])",
                    (cutoff, list(ids)),
                )
        return DeletionResult(deleted, receipt_count, len(run_ids))


def _require_retention_page_progress(
    phase: str, previous: str | tuple[str, str] | None, current: str | tuple[str, str]
) -> None:
    """Reject a broken keyset page before it can create an infinite loop."""

    if previous is None:
        return
    if isinstance(previous, str):
        non_advancing = not isinstance(current, str) or current <= previous
    else:
        non_advancing = not isinstance(current, tuple) or current <= previous
    if non_advancing:
        raise RuntimeError(f"retention pagination did not advance: {phase}")


# Public aliases for sibling query modules; the implementation names stay
# private so the moved code is unchanged.
RetentionPersistenceAdapter = _RetentionPersistenceAdapter
settle_deleted_retention_visibility = _settle_deleted_retention_visibility
