# ADR-0020: Continuous integration on GitHub Actions with a single `ci-ok` gate

- **Status:** Accepted
- **Date:** 2026-11-26
- **Scope:** Repository governance, quality gates, `.github/` top-level path
- **Decision owner:** Repository owner (overnight redesign run, S-GOV slice S10)

## Context

The repository had no CI. Nothing ran the full Python, frontend, deploy or architecture checks, so the merge boundary that [`architecture-enforcement.md`](../development/architecture-enforcement.md) describes ("branch protection, required checks, and CODEOWNERS provide the final merge boundary when configured") did not exist, and agents had nothing to read through `gh pr checks` (review finding CI-1, with GOVE-3 and DX-D-3). [ADR-0019](0019-claude-code-development-workflow.md) moved the full suites out of local sessions ("CI runs the full suites"), which makes a real pipeline a precondition of that workflow.

Three further facts shaped the design. PostgreSQL-gated tests skip when their DSN variables are missing, so a CI without a database stays green while SQL and migration behaviour is untested (CI-3). The default pytest configuration collects only Core tests, and tree basenames collide, so test trees run as separate processes (CI-2). Compose configuration and image builds were never checked (CI-8).

## Decision

1. **One workflow**, `.github/workflows/ci.yml`, on `pull_request` into `dev`, `main` and `feature/**` (including `labeled`/`unlabeled`), on `push` to `dev` and `main`, and on manual dispatch. `permissions: contents: read` at the top; the secrets job adds `pull-requests: read`. One concurrency group per PR or ref with cancel-in-progress. Every job has a timeout and runs on `ubuntu-latest`.
2. **The workflow holds no check logic.** Jobs call the same entry points developers use ([`checks.md`](../development/checks.md)):
   - `architecture`: `uv run python tooling/architecture/check.py --base <ref> --json`, full history. The base is `origin/<base branch>` on a PR and the pushed-over commit on a push (`HEAD~1` when neither resolves).
   - `python`: `uv run python tooling/ci/verify_all.py --group python --fail-on-skip --junit-dir reports`, JUnit reports uploaded as an artifact.
   - `frontend`: `pnpm install --frozen-lockfile` in `frontend/`, then `verify_all.py --group frontend`. pnpm comes from `packageManager` and Node from `engines.node` in `frontend/package.json`. The Nx `check-generated` targets for the API clients run in this group (cross-area decision 7).
   - `deploy`: `verify_all.py --group deploy` (Compose config validation; no containers are started and no images are built).
   - `node`: `verify_all.py --group node` (hook and script tests under `.claude/hooks/` and `scripts/`).
   - `secrets`: gitleaks over the full commit range of the PR or push.
3. **`ci-ok` gate.** A final job needs every other job, runs `if: always()`, and fails unless every needed job reports `success`; skipped or cancelled counts as failure. It is the only status that branch protection requires, so jobs can be added or renamed without touching protection settings.
4. **Database tests run for real.** The `python` job runs a disposable PostgreSQL service container (`pgvector/pgvector:pg17`, the Core image in `compose.yaml`) with fixture-only credentials and a health check. `.github/scripts/provision-test-databases.sh` discovers every DB-gated variable name in the test trees (`AURA_*_DATABASE_URL`, `AURA_*_POSTGRES_URL`), creates one empty database per variable (fresh-install migration tests need an empty database) and exports the DSNs, plus `AURA_TEST_DEPENDENCIES_ISOLATED=1`. The job sets `AURA_REQUIRE_DB=1`, so the conftest skip policy turns a missing database into a failure, and `--fail-on-skip` fails on any skip outside the allowlist in `tooling/ci/`.
5. **Protected changes.** Changes to `contracts/**` and the protected evaluation paths pass `validate-protected-paths.py` only with a `Protected-Change-Ack: <reason>` commit trailer or the PR label `protected-change-approved`, which the workflow turns into `AURA_PROTECTED_CHANGE_ACK`. Only people with triage rights can label a PR, so the label is an owner or reviewer decision. A push to `dev` or `main` carries the acknowledgement, because it only lands through a PR on which the check already ran.
6. **Third-party actions are pinned** to full commit SHAs with a version comment. `.github/dependabot.yml` opens weekly grouped update PRs into `dev` for GitHub Actions, uv and the frontend npm/pnpm dependencies; those PRs go through the same `ci-ok` gate.
7. **Not in CI** (on PRs): the `evaluations/` suites beyond what the Python tests already exercise, Playwright e2e and Storybook accessibility runs, container image builds, the `deploy/compose/e2e` stacks, and pyright (no measured baseline yet, CI-5). Each may come back as a separate, non-required workflow (nightly or manual) and becomes required only by a later decision.
8. **`.github/`** is an authorized top-level path (it was already on the repository-shape allowlist) holding workflows, Dependabot configuration and CI-only helper scripts.

## Consequences

- "Done" for a PR means `ci-ok` is green. Agents read failures with `gh pr checks` and `gh run view --log-failed`; local sessions keep running only the blast radius.
- **Owner action:** enable branch protection (or a ruleset) on `dev` and `main` requiring the `ci-ok` status check. Until then CI informs but does not block. Run the first workflow on a throwaway PR before making it required (CI-10).
- A new DB-gated test is covered without editing the workflow, as long as its variable follows the `AURA_*_DATABASE_URL` / `AURA_*_POSTGRES_URL` naming; anything else surfaces as an unexpected skip and fails the job.
- The workflow depends on the interfaces of `tooling/architecture/check.py` and `tooling/ci/verify_all.py`. Changing their flags, groups or environment variables means changing `ci.yml` and `checks.md` in the same PR.
- Labelling a PR `protected-change-approved` re-runs the whole workflow; that is the price of reading the label in the same run.
- Moving CI off GitHub Actions, adding a required job outside `ci-ok`, or putting the excluded suites on the PR path needs a new ADR.
