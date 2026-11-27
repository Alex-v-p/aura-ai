# Aura Core

Aura Core is the Aura platform's backend: the HTTP API behind Aura Web, the worker that executes runs and background jobs, the scheduler, the evaluation runner that executes Observatory evaluation requests, and the Core-owned PostgreSQL schema. Shared runtime engines (models, prompting, streaming, tools, replay) coordinate work; domain modules own the business rules and their data; providers (models, embeddings, storage, calendars, research, document parsing) sit behind ports and are chosen only in `bootstrap/`. See the handover: [Core deployables](../../docs/architecture/aura-ai-architecture-handover.md#51-aura-core-deployables), [Core logical architecture](../../docs/architecture/aura-ai-architecture-handover.md#6-aura-core-logical-architecture) and [Core data ownership](../../docs/architecture/aura-ai-architecture-handover.md#121-aura-core).

First-time setup (uv, Python 3.14, `uv sync --dev`) is in [`docs/development/getting-started.md`](../../docs/development/getting-started.md). Commands below run from the repository root unless they say otherwise.

## Layout

| Path | Holds |
|---|---|
| `src/aura_core/domains/` | Domain modules, each behind its `public.py`: `interaction/` (agents, conversations, personas, research_delivery), `knowledge/` (documents, memory, research), `automation/` (briefings, notifications, reminders, workflows), `execution/` (runs, tasks), `governance/` (approvals, audit, identity), `integrations/` (calendar), `artifacts/` (attachments, generated) |
| `src/aura_core/runtime/` | Shared engines: `models/` (gateway, router, capacity), `prompting/`, `streaming/`, `tools/`, `replay/` |
| `src/aura_core/platform/` | Generic mechanisms: settings and auth (`auth.py`), OIDC, `database/`, `outbox/`, `object_store/`, readiness, telemetry, run evidence, evaluation transport |
| `src/aura_core/providers/` | Port implementations: `models/`, `embeddings/`, `object_storage/`, `calendars/`, `research/`, `document_parser/` |
| `src/aura_core/bootstrap/` | Composition: the per-domain unit-of-work wiring (`*_uow.py`), database metadata, health, outbox subjects, research provider clients |
| `src/aura_core/entrypoints/` | Thin entrypoints: `api/` (FastAPI app, `routes/`, `errors.py`), `worker/`, `scheduler/`, `evaluation_runner/`, `document_parser/`, `cli.py` |
| `migrations/` | Alembic migrations (`versions/0001_…` to the current head), with `alembic.ini` next to this file |
| `resources/component-manifests/` | Observable-component manifests (one YAML per component) |
| `tests/` | Unit and integration tests; `tests/system/` assembles the API for system tests; `tests/fixtures/` |

New modules and public surfaces are registered in [`tooling/architecture/modules.yaml`](../../tooling/architecture/modules.yaml).

## Entry points

The root `pyproject.toml` declares an `aura-core` script, but `[tool.uv] package = false` means uv does not install it, and the service is not on `sys.path` by default. Run the modules with the source root on `PYTHONPATH`, as the images in `deploy/docker/` do:

```powershell
$env:PYTHONPATH = "services/aura-core/src"     # PowerShell; Git Bash: export PYTHONPATH=services/aura-core/src
```

| Process | Command | Image |
|---|---|---|
| API (port 8000) | `uv run uvicorn aura_core.entrypoints.api.app:app --port 8000` | `aura-api.Dockerfile` |
| Worker | `uv run python -c "from aura_core.entrypoints.worker.app import main; main()"` | `aura-worker.Dockerfile` |
| Scheduler | `uv run python -c "from aura_core.entrypoints.scheduler.app import main; main()"` | `aura-scheduler.Dockerfile` |
| Evaluation runner | `uv run python -m aura_core.entrypoints.evaluation_runner.main` | `aura-evaluation-runner.Dockerfile` |
| Migrate, seed | `uv run python -m aura_core.entrypoints.cli migrate` / `... cli seed` | `deploy/docker/aura-core-migrate.sh` |
| Document parser | `aura_core.entrypoints.document_parser.main`: a stdin/stdout subprocess with no Core application access, run inside the parser sandbox (`deploy/docker/document_parser_service.py`) | `aura-worker.Dockerfile` (parser stage) |

The API and worker need PostgreSQL, NATS, Valkey, Garage and an OIDC provider, so the usual way to run Core is the local stack ([`docs/runbooks/local-stack.md`](../../docs/runbooks/local-stack.md)). In the images, `deploy/docker/aura-core-entrypoint.sh` builds `AURA_DATABASE_URL`, `AURA_NATS_URL` and `AURA_VALKEY_URL` from the `*_PASSWORD_FILE` variables before starting the process.

## Configuration

