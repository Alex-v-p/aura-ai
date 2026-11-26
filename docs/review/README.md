# Aura AI repo review (Phase 0.2)

## Summary

The architecture holds up: Core and Observatory stay isolated, the contracts are versioned, the research eval gate fails closed, and the deploy setup is hardened (digest-pinned stateful images, file secrets, non-root read-only containers). The safety net around that code is weak, though. There is no CI. A bare `uv run pytest` runs only aura-core. Most architecture validators either need a Codex work item or compare against `HEAD`, so they pass trivially on a clean branch. The DB-gated tests skip without saying so.
On the code side there is one clear runtime bug (the approvals SSE stream busy-loops), a few medium security gaps (no edge security headers, SSE streams keep running after logout, a WebSocket hole in the browser fetcher, an untested seccomp profile) and a set of 3-5k-line modules that will make parallel slices collide.
Onboarding is bash-only and leaves three Core secrets unexplained. About 37% of tracked files are historical work-item records.

## How the review was done

- 10 finder agents, one per area: governance, repo structure, architecture, backend quality, frontend quality, tests and evals, CI, deployment, DX and docs, bugs and security.
- Each area then got an adversarial verification pass. It re-opened the cited files, re-counted with grep and wc, and corrected, downgraded or rejected claims. Each area file lists what it rejected.
- Synthesis (this file) merged duplicates, settled contradictions (see "Cross-area decisions"), assigned every kept finding to exactly one slice and checked that file ownership is disjoint.
- Everything was read-only static inspection. No tests, builds, containers or dev servers were run.
- **Area file 05:** `05-frontend-quality.md` was saved after synthesis (recovered from the verifier transcript). Synthesis used the verified summary for FRON-* rows, so the cross-area decisions did not re-read its full text.
- The Codex agent setup (`.codex/`, `.agents/`, `AGENTS.md`, `work-items/` flow) is being replaced by another session. It is not a finding here, apart from where validators, evals or docs depend on it.

## Findings (all kept, priority-sorted)

