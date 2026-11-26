# 06 — Tests and evaluations

Scope: backend, contract, deploy and architecture tests, frontend unit and Playwright tests, and the research evaluation gate. A finder produced the findings and an adversarial verifier re-checked each against the code. Evidence below is the verified evidence. The Codex setup (`.codex/`, `.agents/`, `work-items/`) is being replaced by another session, so work-item coupling is noted only where it breaks a test or evaluation check. CI itself is covered by `docs/review/07-ci.md`; overlaps are cross-referenced.

## What's good

- Deterministic, fail-closed research release gate: `evaluations/research/suites/gate.py` pins fixture provenance by SHA-256 (`_FIXTURE_PROVENANCE`), embeds trusted floors in code (`_TRUSTED_THRESHOLD_FLOORS`) so `release-thresholds.yaml` can only tighten them, and real providers are off (`realProvidersEnabled: false`).
- Wide, layered backend coverage: about 140 files in `services/aura-core/tests` plus a `system/` tree of HTTP-level tests (for example `system/test_auth_cookie_policy.py`), migration tests, and about 80 Observatory test files including adversarial, isolation and privacy suites.
- Contracts and boundaries are tested as first-class: `contracts/tests`, `deploy/tests`, and `tooling/architecture/tests`.
- Browser tests are split by cost: a mock-backed matrix in `frontend/apps/aura-web-e2e/playwright.config.ts` (`fullyParallel: false`, trace off), separate full-stack configs, and Storybook a11y specs.
- Security-sensitive frontend logic has focused unit tests, for example `conversation-panel.security.spec.ts`, `safe-markdown.spec.ts`, `calendar-session-hydration.spec.ts`.
- Backend OIDC validation has negative tests in `services/aura-core/tests/test_oidc.py` (issuer, audience, nonce, temporal claims, authorized party mismatch).

## Findings

### TEST-1 — Bare `uv run pytest` only runs aura-core; other Python test trees are not collected
**Priority:** high · **Effort:** M · **Touches:** `pyproject.toml`, `README.md`, `docs/development/architecture-enforcement.md`, `tooling/architecture/tests/`

**Problem.** `pyproject.toml` `[tool.pytest.ini_options] testpaths` lists only `services/aura-core/tests` and `services/aura-core/tests/system`. Not collected: `services/aura-observatory/tests`, `contracts/tests`, `deploy/tests`, `services/aura-research-static-fetcher/tests`, `services/aura-research-browser-fetcher/tests`, `tooling/architecture/tests`. `README.md` (around line 189) tells contributors to run `uv run pytest`. `docs/development/architecture-enforcement.md` (line ~15) uses `python3 -m unittest discover`, and `python3` is a Store stub on this machine. `[tool.ruff] src` (line 54) also omits the two fetcher services, and so does `[tool.pyright] include` (the fetchers appear only in `executionEnvironments`; corrected at synthesis, see CI-5 in [07-ci.md](07-ci.md)). Note: the aura-core tests do import `evaluations.research.suites.gate`, so that part is covered.

**Recommendation.** Provide one documented entry point for the whole backend surface (extend `testpaths` or a script running `uv run pytest <path>` per area), check for module-name collisions and conftest conflicts first, make the architecture tests runnable via `py -m pytest`, and document per-area commands. Do not remove or loosen any test.

**Reproduce / test.** `uv run pytest --collect-only -q` and confirm no ids from observatory, contracts, deploy or tooling. After the fix, add a meta-test that every `tests` directory with `test_*.py` is covered by the declared entry point.

### TEST-4 — Evaluation gate has no standalone offline command and its evidence checks depend on `work-items/`
**Priority:** high · **Effort:** M · **Touches:** `evaluations/`, `deploy/compose/e2e/governed-research/upstream_checks.py`, `deploy/compose/e2e/governed-research/integration-evidence-v1.json`, `deploy/compose/e2e/governed-research/legacy-conditional-skips-v1.json`, `deploy/tests/test_aura0148_platform.py`

**Problem.** `evaluations/research/suites/gate.py` (1,107 lines) is reached only through `deploy/compose/e2e/governed-research/evaluation_adapter.py` and backend tests; there is no CLI or run recipe and no `evaluations/README.md` (the directory holds only `research/`). `evaluations/research/reports/` holds only a metadata manifest with run-time-generated status. `upstream_checks.py` hard-codes `SENSITIVE_MARKER = "work-items/active/"` (line 22) and reads `work-items/archived/...` (line ~396) and `work-items/integration/AURA-0150.yaml` (lines ~273, ~569). These checks will fail or become meaningless when `work-items/` is removed.

