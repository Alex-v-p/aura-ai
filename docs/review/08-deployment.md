# 08 — Deployment

Scope: `compose.yaml`, `deploy/` (Dockerfiles, compose overlays, launcher and E2E scripts, deploy tests), `.env.example`, deployment runbooks. Findings were produced by a finder and then adversarially re-checked against the code (grep/line inspection, no builds or stacks run). The Codex agent setup is being replaced elsewhere and is out of scope here.

## What's good

- Runtime hardening in `compose.yaml`: read-only roots, `no-new-privileges`, `cap_drop: ALL`, tmpfs, explicit private networks, loopback-only host ports (`127.0.0.1:${AURA_WEB_PORT:-4200}`), healthchecks on the main data and web services.
- Secrets are file-backed via Compose top-level `secrets`; `.env.example` holds file paths only; `.secrets/` and `.env*` are excluded from build contexts. `deploy/compose/local-http.sh` (`ensure_local_secret`, `ensure_owner_password`) generates local secrets.
- Stateful and third-party images are digest-pinned (`AURA_GARAGE_IMAGE`, `AURA_GARAGE_CONFIG_IMAGE`, Authentik, research images) and the stack fails closed when `AURA_GARAGE_IMAGE` lacks a digest (`compose.yaml` line ~477).
- Least privilege is encoded and tested: per-consumer Garage keys and buckets, distinct NATS identities, separate DB login for the evaluation runner, observatory behind a profile; tests in `deploy/tests/` and `deploy/compose/test_topology.py`.
- Python Dockerfiles are multi-stage, copy `uv` from a pinned image, and run as non-root.

## Findings

### DEPL-1 — Eight near-identical Garage bootstrap blocks inline in compose.yaml
**Priority:** med · **Effort:** L · **Touches:** `compose.yaml`, `deploy/docker/garage-bootstrap.Dockerfile`, `deploy/docker/garage-grant.sh` (new), `deploy/tests/test_aura0120_garage_grants.py`, `deploy/tests/test_aura0142_artifact_garage.py`

**Problem.** `compose.yaml` defines eight `*-garage-bootstrap` services (`aura-garage-bootstrap` line 492, `aura-artifacts-garage-bootstrap` 531, `observatory-garage-bootstrap` 603, `observatory-run-evidence-garage-bootstrap` 681, `observatory-run-evidence-api-garage-bootstrap` 755, `aura-evaluation-runner-garage-bootstrap` 827, `observatory-api-garage-bootstrap` 895, `observatory-judge-garage-bootstrap` 964). `extract_authorized_buckets` appears 21 times and `extract_permission_flags` 8 times in the file, so grant/verify shell logic is copied per service (blocks are ~70 lines each). The default Garage image literal `${AURA_GARAGE_IMAGE:-dxflrs/garage:v2.1.0@sha256:...}` appears 19 times. A Garage CLI change requires editing every copy, and `$$`-escaped shell inside YAML is hard to review.

**Recommendation.** Move the logic to one script (`deploy/docker/garage-grant.sh`) COPYed in `garage-bootstrap.Dockerfile`, parameterised by environment (key secret, bucket, expected flags, forbidden buckets); use an `x-garage-bootstrap` anchor and a single image default. Keep identical fail-closed exit codes and do not loosen any verification. Update the grant tests to assert the script plus per-service parameters without dropping assertions.

### DEPL-2 — Base images are tag-pinned only and defined in many places
**Priority:** med · **Effort:** M · **Touches:** `deploy/docker/*.Dockerfile`, `compose.yaml`, `deploy/compose/local-identity.yaml`, `deploy/images.env` (new), `deploy/tests/`

**Problem.** Garage, busybox, Authentik and research images carry `@sha256`, but `PYTHON_IMAGE=python:3.14.7-slim-bookworm` and `UV_IMAGE=ghcr.io/astral-sh/uv:0.8.22` (repeated in `aura-api`, `aura-worker`, `aura-scheduler`, `aura-evaluation-runner`, `aura-observatory` Dockerfiles), `NODE_IMAGE`, `nginx:1.29.2-alpine` (`aura-web`, `observatory-web`), and compose defaults `pgvector/pgvector:pg17`, `postgres:17-alpine`, `nats:2.10.22-alpine`, `valkey/valkey:8.1-alpine`, `clickhouse-server:25.8`, `otel ...:0.138.0` (`compose.yaml` lines 262, 314, 366, 1435, 1453, 1496) are not digest-pinned. `research-searxng.Dockerfile` line 3 uses the tag `latest` with a digest, and `research-static-fetcher.Dockerfile` uses floating `python:3.14-slim` while others use 3.14.7.

**Recommendation.** Digest-pin all bases, centralise versions (one env/versions file consumed via `--env-file` and build args), add a small bump script, replace the `latest` label with the real version, and add a deploy test asserting each `FROM`/`image:` has a digest.