| Priority | ID | Finding | Area file | Effort | Touches |
|---|---|---|---|---|---|
| high | BUGS-1 | Approvals SSE wake Event never reset; every stream hot-loops `replay()` on PostgreSQL | [10](10-bugs-security.md) | S | `domains/governance/approvals/repository.py`, `tests/test_approval_stream.py` |
| high | TEST-1 | Bare `uv run pytest` only collects aura-core | [06](06-tests-evals.md) | M | `pyproject.toml`, `README.md`, `tooling/architecture/tests/` |
| high | CI-2 | Documented Python commands cover only aura-core; duplicate test basename blocks one combined run | [07](07-ci.md) | M | `pyproject.toml`, `tooling/ci/`, `README.md` |
| high | CI-1 | No CI at all | [07](07-ci.md) | M | `.github/workflows/ci.yml` |
| high | CI-3 | Postgres-gated tests would skip silently in CI | [07](07-ci.md) | M | `.github/`, `services/*/tests/conftest.py`, `pyproject.toml` |
| high | GOVE-3 | Nothing runs the validators (no CI, hook or script); architecture tests not collected | [01](01-governance.md) | M | `tooling/architecture/check.py`, `pyproject.toml`, `.pre-commit-config.yaml` |
| high | GOVE-2 | Contract and baseline protection tied to work items and `git diff HEAD` | [01](01-governance.md) | M | `validate-baseline-protection.py`, `validate-contract-changes.py`, `critical-paths.yaml`, `common.py` |
| high | GOVE-1 | Work-item validators are Codex-flow ceremony; delete them with the work-item system | [01](01-governance.md) | M | `validate-work-item.py`, `validate-changed-paths.py`, `common.py`, `work-items/schema/**` |
| high | TEST-4 | Eval gate has no offline command; evidence checks read `work-items/` paths | [06](06-tests-evals.md) | M | `evaluations/`, `deploy/compose/e2e/governed-research/upstream_checks.py`, `deploy/tests/test_aura0148_platform.py` |
| high | BACK-2 | 85 silent `except Exception` sites; `unhandled_exception_handler` never logs | [04](04-backend-quality.md) | M | `aura_core/platform/`, `domains/`, `bootstrap/*_uow.py`, `entrypoints/api/errors.py` |
| high | BACK-3 | Monolithic modules (`RunCoordinator` file 5,143 lines, others 3-4.5k) | [04](04-backend-quality.md) | L | `runs/service.py`, `platform/telemetry.py`, `conversation_uow.py`, Observatory `query.py`/`evaluation_api.py` |
| high | REPO-1 | `work-items/` is 825 of 2,197 tracked files (37%) | [02](02-repo-structure.md) | M | `work-items/**`, `README.md`, `docs/context-routing.md`, `path-ownership.yaml` |
| high | DX-D-1 | Quick start is bash-only; three Core secrets (DB, OIDC, NATS) not explained or generated | [09](09-dx-docs.md) | M | `README.md`, `docs/development/getting-started.md`, `deploy/compose/local-http.sh` |
| high | DX-D-3 | Blast-radius checks undocumented; no statement that CI is absent | [09](09-dx-docs.md) | M | `docs/development/checks.md`, `frontend/package.json`, `README.md` |
| high | DX-D-2 | No CLAUDE.md; README Contributing/Project status require work items | [09](09-dx-docs.md) | S | `CLAUDE.md`, `AGENTS.md`, `README.md` |
| high | FRON-2 | 17 API files handle CSRF and 14 define their own ApiError; centralize in platform client | [05](05-frontend-quality.md) | L | `frontend/libs/platform/aura-api-client/`, `frontend/libs/aura/*/*/src/lib/*-api.ts` |
| high | FRON-3 | 1,912-line `conversation-store.ts` and 857-line panel | [05](05-frontend-quality.md) | L | `frontend/libs/aura/interaction/conversations/`, `frontend/libs/observatory/src/lib/observatory-store.ts` |
| med | BUGS-2 | Core SSE streams keep delivering after logout or expiry (session checked only at connect) | [10](10-bugs-security.md) | M | `entrypoints/api/routes/{dependencies,approvals,notifications,runs,tasks,workflows}.py` |
| med | BUGS-3 | No CSP, frame protection, nosniff or Referrer-Policy at nginx edge; `/health/ready` open | [10](10-bugs-security.md) | M | `deploy/docker/*.nginx.conf`, `deploy/compose/test_topology.py`, `routes/attachments.py` |
| med | BUGS-4 | Browser fetcher registers only `page.route`, so WebSockets bypass egress validation | [10](10-bugs-security.md) | M | browser-fetcher `fetcher.py`, its `tests/`, `research-fixtures/hostile.html` |
| med | BUGS-7 | Provider seccomp allowlist untested and missing syscalls runtimes need | [10](10-bugs-security.md) | M | `deploy/research/provider-seccomp.json`, `research-providers.yaml`, `test_aura0144_research_provider_security.py`, ADR-0018 |
| med | BACK-1 | Seven copy-pasted route `_error` helpers map ValueError/TypeError to 422 with `str(exc)` | [04](04-backend-quality.md) | M | `entrypoints/api/errors.py`, `entrypoints/api/routes/*.py` |
| med | BACK-4 | Research fetchers are near-copies (identical `telemetry.py`, duplicated `_verify`) | [04](04-backend-quality.md) | M | both `services/aura-research-*/src/`, `docs/adr/` |
| med | BACK-5 | Observatory top-level vs `adapters/` modules duplicate names and roles | [04](04-backend-quality.md) | L | `aura_observatory/{query,evaluation_*}.py`, `adapters/` |
| med | ARCH-3 | Thin-entrypoints rule is prose only; `worker/app.py` 1,582 lines with 580-line `run_forever` | [03](03-architecture.md) | L | `entrypoints/worker/app.py`, `entrypoints/api/state.py`, `bootstrap/` |
| med | ARCH-4 | 3-5k-line modules undermine public APIs (duplicate of BACK-3, merged) | [03](03-architecture.md) | L | `runs/service.py`, `telemetry.py`, `evaluation_api.py`, `knowledge/*/public.py` |
| med | ARCH-5 | Observatory adapter imports `_deterministic_*` privates (12 pyright ignores) | [03](03-architecture.md) | M | `adapters/evaluation_orchestration.py`, `evaluation_orchestration.py`, `query.py` |
| med | ARCH-6 | Telemetry v2 and `contracts/events` not schema-validated against real emitters | [03](03-architecture.md) | M | `contracts/tests/`, `contracts/README.md`, service tests |
| med | ARCH-9 | Validators depend on work items; no work-item-free entrypoint (merged with GOVE-3) | [03](03-architecture.md) | M | `tooling/architecture/` |
| med | ARCH-1 | ADR 0001-0011 planned but absent; stale README wording | [03](03-architecture.md) | M | `docs/adr/`, handover |
| med | GOVE-7 | Python boundary checks miss relative imports and `from aura_core import providers`; fetchers not scanned | [01](01-governance.md) | M | `validate-import-boundaries.py`, `validate-service-isolation.py`, `dependency-rules.yaml` |
| med | GOVE-4 | Per-validator verdict: drop frontend grep validator, fix generated-sync, replace repo-shape allow-list | [01](01-governance.md) | S | `validate-frontend-boundaries.py`, `validate-generated-sync.py`, `validate-repository-shape.py` |
| med | GOVE-5 | `path-ownership.yaml` models Codex roles and nonexistent paths | [01](01-governance.md) | S | `path-ownership.yaml`, `common.py` |
| med | GOVE-6 | `critical-paths.yaml` mixes baseline protection with governance paths | [01](01-governance.md) | S | `critical-paths.yaml`, `common.py` |
| med | GOVE-8 | `modules.yaml` (313 roots, per-file source sets) breaks on every file move | [01](01-governance.md) | L | `modules.yaml`, `validate-module-registry.py`, `tests/test_modules.py` |
| med | REPO-2 | Root pytest/pyright/ruff config omits both fetchers (and observatory tests); no fetcher README | [02](02-repo-structure.md) | M | `pyproject.toml`, fetcher READMEs |
| med | REPO-3 | Tests outside `services/` have no single entry point or testing map | [02](02-repo-structure.md) | M | `pyproject.toml`, `docs/development/`, `deploy/tests/`, `contracts/tests/` |
| med | REPO-5 | 1,687-line `compose.yaml` and overlays with no README mapping `-f` combinations | [02](02-repo-structure.md) | M | `compose.yaml`, `deploy/compose/README.md`, `e2e/research-providers.yaml` |
| med | TEST-2 | No local check-changed command | [06](06-tests-evals.md) | M | `tooling/ci/check_changed.py`, `README.md` |
| med | TEST-3 | 110 `pytest.skip` calls; DB tests skip silently, env vars undocumented | [06](06-tests-evals.md) | L | `services/*/tests/conftest.py`, `docs/development/` |
| med | TEST-5 | Two Playwright configs; app config lists six specs by inclusion | [06](06-tests-evals.md) | M | `frontend/apps/aura-web-e2e/playwright.config.ts`, `frontend/playwright.config.ts` |
| med | TEST-6 | 43 `waitForTimeout` calls and untyped route mocks | [06](06-tests-evals.md) | M | `frontend/apps/aura-web-e2e/src/`, `frontend/eslint.config.mjs` |
| med | TEST-7 | Only four `*-api.spec.ts`; no coverage reporting | [06](06-tests-evals.md) | L | `frontend/vitest.workspace.ts`, `frontend/libs/aura/`, observatory features |
| med | TEST-9 | 16 tests across two SSRF-facing fetchers; `app.py` untested | [06](06-tests-evals.md) | M | `services/aura-research-*/tests/` |
| med | TEST-12 | Frontend session-hydration helpers lack specs | [06](06-tests-evals.md) | S | notifications/reminders/approvals libs, `observatory-session.ts` |
| med | CI-4 | Only some validators fit CI; diff-based ones compare against HEAD; PyYAML only transitive | [07](07-ci.md) | M | `tooling/architecture/common.py`, `pyproject.toml`, docs |
| med | CI-5 | pyright strict never invoked; `include` omits both fetchers | [07](07-ci.md) | M | `pyproject.toml`, `.github/` |
| med | CI-6 | Frontend has no single verify script; e2e too heavy for required CI | [07](07-ci.md) | M | `frontend/package.json`, `.github/workflows/` |
| med | CI-7 | No contract/generated-client drift check that works in CI | [07](07-ci.md) | M | `validate-generated-sync.py`, `.github/` |
| med | CI-8 | `docker compose config` and image builds never checked | [07](07-ci.md) | S | `.github/workflows/` |
| med | CI-10 | Python 3.14 wheel portability to settle before first workflow | [07](07-ci.md) | S | `.github/`, `pyproject.toml` |
| med | CI-11 | No shared local and CI verify entry point | [07](07-ci.md) | M | `tooling/ci/check_changed.py`, `tooling/ci/verify_all.py` |
| med | DEPL-1 | Eight near-identical Garage bootstrap blocks inline in `compose.yaml` | [08](08-deployment.md) | L | `compose.yaml`, `garage-bootstrap.Dockerfile`, garage tests |
| med | DEPL-2 | Base images tag-pinned only and defined in many places; searxng `latest` | [08](08-deployment.md) | M | `deploy/docker/*.Dockerfile`, `compose.yaml`, `local-identity.yaml` |
| med | DEPL-3 | Bash-only launcher; `absolute_path` misreads drive letters; huge E2E runners | [08](08-deployment.md) | M | `local-http.sh`, `run-*-e2e.sh`, `.env.example` |
| med | DEPL-4 | Dockerfiles copy full sources before dependency install; no cache mounts | [08](08-deployment.md) | M | 7 Dockerfiles in `deploy/docker/` |
| med | DEPL-5 | Duplicated Python Dockerfiles; worker/scheduler/runner lack healthchecks | [08](08-deployment.md) | M | Python Dockerfiles, `compose.yaml`, `deploy/tests/` |
| med | DEPL-8 | Deploy tests named by ticket id; no single cheap deploy check | [08](08-deployment.md) | M | `deploy/tests/`, `deploy/compose/e2e/test_*.sh` |
| med | DX-D-5 | Codex-era development docs linked as primary | [09](09-dx-docs.md) | M | `docs/development/*.md`, `docs/context-routing.md`, `docs/README.md` |
| med | DX-D-6 | `frontend/README.md` is an 11-line stub | [09](09-dx-docs.md) | S | `frontend/README.md` |
| med | DX-D-7 | Backend prerequisites and per-service entry points undiscoverable | [09](09-dx-docs.md) | M | `docs/development/getting-started.md`, `services/*/README.md` |
| med | DX-D-9 | No `.gitattributes`, root `.editorconfig`, SECURITY, CONTRIBUTING or LICENSE | [09](09-dx-docs.md) | S | repo-root files |
| med | FRON-1 | Minified long-line API code; Prettier configured but not enforced | [05](05-frontend-quality.md) | M | `frontend/package.json`, `*-api.ts`, components |
| med | FRON-4 | Observatory mega-lib with 11 features; boundary rules are scope-only | [05](05-frontend-quality.md) | L | `frontend/eslint.config.mjs`, `frontend/libs/observatory/`, `tsconfig.base.json` |
| med | FRON-5 | Thin shared UI; `primary-button` CSS in 9 files; Tailwind imported but unused | [05](05-frontend-quality.md) | M | `frontend/libs/shared/ui/`, app `styles.css`, component CSS |
| med | FRON-6 | Duplicate Aura and `--obs-*` tokens; hex literals in 8 files bypass dark mode | [05](05-frontend-quality.md) | M | `tokens.css`, app styles, `observatory-tokens.css` |
| med | FRON-7 | 14 `$any` usages and inline loading/error markup instead of state panel | [05](05-frontend-quality.md) | M | `state-panel.component.ts`, `agent-pages`, `persona-pages` |
| med | FRON-8 | No angular-eslint/template a11y lint; `aura-web-e2e` has no Nx `project.json` | [05](05-frontend-quality.md) | M | `frontend/eslint.config.mjs`, `frontend/package.json`, `aura-web-e2e/project.json` |
| low | BUGS-5 | OIDC login lacks PKCE and browser-bound state (Core and Observatory) | [10](10-bugs-security.md) | M | `platform/oidc.py`, `identity/`, `routes/auth.py`, Observatory `auth.py`/`app.py` |
| low | BUGS-6 | Sliding session refresh can resurrect a revoked session | [10](10-bugs-security.md) | S | `platform/auth.py`, Observatory `auth.py` |
| low | BUGS-8 | `require_memory_session` drifted from `require_session` (no 503 guard) | [10](10-bugs-security.md) | S | `routes/models.py`, `routes/dependencies.py` |
| low | BUGS-10 | Valkey password on command line and in healthcheck argv | [10](10-bugs-security.md) | S | `compose.yaml`, `local-identity.yaml`, `test_topology.py` |
| low | BUGS-9 | `safe_filename` yields `Title.txt-r1` (extension lost) | [10](10-bugs-security.md) | S | `domains/artifacts/generated/public.py`, `test_generated_artifact_api.py` |
| low | BACK-6 | `_now` redefined in 8 core modules; JSON helper copies | [04](04-backend-quality.md) | M | `aura_core/platform/`, `domains/**/repository.py` |
| low | BACK-7 | Logging differs between services; core logs only in scheduler | [04](04-backend-quality.md) | M | service entrypoints, `docs/development/` |
| low | BACK-8 | 85 files with blanket `# ruff: noqa` | [04](04-backend-quality.md) | M | `pyproject.toml`, `services/*/src/` |
| low | BACK-9 | Fetchers read env and key file per request; module-global replay cache | [04](04-backend-quality.md) | S | both fetcher `app.py` |
| low | BACK-10 | Observatory API `app.py` is one 2,442-line file | [04](04-backend-quality.md) | L | `aura_observatory/entrypoints/api/` |
| low | ARCH-8 | No check that domains avoid `bootstrap`/`entrypoints` imports | [03](03-architecture.md) | S | `validate-import-boundaries.py`, `dependency-rules.yaml` |
| low | ARCH-2 | Handover ADR index stops at ADR-0017 | [03](03-architecture.md) | S | handover, `repository-structure.md`, `validate-repository-shape.py` |
| low | ARCH-7 | Ticket-numbered test files (merged rename slice) | [03](03-architecture.md) | M | `contracts/tests/`, `services/*/tests/` |
| low | REPO-4 | Ticket-numbered test file names (merged rename slice) | [02](02-repo-structure.md) | L | `services/aura-core/tests/`, `deploy/tests/` |
| low | REPO-6 | Root `.gitignore` thin (no `.claude/worktrees/`, Python caches, state dirs) | [02](02-repo-structure.md) | S | `.gitignore`, `.dockerignore` |
| low | REPO-7 | Orphaned `aura-core.Dockerfile.dockerignore`; root ignore doesn't exclude `work-items/`, `docs/` | [02](02-repo-structure.md) | S | `deploy/docker/*.dockerignore`, `.dockerignore` |
| low | REPO-9 | `document_parser_service.py` is service code in `deploy/`, outside lint/typecheck | [02](02-repo-structure.md) | M | `deploy/docker/document_parser_service.py`, `deploy/authentik/` |
| low | GOVE-9 | `validate-observability.py` hard-codes components and work-item path | [01](01-governance.md) | M | `validate-observability.py`, its tests |
| low | GOVE-10 | Validator README and docs use removed commands with `python3` | [01](01-governance.md) | S | `tooling/architecture/README.md`, `docs/development/` |
| low | TEST-8 | Vitest workspace hard-codes aliases and decorator file list | [06](06-tests-evals.md) | M | `frontend/vitest.workspace.ts`, `tsconfig.base.json` |
| low | TEST-10 | Ticket-numbered test names; 3,886-line `test_conversations.py` | [06](06-tests-evals.md) | L | all Python test trees, e2e specs |
| low | TEST-11 | E2E selectors tied to exact UI copy | [06](06-tests-evals.md) | L | `aura-web-e2e/src/support/copy.ts`, specs |
| low | DEPL-6 | Hard-coded local origins/ports; Authentik defined in two overlays | [08](08-deployment.md) | M | `local-http.yaml`, `local-identity.yaml`, `local-http.sh` |
| low | DEPL-9 | Research provider `image:` digests are the upstream base digest | [08](08-deployment.md) | S | `research-providers.yaml`, fetcher Dockerfiles, 0144 security test |
| low | DEPL-10 | Thin runbooks; no overlay/profile matrix | [08](08-deployment.md) | S | `docs/runbooks/`, READMEs |
| low | DX-D-4 | Validator docs use `python3` and work-item examples | [09](09-dx-docs.md) | S | `tooling/architecture/README.md`, `architecture-enforcement.md` |
| low | DX-D-8 | Compose prose duplicated in `docs/README.md`; private LAN IP hard-coded | [09](09-dx-docs.md) | S | `docs/README.md`, `docs/runbooks/local-stack.md` |
| low | DX-D-10 | README repo map and docs cite work-items and dangling `AURA-####` ids | [09](09-dx-docs.md) | S | `README.md`, `docs/README.md`, `docs/design/*.md` |
| low | FRON-9 | Storybook gaps; Observatory stories use Aura styles | [05](05-frontend-quality.md) | M | `frontend/apps/storybook/`, `storybook-a11y.spec.ts` |

