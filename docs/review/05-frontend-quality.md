# 05 — Frontend code quality

Scope: `frontend/` (Nx/pnpm Angular workspace: aura-web, observatory-web, storybook, e2e apps and the aura/observatory/platform/shared libs). Findings were produced by a finder and then checked by an adversarial verifier against the code (greps, line counts, file reads). Nothing was executed. The Codex agent setup is being replaced elsewhere and is out of scope.

## What's good

- Enforced Nx boundaries: `frontend/eslint.config.mjs` sets `@nx/enforce-module-boundaries` with scope constraints (`scope:aura`, `scope:observatory`, `scope:shared`, `scope:storybook`), `banTransitiveDependencies`, and `no-explicit-any` as error. Aura/Observatory isolation is enforced in the frontend.
- Generated, typed API clients per backend (`libs/platform/aura-api-client`, `libs/platform/observatory-api-client`) behind a small facade (`AuraApiClient`).
- Signal-based stores per feature slice with colocated specs (`notification-store.ts`, `approval-store.ts`, `observatory-store.ts`).
- Accessibility attention: skip link and reduced-motion handling in `apps/aura-web/src/styles.css`, focus helpers in the conversations lib, and `apps/aura-web-e2e/src/storybook-a11y.spec.ts` with about 26 stories in `apps/storybook/src`.
- Security-minded pieces: `safe-markdown.ts` with security specs, CSRF plus idempotency keys on mutations, status-mapped user-facing errors in `documents-api.ts` (`publicError`).

## Findings

### FRON-2 — HTTP transport, CSRF and API-error classes are re-implemented per Aura feature lib
**Priority:** high · **Effort:** L · **Touches:** `frontend/libs/platform/aura-api-client/src/**`, `frontend/libs/aura/*/*/src/lib/*-api.ts`

**Problem:** 17 `*-api.ts` files under `frontend/libs` handle `csrfToken` themselves and 14 define their own `*ApiError extends Error` (`TasksApiError`, `DocumentApiError` in `documents-api.ts`, `MemoryApiError` in `memory-api.ts`, `ResearchApiError` in `research-api.ts`). `TaskTransport` in `tasks-api.ts` carries its own fetch/abort/SSE-reconnect logic. `libs/platform/aura-api-client/src/lib/aura-api-client.ts` is a 26-line facade, so each consumer re-solves auth, retry and error mapping. No `HttpClient` is used anywhere. Result: inconsistent status-to-message text and abort/retry behaviour, and an auth/CSRF change means about 15 edits. (Observatory has its own `FetchObservatoryTransport` with a different CSRF header; keep it out of the first pass.)

**Recommendation:** Slice A builds in `libs/platform/aura-api-client` one fetch transport (credentials, abort linking, problem-details parsing, CSRF session cache, Idempotency-Key), one shared `ApiError(status, publicMessage, code)` and an SSE helper with backoff/Last-Event-ID. Slice B migrates each `*-api.ts` onto it, one owner per lib, keeping store interfaces and existing specs unchanged.

### FRON-3 — `conversation-store.ts` (1912 lines) and `conversation-panel.component.ts` (857 lines) are god files
**Priority:** high · **Effort:** L · **Touches:** `frontend/libs/aura/interaction/conversations/src/lib/**`, `frontend/libs/observatory/src/lib/observatory-store.ts`

**Problem:** `ConversationStore` in `conversation-store.ts` is about twice the size of any other handwritten file and mixes streaming, branching, attachments, research activity and run detail. `conversation-panel.component.ts` is 857 lines. Secondary: `observatory-store.ts` (932) and `features/evaluation/evaluation-workspace.store.ts` (615). Large files raise merge-conflict risk for parallel slices.

**Recommendation:** Split behind the existing public store API into pure modules / sub-stores (stream reduction, branches, attachments, run state) and split the panel into child components. Keep `conversation-store.spec.ts`, `conversation-branching.spec.ts` and panel specs unchanged as the safety net. Run after FRON-1 and the FRON-2 migration of `conversation-api.ts`.

### FRON-1 — Feature API code and inline templates are hand-minified into very long lines; formatter is configured but not enforced
**Priority:** med · **Effort:** M · **Touches:** `frontend/package.json`, `frontend/libs/aura/**/src/lib/*-api.ts`, `frontend/libs/aura/**/src/lib/*.component.ts`, `frontend/libs/observatory/src/lib/**`

