# Aura AI

> A local-first, governed model harness for private agents, provider selection, tool execution, memory, durable tasks, and evaluation — with a personal AI experience on top and a separate Observatory for operational metadata.

Aura is a model harness first and a personal AI product on top. It provides the
control plane for agent revisions, model and provider policies, bounded tool
execution, memory and knowledge context, durable work, and evaluation evidence,
without making the home, cloud, or a single chatbot provider the product
boundary. Aura Core owns the domain state and execution; Aura Web is the
responsive personal AI client; Aura Observatory is a separate monitoring and
evaluation product.

## Screenshots

<!-- screenshots: add after the UI rebuild -->

Screenshots follow after the UI redesign.

## What is implemented

### The model harness

- Governed agent identities and revisions with explicit model selection, tool
  policies, memory visibility, execution limits, and owner-scoped state.
- Shared execution paths for conversations, tools, scheduled work, workflows,
  and durable tasks, with cancellation, recovery, and versioned contracts.
- Local-first model and provider adapters, inspectable memory and knowledge,
  generated artifacts, and an evaluation/observability boundary where ordinary
  operational telemetry stays metadata-only; an owner deployment may explicitly
  enable bounded run-evidence export through a separate governed channel.

### Aura Web

- Private, authenticated conversations with streaming responses, safe Markdown,
  branching and editing flows, attachments, drafts, and model selection.
- Versioned agents and reusable personas, including enable/disable controls,
  revision history, tool policies, and memory-policy views.
- Inspectable memory with candidates and settings, plus a document library with
  owner-scoped processing and recovery states.
- Governed research, generated artifacts, and a durable Task Center at
  `/research`, `/artifacts`, and `/tasks`. Research exposes bounded provenance
  and citations; artifacts support text-oriented revisions, previews, downloads,
  integrity metadata, and explicit deletion; Task Center projects research,
  workflow, briefing, document, and memory-reindex work with progress and
  capability-gated cancel/retry actions.
- Daily action and automation surfaces for reminders, briefings, workflows,
  notifications, approvals, and calendar planning.
- Responsive themes, keyboard and focus handling, reduced-motion support, and
  recovery-oriented loading, empty, unauthorized, and unavailable states.

### Aura Observatory

Aura Observatory is an independent service with its own API, web application,
database, workers, scheduler, authorization boundary, migrations, and retention
policy. Its current surface covers owner-only operational metadata, component
health, run and trace inspection, evaluations, experiments, workflow monitoring,
dashboards, incidents, and retention operations. Observatory does not read Aura
Core tables directly.

### Important provider boundary

The governed research contracts and isolated static/browser fetcher services are
present, but research providers are operator-configured and disabled by default
in the local rollout. The quick start does not silently enable SearXNG, public
web egress, Playwright fetching, Home Assistant, or a cloud model. Fetched
content is treated as untrusted evidence and cannot change Aura instructions,
policies, tools, permissions, or budgets.

## Architecture at a glance

```text
Aura Web / Wall / external clients
                │
                ▼
        Aura Core modular monolith
        API · worker · scheduler · CLI
                │
      ┌─────────┴─────────┐
      ▼                   ▼
 provider adapters     versioned contracts
      │                   │
      └─────────┬─────────┘
                ▼
       Aura-owned state and events
                │
                │ governed metadata / evaluation jobs
                ▼
        Aura Observatory (separate)
```

Key boundaries:

- Aura Core is the harness control plane: domain-owned policies and state sit
  below thin HTTP, tool, worker, scheduler, and client entrypoints. Personal AI
  UX is one client of those shared execution paths, not a separate runtime.
- Domain modules own their rules, persistence, migrations, and public use cases;
  HTTP, tools, voice, workers, schedules, and workflows are thin entrypoints.
- PostgreSQL is the source of truth for Aura Core and Observatory separately.
  NATS JetStream carries durable events; Valkey is ephemeral coordination; Garage
  provides S3-compatible object storage.
- Python 3.14, FastAPI, SQLAlchemy, Alembic, and `uv` power the services. Aura
  Web uses strict TypeScript, Angular 22, Nx 23, Tailwind 4, and generated API
  clients.
