# E2E runners

The `deploy/compose/run-*-e2e.sh` scripts start disposable Compose projects
with fixture-only credentials, run an acceptance suite, and remove what they
created. None of them reads `.env` or operator secrets.

They are **not run on pull requests** ([ADR-0020](../adr/0020-continuous-integration.md),
"Not in CI"). Run them by hand before changing the stack they cover. For the
checks CI does run, see [Checks](../development/checks.md). For the Compose
files they combine, see the matrix in [Local stack](local-stack.md#overlays-and-profiles).

## Before you run one

- Docker with Compose v2, and enough memory for the stack (the Observatory
  runners start most of it; they set `COMPOSE_PARALLEL_LIMIT=1` to stay
  low-memory).
- A Linux shell (Linux, macOS, or WSL). Most runners need GNU `timeout`; some
  need `flock`, `python3`, `uv` or `pnpm` (see each section). Git Bash on
  Windows lacks `flock` and usually has only a Store stub for `python3`, so use
  WSL there.
- Run from the repository root. Do not run two runners that share the
  `aura-e2e-provider` project at the same time.
- Each runner builds images, so the first run is slow. The times below are the
  scripts' own timeout budgets, not measured run times.

## Summary

| Runner | Covers | Compose project | Startup budget |
|---|---|---|---|
| `run-full-stack-e2e.sh` | Aura Web + Core with Playwright, against external or local identity | `aura-e2e-<suffix>` (+ `aura-e2e-provider`) | none set |
| `run-evaluation-runner-e2e.sh` | Core evaluation runner against Observatory dependencies | `aura-evaluation-runner-e2e-<suffix>` | 600 s |
| `run-evaluation-orchestration-e2e.sh` | Observatory job to Core runner round trip, redelivery, recovery | `aura-0092-e2e-<suffix>` | 900 s |
| `run-observatory-full-stack-e2e.sh` | Core, collector, Observatory and browser path, outage matrix | generated per run (+ `aura-e2e-provider`) | 900 s |
| `run-governed-research-e2e.sh` | Governed research gate on a synthetic topology | `aura-governed-research-<pid>-<hex>` | `--wait` |

## run-full-stack-e2e.sh

- **Starts:** `e2e/provider.yaml` (fake OIDC and Ollama) as `aura-e2e-provider`,
  then `aura-web`, Core API/worker/scheduler and the `frontend-e2e` Playwright
  image from the `checks` profile. Local-identity mode also starts Authentik
  and a fixture Ollama.
- **Needs:** `sh`, Docker. Optional: `AURA_E2E_MODE` (`external`, default, or
  `local-identity`), `AURA_E2E_AUTHENTIK_IMAGE` (digest-qualified override),
  `AURA_GARAGE_IMAGE` (must stay digest-qualified), `AURA_E2E_KEEP_ON_FAILURE=1`.
- **Run:**

  ```sh
  sh deploy/compose/run-full-stack-e2e.sh
  AURA_E2E_MODE=local-identity sh deploy/compose/run-full-stack-e2e.sh
  ```

- **Cleanup:** on exit it runs `down --remove-orphans` for both projects and
  deletes the `.aura-e2e.*` fixture directory, which is also the run's
  `AURA_STATE_ROOT`. With `AURA_E2E_KEEP_ON_FAILURE=1` a failed run is left in
  place; remove it with `docker compose -p <printed project> down` and delete
  the directory.

## run-evaluation-runner-e2e.sh

- **Starts:** `observatory-collector` and `aura-evaluation-runner` with their
  dependencies (Core Postgres, NATS, Garage, bootstraps), plus one-shot probes.
- **Needs:** bash, Docker, `timeout`. Optional:
  `AURA_E2E_ASSERT_RUNNER_TELEMETRY=true`, `AURA_E2E_DEBUG=true` (bounded logs
  on failure), `AURA_E2E_COMPOSE_START_TIMEOUT_SECONDS` (30-1800, default 600),
  `AURA_E2E_COMPOSE_CLEANUP_TIMEOUT_SECONDS` (default 60),
  `AURA_E2E_COMPOSE_DIAGNOSTIC_TIMEOUT_SECONDS` (default 20).
- **Run:** `./deploy/compose/run-evaluation-runner-e2e.sh`
- **Cleanup:** `down --volumes --remove-orphans` for its project and removal of
  the `.aura-evaluation-runner-e2e.*` directory, on every exit.

## run-evaluation-orchestration-e2e.sh

- **Starts:** Observatory API, collector, evaluation worker and scheduler, and
  the Core evaluation runner, with their dependencies.
- **Needs:** bash, Docker, `timeout`, `flock`, `python3`, `sha256sum`,
  `openssl`. Optional: `AURA_E2E_COMPOSE_START_TIMEOUT_SECONDS` (default 900),
  `AURA_E2E_COMPOSE_STEP_TIMEOUT_SECONDS` (180),
  `AURA_E2E_COMPOSE_CLEANUP_TIMEOUT_SECONDS` (90),
  `AURA_E2E_NETWORK_LOCK_TIMEOUT_SECONDS` (30), `AURA_E2E_TRACE_ONLY=true`.
- **Run:** `./deploy/compose/run-evaluation-orchestration-e2e.sh`
- **Cleanup:** `down --volumes --remove-orphans`, removal of leftover networks
  named after its project, and the `.aura-0092-e2e.*` directory.
- More detail: [Observatory reliability](observatory-reliability.md).

## run-observatory-full-stack-e2e.sh

- **Starts:** the fake provider project and the Core + Observatory stack with
  the `observatory` and `checks` profiles, then the Observatory Playwright
  suite and the outage matrix.
- **Needs:** bash, Docker, `timeout`, `flock`, `python3`, `uv`, `pnpm`,
  `sha256sum`, `openssl`. Optional: `AURA_OBSERVATORY_ACCEPTANCE_SCOPE`
  (`full`, default, or `foundation` for the run path only),
  `AURA_OBSERVATORY_E2E_KEEP_ON_FAILURE=1`, the same `AURA_E2E_COMPOSE_*`
  and `AURA_E2E_NETWORK_LOCK_TIMEOUT_SECONDS` timeouts as above.
- **Run:** `./deploy/compose/run-observatory-full-stack-e2e.sh`
- **Cleanup:** `down --volumes --remove-orphans` for its project and the
  provider project, then the fixture directory. With keep-on-failure, remove
  the printed project yourself; never use `docker system prune`.
- More detail: [Observatory reliability](observatory-reliability.md).

## run-governed-research-e2e.sh

- **Starts:** `deploy/compose/e2e/governed-research/compose.yaml` only:
  synthetic Postgres, NATS, Valkey, Garage, static and browser fetchers and
  frontend. No live egress and no real provider profile. It then runs the
  Python and Playwright acceptance suites against it.
- **Needs:** bash, Docker, `python3`, `uv`, `pnpm` (it exits with code 70 when
  one is missing). Optional: `AURA_GOVERNED_RESEARCH_PROJECT` (fixed project
  name for a diagnostic session).
- **Run:**

  ```sh
  ./deploy/compose/run-governed-research-e2e.sh                 # --synthetic-only (default)
  ./deploy/compose/run-governed-research-e2e.sh --all-upstream-checks
  ```

- **Cleanup:** `down --volumes --remove-orphans` for its project and removal of
  its report directory (outside the checkout) on exit.

## Static checks without containers

```sh
bash -n deploy/compose/run-*-e2e.sh
uv run pytest deploy/compose/test_topology.py -q
```
