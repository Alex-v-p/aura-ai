# Aura Observatory

Aura Observatory is the independent monitoring and evaluation service. It ingests metadata-only telemetry from the OTel collector (OTLP/HTTP JSON) and governed run evidence (`run-evidence-v1`), stores it in its own PostgreSQL and ClickHouse, and serves Observatory Web: run and component queries, insights on usage, cost and quality, dashboards, saved queries, annotations, alerting and incidents, and evaluations (definitions, experiments, local judges, calibration) that it dispatches to Core's evaluation runner. It never imports Core code or reads Core tables. See the handover: [Observatory deployables](../../docs/architecture/aura-ai-architecture-handover.md#52-aura-observatory-deployables), [Observatory architecture](../../docs/architecture/aura-ai-architecture-handover.md#11-aura-observatory-architecture) and [Observatory data ownership](../../docs/architecture/aura-ai-architecture-handover.md#122-aura-observatory); insights follow [ADR-0021](../../docs/adr/0021-observatory-insights-usage-cost-and-quality.md).

First-time setup (uv, Python 3.14, `uv sync --dev`) is in [`docs/development/getting-started.md`](../../docs/development/getting-started.md). Commands below run from the repository root unless they say otherwise.

## Layout

Observatory is one flat package, `src/aura_observatory/`, with use-case modules at the top, storage behind ports, and thin entrypoints:

| Path | Holds |
|---|---|
| `contract.py`, `otlp.py`, `ingest.py`, `metrics.py`, `metrics_span_vocabulary.py` | The closed observation contract, the OTLP adapter, authenticated ingestion, ingest counters |
| `run_evidence.py`, `run_evidence_transport.py` | Governed run-evidence ingestion, inspection and deletion |
| `query*.py`, `saved_queries.py`, `dashboards.py`, `annotations.py`, `insights*.py`, `quality_rollup.py`, `operational_live.py` | Queries, comparison and retention, saved queries, dashboards, annotations, insights (ADR-0021), live operational views |
| `alerting.py`, `incidents.py` | Alert evaluation and triage, the incident state machine |
| `evaluation_*.py` | Evaluation definitions, experiments, judges, calibration, orchestration and storage, and the evaluation API (`evaluation_api_*`) |
| `catalogue.py` | Component-manifest loading and synchronization |
| `ports.py`, `adapters/` | Observatory-owned storage ports and their implementations (`postgres.py`, `clickhouse.py`, `object_storage.py`, `local_ollama.py`, …) |
| `composition.py` | Production wiring of services onto adapters |
| `settings.py`, `auth.py` | Settings and the browser session / OIDC boundary |
| `entrypoints/` | `api/` (FastAPI app, `routes/`), `worker.py`, `evaluation_worker.py`, `evaluation_scheduler.py`, `cli.py` |
| `migrations/postgresql/versions/`, `migrations/clickhouse/versions/` (service root) | Numbered SQL migrations per store |
| `resources/component-manifests/` (service root) | Observatory's own component manifests |
| `tests/` (service root) | The Observatory test tree |

## Entry points

The root `pyproject.toml` declares an `aura-observatory` script, but `[tool.uv] package = false` means uv does not install it. Run the modules with the source root on `PYTHONPATH`, as `deploy/docker/aura-observatory.Dockerfile` does:

```powershell
$env:PYTHONPATH = "services/aura-observatory/src"     # PowerShell; Git Bash: export PYTHONPATH=services/aura-observatory/src
```

| Process | Command |
|---|---|
| API (port 8000) | `uv run uvicorn aura_observatory.entrypoints.api.app:app --port 8000` |
| Ingest worker | `uv run python -m aura_observatory.entrypoints.worker` |
| Evaluation worker (dispatch and results) | `uv run python -m aura_observatory.entrypoints.evaluation_worker` |
| Evaluation scheduler (schedule and recovery) | `uv run python -m aura_observatory.entrypoints.evaluation_scheduler` |
| CLI | `uv run python -m aura_observatory.entrypoints.cli <command>` |

CLI commands: `migrate` (also what runs with no command, which the migration image relies on), `sync-manifests`, `evaluation list`, `evaluation history`, `operations list`, `operations evaluate`. The `evaluation` and `operations` read commands need `AURA_OBSERVATORY_LOCAL_OPERATOR=1`, the explicit local-operator switch.