### DEPL-3 — Local launcher and E2E runners are bash-only with no documented Windows path
**Priority:** med · **Effort:** M · **Touches:** `deploy/compose/local-http.sh`, `docs/runbooks/local-development.md` (new), `README.md`, `.env.example`, `deploy/compose/run-*-e2e.sh`, `deploy/compose/lib/` (new)

**Problem.** The documented bring-up is `./deploy/compose/local-http.sh up` (`README.md` lines 138-159), a 593-line bash script using bash arrays, `[[ ]]`, `python3`, and optional `socat` for the Ollama relay (`local-http.sh` ~line 151). `absolute_path()` (line 67) only treats `/*` as absolute, so drive-letter paths are misclassified. `.env.example` sets `AURA_STATE_ROOT=/srv/aura-state-encrypted` (line 8), a Linux path. No doc states the supported shell/OS. The E2E runners are very large (`run-observatory-full-stack-e2e.sh` 3978 lines, `run-evaluation-runner-e2e.sh` 1965, `run-evaluation-orchestration-e2e.sh` 1544), too big to modify safely. (It works from Git Bash/WSL, so this is a documentation and robustness gap rather than breakage.)

**Recommendation.** Document the supported dev path (WSL2 or Git Bash) with exact commands, or add a thin PowerShell wrapper; fix `absolute_path` for drive letters; use `python`/`py` detection instead of hard `python3`; split E2E runners into sourced helper libs so each file stays reviewable. Existing `deploy/compose/e2e/test_*.sh` assertions stay unchanged.

### DEPL-4 — Dockerfiles copy whole source trees before dependency install and use no cache mounts
**Priority:** med · **Effort:** M · **Touches:** `deploy/docker/aura-web.Dockerfile`, `deploy/docker/observatory-web.Dockerfile`, `deploy/docker/aura-api.Dockerfile`, `deploy/docker/aura-worker.Dockerfile`, `deploy/docker/aura-scheduler.Dockerfile`, `deploy/docker/aura-evaluation-runner.Dockerfile`, `deploy/docker/aura-observatory.Dockerfile`

**Problem.** In `aura-web.Dockerfile` the `dependencies` stage does `COPY frontend/ ./frontend/` then `pnpm --dir frontend install --frozen-lockfile` (lines 17-20), so any source edit invalidates the install layer (same in `observatory-web.Dockerfile`). `aura-api.Dockerfile` copies `services/aura-core/` before `uv sync --frozen --no-dev` (lines 16-22). No Dockerfile uses `--mount=type=cache`. Rebuilds after any edit reinstall all dependencies.

**Recommendation.** Copy manifests and lockfiles first, install, then copy sources; use `uv sync --frozen --no-install-project` followed by a second sync; add pnpm/uv cache mounts. Keep `frontend-checks` commands equal to the repo scripts.

### DEPL-5 — Duplicated Python Dockerfiles and missing liveness checks for worker, scheduler and runner
**Priority:** med · **Effort:** M · **Touches:** `deploy/docker/aura-api.Dockerfile`, `aura-worker.Dockerfile`, `aura-scheduler.Dockerfile`, `aura-evaluation-runner.Dockerfile`, `aura-observatory.Dockerfile`, `compose.yaml`, `deploy/tests/`

**Problem.** The five Aura Python Dockerfiles repeat the same recipe (`ARG PYTHON_IMAGE`/`UV_IMAGE`, `uv` stage, ENV, non-root user, `chown -R aura:aura /app` e.g. `aura-api.Dockerfile` line 28). `compose.yaml` has no `healthcheck` for `aura-core-worker`, `aura-core-scheduler` or `aura-evaluation-runner`, and their Dockerfiles have none either, so `depends_on: service_healthy` cannot be used for them and `docker ps` health is blank. (Corrected: `observatory-api` does have a compose healthcheck at line 1084; only the Dockerfile lacks one.) `aura-api.Dockerfile` also holds an `e2e-provider` target (line 42) inside the production file.

**Recommendation.** Share one parameterised Python Dockerfile (keep target names), use `COPY --chown` instead of recursive chown, add heartbeat/process liveness probes for worker, scheduler and runner, and move `e2e-provider` to the e2e area. Update topology tests without removing assertions.

### DEPL-8 — Deploy tests named by work-item ID and no single entry point to run cheap deploy checks
**Priority:** med · **Effort:** M · **Touches:** `deploy/tests/`, `deploy/compose/test_topology.py`, `deploy/check.ps1` (new), `deploy/compose/e2e/test_*.sh`

**Problem.** Files such as `deploy/tests/test_aura0079_observatory_topology.py`, `test_aura0094_topology.py`, `test_aura0120_garage_grants.py`, `test_aura0144_research_provider_security.py` are named by historical work-item numbers and docstrings cite AURA-00xx, which will lose meaning once `work-items/` is removed. There is no CI and no single command running `docker compose config -q` per overlay, the deploy pytest directory, and the cheap `deploy/compose/e2e/test_*.sh` unit shell tests.

