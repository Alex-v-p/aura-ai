# Checks: what to run, and what CI runs

One page for "which command do I run?". The same entry points run locally and in CI, so a green local run and a green PR mean the same thing. Every command below works in PowerShell and in Bash, run from the repository root.

> **First time?** Set up the tools, the backend, the frontend and the local stack with [Getting started](getting-started.md). Running the stack: [local stack runbook](../runbooks/local-stack.md); the e2e harnesses: [e2e runners](../runbooks/e2e-runners.md).

> **uv on Windows.** If `uv` is not found, add the folder that holds `uv.exe` (the Python user `Scripts` folder, or wherever the installer put it) to `PATH`, or call it as `py -m uv ...`.

## While working: the blast radius

```powershell
node scripts/check-changed.mjs
```

This is a thin wrapper around the single entry point:

```powershell
uv run python tooling/ci/check_changed.py            # same as the wrapper
uv run python tooling/ci/check_changed.py --dry-run  # print what would run, run nothing
uv run python tooling/ci/check_changed.py --base origin/dev
```

It diffs your branch against the base (default `origin/dev`) and runs only what the change touches:

| You changed | It runs |
|---|---|
| Python in a service, `contracts/`, `deploy/` or `tooling/` | ruff on the changed files, pytest for each affected test tree (one process per tree) |
| `tooling/architecture/`, `contracts/`, `evaluations/`, module manifests | `tooling/architecture/check.py` |
| A frontend project | vitest and `nx lint` for the changed projects |
| `.claude/hooks/` or `scripts/` | the hook and script tests |
| `deploy/**` or `compose.yaml` | the deploy group (Compose config, no containers) |

Never run the full suites or `evaluations/` locally while working: CI runs them on the PR. Frontend commands run in `frontend/` with `NX_DAEMON=false` and `--parallel=2`.

## Full verify, one group at a time

What CI runs, if you need to reproduce a CI job:

```powershell
uv run python tooling/ci/verify_all.py --group python
uv run python tooling/ci/verify_all.py --group frontend
uv run python tooling/ci/verify_all.py --group deploy
uv run python tooling/ci/verify_all.py --group node
uv run python tooling/ci/verify_all.py --group architecture
```

`--fail-on-skip` fails on any skipped test that is not in the allowlist under `tooling/ci/`; `--junit-dir <dir>` writes JUnit XML. The frontend group expects `pnpm install --frozen-lockfile` to have run in `frontend/`.

## Architecture validators

```powershell
uv run python tooling/architecture/check.py                  # every validator
uv run python tooling/architecture/check.py --list           # what it would run
uv run python tooling/architecture/check.py --only <a,b>     # a subset
uv run python tooling/architecture/check.py --base origin/dev --json
```

Exit code 0 when every check passed or was skipped, 1 when one failed, 2 on a usage error. `--base` is the ref the diff-based checks (protected paths, generated-client sync) compare against. Without it they use `CHECK_BASE`, then `origin/dev`, then `HEAD~1`: when your branch was cut from a feature branch, pass `--base <feature branch>` or set `CHECK_BASE` so the diff covers only your work. `--strict-base` (CI) fails instead of falling back. See [`tooling/architecture/README.md`](../../tooling/architecture/README.md) for its default. Individual validators stay runnable as `uv run python tooling/architecture/validate-<name>.py`; see [`architecture-enforcement.md`](architecture-enforcement.md).

### Branches cut from a feature branch

The default base is `origin/dev`. A slice branch cut from a feature branch (for example `feature/overnight-redesign`) would then also report everything the feature branch changed. Point the base-ref checks at the branch you were cut from instead, either per command or for the whole shell:

```powershell
uv run python tooling/architecture/check.py --base feature/overnight-redesign
$env:CHECK_BASE = "feature/overnight-redesign"   # PowerShell; Git Bash: export CHECK_BASE=feature/overnight-redesign
uv run python tooling/ci/check_changed.py
```