## Cross-area decisions (duplicates and contradictions)

Small "See also" or correction notes were added to the area files where marked with (edited).

1. **Python test inventory.** TEST-1, CI-2, REPO-2 and REPO-3 report one issue and are merged into S09. REPO-2 and REPO-3 say "add the dirs to `testpaths`". CI-2 shows that one combined run breaks: no `__init__.py`, and `test_aura0104_acceptance_capabilities.py` exists in both `services/aura-observatory/tests/` and `deploy/tests/`. **Decision:** run per tree through `tooling/ci/`, or switch to `--import-mode=importlib` only after proving it collects the same tests. Do not just append to `testpaths`.
2. **pyright include.** TEST-1 said `[tool.pyright]` includes the fetchers. Synthesis checked `pyproject.toml`: `include = ["services/aura-core", "services/aura-observatory"]`, and the fetchers appear only in `executionEnvironments`. CI-5 and REPO-2 are right. (edited 06)
3. **Entrypoint names.** The areas proposed six different names: GOVE-3 `tooling/architecture/check.py`, ARCH-9 `run_all.py`, TEST-2 `tooling/check_changed.py`, CI-11 `tooling/ci/{check_changed,verify_all}.py`, DX-D-3 `tooling/check-changed.ps1`, DEPL-8 `deploy/check.ps1`. **Decision:** `tooling/architecture/check.py` runs the architecture checks only (S08). `tooling/ci/check_changed.py` and `tooling/ci/verify_all.py` (S09) call it plus pytest per tree, the frontend scripts and a deploy path group (compose config, `deploy/tests`, `deploy/compose/e2e/test_*.sh`). No `.ps1` wrappers: `py`/`uv run python` run directly from PowerShell.
4. **One workflow file.** GOVE-3 proposed `.github/workflows/architecture.yml`. **Decision:** a single `.github/workflows/ci.yml` with an architecture job and the `ci-ok` aggregate (CI-1). E2E and image builds go in separate non-required workflows.
5. **path-ownership.yaml.** ARCH-9 says keep it for slice ownership. GOVE-5 says delete it. **Decision:** delete it (GOVE-5). It names Codex roles and nonexistent paths, and only `common.scope_errors` reads it. Slice ownership lives in this README. (edited 03)
6. **Frontend boundaries validator.** CI-4 and ARCH-9 list it among the validators CI should run. GOVE-4 deletes it as a duplicate of `@nx/enforce-module-boundaries`. **Decision:** delete it after confirming every Nx project is tagged. Synthesis found tags in `aura-web`, `observatory-web`, `observatory-web-e2e` and `storybook`. `aura-web-e2e` has no `project.json` (FRON-8), so S13 and S18 must tag it first. DX-D-6 docs should point to Nx lint. (edited 07, 03)
7. **Generated-client drift.** GOVE-4 says reuse the existing Nx `check-generated` targets. CI-7 says regenerate and diff. **Decision:** both describe the same mechanism. CI runs the Nx `check-generated` targets, and `validate-generated-sync.py` shrinks to a base-ref co-change hint or is deleted (S08).
8. **Evidence JSON.** GOVE-10 says leave `integration-evidence-v1.json` untouched. TEST-4 says move evidence off `work-items/`. **Decision:** any evidence that moves is copied byte for byte. Only the readers (`upstream_checks.py`) change, and no recorded command is rewritten or re-run. (edited 01)
9. **PyYAML.** DX-D-4 says it is not a gap (it arrives transitively). CI-4 says add it. **Decision:** add `pyyaml` to the dev group explicitly, because `common.py` imports it directly (S09).
10. **Ticket-named test renames.** REPO-4, ARCH-7, TEST-10 and the rename half of DEPL-8 are one job, and their counts disagree (26, about 105, "many"). Synthesis recount: 139 tracked `test_aura0*` files (31 core, 79 Observatory, 11 contracts, 18 deploy) plus 5 `aura0*` e2e specs. **Decision:** one late slice (S25), pure `git mv`. The e2e spec renames go to S18. (edited 02, 03, 06)
11. **Giant modules.** BACK-3 (high) and ARCH-4 (med) are the same issue. **Decision:** merged at high into S04 (Core) and S06 (Observatory). BACK-10, BACK-5 and ARCH-5 join S06.
12. **Doc locations.** Getting started: DX-D-1 `docs/development/getting-started.md` wins over DEPL-3's `docs/runbooks/local-development.md`. Compose and stack docs: one `docs/runbooks/local-stack.md` (DEPL-10, DX-D-8) plus `docs/runbooks/e2e-runners.md`. REPO-5's `deploy/compose/README.md` becomes a short pointer. Check table: DX-D-3 `docs/development/checks.md` wins over REPO-3's `testing-map.md`.
13. **CLAUDE.md.** DX-D-2 wants it, and CI-11 says another session owns it. **Decision:** the Codex-replacement session (S00) owns `CLAUDE.md` and `AGENTS.md`. DX-D-2 content (checks, invariants, branch rules) is handed to it. S24 writes it only if S00 does not.
14. **DB-gated tests.** CI-3 and TEST-3 overlap. **Decision:** S09 owns the markers, conftest skip policy and the disposable-DB profile. S10 owns the CI Postgres service and the fail-on-skip step. S23 owns the docs.
15. **Eval gate coverage.** CI-9 was rejected because the gate already runs in default pytest. TEST-4 says there is no standalone command. These do not conflict: the gate is tested, but there is no offline CLI.