**Problem:** `libs/aura/activity/tasks/src/lib/tasks-api.ts` is 28 lines with 7 lines over 300 characters (line 23 is about 2000 chars: `TaskTransport.stream`; line 22 about 1400). `documents-api.ts:118` `publicError()` is one line with multiple branches. `agent-pages.component.ts` has 125 lines with about 25 template lines over 400 chars; `persona-pages.component.ts` is similar. This defeats diffs, blame and review and hides retry/abort bugs. Correction to the finder: Prettier is present (`frontend/.prettierrc.json`, `prettier` devDependency) but there is no `format`/`format:check` script or Nx target and the files are clearly not formatted.

**Recommendation:** Add `format` and `format:check` scripts (and an Nx target), run one format-only commit over the affected libs with no logic change, then move inline templates over about 40 lines into `templateUrl` files. Do this first so later slices produce readable diffs. Verify with existing specs only.

### FRON-4 — Observatory frontend is one mega-lib; boundary rules stop at scope level
**Priority:** med · **Effort:** L · **Touches:** `frontend/eslint.config.mjs`, `frontend/libs/observatory/**`, `frontend/libs/*/**/project.json`, `frontend/tsconfig.base.json`

**Problem:** `libs/observatory/project.json` is a single project (tags `scope:observatory`, `type:feature`) holding 11 feature folders under `src/lib/features/` plus models, a 932-line store and gateway, while Aura is split into 15 libs. `depConstraints` in `eslint.config.mjs` only use `scope:*` tags, so nothing blocks one feature lib importing another beyond the scope rule, and Nx cannot cache or affect per feature.

**Recommendation:** Add `type:` and domain constraints to `depConstraints`, run lint first to list existing violations, then fix them (do not loosen rules). Afterwards split `libs/observatory` into data-access plus per-feature libs, starting with evaluation and traces.

### FRON-5 — Shared UI covers few primitives; feature libs re-declare the same component CSS
**Priority:** med · **Effort:** M · **Touches:** `frontend/libs/shared/ui/src/**`, `frontend/apps/*/src/styles.css`, `frontend/libs/aura/**/src/lib/*.component.css`, `frontend/postcss.config.mjs`

**Problem:** `libs/shared/ui/src/lib` has page-header, state-panel, status-message, loading-state, tabs, drawer, theme-select. `aura-state-panel` is used in only one feature (`libs/observatory/.../overview.component.ts`); Aura pages such as `agent-pages.component.ts` hand-write `<p class="state-panel">`. `.primary-button` appears in 9 feature CSS files. Both apps `@import 'tailwindcss'` (`apps/*/src/styles.css`, `postcss.config.mjs`) while components use semantic custom CSS, so Tailwind's role is unclear.

**Recommendation:** Add a shared stylesheet in `libs/shared/ui` for buttons, fields, notices, badges and cards using existing tokens, migrate feature CSS one lib at a time (check with the storybook a11y spec), and decide explicitly whether to adopt or remove Tailwind.

### FRON-6 — Design tokens defined twice with a manual bridge; raw hex values remain
**Priority:** med · **Effort:** M · **Touches:** `frontend/libs/shared/ui/src/styles/tokens.css`, `frontend/apps/*/src/styles.css`, `frontend/apps/observatory-web/src/styles/observatory-tokens.css`, listed component files

**Problem:** Aura tokens live in `apps/aura-web/src/styles.css`; Observatory defines `--obs-*` in `observatory-tokens.css` and re-maps them in `apps/observatory-web/src/styles.css`. `--on-danger` exists only in the Observatory file (grep count 1 vs 0). Hex literals remain in `tasks-page.component.css`, `daily-action-page.component.css`, `conversation-panel.component.css`, `safe-markdown.component.ts`, `artifacts-page.component.css`, `research-page.component.css`, `evaluation-workspace.component.ts`, `retention.component.ts`, which bypass dark mode.

**Recommendation:** Move the semantic token contract to one shared file imported by both apps, keep brand palettes as per-app overrides, replace hex literals with tokens, then add a grep-style check for hex colours in lib CSS. Verify contrast with the storybook a11y run.

### FRON-7 — Untyped template patterns and repeated per-page loading/error markup
**Priority:** med · **Effort:** M · **Touches:** `frontend/libs/shared/ui/src/lib/state-panel.component.ts`, `frontend/libs/aura/interaction/agents/src/lib/agent-pages.component.ts`, `frontend/libs/aura/interaction/personas/src/lib/persona-pages.component.ts`, `frontend/libs/aura/knowledge/memory/src/lib/memory-pages.component.ts`, `frontend/eslint.config.mjs`