`CHECK_BASE` is read by `check.py`, every base-ref validator and `tooling/ci/check_changed.py` (and so `node scripts/check-changed.mjs`). An explicit `--base` wins over it. Unset it (`Remove-Item Env:CHECK_BASE`) when you go back to a branch cut from `dev`.

## Protected paths

Protected: the contracts (`contracts/**`), the evaluation golden results, baselines and thresholds, and the rules themselves: `tooling/architecture/**`, `tooling/ci/**`, `.github/**`, `.claude/**`, every `CLAUDE.md` and `docs/adr/**`. A branch that touches them fails `validate-protected-paths.py` unless the change is acknowledged:

- **In CI, only** the PR label `protected-change-approved`, applied after the code-owner review that `.github/CODEOWNERS` requires. CI turns it into `AURA_PROTECTED_CHANGE_ACK`. Commit trailers are ignored in CI.
- **Locally**, also a commit trailer naming the paths it covers: `Protected-Change-Ack: tooling/ci/**, .github/** -- <why this change is intended>`. A trailer covers only the paths its globs match; one without ` -- <reason>` counts for nothing, and catch-all globs (`**`, `*/**`, `**/*`) are ignored: each glob must start with a real directory or end in a real file name. You can also set `AURA_PROTECTED_CHANGE_ACK` to test the check.

No acknowledgement is needed to tighten a ratchet (lower `size-ratchet.yaml` ceilings, drop `dependency-rules.yaml` exceptions or add rules, drop `tooling/ci/allowed-skips.yaml` entries) or to add a new contract version directory (`contracts/<family>/.../vN/`). Loosening any of them needs one.

Adding a new contract version (a new versioned directory) is handled by the rules in [`tooling/architecture/README.md`](../../tooling/architecture/README.md). The guard hook separately blocks agent edits to the evaluation baselines and thresholds. Never weaken a threshold, baseline or golden result to make a check pass.

## Test trees

The trees come from `PYTEST_TREES` in `tooling/ci/ci_inventory.py`. Each runs in its own pytest process: they cannot share one (no `__init__.py` files, duplicate test basenames). A bare `uv run pytest` runs only the Core tree (`testpaths` in `pyproject.toml`).

| Tree | Command | `verify_all.py` group |
|---|---|---|
| Aura Core | `uv run pytest services/aura-core/tests` | `python` |
| Aura Observatory | `uv run pytest services/aura-observatory/tests` | `python` |
| Static fetcher | `uv run pytest services/aura-research-static-fetcher/tests` | `python` |
| Browser fetcher | `uv run pytest services/aura-research-browser-fetcher/tests` | `python` |
| Contracts | `uv run pytest contracts/tests` | `python` |
| Architecture validators | `uv run pytest tooling/architecture/tests` | `python` |
| CI tooling | `uv run pytest tooling/ci/tests` | `python` |
| Deploy | `uv run pytest deploy/tests`, with `services/aura-core/src` on `PYTHONPATH` (it imports `aura_core` and has no conftest) | `deploy` |
| Compose topology and fake provider | `uv run pytest deploy/compose` (`test_topology.py`, `e2e/test_fake_provider.py`) | `deploy` |
| Demo seed | `uv run pytest deploy/seed` | `deploy` |
| Shell tests | `bash deploy/compose/e2e/test_<name>.sh`, one per file | `deploy` |
| Hook and script tests | `node --test .claude/hooks/guard.test.mjs scripts/*.test.mjs` | `node` |

**Tests that start Compose stacks.** Three tests in `deploy/tests/test_aura0148_platform.py` carry the `docker` marker: they start the governed-research stacks and run Playwright, so `verify_all.py` and `check_changed.py` leave them out (ADR-0020) and **no CI job runs them**. Run them by hand when you change `deploy/compose/run-governed-research-e2e.sh` or `deploy/compose/e2e/governed-research/`: `PYTHONPATH=services/aura-core/src uv run pytest deploy/tests -m docker` (Bash; needs Docker, pnpm, the frontend dependencies and Playwright browsers).