## Proposed slices

Every path has exactly one owner at a time. A slice may land as several sequential PRs, one goal each. "Handoff" means the second slice starts only after the first merges. Paths not listed stay unowned and must not be edited without asking.

| Slice | Findings | Owned paths | Depends on |
|---|---|---|---|
| **S00 Codex replacement** (external session, not a review slice) | DX-D-2 (content handed over) | `.codex/**`, `.agents/**`, `**/AGENTS.md`, `CLAUDE.md` | none |
| **S01 Approvals SSE fix** | BUGS-1 | `services/aura-core/src/aura_core/domains/governance/approvals/repository.py`, `services/aura-core/tests/test_approval_stream.py` | none (land first) |
| **S02 Core API errors and stream sessions** | BACK-1, BACK-2 (errors.py part), BUGS-2, BUGS-8, BUGS-3 (`attachments.py` nosniff) | `services/aura-core/src/aura_core/entrypoints/api/**` except `routes/auth.py` (S05) and `state.py` (S04); new route/SSE test files | S01 |
| **S03 Core logging and silent catches** | BACK-2 (sweep), BACK-6, BACK-7 (core), BUGS-9 | new `aura_core/platform/{logging,clock}.py`; catch sites in `aura_core/domains/**`, `bootstrap/**`, `platform/**` excluding files owned by S01/S02/S05; `domains/artifacts/generated/**`; `test_generated_artifact_api.py` | S01 (handoff of approvals `repository.py` for `_now`) |
| **S04 Core structural splits** | BACK-3 (core), ARCH-4, ARCH-3 | `domains/execution/runs/service.py` (to package), `platform/telemetry.py`, `bootstrap/conversation_uow.py`, `domains/knowledge/{documents,research}/public.py`, `entrypoints/worker/app.py`, `entrypoints/api/state.py`, new `bootstrap/worker_runtime.py` | S03 (handoff on the same files), S07 (modules.yaml regenerate mode) |
| **S05 Auth hardening** | BUGS-5, BUGS-6 | `aura_core/platform/{auth,oidc}.py`, `domains/governance/identity/**`, `entrypoints/api/routes/auth.py`, `aura_observatory/auth.py`, `aura_observatory/entrypoints/api/app.py` (login and callback only, until merged) | none |
| **S06 Observatory structure** | BACK-3 (Observatory), BACK-5, BACK-10, ARCH-5, BACK-7 (Observatory) | `services/aura-observatory/src/**` except `auth.py` | S05 (handoff of `entrypoints/api/app.py`); S07 for the new dependency rule |
| **S07 Python boundary validators** | GOVE-7, GOVE-8, ARCH-8, size ratchet and thin-entrypoint check (ARCH-3/ARCH-4/BACK-3) | `tooling/architecture/{validate-import-boundaries,validate-service-isolation,validate-module-registry}.py`, `modules.yaml`, `dependency-rules.yaml`, `tests/test_modules.py`, new `tooling/architecture/imports.py` (resolver lives here, not in `common.py`) | none |
| **S08 Governance tooling** | GOVE-1 (code), GOVE-2, GOVE-3 (`check.py`), GOVE-4, GOVE-5, GOVE-6, GOVE-9, GOVE-10, ARCH-9, ARCH-2 (index check), CI-4 (a-c), CI-7 (validator), DX-D-4 (tooling README) | `tooling/architecture/**` except S07's files | S00 (agree on removal of work-item flow) |
| **S09 Python inventory and check commands** | TEST-1, CI-2, REPO-2 (config), REPO-3 (config), CI-5, CI-11, TEST-2, TEST-3 (markers, DB profile), CI-3 (skip policy), CI-4 (PyYAML), GOVE-3 (pyproject, hook), DEPL-8 (deploy check group), BACK-8 (ruff config only), REPO-9 (lint scope) | `pyproject.toml`, `uv.lock`, `tooling/ci/**`, `.pre-commit-config.yaml`, `services/aura-core/tests/conftest.py`, `services/aura-observatory/tests/conftest.py` | S08 (`check.py` interface) |
| **S10 CI workflows** | CI-1, CI-3 (job), CI-6 (workflow), CI-7 (step), CI-8, CI-10, GOVE-3 (workflow) | `.github/**` | S08, S09, S13 (`verify` script); branch protection is an owner action |
| **S11 Contracts and ADRs** | ARCH-6, ARCH-1, ARCH-2 (docs) | `contracts/**`, `docs/adr/**` except `0018-*.md` (S19) and the new fetcher ADR (S12), `docs/architecture/**`; new emitter-to-schema test files | none |
| **S12 Research fetchers** | BUGS-4, TEST-9, BACK-9, BACK-4, REPO-2/DX-D-7 (fetcher READMEs) | `services/aura-research-static-fetcher/**`, `services/aura-research-browser-fetcher/**`, `deploy/compose/e2e/research-fixtures/**`, new `docs/adr/0019-*.md` | BUGS-4 none; BACK-4 needs owner decision and ADR |
| **S13 Frontend tooling** | FRON-4 (lint constraints), FRON-8 (angular-eslint, affected), FRON-1 (format script), CI-6 (`verify`, observatory build), TEST-6 (lint rule), TEST-7 (coverage config), TEST-8 | `frontend/eslint.config.mjs`, `frontend/package.json`, `frontend/pnpm-lock.yaml`, `frontend/nx.json`, `frontend/tsconfig.base.json`, `frontend/vitest.workspace.ts`, Prettier config | none |
| **S14 Frontend API layer** | FRON-2, FRON-1 (reformat API files), TEST-7 (API specs), TEST-12 (Aura helpers) | `frontend/libs/platform/**`, `frontend/libs/aura/**/src/lib/*-api.ts` and `*-api.spec.ts`, `*-session-hydration.ts` and specs | S13 |
| **S15 Conversations store split** | FRON-3 (Aura part) | `frontend/libs/aura/interaction/conversations/**` except `conversations-api*.ts` (S14) | S14 (shared ApiError) |
| **S16 Frontend UI system** | FRON-5, FRON-6, FRON-7, FRON-9 (stories) | `frontend/libs/shared/**`, `frontend/apps/aura-web/src/**`, `frontend/apps/observatory-web/src/**`, `frontend/apps/storybook/**`, page and component files in `frontend/libs/aura/**` not owned by S14/S15 | S13 |
| **S17 Observatory frontend split** | FRON-4 (split), FRON-3 (`observatory-store.ts`), TEST-12 (`observatory-session`) | `frontend/libs/observatory/**` | S13 (tsconfig paths via S13), S16 (tokens) |
| **S18 E2E suites** | TEST-5, TEST-6 (specs), TEST-11, FRON-8 (`aura-web-e2e/project.json` with tags), FRON-9 (`storybook-a11y.spec.ts`), e2e spec renames | `frontend/apps/aura-web-e2e/**`, `frontend/apps/observatory-web-e2e/**`, `frontend/playwright.config.ts` | S13 |
| **S19 Deploy hardening** | DEPL-1, DEPL-2, DEPL-4, DEPL-5, DEPL-9, BUGS-3 (nginx), BUGS-7, BUGS-10, REPO-7, REPO-9, REPO-6 (`.dockerignore`) | `compose.yaml`, `deploy/docker/**`, `deploy/research/**`, `deploy/authentik/**`, new `deploy/images.env`, `deploy/compose/{research-providers,local-identity,observatory-collector,google-calendar}.yaml`, `deploy/compose/test_topology.py`, `deploy/tests/**` except `test_aura0148_platform.py`, `docs/adr/0018-*.md`, `.dockerignore` | none (sequential PRs inside) |
| **S20 Local dev and runbooks** | DEPL-3, DEPL-6, DEPL-10, REPO-5, DX-D-8 (runbook), DX-D-1 (launcher secrets) | `deploy/compose/local-http.{sh,yaml}`, `deploy/compose/run-*-e2e.sh`, new `deploy/compose/lib/**`, `deploy/compose/README.md`, `deploy/compose/e2e/**` except `governed-research/**` (S21) and `research-fixtures/**` (S12), `docs/runbooks/**`, `.env.example` | S19 (shared Authentik definition in `local-identity.yaml`) |
| **S21 Eval gate decoupling** | TEST-4 | `evaluations/**`, `deploy/compose/e2e/governed-research/**`, `deploy/tests/test_aura0148_platform.py`, new `docs/evidence/**` | none; must land before S22 |
| **S22 Work-items retirement** | REPO-1, GOVE-1 (`work-items/schema`) | `work-items/**` | S00, S08, S21 (may be absorbed by S00) |
| **S23 Docs and onboarding** | DX-D-1, DX-D-3, DX-D-5, DX-D-6, DX-D-7, DX-D-10, DX-D-4 (`architecture-enforcement.md`), DX-D-8 (`docs/README.md`), REPO-3/TEST-3/BACK-7 (docs parts) | `README.md`, `docs/README.md`, `docs/context-routing.md`, `docs/development/**`, `docs/design/**`, `services/aura-core/README.md`, `services/aura-observatory/README.md`, `frontend/README.md` | S09, S20, S00, S22 (for work-items wording) |
| **S24 Repo hygiene files** | DX-D-9, REPO-6 (`.gitignore`), DX-D-2 (fallback only) | `.gitattributes`, `.editorconfig`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` (owner picks the license) | none; no tree-wide `--renormalize` until other slices merge |
| **S25 Test renames** | REPO-4, ARCH-7, TEST-10, DEPL-8 (renames) | `git mv` of `test_aura0*` files in `services/aura-core/tests`, `services/aura-observatory/tests`, `contracts/tests`, `deploy/tests`; split of `test_conversations.py`; node ids in `legacy-conditional-skips-v1.json` | runs last: after S19, S21, S22 and every slice that edits those test files |
| **S26 noqa cleanup** | BACK-8 (code) | file-level `# ruff: noqa` headers in `services/*/src/**`, one directory per PR | S09 (B008 config) and all source slices merged |