**Recommendation.** Add `py -m evaluations.research.suites.gate --check` (or a `__main__`) that loads fixtures, checks provenance and floors, and exits non-zero on failure, with a pytest. Move evidence references to a durable location (for example `docs/evidence/`), keeping every check and floor strict. Add `evaluations/README.md`. Never lower `minimumScore` or `_TRUSTED_THRESHOLD_FLOORS`. Sequence after the work-items replacement lands.

**Reproduce / test.** Delete or move `work-items/` in a scratch copy and run the governed-research upstream checks; they should fail today and pass after the fix.

### TEST-2 — No single local "check changed" command
**Priority:** med · **Effort:** M · **Touches:** `tooling/check_changed.py`, `README.md`, `frontend/package.json`

**Problem.** No Makefile, justfile, or verify/check-changed script exists. `frontend/package.json` scripts have only `test` (vitest) and `e2e` (playwright), and backend, contracts, deploy, architecture, and the three Playwright families each need different commands. Agents and the maintainer cannot pick a blast-radius subset. (The CI workflow part of this finding is owned by `docs/review/07-ci.md` and is not repeated here.)

**Recommendation.** Add `tooling/check_changed.py` (run with `py`) mapping changed paths to pytest paths and Nx or vitest targets, and document it in `README.md`. It depends on TEST-1 and the canonical Playwright config from TEST-5.

### TEST-3 — Database-dependent tests skip silently with no documented way to run them
**Priority:** med · **Effort:** L · **Touches:** `services/aura-core/tests/conftest.py`, `services/aura-observatory/tests/conftest.py`, `deploy/compose/e2e/`, `docs/development/`

**Problem.** There are 110 `pytest.skip(` calls under `services/` and 15 files referencing `AURA_TEST_DATABASE_URL` (for example `services/aura-core/tests/system/test_aura0091_runner.py`, `test_aura0032_conversation_metadata_api.py`, and Observatory `*_postgres_integration.py`). Other env vars are used too (see `docs/review/07-ci.md`). The variable names are not documented in `README.md` or `docs/` outside review notes. Skip accounting lives in the hand-kept `legacy-conditional-skips-v1.json`, whose evidence points at `work-items/integration/*`.

**Recommendation.** Add a disposable-database test profile (compose or fixture) with one documented command, register a `requires_postgres` marker in place of ad hoc skips, print a skip summary by reason, and generate the skip inventory instead of hand-keeping it. Overlaps with 07-ci DB job; coordinate on who builds the shared profile (this slice owns the markers and docs, 07 owns the CI job).

**Reproduce / test.** `uv run pytest -rs services/aura-core/tests/system` with no env set and count skips; after the fix the DB profile must show zero skips and fail if a marked test is skipped with the URL set.

### TEST-5 — Two Playwright configs; the app-level config lists specs by inclusion and the root config is heavy
**Priority:** med · **Effort:** M · **Touches:** `frontend/apps/aura-web-e2e/playwright.config.ts`, `frontend/playwright.config.ts`, `frontend/package.json`

**Problem.** `frontend/apps/aura-web-e2e/playwright.config.ts` `testMatch` regex names only six specs (`research-tasks-artifacts`, `governed-research-acceptance/accessibility`, `aura0151-landmarks`, `aura0153-governed-product-ux`, `aura0155-sidebar-layout`). The other mock specs (for example `aura-web.spec.ts`, `approvals`, `reminders`, `notifications`, `documents`, `workflows`) run only via root `frontend/playwright.config.ts`, which sets `fullyParallel: true`, 4 workers by default, `trace: 'on-first-retry'`, and also starts a Storybook server. The `pnpm e2e` script uses the root config. It is ambiguous which config is canonical, and new specs are easy to omit from the inclusion list. About 15 mock specs are outside the app config (full-stack and storybook-a11y have their own configs).

**Recommendation.** Make one canonical mock-backed config with per-suite targets, select by exclusion, make the root config a thin wrapper, default workers to 2 (env-overridable), and rename work-item-numbered specs by feature.

