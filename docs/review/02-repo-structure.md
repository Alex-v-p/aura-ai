# 02 — Repo structure

Scope: top-level layout, workspace/tooling configuration, ignore files, test placement and deploy assets. Findings were produced by a finder and then adversarially re-checked against the tree (file listings, `git ls-files` counts, `pyproject.toml`, ignore files, `compose.yaml`, `deploy/`). Counts below are the verified ones. The Codex setup (`.codex/`, `.agents/`, `AGENTS.md`, `work-items/` workflow) is being replaced by another session and is not a finding here beyond REPO-1.

## What's good

- Clear, stable top-level split: `services/`, `frontend/`, `contracts/`, `deploy/`, `evaluations/`, `tooling/architecture/`, `docs/`; `README.md` has a directory table.
- Secrets hygiene: `.gitignore` blocks `.env`, `.env.*` (keeps `!.env.example`), `.secrets/`, `.local-state/`; root `.dockerignore` excludes `.env*`, `.secrets`, `.git`, `node_modules`, `.nx`, `dist`, `coverage`, state dirs.
- One Python workspace root (`pyproject.toml` with `[tool.uv] package = false`, single `uv.lock`) and one pnpm/Nx workspace in `frontend/`.
- Architecture is machine-checked: `tooling/architecture/validate-*.py` with `modules.yaml`, `dependency-rules.yaml`, `path-ownership.yaml`.

## Findings

### REPO-1 — work-items/ is 825 tracked historical records
**Priority:** high · **Effort:** M · **Touches:** `work-items/**`, `README.md`, `docs/context-routing.md`, `tooling/architecture/path-ownership.yaml`, `tooling/architecture/validate-repository-shape.py`, `tooling/architecture/common.py`

**Problem.** `git ls-files` shows 825 of 2,197 tracked files (about 37%, roughly 4.7 MB of content) under `work-items/`: `reviews/` 332, `handoffs/` 245, `archived/` 157, `integration/` 81, `schema/` 4, `templates/` 4. `work-items/active/` holds only `.gitkeep`. These dominate grep and file listings. `README.md` (directory table, "work-items" row) presents the directory as first-class, and `tooling/architecture/validate-repository-shape.py` and `path-ownership.yaml` reference it.

**Recommendation.** Tag the current commit (for example `codex-era-final`) and remove `reviews/`, `handoffs/`, `archived/`, `integration/` from the tree, or move them to `docs/history/work-items/`. Update the README table, `docs/context-routing.md`, the ownership yaml and validators so they stop requiring removed paths. Coordinate with the Codex-replacement session. Do not touch tests or baselines. The README/docs entrypoint wording that still describes the Codex-era flow is fixed in the same slice.

### REPO-2 — Root tooling config covers only two of four Python services
**Priority:** med · **Effort:** M · **Touches:** `pyproject.toml`, `services/aura-research-*/README.md`, `README.md`

**Problem.**
- `[tool.pytest.ini_options].testpaths` lists only `services/aura-core/tests` and the redundant nested `services/aura-core/tests/system`; the one test file in each fetcher (`services/aura-research-static-fetcher/tests/test_policy_and_fetcher.py`, `services/aura-research-browser-fetcher/tests/test_policy_and_models.py`) is never collected by a bare `pytest`. `services/aura-observatory/tests` is also absent.
- `[tool.pyright].include` and `[tool.ruff].src` list only core and observatory, although `executionEnvironments` lists all four. Ruff `src` also lists `services/aura-core/tests/system` oddly.
- Neither fetcher has a README or `pyproject.toml`; `[project.scripts]` registers only `aura-core` and `aura-observatory`. Fetcher dependencies live in `deploy/research/provider-requirements.in` and `browser-provider-requirements.in`, not the workspace; `aura-observatory` and `aura-core` have `migrations/` and `resources/` while only core has `alembic.ini` (inconsistency, document or align).