### Paths that two slices would both touch, and who owns them

| Path | Wanted by | Owner and rule |
|---|---|---|
| `pyproject.toml` | S09, S26, S12 (fetcher scope), S19 (REPO-9 scope), S10 | **S09**; the others send requested changes |
| `README.md` | S23, S09, S08, S20, S22, S24 | **S23**; other slices hand over text for their section |
| `services/aura-core/tests/` | S01, S02, S03, S05, S11, S25 | Each slice owns only the test files it creates or names; `conftest.py` belongs to **S09**; renames to **S25** last |
| `domains/governance/approvals/repository.py` | S01 (BUGS-1), S03 (`_now`) | **S01**, then handoff to S03 |
| `entrypoints/api/routes/auth.py` | S02, S05 | **S05** |
| `entrypoints/api/state.py` | S02, S04 | **S04** |
| `entrypoints/api/routes/attachments.py` | S02, S19 (BUGS-3) | **S02** adds nosniff |
| `platform/telemetry.py`, `runs/service.py`, `bootstrap/conversation_uow.py`, `knowledge/*/public.py` | S03 (catches), S04 (splits) | **S03** first, then handoff to **S04** |
| `domains/artifacts/generated/public.py` | S03 (BACK-2, BUGS-9), S26 | **S03**; S26 later |
| `aura_observatory/entrypoints/api/app.py` | S05 (OIDC), S06 (router split) | **S05** first, then handoff to **S06** |
| `aura_observatory/auth.py` | S05, S06 | **S05** |
| `tooling/architecture/common.py` | S08, S07 (resolver), S09 | **S08**; S07 puts the resolver in a new `imports.py` |
| `tooling/architecture/validate-repository-shape.py`, `path-ownership.yaml` | S08, S22 (REPO-1), S11 (ARCH-2) | **S08** |
| `tooling/architecture/modules.yaml`, `dependency-rules.yaml` | S07, S04 (file moves), S06 (ARCH-5 rule) | **S07**; S04 starts only after the regenerate mode exists |
| `frontend/eslint.config.mjs`, `frontend/package.json`, `frontend/vitest.workspace.ts`, `frontend/tsconfig.base.json` | S13, S14, S17, S18 | **S13** |
| `frontend/libs/aura/interaction/conversations/src/lib/conversations-api*.ts` | S14, S15 | **S14** |
| `frontend/apps/aura-web-e2e/**` (incl. `storybook-a11y.spec.ts`, `project.json`) | S18, S16 (FRON-9), S13 (FRON-8) | **S18** |
| `compose.yaml` | S19 (DEPL-1/2/5, BUGS-10), S20 (REPO-5) | **S19**; S20 documents only |
| `deploy/compose/local-identity.yaml` | S19 (DEPL-2, BUGS-10), S20 (DEPL-6) | **S19**, then handoff to S20 for the shared Authentik definition |
| `deploy/tests/**` | S19, S21 (`test_aura0148_platform.py`), S25 (renames) | **S19**, except **S21** for that one file; S25 last |
| `deploy/tests/test_aura0144_research_provider_security.py` | S19 (BUGS-7, DEPL-9) | **S19** (one PR covering both) |
| `deploy/compose/e2e/**` | S20, S21, S12 | **S20**, except `governed-research/**` (**S21**) and `research-fixtures/**` (**S12**) |
| `legacy-conditional-skips-v1.json` | S21, S25 | **S21**, then handoff to S25 for node ids |
| `docs/adr/**` | S11, S12 (fetcher ADR), S19 (ADR-0018) | **S11** owns the index and 0001-0011; S12 creates only its new file; S19 edits only `0018-*.md` |
| `docs/runbooks/**` | S20, S23 | **S20** |
| `.dockerignore` / `.gitignore` | S19 / S24 | split as listed |
| `work-items/**` | S22, S08 (schema), S00 | **S22** (or S00 if it absorbs it) |
| `CLAUDE.md`, `AGENTS.md` | S00, S24 | **S00** |

