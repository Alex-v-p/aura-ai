# CLAUDE.md

Aura AI is a local-first personal AI platform with an independent Observatory. This file holds the non-negotiable rules for every Claude Code session and agent in this repository. The nearest nested `CLAUDE.md` adds the rules for its area.

## Repo layout

- `services/aura-core` (Core API, worker, scheduler, runtime, domains), `services/aura-observatory` (independent monitoring and evaluation service), `services/aura-research-static-fetcher` and `services/aura-research-browser-fetcher` (isolated research providers). Python 3.14, one uv project at the root (`pyproject.toml`, `uv.lock`; not a uv workspace; `package = false`, so the declared scripts are not installed and services start by module path, e.g. `uv run uvicorn aura_core.entrypoints.api.app:app`; see docs/development/getting-started.md), ruff, pytest, pyright.
- `frontend/`: pnpm + Nx workspace. Apps `aura-web`, `observatory-web`, `storybook` and their `*-e2e` Playwright apps; feature libraries in `frontend/libs/`. Angular, Tailwind, vitest.
- `contracts/` versioned OpenAPI, event, provider, telemetry and evaluation schemas. `evaluations/` governed evaluation suites. `deploy/` Compose and deployment assets. `tooling/architecture/` manifests and validators. `scripts/` repo scripts (worktrees, blast-radius checks, secret scan). `docs/` everything written.

## Doc map