**Recommendation.** `git mv` tests to subject-based names with no assertion changes; add one blast-radius script covering compose config rendering, deploy pytest and shell unit tests (optional shellcheck/hadolint).

### DEPL-6 — Hard-coded local ports and duplicated Authentik definition in overlays
**Priority:** low · **Effort:** M · **Touches:** `deploy/compose/local-http.yaml`, `deploy/compose/local-identity.yaml`, `deploy/compose/e2e/local-aura.yaml`, `deploy/compose/local-http.sh`

**Problem.** `local-http.yaml` hard-codes origins (`http://aura.localhost:4200`, `http://authentik.localhost:9000`, `http://observatory.localhost:4300`, lines 92-131) and the launcher writes the same literals (`local-http.sh` ~lines 493-501) instead of deriving from `AURA_WEB_PORT` / `AURA_OBSERVATORY_PORT` / `AUTHENTIK_PORT`, so a port override breaks redirect URIs. Authentik service config is also defined in both `local-http.yaml` and `local-identity.yaml`. (Overstated by the finder: `.env.example` line ~247 and the runbook explicitly describe the localhost HTTP helper as a separate explicit local path, so the "contradiction" is a wording gap, not a defect.)

**Recommendation.** Derive origins from the port variables, share the Authentik definition in one base overlay, and add one sentence to `docs/runbooks/authentik-relocation.md` naming local HTTP as the dev path and HTTPS relocation as production-like.

### DEPL-9 — Research provider image references reuse the base-image digest
**Priority:** low · **Effort:** S · **Touches:** `deploy/compose/research-providers.yaml`, `deploy/docker/research-static-fetcher.Dockerfile`, `deploy/docker/research-browser-fetcher.Dockerfile`, `deploy/tests/test_aura0144_research_provider_security.py`

**Problem.** `research-providers.yaml` lines 20, 79, 126 pair `build:` with `image: aura/research-*:1.0.0@sha256:...` whose digest equals the upstream base digest in each Dockerfile `FROM` (e.g. `ec6a14df...` for `python:3.14-slim`), not the digest of the locally built image. The digest therefore gives no integrity assurance for the built image, and whether Compose handles tag@digest on a locally built image consistently was not run-verified here. The browser fetcher pins Playwright v1.56.0 while frontend images use v1.63.0 (`aura-web.Dockerfile` line 4).

**Recommendation.** Verify with `docker compose config` plus a build; if the digest is only a base pin, keep it in the Dockerfile `FROM`, use a plain tag in compose, and adjust the 0144 security test to assert the digest in the Dockerfile. Document the Playwright version split.

### DEPL-10 — Thin runbooks and no overlay/profile matrix
**Priority:** low · **Effort:** S · **Touches:** `docs/runbooks/local-stack.md` (new), `docs/runbooks/e2e-runners.md` (new), `docs/README.md`, `README.md`

**Problem.** `docs/runbooks/` has only `authentik-relocation.md` and `observatory-reliability.md`. Launcher basics are in `README.md` lines 138-159, but there is no matrix of valid `-f` overlay and profile combinations (base, local-http, local-identity, observatory, research-providers, google-calendar, observatory-collector, e2e), no reset/backup guidance, and no description of what each `run-*-e2e.sh` does or needs.

**Recommendation.** Add `local-stack.md` (overlay/profile matrix, ports, secrets, state root, reset, Ollama relay, troubleshooting) and `e2e-runners.md`; link from the READMEs.

## Suggested slices

1. **Compose and image hygiene** — DEPL-1, DEPL-2, DEPL-5, DEPL-9. Owns `compose.yaml`, `deploy/docker/**`, `deploy/compose/research-providers.yaml`, `deploy/compose/local-identity.yaml`. DEPL-4 can join here (same Dockerfiles) to avoid file conflicts. Test updates in `deploy/tests/` for the touched assertions go with this slice.
2. **Local developer experience** — DEPL-3, DEPL-6, DEPL-10. Owns `deploy/compose/local-http.sh`, `deploy/compose/local-http.yaml`, `deploy/compose/e2e/local-aura.yaml`, `deploy/compose/run-*-e2e.sh`, `deploy/compose/lib/`, `docs/runbooks/`, `.env.example`. Depends on slice 1 only for the shared Authentik definition (coordinate on `local-identity.yaml`).
3. **Deploy checks** — DEPL-8. Owns test file renames and the new check script; run after slice 1 to avoid rename conflicts in `deploy/tests/`. Cross-area dependency: the docs/review area for the work-items removal.

## Rejected during verification

- **DEPL-7** — Overstated or false: `.env.example` does list the Google Calendar variables (lines 144-158) and has no dangling block; `deploy/compose/local-http.sh` (`ensure_local_secret`) already generates secrets; several deploy tests and `deploy/compose/test_topology.py` already reference `.env.example`. A full coverage check may still be a nice-to-have but the claim as stated is not supported.