Shared pieces: S03 builds the platform logging helper; S02 uses plain `logging.getLogger(__name__)` until it exists. S14 builds the shared ApiError and transport, and S15 and S17 consume it. S08 defines the `check.py` CLI and JSON output, and S09 calls it.

## Top 10

1. BUGS-1: reset the approvals wake Event in both repositories (S, stops a DB busy loop per open stream).
2. TEST-1/CI-2/REPO-2/REPO-3: make every Python test tree runnable per tree from one command (S09).
3. CI-1/CI-3/CI-8: add one `ci.yml` with Postgres service, fail-on-unexpected-skip and the `ci-ok` gate (S10).
4. CI-11/TEST-2/DX-D-3/GOVE-3: ship `tooling/ci/check_changed.py` and `verify_all.py` plus `tooling/architecture/check.py`, documented in `docs/development/checks.md`.
5. BACK-2/BACK-1: log in `unhandled_exception_handler`, replace silent catches, and stop mapping internal ValueError/TypeError to 422 (S02, S03).
6. GOVE-2/GOVE-6/CI-4: one base-ref protected-paths check for `contracts/**` and eval thresholds/baselines with a human acknowledgement (S08).
7. BUGS-2: re-check the session on each loop of all Core SSE streams (S02).
8. TEST-4: add an offline eval-gate command and move evidence readers off `work-items/` before that directory is removed (S21).
9. BUGS-4: register `context.route_web_socket` and block WebRTC in the browser fetcher (S12).
10. DX-D-1: getting-started page with PowerShell and bash steps covering the three Core secrets the launcher does not create (S23, S20).