- Ollama is the local model default behind a replaceable adapter. Search,
  retrieval, browser fetching, calendars, Home Assistant, notifications, and
  object storage remain explicit provider boundaries.
- Authentik OIDC and same-origin BFF sessions keep credentials server-side;
  ordinary OTLP and SSE remain metadata-only. An owner deployment may
  explicitly enable bounded, closed run-evidence export to Observatory through a
  separate governed channel.

The canonical boundary and technology decisions live in the
[architecture handover](docs/architecture/aura-ai-architecture-handover.md).

## Quick start

### Disposable local stack

Requirements: Docker Desktop, Git (Git Bash on Windows), and a local Ollama
endpoint if you want to run model-backed conversations. First-time setup,
prerequisites and a tool-version check are in
[getting started](docs/development/getting-started.md); the launcher, overlays,
secrets and the Ollama relay are in the [local-stack runbook](docs/runbooks/local-stack.md).

Copy `.env.example` to `.env` and create the secret files the launcher does not
generate ([list](docs/runbooks/local-stack.md#secrets)), then start the
loopback-only HTTP stack from the repository root:

```sh
# bash, macOS/Linux/WSL, or Git Bash on Windows
cp .env.example .env
./deploy/compose/local-http.sh up
```

```powershell
# PowerShell
Copy-Item .env.example .env
& "$env:ProgramFiles\Git\bin\bash.exe" ./deploy/compose/local-http.sh up
```

Open:

- Aura Web: <http://aura.localhost:4200>
- Aura Observatory: <http://observatory.localhost:4300>
- Authentik: <http://authentik.localhost:9000>

The launcher creates a disposable `aura-owner` identity. Its generated password
is stored locally at `.secrets/authentik-owner-password`; do not commit or paste
that file. `./deploy/compose/seed-demo.sh` adds rerunnable, fictional
[demo data](docs/runbooks/local-stack.md#demo-data) to a running stack.

```sh
# Stop the stack and keep its disposable volumes
./deploy/compose/local-http.sh down

# Discard the local Core, Authentik, and Observatory state, then start again
./deploy/compose/local-http.sh reset
./deploy/compose/local-http.sh up
```

The local launcher is intentionally HTTP and loopback-only. It is useful for
development even when the eventual deployment sits behind an HTTPS reverse
proxy or tunnel.

### External identity and HTTPS

For a stable external Authentik instance, configure the operator-owned issuer,
audiences, redirects, secure cookies, runtime secret files, encrypted
`AURA_STATE_ROOT`, and public origin, then start the normal Compose stack:

```sh
docker compose up --build --detach --wait
```

An existing Nginx Proxy Manager, Cloudflare Tunnel, or equivalent edge can
terminate HTTPS in front of this deployment. Keep the public origin and OIDC
redirect configuration aligned with that edge. The detailed identity,
networking, Ollama relay, storage, and verification guidance is in the
[documentation index](docs/README.md).

## Local development

Python tooling uses `uv`; the frontend workspace uses pnpm. Run frontend
commands from `frontend/`:

```sh
uv sync

cd frontend
pnpm install
pnpm start
```

While working, run only the checks your change touches:

```sh
node scripts/check-changed.mjs
```

The full suites run in CI (GitHub Actions, one required `ci-ok` gate) on every
PR. [Checks](docs/development/checks.md) maps each area to its command and lists
what CI runs; [ADR-0020](docs/adr/0020-continuous-integration.md) records the
CI decision. For browser and accessibility coverage, see the Playwright and
Storybook projects in `frontend/apps/aura-web-e2e` and `frontend/apps/storybook`
and the [e2e runners runbook](docs/runbooks/e2e-runners.md). Keep generated
clients synchronized with the versioned contracts.

## Repository map

| Path                                                                               | Purpose                                                                     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`services/aura-core`](services/aura-core)                                         | Aura Core domain modules, API, worker, scheduler, parser, and runtime       |
| [`services/aura-observatory`](services/aura-observatory)                           | Independent Observatory API, workers, evaluation, telemetry, and migrations |
| [`services/aura-research-static-fetcher`](services/aura-research-static-fetcher)   | Isolated HTTP retrieval and extraction provider boundary                    |
| [`services/aura-research-browser-fetcher`](services/aura-research-browser-fetcher) | Isolated browser retrieval provider boundary                                |
| [`frontend/apps`](frontend/apps)                                                   | Aura Web, Observatory Web, Storybook, and browser test applications         |
| [`frontend/libs`](frontend/libs)                                                   | Bounded Angular feature libraries and generated-client integrations         |
| [`contracts`](contracts)                                                           | OpenAPI, event, provider, telemetry, and evaluation schemas                 |
| [`deploy`](deploy)                                                                 | Compose, identity, research-provider, and operational deployment assets     |
| [`docs`](docs)                                                                     | Architecture, specifications, ADRs, design guidance, runbooks, and history  |
| [`evaluations`](evaluations)                                                       | Governed research and system evaluation fixtures and suites                 |
| [`tooling`](tooling)                                                               | Architecture validators and the check and CI entry points                   |
| [`scripts`](scripts)                                                               | Worktree, blast-radius check, and secret-scan scripts                       |
| [`.claude`](.claude)                                                               | Claude Code agents, hooks, skills, and project settings                     |
| [`.github`](.github)                                                               | GitHub Actions CI, CODEOWNERS, and Dependabot configuration                 |

## Documentation

- [Documentation index](docs/README.md) — the context-routing and operational
  starting point.
- [Architecture overview](docs/architecture/overview.md) · [system context](docs/architecture/system-context.md) · [technology stack](docs/architecture/technology-stack.md)
- [Product overview](docs/specifications/product-overview.md) — current product
  constraints and the distinction between implemented evidence and envisioned
  catalogue capabilities.
- [Governed research, artifacts, and Task Center design](docs/design/governed-research-artifacts-and-tasks.md)
- [Getting started](docs/development/getting-started.md) · [local stack](docs/runbooks/local-stack.md) · [checks and CI](docs/development/checks.md)
- [Accepted ADRs](docs/adr/README.md)
- [Aura API contract](contracts/openapi/aura-v1.yaml)
- [Development workflow](docs/workflows/quick-changes.md) · [orchestration](docs/workflows/orchestration.md) · [ADR-0019](docs/adr/0019-claude-code-development-workflow.md)

## Project status

Aura is active development software, not a packaged release. The local full
stack, governed model-harness control plane, authenticated Aura Web and
Observatory shells, Core/Observatory boundaries, versioned contracts, generated
clients, and the governed research, artifact, and Task Center surfaces are being
validated together. The feature catalogue is an inventory of possible
capabilities, not a promise that every listed integration is enabled or
production-ready.

Before merging substantial changes into `main`, maintainers should require a
reviewed PR into `dev`, contract and architecture validation, security/privacy
review where applicable, and a green `ci-ok` check. CI runs on every PR; making
it a required merge gate through branch protection is an owner setting
([ADR-0020](docs/adr/0020-continuous-integration.md)). Do not commit secrets,
private captures, fetched pages, or generated local state. Provider rollout is
deliberately staged: local HTTP and provider-disabled validation come before
operator-enabled external research or home integrations.

## Contributing

Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), [`CLAUDE.md`](CLAUDE.md), the
nearest nested `CLAUDE.md`, and the
[quick-changes workflow](docs/workflows/quick-changes.md). There is no
work-item process any more ([ADR-0019](docs/adr/0019-claude-code-development-workflow.md));
the old records are kept under [`docs/history`](docs/history). Work in a worktree
from `dev`, use public module APIs and versioned contracts, preserve
Core/Observatory isolation, and add tests at the boundary you change.
Reviewers report findings; the author addresses them. Use focused
Conventional Commits and open a PR into `dev`. Pushes, releases, and publication of
artifacts are separate explicit decisions. Report vulnerabilities as described
in [`SECURITY.md`](SECURITY.md), not in public issues.

Aura is built for careful iteration: inspectable state, bounded execution,
replaceable providers, and a clear path from a disposable local stack to an
operator-controlled deployment.
