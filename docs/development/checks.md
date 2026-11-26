# Checks: what to run, and what CI runs

One page for "which command do I run?". The same entry points run locally and in CI, so a green local run and a green PR mean the same thing. Every command below works in PowerShell and in Bash, run from the repository root.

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

Exit code 0 when every check passed or was skipped, 1 when one failed, 2 on a usage error. `--base` is the ref the diff-based checks (protected paths, contract changes) compare against; see [`tooling/architecture/README.md`](../../tooling/architecture/README.md) for its default. Individual validators stay runnable as `uv run python tooling/architecture/validate-<name>.py`; see [`architecture-enforcement.md`](architecture-enforcement.md).

## Protected paths

`contracts/**`, `evaluations/golden-results/**`, `evaluations/**/baselines/**`, `evaluations/**/*baseline*.yaml` and `evaluations/**/*threshold*.yaml` are protected. A branch that touches them fails `validate-protected-paths.py` unless the change is acknowledged in one of two ways:

- a commit trailer in one of the branch's commits: `Protected-Change-Ack: <why this change is intended>`;
- the PR label `protected-change-approved` (set by the owner or a reviewer). CI turns the label into the `AURA_PROTECTED_CHANGE_ACK` environment variable; locally you can set that variable yourself to test the check.

Adding a new contract version (a new versioned directory) is handled by the rules in [`tooling/architecture/README.md`](../../tooling/architecture/README.md). The guard hook separately blocks agent edits to the evaluation baselines and thresholds. Never weaken a threshold, baseline or golden result to make a check pass.

## Database tests

Tests that need PostgreSQL carry a pytest marker and read a DSN from an environment variable (`AURA_TEST_DATABASE_URL`, or a per-test `AURA_*_DATABASE_URL` / `AURA_*_POSTGRES_URL`). The markers and the skip policy live in `services/aura-core/tests/conftest.py` and `services/aura-observatory/tests/conftest.py`; see them for the marker names.

- **Without a database** (the default locally) these tests skip, with the variable name in the skip reason.
- **With `AURA_REQUIRE_DB=1`** a missing DSN is a failure, not a skip. CI sets it.
- Point the variables only at a **disposable** database: migration tests create and drop schemas, and fresh-install tests need an empty database. Never use the local stack's data. `AURA_TEST_DEPENDENCIES_ISOLATED=1` confirms the dependencies are disposable.
- Core tests use SQLAlchemy URLs (`postgresql+psycopg://...`); Observatory tests use plain libpq URLs (`postgresql://...`). CI creates one database per variable with `.github/scripts/provision-test-databases.sh`, which you can reuse against a throwaway PostgreSQL (set `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`; without `GITHUB_ENV` it prints the variables instead of exporting them).

## Pre-commit

`.pre-commit-config.yaml` runs the fast checks (formatting, ruff, the secret scan) before a commit. Install it once per clone with `uv run pre-commit install`. The Claude Code guard hook also runs gitleaks before commits, pushes and PRs (`node scripts/gitleaks.mjs staged|branch`).

## What CI runs

`.github/workflows/ci.yml` ([ADR-0020](../adr/0020-continuous-integration.md)) runs on every PR into `dev`, `main` and `feature/**` and on pushes to `dev` and `main`:

| Job | Command |
|---|---|
| `architecture` | `tooling/architecture/check.py --base origin/<base branch> --json` (full history; label becomes `AURA_PROTECTED_CHANGE_ACK`) |
| `python` | `verify_all.py --group python --fail-on-skip --junit-dir reports` against a PostgreSQL service, `AURA_REQUIRE_DB=1` |
| `frontend` | `pnpm install --frozen-lockfile`, then `verify_all.py --group frontend` |
| `deploy` | `verify_all.py --group deploy` (Compose config only) |
| `node` | `verify_all.py --group node` |
| `secrets` | gitleaks over the PR's commit range |
| `ci-ok` | passes only when every job above succeeded; the one required status |

Not in CI on PRs: `evaluations/` suites, Playwright e2e and Storybook accessibility runs, image builds, the `deploy/compose/e2e` stacks, pyright.

Read a failure with `gh pr checks` and `gh run view --log-failed`, reproduce it with the matching `verify_all.py --group` command, fix, push.