**Recommendation.** Add the fetcher and observatory test dirs to `testpaths`, fetcher src roots to pyright `include` and ruff `src`, drop the duplicate `tests/system` entry, add a short README per fetcher with run/test commands, and record explicitly (docs/development) whether the single-root dependency model stays or becomes a real uv workspace (the browser fetcher's Playwright stack should not inflate the core lockfile). Verify with `py -m pytest --collect-only` only.

### REPO-3 — Tests outside services/ have no single entry point
**Priority:** med · **Effort:** M · **Touches:** `pyproject.toml`, `docs/development/`, `tooling/`, `deploy/tests/`, `contracts/tests/`

**Problem.** Python tests live in `services/*/tests`, `contracts/tests` (14 files), `tooling/architecture/tests`, `deploy/tests` (19 files), `deploy/compose/test_topology.py`, and `deploy/compose/e2e/` (`test_fake_provider.py` plus many `test_*.sh`). None except aura-core are in `testpaths`, so there is no uniform path-to-test mapping for blast-radius checks.

**Recommendation.** Add `docs/development/testing-map.md` (path prefix to exact pytest/ruff/Nx command, including the shell tests) and add the directories to `testpaths` with markers so cheap ones can be selected. Overlaps with REPO-2 (same `pyproject.toml` edit); do both in one slice.

### REPO-5 — Compose layout is undocumented
**Priority:** med · **Effort:** M · **Touches:** `compose.yaml`, `deploy/compose/README.md`, `deploy/compose/e2e/research-providers.yaml`, `deploy/tests/`, `docs/runbooks/`

**Problem.** `compose.yaml` is 1,687 lines. `deploy/compose/` holds `local-http.yaml`, `local-identity.yaml`, `observatory-collector.yaml`, `google-calendar.yaml`, `research-providers.yaml` and `e2e/` (20 entries, including a second `research-providers.yaml`, `provider.yaml`, `local-aura.yaml`, `external-aura.yaml`), plus `run-*.sh` runners. There is no README in `deploy/compose/`; the research fetchers do not appear in root `compose.yaml` (no "research" match). Which `-f` combination yields which stack must be reverse-engineered from the runners and topology tests.

**Recommendation.** Add `deploy/compose/README.md` (overlay, purpose, PowerShell command). Rename `e2e/research-providers.yaml` to a distinct role name. Consider `include:` splits of the root file by service group; only if done together with the topology tests in `deploy/tests` and `deploy/compose/test_topology.py`. Do not weaken them.

### REPO-6 — Root .gitignore is thin
**Priority:** low · **Effort:** S · **Touches:** `.gitignore`, `.dockerignore`

**Problem.** `.gitignore` has about 14 lines. Missing: `.claude/worktrees/` and `.claude/settings.local.json` (worktrees are created inside the repo directory), `.coverage`, `htmlcov/`, `*.egg-info/`, `.mypy_cache/`, `build/`, OS/editor files, and `**/state/`, `**/.state/` (which `.dockerignore` already excludes). Frontend artifacts are covered by `frontend/.gitignore`.

**Recommendation.** Extend the list as above, add `.claude/` to `.dockerignore`, and check `git status` that nothing tracked becomes ignored.

### REPO-7 — Per-Dockerfile ignore files are partial and one is orphaned
**Priority:** low · **Effort:** S · **Touches:** `deploy/docker/*.dockerignore`, `.dockerignore`, `deploy/tests/`

**Problem.** `deploy/docker` has 11 Dockerfiles but `.Dockerfile.dockerignore` files only for `aura-web`, `observatory-web` and `aura-core`; there is no `aura-core.Dockerfile` (Dockerfiles are `aura-api`, `aura-worker`, `aura-scheduler`, `aura-evaluation-runner`, `aura-observatory`, ...), so `aura-core.Dockerfile.dockerignore` matches no build under BuildKit naming. The Python images use root context (`compose.yaml`: `context: .`) and the root `.dockerignore`, which does not exclude `work-items/`, `docs/`, `.claude/` etc. (they are not copied by `aura-api.Dockerfile`, so this affects context size and cache invalidation, not image contents).

**Recommendation.** Rename or duplicate the orphan ignore for the real Dockerfile names; add `work-items/`, `docs/`, `.claude/` to the root `.dockerignore` after checking that no Dockerfile or topology test needs them. Extend, never loosen, anything `deploy/tests` asserts.

### REPO-9 — Application code and ops scripts live in deploy/
**Priority:** low · **Effort:** M · **Touches:** `deploy/docker/document_parser_service.py`, `deploy/docker/*.Dockerfile`, `deploy/tests/test_document_parser_boundary.py`, `deploy/authentik/bootstrap-local-owner.py`, `pyproject.toml`

**Problem.** `deploy/docker/document_parser_service.py` is a Python HTTP service that imports `aura_core.domains.knowledge.documents.parser`; it sits among Dockerfiles, is not in the ruff/pyright scope, and is tested only from `deploy/tests`. `deploy/authentik/bootstrap-local-owner.py` is a similar loose script.

**Recommendation.** Decide (ADR check: no new deployables without an ADR) whether it belongs under `services/aura-core/src` entrypoints or stays a documented deploy-only helper; otherwise add its directory to ruff/pyright scope. Update Dockerfile `COPY` lines and the test together.

### REPO-4 — Work-item-id test file names
**Priority:** low · **Effort:** L · **Touches:** `services/aura-core/tests/**`, `deploy/tests/**`, `tooling/architecture/path-ownership.yaml`

**Problem.** 26 of 143 entries in `services/aura-core/tests` (for example `test_aura0130_calendar_domain.py`, `test_aura0091_core.py`) and 18 of 19 in `deploy/tests` (for example `test_aura0094_topology.py`) are named after work-item ids; once REPO-1 removes `work-items/` the ids are unresolvable. (The finder's "134 of 140" was wrong; most aura-core tests are already topic-named.)

**Recommendation.** Pure `git mv` renames to topic names, no content or assertion changes, fix any path references in yaml and docs, run only the moved files. Do after REPO-1, one PR per service. See also: ARCH-7, TEST-10, DEPL-8 (one rename slice in [README.md](README.md); synthesis recount: 139 tracked `test_aura0*` files, 31 core, 79 observatory, 11 contracts, 18 deploy).

## Suggested slices

1. **Slice A — Work-items retirement and entrypoint docs.** REPO-1 (and README/context-routing wording). Owns `work-items/**`, `README.md`, `docs/context-routing.md`, `tooling/architecture/{path-ownership.yaml,validate-repository-shape.py}`. Depends on the Codex-replacement session landing first; REPO-4 follows it.
2. **Slice B — Python tooling and test discovery.** REPO-2, REPO-3, REPO-4 (renames), REPO-9. Owns `pyproject.toml`, `services/aura-research-*/README.md`, `docs/development/testing-map.md`, test renames under `services/*/tests` and `deploy/tests`.
3. **Slice C — Deploy and ignore hygiene.** REPO-5, REPO-6, REPO-7. Owns `compose.yaml`, `deploy/compose/**` (docs/renames), `deploy/docker/*.dockerignore`, `.gitignore`, `.dockerignore`. Depends on area for deploy topology tests staying green.

## Rejected during verification

- REPO-8: duplicate of REPO-2 (ruff `src`, entrypoints, alembic.ini); the hyphen/underscore naming and the "classified as third-party" claims are unverified and trivial.
- REPO-10: overstated and overlapping; `docs/review` holds only this review's `decision-log.md`, and the entrypoint/CLAUDE.md work belongs to the Codex-replacement session. The README work-items row is folded into REPO-1.