## Not verified

- Nothing was executed. No pytest, ruff, pyright, vitest, Playwright, Nx, Docker build, `docker compose config` or dev server was run. Every claim is static reading, grep and wc.
- Runtime behaviour was inferred from code and not reproduced: the BUGS-1 hot loop, BUGS-2 post-logout delivery, BUGS-4 WebSocket egress, BUGS-6 session resurrection race, and BUGS-7 (whether providers start under the seccomp profile).
- Whether `--import-mode=importlib` collects the combined Python trees, the pyright strict baseline error count, and Python 3.14 wheel availability on a Linux runner (CI-2, CI-5, CI-10).
- Compose handling of `tag@digest` on locally built images (DEPL-9), and whether the pnpm 12 lockfile installs on a clean runner (CI-6).
- Frontend findings (FRON-*): synthesis did not re-read `05-frontend-quality.md` (saved afterwards). The FRON-* rows match its verified summary, but the counts were only checked by the area verifier.
- Counts the verifiers left unrecounted: TEST-7 "about 38 files", TEST-8 alias count, TEST-11 "about 2,300 locators", the BACK-3 repository file sizes, BACK-5 cross-service constant duplication, and the BUGS-8 wrapper drift beyond `require_memory_session`.
- Whether `contracts/` or the frontend depend on the old `Title.txt-r1` filename (BUGS-9), and the real generated-client regeneration command (CI-7, DX-D-6).
- No dependency vulnerability or secret scan was run, and no licence audit of dependencies was done.