- Start at [`docs/README.md`](docs/README.md), then read only what the task needs ([`docs/context-routing.md`](docs/context-routing.md) says which).
- Architecture: [`docs/architecture/overview.md`](docs/architecture/overview.md) and [`module-boundaries.md`](docs/architecture/module-boundaries.md); the deep reference is [`aura-ai-architecture-handover.md`](docs/architecture/aura-ai-architecture-handover.md) (search it, don't read it whole). Decisions: [`docs/adr/`](docs/adr/README.md).
- Product: [`docs/specifications/`](docs/specifications/). The envisioned feature catalogue is context, never scope or priority.
- Design: [`docs/design/`](docs/design/README.md) and the `ui-design` skill.
- How sessions work: [`docs/workflows/quick-changes.md`](docs/workflows/quick-changes.md) and [`docs/workflows/orchestration.md`](docs/workflows/orchestration.md). Architecture checks: [`docs/development/architecture-enforcement.md`](docs/development/architecture-enforcement.md).
- History: [`docs/history/`](docs/history/) holds the archived work items and the earlier agent process. Read-only.

Source-of-truth order: Alex's decisions, accepted ADRs and approved specifications, the architecture handover, versioned contracts, then implementation guidance.

## Architecture rules

- **Core/Observatory isolation.** Observatory never imports Core code, shares a schema or reads Core tables, and Core never imports Observatory implementation or reads its state. They meet only through versioned contracts (for example `run-evidence-v1`) and controlled execution requests.
- **Service-owned data.** Each service owns its database, migrations and storage. No cross-service table access.
- **Versioned contracts.** Cross-boundary shapes live in `contracts/` with a version in the path. A breaking change is a new version, not an edit. Generated clients are regenerated, never hand-written or duplicated.
- **Provider direction.** Core depends on ports; providers implement them. Only bootstrap/composition code picks a concrete provider. Domain and runtime code stays provider-agnostic.
- **Domain boundaries.** Cross-domain calls go through a domain's `public.py`, commands, queries, DTOs or events; never another domain's adapters, ORM tables or internals. No `helpers`/`utils`/`managers`/`models` dumping grounds.
- **Thin entrypoints.** HTTP, worker, scheduler, CLI and tool entrypoints translate input into shared use cases; no business rules in them.
- **Frontend product boundaries.** Apps compose routes, layout and providers; features live in domain libraries. Apps don't import each other; Aura Web never imports Observatory code, the run-evidence contract or the Observatory client; generic UI libraries hold no product logic.
- **Observability** follows the observable-component contract in the handover (§11.4); content stays out of OTLP, SSE and ClickHouse.
- New top-level directories, deployables, packages, frameworks, cross-boundary dependencies or exceptions need an accepted ADR or Alex's explicit decision. Without one, stop and say `ADR_REQUIRED`.
- Never weaken tests, validators, evaluation thresholds, golden results or baselines to make a check pass. `evaluations/golden-results/**`, `evaluations/**/baselines/**` and evaluation baseline/threshold YAML are protected (the guard hook blocks edits).

## Working

- **Checks.** While working, run only `node scripts/check-changed.mjs` (the blast radius: ruff and the tests next to changed Python files, vitest and `nx lint` for changed frontend projects, the architecture validators when `tooling/architecture/` changed, the hook and script tests). Never full suites or `evaluations/` locally; CI runs the full verify on the PR. Frontend commands run in `frontend/` with `NX_DAEMON=false` and `--parallel=2`.
- **Architecture checks:** `uv run python tooling/architecture/check.py` runs every validator (`--list` names them, `--only <name>` runs one). Protected paths (contracts, evaluation baselines and thresholds) need a `Protected-Change-Ack: <reason>` commit trailer. See [`docs/development/checks.md`](docs/development/checks.md).
- **Worktrees.** Never work in the main checkout. `node scripts/wt.mjs new <name>` makes `.claude/worktrees/<name>` from fresh `origin/dev` with the gitignored env files from `.worktreeinclude` and its own dev ports; `node scripts/wt.mjs rm <name>` when done. Claude Code's own worktrees use `worktree.baseRef: head` (settings.json): they branch from the current HEAD, so a session started from a feature branch builds on that branch. Before handing over a dev-server URL, state its branch, commit and database.
- **Parallelism and shared pieces.** Split agents by file ownership. Before two agents work in related areas, name the one that builds the shared piece (a contract, a shared UI component, a migration, a fixture).
- **Done means** you used the feature in the browser yourself, as a non-technical user would; every hand-off ends with a **"Not verified:"** list.
- Secrets: never read, print or edit `.env*` (except `.env.example`) or `.secrets/` (except the two test-login files below). The guard hook enforces this and runs gitleaks before commits, pushes and PRs.

## Session modes

The SessionStart hook loads the workflow (if there is no "Session mode:" line in your context, read it yourself). **Local** (desktop app, VS Code, CLI): [`quick-changes.md`](docs/workflows/quick-changes.md). **Web app** (`CLAUDE_CODE_REMOTE=true`) or a session asked to orchestrate: [`orchestration.md`](docs/workflows/orchestration.md). Subagents follow `.claude/agents/` plus this file.

## Unattended runs

Alex starts them in bypass or auto mode; agents never edit `.claude/settings*.json` (the guard hook blocks it). During an unattended run:

- **No questions.** Take the proposed default (or the safest one) and log each choice in the run's decision log.
- Commit, push your own work branches and open PRs into `dev`; never merge a PR into `dev` or `main`.

## Local test logins

The local stack's Authentik has two test accounts. You may read these two password files to sign in to the local stack (and only to the local `*.localhost` login pages); never put the values in commits, chat, docs or artifacts:

- `aura-owner` (admin): `C:\Users\alexa\Pictures\Personal_Projects\aura-ai\.claude\worktrees\stack\.secrets\authentik-owner-password`
- `aura-test-user` (non-admin, created by the demo seed): `C:\Users\alexa\Pictures\Personal_Projects\aura-ai\.claude\worktrees\stack\.secrets\test-user-password`

Signing in on the local stack (Aura Web `http://aura.localhost:4200`, Observatory `http://observatory.localhost:4300`, Authentik `http://authentik.localhost:9000`):

- Authentik asks for the username and the password on two separate screens.
- The first sign-in to each app shows a one-time consent screen: choose "Continue".
- After one app, the other reuses the Authentik session (no second password).
- The Authentik form lives in a shadow DOM: `read_page` and `find` can't see its fields. Use a screenshot and click by coordinates, then type.

## Design

The redesign's design artifact (linked from the `ui-design` skill) is the visual reference; [`docs/design/`](docs/design/README.md) holds the foundations and interaction rules. The `polished-ui` and `simple-ux` skills apply; WCAG 2.2 AA is the floor.

## Git

- Use the `git-commit`, `conventional-branch` and `create-pr` skills. Conventional Commits.
- **Branch model:** `dev` is the integration branch. Work branches start from fresh `origin/dev` and come back through a PR into it; Alex merges `dev` into `main`.
- Agents may push their own work branches and open PRs into `dev`. Never push to `main` or `dev`, never force-push, never merge a PR into `dev` or `main` (the guard hook blocks all three). "Merge into X" always means through a PR.