Observatory needs PostgreSQL, ClickHouse, Valkey, NATS, Garage and an OIDC provider, so the usual way to run it is the local stack ([`docs/runbooks/local-stack.md`](../../docs/runbooks/local-stack.md)).

## Configuration

Settings are read from the environment by `Settings` in `src/aura_observatory/settings.py` (prefix `AURA_OBSERVATORY_`, unknown variables ignored). Secrets have a `*_FILE` variant; prefer it. The Compose values and their comments are in [`.env.example`](../../.env.example); never commit a real `.env`. Variable names by group, all prefixed `AURA_OBSERVATORY_`:

- **Process and deployment:** `ENVIRONMENT`, `ROLE`, `SERVICE_ROLE`, `PUBLIC_ORIGIN`, `DEPLOYMENT_ID`, `DEPLOYMENT_COMMIT`, `DEPLOYMENT_HOST`
- **Identity and session:** `OIDC_ISSUER`, `OIDC_AUDIENCE`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET(_FILE)`, `OIDC_REDIRECT_URI`, `OWNER_SUBJECT`, `SECURE_COOKIES` (or the shared `AURA_SECURE_COOKIES`), `SESSION_COOKIE_NAME`, `SESSION_STORE_URL`, `SESSION_STORE_PASSWORD(_FILE)`, `SESSION_NAMESPACE`, `SESSION_TTL_SECONDS`, `LOGIN_STATE_TTL_SECONDS`, `CSRF_HEADER`
- **PostgreSQL:** `DATABASE_URL`, or `DATABASE_HOST`, `_PORT`, `_NAME`, `_USER`, `_PASSWORD(_FILE)`
- **ClickHouse:** `CLICKHOUSE_URL`, `CLICKHOUSE_DATABASE`, `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD(_FILE)`
- **Ingest:** `INGEST_CREDENTIAL_FILE`, `COLLECTOR_ENDPOINT`, `INGEST_MAX_BATCH_SIZE`, `INGEST_MAX_PAYLOAD_BYTES`, `INGEST_CLICKHOUSE_CONCURRENCY`, `OBSERVATION_CLAIM_LEASE_SECONDS`, `INGEST_RECONCILIATION_BATCH_SIZE`, `_INTERVAL_SECONDS`, `_TIMEOUT_SECONDS`, `_PASS_TIMEOUT_SECONDS`, `METRICS_FILE` / `METRICS_PATH`
- **Insights:** `MODEL_PRICE_TABLE_FILE`, `MODEL_PRICE_TABLE_JSON`
- **Own telemetry export:** `TELEMETRY_OTLP_ENABLED`, `TELEMETRY_OTLP_ENDPOINT`, `TELEMETRY_OTLP_QUEUE_CAPACITY`, `_MAX_ATTEMPTS`, `_TIMEOUT_SECONDS`
- **Evaluation storage:** `EVALUATION_OBJECT_ENDPOINT`, `_BUCKET`, `_REGION`, `_ACCESS_KEY(_FILE)`, `_SECRET_KEY(_FILE)`, `_TIMEOUT_SECONDS`, `EVALUATION_ARTIFACT_MAX_BYTES`, `EVALUATION_DELETION_PAGE_SIZE`, `EVALUATION_DELETION_POLL_SECONDS`
- **Evaluation dispatch (NATS):** `EVALUATION_NATS_URL`, `EVALUATION_NATS_USER`, `EVALUATION_NATS_PASSWORD(_FILE)`, `EVALUATION_WORKER_ID`, `EVALUATION_SCHEDULER_ID`, `EVALUATION_BATCH_SIZE`, `EVALUATION_POLL_SECONDS`, `EVALUATION_SHUTDOWN_TIMEOUT_SECONDS`, `EVALUATION_LEASE_SECONDS`, `EVALUATION_MAX_ATTEMPTS`, `EVALUATION_RETRY_BASE_SECONDS`, `EVALUATION_RETRY_MAX_SECONDS`, `EVALUATION_MAX_ENVELOPE_BYTES`
- **Local judges:** `LOCAL_JUDGE_ORIGIN`, `LOCAL_JUDGE_TIMEOUT_SECONDS`, `LOCAL_JUDGE_MAX_CONCURRENCY`, `JUDGE_OBJECT_ACCESS_KEY(_FILE)`, `JUDGE_OBJECT_SECRET_KEY(_FILE)`
- **Run evidence:** `RUN_EVIDENCE_NATS_URL`, `_NATS_USER`, `_NATS_PASSWORD(_FILE)`, `_NATS_DURABLE`, `RUN_EVIDENCE_OBJECT_ENDPOINT`, `_OBJECT_BUCKET`, `_OBJECT_REGION`, `_OBJECT_ACCESS_KEY(_FILE)`, `_OBJECT_SECRET_KEY(_FILE)`, `_OBJECT_TIMEOUT_SECONDS`, `RUN_EVIDENCE_MAX_ENVELOPE_BYTES`, `RUN_EVIDENCE_INGEST_POLL_SECONDS`
- **CLI:** `LOCAL_OPERATOR` (read directly by `cli.py`, not part of `Settings`)

## Database and migrations

Observatory owns its PostgreSQL database and its ClickHouse database; it shares no schema with Core. Migrations are plain numbered SQL files, not Alembic:

- `migrations/postgresql/versions/NNNN_<name>.sql`, applied in file order on every `migrate`, so each file must be safe to re-run.
- `migrations/clickhouse/versions/NNNN_<name>.sql`, recorded in an `observatory_migration_ledger` table and skipped once applied.

```powershell
# PYTHONPATH as above; needs AURA_OBSERVATORY_DATABASE_URL and the ClickHouse settings
uv run python -m aura_observatory.entrypoints.cli migrate
```

`migrate` also synchronizes the packaged component definitions (`sync-manifests` does that on its own).

## Tests

```powershell
uv run pytest services/aura-observatory/tests                    # the Observatory tree
uv run pytest services/aura-observatory/tests/<file>             # narrower
uv run pytest services/aura-observatory/tests -m "not postgres"  # leave out the PostgreSQL tests
```

Run the Observatory tree in its own pytest process: a bare `uv run pytest` runs only the Core tree, and the trees cannot share a process. `tests/conftest.py` puts `src/` on `sys.path`. Markers: `postgres`, `docker`, `integration`. PostgreSQL tests read a libpq DSN (`postgresql://...`) from an `AURA_*_DATABASE_URL` / `AURA_*_POSTGRES_URL` variable and skip without one; `AURA_REQUIRE_DB=1` (set in CI) makes a missing database a failure; `AURA_TEST_POSTGRES_ADMIN_URL` provisions throwaway databases on a disposable server (see the `tests/conftest.py` docstring). Point these only at a disposable database.