### TEST-6 — Fixed-time waits and heavy route mocking in browser tests
**Priority:** med · **Effort:** M · **Touches:** `frontend/apps/aura-web-e2e/src/` (`approvals.spec.ts`, `aura-web.spec.ts`, `notifications.spec.ts`, `reminders.spec.ts`), `frontend/eslint.config.mjs`

**Problem.** 43 `waitForTimeout` calls exist under `frontend/apps` (for example `approvals.spec.ts` ~435, `aura-web.spec.ts` ~1037, `notifications.spec.ts` ~265) and are used as synchronization. Most specs stub the backend with `page.route`, which can drift from `contracts/openapi/aura-v1.yaml`; the real-stack path is the single gated `full-stack.spec.ts`.

**Recommendation.** Replace sleeps with event-based waits or `page.clock`, add a lint rule banning `waitForTimeout`, and add a shared typed mock layer validated against the generated client types. Keep every assertion.

**Reproduce / test.** `--repeat-each=10 --workers=4` on the affected specs before and after; zero flakes required.

### TEST-7 — Frontend unit coverage skips most API clients and stores; no coverage reporting
**Priority:** med · **Effort:** L · **Touches:** `frontend/vitest.workspace.ts`, `frontend/libs/aura/*/*/src/lib/`, `frontend/libs/observatory/src/lib/features/`

**Problem.** Only four `*-api.spec.ts` exist (tasks, conversations, memory, research). Approvals, reminders, notifications, calendar, agents, documents, workflows, briefings and personas API files have no sibling spec (for example `approvals-api.ts`, `reminders-api.ts`), nor do stores such as `approval-store.ts` and `reminder-store.ts`. Some are covered indirectly by workspace specs (`approval-workspace.spec.ts`). No coverage block in `vitest.workspace.ts` or `package.json`, so gaps are invisible. The "about 38 files" count is the finder's and was not recounted.

**Recommendation.** Enable report-only `@vitest/coverage-v8`, then add `HttpTestingController` specs modeled on `research-api.spec.ts`, prioritizing state-mutating clients (approvals first). One slice per library.

### TEST-12 — Frontend session-handling helpers lack unit specs (backend negative paths narrower than claimed)
**Priority:** med · **Effort:** S · **Touches:** `frontend/libs/aura/automation/notifications/src/lib/`, `frontend/libs/aura/automation/reminders/src/lib/`, `frontend/libs/aura/governance/approvals/src/lib/`, `frontend/libs/observatory/src/lib/observatory-session.spec.ts`

**Problem.** `notification-session-hydration.ts`, `reminder-session-hydration.ts`, `approval-session-hydration.ts` and `observatory-session.ts` have no spec; only `calendar-session-hydration.spec.ts` exists. 401 and stale-session behavior is checked only via route-mocked e2e. Correction: the original claim that backend negative paths are missing is overstated, since `services/aura-core/tests/test_oidc.py` already covers issuer, audience, nonce, temporal claims, and authorized-party mismatch. Replay of state and CSRF or origin enforcement on state-changing requests were not confirmed either way and should be checked before adding tests.

**Recommendation.** Add vitest specs for the four helpers modeled on `calendar-session-hydration.spec.ts` covering 401, stale session and retry. Optionally audit state-replay and CSRF coverage next to `test_auth_cookie_policy.py`.

### TEST-9 — Research fetchers have thin service-level tests
**Priority:** med · **Effort:** M · **Touches:** `services/aura-research-static-fetcher/tests/`, `services/aura-research-browser-fetcher/tests/`

**Problem.** The fetchers fetch untrusted URLs (about 1,350 source lines in the static fetcher, about 1,700 in the browser fetcher) but each has one test file (`test_policy_and_fetcher.py`, 10 tests; `test_policy_and_models.py`, 6 tests). Nothing tests `app.py` (auth, limits) or `telemetry.py`, and the browser `fetcher.py` (542 lines) has only policy and model tests. The destination policy matrix is covered elsewhere (`deploy/tests/test_aura0144_research_provider_security.py`), but redirect, rebinding, size and time caps and error mapping were not found at service level. These tests are also outside the default `testpaths` (TEST-1).

**Recommendation.** Add offline tests with a fake transport or resolver for redirects to private or metadata addresses, public-then-private DNS rebinding, size and time caps, disallowed schemes and ports, content types, and `app.py` auth and request-size checks; stub the browser driver for the browser fetcher.

**Reproduce / test.** Fake resolver returns a public address at validation and a private one at connect time; assert refusal. A 302 to `http://169.254.169.254/` must be rejected.