Settings are read from the environment by `Settings` in `src/aura_core/platform/auth.py` (prefix `AURA_`, unknown variables ignored) and by `ResearchProviderSettings.from_environment` in `src/aura_core/platform/research_provider_settings.py` (prefix `AURA_RESEARCH_`). Secrets have a `*_FILE` variant; prefer it. The Compose values and their comments are in [`.env.example`](../../.env.example); never commit a real `.env`. Variable names by group (an alternative name after `/`):

- **Process:** `AURA_ENVIRONMENT`, `AURA_ROLE`, `AURA_PUBLIC_ORIGIN`, `AURA_SESSION_COOKIE_SECURE` / `AURA_SECURE_COOKIES`
- **Database:** `AURA_DATABASE_URL`, or `AURA_DATABASE_HOST`, `_PORT`, `_NAME`, `_USER`, `_PASSWORD`, `_PASSWORD_FILE`
- **NATS and Valkey:** `AURA_NATS_URL`, `AURA_NATS_USER`, `AURA_NATS_PASSWORD(_FILE)`; `AURA_VALKEY_URL`, `AURA_VALKEY_USER`, `AURA_VALKEY_PASSWORD(_FILE)`
- **Identity:** `AURA_OIDC_ISSUER`, `AURA_OIDC_CLIENT_ID`, `AURA_OIDC_CLIENT_SECRET(_FILE)`, `AURA_OIDC_AUDIENCE`, `AURA_OIDC_REDIRECT_URI`, `AURA_OWNER_SUBJECT`
- **Models (Ollama):** `AURA_OLLAMA_BASE_URL` / `AURA_OLLAMA_URL`, `AURA_OLLAMA_DEFAULT_MODEL` / `AURA_DEFAULT_MODEL`, `AURA_OLLAMA_RUN_TIMEOUT_SECONDS`, `AURA_OLLAMA_INVENTORY_TIMEOUT_SECONDS`, `AURA_OLLAMA_VERIFICATION_TIMEOUT_SECONDS`, `AURA_OLLAMA_INVENTORY_CACHE_TTL_SECONDS`, `AURA_CONTEXT_TOKEN_BUDGET`
- **Documents:** `AURA_DOCUMENT_EMBEDDING_MODEL`, `AURA_DOCUMENT_EMBEDDING_DIMENSION`, `AURA_DOCUMENT_PARSER_URL`
- **Object storage (documents):** `AURA_OBJECT_STORAGE_ENDPOINT` / `AURA_DOCUMENT_STORE_URL`, `AURA_OBJECT_STORAGE_REGION` / `AURA_GARAGE_REGION`, `AURA_OBJECT_STORAGE_BUCKET` / `AURA_GARAGE_BUCKET`, `AURA_OBJECT_STORAGE_ACCESS_KEY(_FILE)`, `AURA_OBJECT_STORAGE_SECRET_KEY(_FILE)`
- **Object storage (generated artifacts, separate identity):** `AURA_ARTIFACT_STORAGE_ENDPOINT`, `_REGION`, `_BUCKET`, `_ACCESS_KEY(_FILE)`, `_SECRET_KEY(_FILE)`
- **Workflows:** `AURA_WORKFLOW_ADMISSION_ENABLED`
- **Calendar:** `AURA_GOOGLE_CALENDAR_ENABLED`, `AURA_GOOGLE_CALENDAR_CLIENT_ID`, `AURA_GOOGLE_CALENDAR_CLIENT_SECRET(_FILE)`, `AURA_GOOGLE_CALENDAR_CALLBACK_URI`, `AURA_GOOGLE_CALENDAR_KEY_RING_FILE`, `AURA_PROVIDER_CREDENTIAL_KEY_RING_FILE` (older `AURA_CALENDAR_GOOGLE_*` names are also accepted)
- **Research providers:** `AURA_RESEARCH_ADMISSION_ENABLED`, `AURA_RESEARCH_SEARCH_ENABLED`, `AURA_RESEARCH_STATIC_FETCH_ENABLED`, `AURA_RESEARCH_BROWSER_FETCH_ENABLED`, `AURA_RESEARCH_SEARCH_ENDPOINT`, `AURA_RESEARCH_STATIC_FETCH_ENDPOINT`, `AURA_RESEARCH_BROWSER_FETCH_ENDPOINT`, `AURA_RESEARCH_SIGNING_KEY(_FILE)`
- **Telemetry export:** `AURA_TELEMETRY_OTLP_ENABLED` / `AURA_OBSERVATORY_EXPORT_ENABLED`, `AURA_TELEMETRY_OTLP_ENDPOINT` / `AURA_OBSERVATORY_EXPORT_ENDPOINT`, `AURA_TELEMETRY_OTLP_CREDENTIAL(_FILE)`, `AURA_TELEMETRY_OTLP_QUEUE_CAPACITY`, `_MAX_ATTEMPTS`, `_TIMEOUT_SECONDS`, `AURA_TELEMETRY_DEPLOYMENT_ID`, `AURA_TELEMETRY_GIT_COMMIT`, `AURA_TELEMETRY_HOST_ID`, `AURA_TELEMETRY_IMAGE_VERSION`, `AURA_TELEMETRY_CONFIGURATION_VERSION`
- **Run evidence:** `AURA_RUN_EVIDENCE_CAPTURE_POLICY`, `AURA_RUN_EVIDENCE_CAPTURE_REVISION`, `AURA_RUN_EVIDENCE_QUEUE_CAPACITY`, `_MAX_ATTEMPTS`, `_DRAIN_SECONDS`, `_MAX_BYTES`
- **Evaluation runner:** `AURA_EVALUATION_RUNNER_*` (limits: `MAX_CONCURRENCY`, `MAX_QUEUE_DEPTH`, `MAX_TIMEOUT_MS`, `MAX_QUEUE_TIME_MS`, `MAX_CASES`, `MAX_INPUT_BYTES`, `MAX_OUTPUT_BYTES`, `MAX_TOKENS`, `MAX_MODEL_CALLS`, `MAX_ARTIFACT_OPERATIONS`; consumers: `REQUEST_DURABLE`, `CANCELLATION_DURABLE`) and `AURA_EVALUATION_RUNTIME_*` (`IMAGE_DIGEST`, `MODEL_ID`, `MODEL_VERSION`, `MODEL_DIGEST`, `FIXTURE_REVISION`, `PROMPT_REVISION`, `POLICY_REVISION`, `SEED`)