Setting `PYTHONPATH` for the deploy tree: `$env:PYTHONPATH = "services/aura-core/src"` (PowerShell) or `PYTHONPATH=services/aura-core/src uv run pytest deploy/tests` (Bash). `verify_all.py --group <g> --dry-run` prints the exact steps of a group; `check_changed.py` picks the tree of each changed file the same way.

## Database tests

Tests that need PostgreSQL read a DSN from an environment variable (`AURA_TEST_DATABASE_URL`, or a per-test `AURA_*_DATABASE_URL` / `AURA_*_POSTGRES_URL`); many also need `AURA_TEST_DEPENDENCIES_ISOLATED=1`. The policy lives in `services/aura-core/tests/conftest.py` and `services/aura-observatory/tests/conftest.py`.

- **Markers** (registered in `pyproject.toml`): `postgres` (added automatically to a test whose body names such a variable; `-m "not postgres"` deselects them), `docker` (needs a Docker daemon or running containers), `integration` (uses an operator-provided disposable dependency).

- **Without a database** (the default locally) these tests skip, with the variable name in the skip reason.
- **With `AURA_REQUIRE_DB=1`** a missing DSN is a failure, not a skip. CI sets it.
- Point the variables only at a **disposable** database: migration tests create and drop schemas, and fresh-install tests need an empty database. Never use the local stack's data. `AURA_TEST_DEPENDENCIES_ISOLATED=1` confirms the dependencies are disposable.
- **One-command disposable profile:** set `AURA_TEST_POSTGRES_ADMIN_URL` to the admin DSN of a throwaway PostgreSQL (the conftest docstrings show a `docker run` for `pgvector/pgvector:pg17` on `127.0.0.1:55432`). The session creates one empty database per unset variable, exports the DSNs and `AURA_TEST_DEPENDENCIES_ISOLATED=1`, and drops them at the end (`AURA_TEST_KEEP_DB=1` keeps them).
- Core tests use SQLAlchemy URLs (`postgresql+psycopg://...`); Observatory tests use plain libpq URLs (`postgresql://...`). CI creates one database per variable with `.github/scripts/provision-test-databases.sh`, which you can reuse against a throwaway PostgreSQL (set `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`; without `GITHUB_ENV` it prints the variables instead of exporting them).

## Pre-commit

`.pre-commit-config.yaml` runs the fast checks (formatting, ruff, the secret scan) before a commit. Install it once per clone with `uv run pre-commit install`. The Claude Code guard hook also runs gitleaks before commits, pushes and PRs (`node scripts/gitleaks.mjs staged|branch`).

## What CI runs

`.github/workflows/ci.yml` ([ADR-0020](../adr/0020-continuous-integration.md)) runs on every PR into `dev`, `main` and `feature/**` and on pushes to `dev` and `main`:

| Job | Command |
|---|---|
| `architecture` | `tooling/architecture/check.py --base origin/<base branch> --strict-base --json` (full history; only the PR label acknowledges protected changes) |
| `python` | `verify_all.py --group python --fail-on-skip --junit-dir <temp dir>` against a PostgreSQL service, `AURA_REQUIRE_DB=1` |
| `frontend` | `pnpm install --frozen-lockfile`, then `verify_all.py --group frontend` |
| `deploy` | `verify_all.py --group deploy` (Compose config only) |
| `node` | `verify_all.py --group node` |
| `secrets` | gitleaks over the PR's commit range |
| `ci-ok` | passes only when every job above succeeded; the one required status |
| `lint`, `typecheck` | advisory ruff and pyright (`verify_all.py --group lint` / `--group typecheck`); never block, outside `ci-ok` |

Not in CI on PRs: `evaluations/` suites, Playwright e2e and Storybook accessibility runs, image builds, the `deploy/compose/e2e` stacks. Workflow files: `check_changed.py` runs `actionlint` when it is installed, else a YAML parse.

Read a failure with `gh pr checks` and `gh run view --log-failed`, reproduce it with the matching `verify_all.py --group` command, fix, push.