### TEST-8 — Vitest workspace hard-codes decorator transpile list and aliases
**Priority:** low · **Effort:** M · **Touches:** `frontend/vitest.workspace.ts`, `frontend/tsconfig.base.json`

**Problem.** `frontend/vitest.workspace.ts` has a plugin named `briefing-store-legacy-decorators` with a hand-kept list of seven files (briefings, tasks, research, artifacts stores and APIs), and a hand-written `resolve.alias` table. Some aliases point at a single store file instead of the library index, for example `@aura/aura/integrations/calendar` to `calendar-store.ts` and `@aura/aura/interaction/agents` to `agent-store.ts`. New libraries or decorator-based files need manual edits. The exact alias count (finder said nine) was not recounted.

**Recommendation.** Derive aliases from `tsconfig.base.json` paths, and either match decorator files by pattern or migrate those files to `inject()`; add a spec that imports every library public index.

### TEST-10 — Work-item-numbered test names and a 3,886-line `test_conversations.py`
**Priority:** low · **Effort:** L · **Touches:** `services/aura-core/tests/`, `services/aura-observatory/tests/`, `deploy/tests/`, `contracts/tests/`, `frontend/apps/aura-web-e2e/src/`

**Problem.** Many tests are named by ticket (`test_aura0133_execution.py`, `test_aura0094_final_review.py`, `deploy/tests/test_aura0079_runtime_wiring_regressions.py`, `aura0155-sidebar-layout.spec.ts`), which stops meaning anything once work items are removed and prevents mapping source area to tests by name. `services/aura-core/tests/test_conversations.py` is 3,886 lines.

See also: REPO-4 ([02](02-repo-structure.md)), ARCH-7 ([03](03-architecture.md)), DEPL-8 ([08](08-deployment.md)); merged into one rename slice in [README.md](README.md).

**Recommendation.** Pure `git mv` renames by behavior plus splitting `test_conversations.py` by concern, one slice per service, no assertion edits, updating node-id inventories (`legacy-conditional-skips-v1.json`) in the same slice. Sequence after TEST-4 and TEST-3.

### TEST-11 — E2E selectors tied to exact UI copy
**Priority:** low · **Effort:** L · **Touches:** `frontend/apps/aura-web-e2e/src/support/copy.ts`, `frontend/apps/aura-web-e2e/src/aura-web.spec.ts`, `reminders.spec.ts`, `notifications.spec.ts`

**Problem.** Large e2e files select by visible text and accessible names (finder counted about 2,300 locators; not recounted), so planned plain-language copy edits will cause broad churn. `aura0151-landmarks.spec.ts` shows the better role-based pattern.

**Recommendation.** Centralize user-visible strings in a shared module or select by role plus stable test ids, keeping exact-copy assertions only where copy is the requirement (safety, consent, errors). Selector change only; no assertion removed.

## Suggested slices

1. **Backend test entry and DB profile.** Findings TEST-1, TEST-3, TEST-9, TEST-2. Owns: `pyproject.toml` (pytest and ruff sections), `tooling/check_changed.py`, `services/*/tests/conftest.py`, `services/aura-research-*/tests/`, `docs/development/` test docs, `tooling/architecture/tests/` runner. Depends on 07-ci for the CI DB job and on 01/02 for `README.md` ownership.
2. **Evaluation gate and evidence decoupling.** Finding TEST-4 (then TEST-10 renames for backend after it). Owns: `evaluations/`, `deploy/compose/e2e/governed-research/*`, `deploy/tests/test_aura0148_platform.py`. Depends on the work-items replacement session.
3. **Frontend test hygiene.** Findings TEST-5, TEST-6, TEST-7, TEST-8, TEST-11, TEST-12. Owns: `frontend/playwright.config.ts`, `frontend/apps/aura-web-e2e/`, `frontend/apps/observatory-web-e2e/`, `frontend/vitest.workspace.ts`, `frontend/libs/**/*.spec.ts`, `frontend/eslint.config.mjs`. Can be split by library/app internally.

## Rejected during verification

None fully rejected. Corrections made: TEST-2 narrowed (CI workflow part belongs to area 07), TEST-3 and TEST-2 downgraded from high to med, TEST-12 narrowed (backend OIDC negative cases already exist in `services/aura-core/tests/test_oidc.py`) and effort reduced, TEST-5 spec count corrected, TEST-8 and TEST-10 downgraded to low.