## Database and migrations

Core owns its PostgreSQL database; Authentik and Observatory have their own. Migrations are explicit and separate from API startup (the API only checks that PostgreSQL is reachable).

```powershell
# Apply migrations to the database in AURA_DATABASE_URL (PYTHONPATH as above)
uv run python -m aura_core.entrypoints.cli migrate            # or: migrate <revision>
uv run python -m aura_core.entrypoints.cli seed               # default assistant and model policy, if absent
```

Plain Alembic works from `services/aura-core/` for commands that need no database, for example `uv run alembic heads`, `uv run alembic history` and `uv run alembic revision -m "<message>"`. Apply migrations through the CLI above: `alembic.ini` carries only a placeholder URL, while `cli migrate` takes the URL from `AURA_DATABASE_URL`. A new migration is the next number in `migrations/versions/`.

## Tests

```powershell
uv run pytest services/aura-core/tests                    # the Core tree (also the default of a bare `uv run pytest`)
uv run pytest services/aura-core/tests/<file or dir>      # narrower
uv run pytest services/aura-core/tests -m "not postgres"  # leave out the PostgreSQL tests
```

`tests/conftest.py` puts `src/` on `sys.path`, so tests need no `PYTHONPATH`. Markers (registered in the root `pyproject.toml`): `postgres`, `docker`, `integration`. PostgreSQL tests read a DSN from `AURA_TEST_DATABASE_URL` or another `AURA_*_DATABASE_URL` / `AURA_*_POSTGRES_URL` and skip without one; `AURA_REQUIRE_DB=1` (set in CI) turns a missing database into a failure. `AURA_TEST_POSTGRES_ADMIN_URL` makes the session create throwaway databases on a disposable server; the docstring in `tests/conftest.py` explains it. Point these only at a disposable database.

While working, run the blast radius (`node scripts/check-changed.mjs`), not the whole tree. Everything about checks, test trees and CI: [`docs/development/checks.md`](../../docs/development/checks.md) (see [Database tests](../../docs/development/checks.md#database-tests)).

## Logging and telemetry

Two separate channels:

- **Telemetry** is metrics, spans and health records: `platform/telemetry.py` holds a bounded, metadata-only buffer and exports it as JSON lines on stdout (`StructuredContainerLogExporter`) and, when `AURA_TELEMETRY_OTLP_ENABLED` is set, over OTLP to the Observatory collector. Only declared dimensions can be recorded, so prompts, responses and credentials cannot reach it. Observable components declare a manifest in `resources/component-manifests/` and follow the handover's [observable component contract](../../docs/architecture/aura-ai-architecture-handover.md#114-observable-component-contract).
- **Logging** is operator diagnostics through stdlib `logging` (`LOGGER = logging.getLogger(__name__)`, today in `entrypoints/api/errors.py` and `entrypoints/scheduler/app.py`). There is no shared logging setup yet (format, level from settings, trace-id correlation); never log content.

## Boundaries

Core never imports Observatory code or reads its state; it meets Observatory only through versioned contracts (`contracts/`, for example run evidence) and evaluation execution requests. Domains talk to each other through `public.py`, commands, queries, DTOs or events; providers are chosen only in `bootstrap/`; entrypoints stay thin. Rules: [`services/CLAUDE.md`](../CLAUDE.md), [`CLAUDE.md`](../../CLAUDE.md#architecture-rules) and [`docs/architecture/module-boundaries.md`](../../docs/architecture/module-boundaries.md). Validators: `uv run python tooling/architecture/check.py --only import-boundaries,service-isolation,module-registry,observability`.
