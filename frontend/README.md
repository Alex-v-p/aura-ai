# Aura frontend

The pnpm + Nx workspace for the two browser clients: **Aura Web** (the authenticated, persistent Aura client) and **Observatory Web** (the independent monitoring and evaluation UI). Angular, Tailwind, vitest, Playwright, Storybook.

The UI is being redesigned. This page covers the workspace, not the screens; for how things should look, see [Design](#design).

First-time setup (Node, pnpm, the rest of the repository) is in [`docs/development/getting-started.md`](../docs/development/getting-started.md). The rules every change here follows are in [`frontend/CLAUDE.md`](CLAUDE.md).

## Prerequisites

- Node.js `>=24.0.0` and pnpm `>=12.0.0` (`engines` in `package.json`; `packageManager` pins `pnpm@12.5.0`).
- Run every command from `frontend/`, with the Nx daemon off and at most two parallel tasks:

```powershell
$env:NX_DAEMON = "false"     # PowerShell
```

```bash
export NX_DAEMON=false       # Git Bash, Linux, macOS
```

```powershell
pnpm install
```

## What is in the workspace

### Apps (`apps/`)

| Project | What it is |
|---|---|
| `aura-web` | Aura Web shell: routes, layout, navigation and global providers. Composes the `libs/aura/**` features. PWA assets (`manifest.webmanifest`, `sw.js`). |
| `observatory-web` | Observatory Web shell. Composes `libs/observatory`. |
| `storybook` | Storybook for the shared UI and feature components; stories live in `apps/storybook/src`. Uses the Aura Web styles. |
| `aura-web-e2e` | Playwright specs for Aura Web (mocked browser acceptance, Storybook accessibility, a separate real-stack config). |
| `observatory-web-e2e` | Playwright specs for Observatory Web (mocked acceptance, Storybook accessibility, real-stack config). |

### Libraries (`libs/`), by scope

Nx tags (`scope:*`, `type:*` in each `project.json`) drive the module-boundary lint.

| Scope | Projects | Holds |
|---|---|---|
| `libs/aura/interaction/` (`scope:aura`) | `aura-conversations`, `aura-agents`, `aura-personas` | Conversations and run streaming, versioned agents and tool policy, reusable personas |
| `libs/aura/knowledge/` | `aura-documents`, `aura-memory`, `aura-research`, `aura-artifacts` | Documents, memory, governed research, generated artifacts |
| `libs/aura/automation/` | `aura-reminders`, `aura-briefings`, `aura-notifications`, `aura-workflows` | Reminders, briefings, notifications, workflows |
| `libs/aura/governance/` | `aura-approvals` | Approvals |
| `libs/aura/integrations/` | `aura-integrations-calendar` | Calendar connection and agenda |
| `libs/aura/activity/` | `aura-tasks` | Task Center |
| `libs/aura/daily-action/` | `aura-daily-action` | Today view (gets the calendar agenda through a token the shell provides) |
| `libs/observatory/` (`scope:observatory`) | `observatory` | Every Observatory Web feature |
| `libs/platform/` | `aura-api-client`, `observatory-api-client`, `aura-http` | Generated API clients (transport only) and the Aura HTTP/SSE/CSRF transport |
| `libs/shared/` (`scope:shared`) | `shared-ui`, `shared-layout` | Generic UI components and layouts with no product logic |

Each Aura feature library follows the same shape: an `*-api.ts` adapter over the generated client, `*-models.ts`, an `*-store.ts` and the page components. Import a library by its alias from `tsconfig.base.json` (for example `@aura/aura/interaction/conversations`), never by relative path.

## Product boundaries

Apps compose; features live in libraries. Apps never import each other. Aura Web and its libraries never import Observatory code, the run-evidence contract or the Observatory API client, and contain no Observatory link, route or shared session. Shared UI holds no Aura or Observatory business logic. The full rules: [`frontend/CLAUDE.md`](CLAUDE.md) and the handover's [frontend architecture](../docs/architecture/aura-ai-architecture-handover.md#10-frontend-architecture).

They are enforced by `@nx/enforce-module-boundaries` in `eslint.config.mjs` (runs with `nx lint`) and by `uv run python tooling/architecture/check.py --only frontend-tags` from the repository root (every project carries exactly one `scope:` tag).

## Commands

| Task | Command |
|---|---|
| Serve Aura Web | `pnpm start` (= `nx serve aura-web`), port 4200 |
| Serve Observatory Web | `pnpm nx serve observatory-web --port 4300` (no port is set in `project.json`, so without `--port` it also takes 4200) |
| Unit tests, one file | `pnpm exec vitest run <files>` |
| Unit tests, one project | `pnpm nx test <project>` |
| Lint one project | `pnpm nx lint <project>` |
| Build | `pnpm build` (Aura Web), `pnpm build:production`, `pnpm build:observatory` |
| Storybook | `pnpm storybook` (port 6006), `pnpm build-storybook` |
| Format | `pnpm format`, `pnpm format:check` |
| Blast-radius check | `pnpm check:changed` (= `node ../scripts/check-changed.mjs`) |

`pnpm test`, `pnpm lint` and `pnpm verify` run the whole workspace. Don't run them while working: run the blast-radius check, and let CI run the full frontend group on the PR. In a worktree made with `node scripts/wt.mjs new <name>`, use that worktree's own ports: `node scripts/wt.mjs ports` prints the serve commands.

### Where the API comes from

The dev servers serve the UI only. The apps call relative `/api/...` paths and no dev-server proxy is configured, so a bare `nx serve` has no Core or Observatory behind it. The working app runs in the local stack, where nginx in the `aura-web` and `observatory-web` images serves the build and proxies `/api/` (`deploy/docker/*.nginx.conf`); it publishes `127.0.0.1:4200` and `:4300`, so stop one before starting the other on the same port. The stack is described in [`docs/runbooks/local-stack.md`](../docs/runbooks/local-stack.md).

## Generated API clients

`libs/platform/aura-api-client` and `libs/platform/observatory-api-client` are generated from `contracts/openapi/aura-v1.yaml` and `contracts/openapi/observatory-v1.yaml`. Never edit `src/lib/generated/*` by hand. After a contract change:

```powershell
pnpm nx run aura-api-client:generate
pnpm nx run observatory-api-client:generate
```

Check that the committed clients match their contracts:

```powershell
pnpm nx run-many -t check-generated --parallel=2
pnpm nx run observatory-api-client:validate-contract
```

From the repository root, `uv run python tooling/architecture/check.py --only generated-sync` fails when a contract changed on your branch but its generated client did not. CI's frontend group runs `check-generated` and `validate-contract`.

## End-to-end tests (Playwright)

Specs live in `apps/aura-web-e2e/src` and `apps/observatory-web-e2e/src`. Each app has several configs:

| Command | Config | What it starts |
|---|---|---|
| `pnpm nx run aura-web-e2e:e2e` | `apps/aura-web-e2e/playwright.config.ts` | Its own Aura Web dev server on `127.0.0.1:6500`; mocked API, no credentials |
| `pnpm nx run aura-web-e2e:e2e-a11y` | `apps/aura-web-e2e/storybook.config.ts` | Storybook on `127.0.0.1:6300`; accessibility checks |
| `pnpm nx run observatory-web-e2e:e2e` | `apps/observatory-web-e2e/playwright.config.ts` | Observatory Web dev server on `127.0.0.1:4300`; mocked API |
| `pnpm e2e` | `playwright.config.ts` (workspace root) | Aura Web on `127.0.0.1:4300` and Storybook on `:6300`, every Aura Web spec |

Ports and workers come from environment variables named in each config (for example `AURA_WEB_E2E_APP_PORT`, `AURA_OBSERVATORY_WEB_E2E_APP_PORT`); `*_REUSE_SERVERS=1` reuses a running server instead of starting a fresh one. The `playwright.full-stack.config.ts` / `full-stack.config.ts` configs have no web server: they run against a real Compose stack started by the `deploy/compose/run-*-e2e.sh` runners ([`docs/runbooks/e2e-runners.md`](../docs/runbooks/e2e-runners.md)).

Playwright and Storybook accessibility runs are **not** part of CI on pull requests ([ADR-0020](../docs/adr/0020-continuous-integration.md)). Write specs for main flows; run them by hand when you change the flow they cover.

## Design

The redesign's design artifact, linked from the `ui-design` skill (`.claude/skills/ui-design/SKILL.md`), is the visual reference. [`docs/design/`](../docs/design/README.md) holds the foundations and interaction rules. WCAG 2.2 AA is the floor; check visible changes in the browser at 375 and 1280 px.

## Checks and CI

What to run while working, the full verify groups and what CI runs: [`docs/development/checks.md`](../docs/development/checks.md).