**Problem:** 14 non-spec `$any(` usages in lib code (for example `agent-pages.component.ts:30` `navigateToSection($any($event.target).value)`), `[(ngModel)]` on draft objects, and loading/error/empty markup copied inline (`agent-pages.component.ts:18-19,37` use differing `role`/`aria-live` on `.state-panel`) instead of `aura-state-panel`/`aura-loading-state`.

**Recommendation:** Replace `$any` with typed handlers, enable the angular-eslint template no-any rule (see FRON-8), extend `aura-state-panel` with loading/empty/error variants and retry output and convert agents, personas, memory, documents and tasks pages. Keep store specs unchanged.

### FRON-8 — Lint config has no Angular/template accessibility rules; aura-web-e2e is not an Nx project
**Priority:** med · **Effort:** M · **Touches:** `frontend/eslint.config.mjs`, `frontend/package.json`, `frontend/apps/aura-web-e2e/project.json`, `frontend/nx.json`, `frontend/README.md`

**Problem:** `eslint.config.mjs` extends only `nx.configs['flat/base']` and `flat/typescript` and applies rules to `**/*.ts`; no `angular-eslint` dependency exists, so templates (mostly inline) are never linted for a11y. `apps/aura-web-e2e/` has only playwright configs and no `project.json`, unlike `apps/observatory-web-e2e/project.json`. Root scripts offer `nx run-many -t lint` and a full vitest run but no affected-based command.

**Recommendation:** Add angular-eslint (ts and html, template a11y set, no-any), fix findings per lib instead of disabling rules, add `aura-web-e2e/project.json` with tags and e2e/a11y targets, and add an `nx affected` lint/test script documented in the frontend README.

### FRON-9 — Storybook coverage gaps and Observatory stories use Aura styles
**Priority:** low · **Effort:** M · **Touches:** `frontend/apps/storybook/src/*.stories.ts`, `frontend/apps/storybook/project.json`, `frontend/apps/aura-web-e2e/src/storybook-a11y.spec.ts`

**Problem:** Stories exist for loading-state, status-message and theme-select only among shared UI; page-header, state-panel, tabs, drawer and the shared layout components have none. `apps/storybook/project.json` sets `angularBuilderOptions.styles` to `apps/aura-web/src/styles.css` for all stories, so Observatory stories render with Aura tokens. Correction: tasks are covered in `research-tasks-artifacts.stories.ts`, so "no tasks story" is dropped.

**Recommendation:** Add stories (default, loading, empty, error, dark) for the missing shared components, give Observatory stories their own styles or the shared token contract (FRON-6), and extend the a11y spec to iterate the stories index in light and dark. Do not exclude stories or lower axe rules.

## Suggested slices

1. **Transport and stores (FRON-2, then FRON-3):** owns `frontend/libs/platform/aura-api-client/**`, `frontend/libs/aura/*/*/src/lib/*-api.ts`, `frontend/libs/aura/interaction/conversations/**`, `frontend/libs/observatory/src/lib/observatory-store.ts`. Starts after the FRON-1 format pass. No dependency on other review areas.
2. **Format, lint and boundaries (FRON-1, FRON-8, FRON-4, FRON-7):** owns `frontend/package.json`, `frontend/nx.json`, `frontend/eslint.config.mjs`, `frontend/.prettierrc.json`, `frontend/apps/aura-web-e2e/**`, `frontend/libs/observatory/**` structure, and the agents/personas/memory page components. The format pass lands first, then others rebase. Overlaps with the CI/tooling review area on the check scripts.
3. **Design system (FRON-5, FRON-6, FRON-9):** owns `frontend/libs/shared/**`, `frontend/apps/*/src/styles*`, `frontend/apps/storybook/**`, and `*.component.css` files. Page-component edits from slice 2 should merge first.

## Rejected during verification

- FRON-10 — Duplicated stream/notice/retry store patterns: the `StreamState` vocabulary and `'gap'` handling appear only in `tasks-store.ts` and `research-store.ts`; `tasks-store.ts` is 39 lines, so the claim that notification, approval, workflow, reminder, briefing and calendar stores each reimplement stream/reconnect scaffolding is not supported. Speculative abstraction, rejected.