While working, run the blast radius (`node scripts/check-changed.mjs`), not the whole tree. Everything about checks, test trees and CI: [`docs/development/checks.md`](../../docs/development/checks.md) (see [Database tests](../../docs/development/checks.md#database-tests)).

## Logging and telemetry

- **Telemetry** is the metadata Observatory ingests and its own bounded ingest counters (`metrics.py`); with `AURA_OBSERVATORY_TELEMETRY_OTLP_ENABLED` it also exports its own metadata over OTLP. Content never goes to OTLP, SSE or ClickHouse ([privacy and capture policy](../../docs/architecture/aura-ai-architecture-handover.md#118-privacy-and-capture-policy)).
- **Logging** is operator diagnostics through stdlib `logging` (`_LOGGER = logging.getLogger(__name__)` in the adapters and services that log). There is no shared logging setup yet (format, level from settings, trace-id correlation), and the name differs from Core's `LOGGER`; never log content.

## Boundaries

Observatory never imports `aura_core`, never reads Core tables and consumes Core only through versioned contracts (`contracts/telemetry/`, `run-evidence-v1`, `contracts/evaluation/` and the evaluation events). Observatory Web reaches it only through `libs/platform/observatory-api-client`, generated from `contracts/openapi/observatory-v1.yaml`. Rules: [`services/CLAUDE.md`](../CLAUDE.md), [`CLAUDE.md`](../../CLAUDE.md#architecture-rules) and [`docs/architecture/module-boundaries.md`](../../docs/architecture/module-boundaries.md). Validators: `uv run python tooling/architecture/check.py --only service-isolation,import-boundaries,observability`.
