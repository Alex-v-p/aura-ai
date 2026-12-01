# Documentation context routing

> **Role:** what a Claude Code session or agent reads for which kind of task. Begin with the [documentation index](README.md).

## Minimum context

1. Always: the root [`CLAUDE.md`](../CLAUDE.md) (loaded automatically) and the nearest nested `CLAUDE.md` for the area you touch: [`services/CLAUDE.md`](../services/CLAUDE.md), [`frontend/CLAUDE.md`](../frontend/CLAUDE.md) or [`docs/CLAUDE.md`](CLAUDE.md).
2. Then the task brief and only the documents its row below names. An ordinary bounded task needs two to five documents, not the whole `docs/` tree.
3. Add the [technology matrix](architecture/technology-stack.md) when an implementation choice is involved, and only the ADRs that apply.
4. Search a deep reference by section or term (for example handover `§11.4`, catalogue `MEM-`) before reading large unrelated parts. Read a whole deep reference only when cross-cutting interpretation genuinely needs it.
5. Consult the full [architecture handover](architecture/aura-ai-architecture-handover.md) only when changing service boundaries, domain or module ownership, a top-level repository area, cross-service communication or the Core/Observatory separation; interpreting an unresolved architectural issue; reviewing an architecture-wide change; or checking a focused summary against its source.
6. Consult the full [feature catalogue](specifications/aura-ai-envisioned-feature-catalogue.md) only to locate or interpret a feature ID, check whether a capability is already envisioned, review broad product scope, or update product-vision docs. It is context, never scope or priority.
7. An orchestrating session routes context deliberately: each agent brief names the documents (and handover sections) that slice needs, rather than forwarding everything. Reviewers get the brief, the diff and the relevant summaries.

## Process and tooling routing

| Work type | Read first | Consult on demand |
|---|---|---|
| Any session (how to work) | [Quick changes](workflows/quick-changes.md) (local) or [orchestration](workflows/orchestration.md) (long runs) | [ADR-0019](adr/0019-claude-code-development-workflow.md) |
| First-time setup | [Getting started](development/getting-started.md) | [Local stack](runbooks/local-stack.md) |
| Running checks or fixing CI | [Checks](development/checks.md) | [Architecture enforcement](development/architecture-enforcement.md), [ADR-0020](adr/0020-continuous-integration.md) |
| Local stack, Compose, launcher, secrets, Ollama relay | [Local stack](runbooks/local-stack.md) | [ADR-0013](adr/0013-postgresql-nats-valkey-garage-consistency.md), [ADR-0015](adr/0015-authentik-bff-secrets-extensions.md), [ADR-0022](adr/0022-research-provider-seccomp-profiles.md) |
| E2E or acceptance harnesses | [E2E runners](runbooks/e2e-runners.md) | [Observatory reliability](runbooks/observatory-reliability.md) |
| UI or redesign work | The `ui-design` skill, [design foundation](design/README.md), [redesign summary](redesign/design-summary.md) | The focused `docs/design/` document for the surface; [redesign contracts](redesign/contracts.md) |
| Documentation change | [`docs/CLAUDE.md`](CLAUDE.md), this page, [index](README.md) | The documents that link to the one you change |
| Looking up an earlier change | [History](history/work-items/README.md) (read-only) | [Work-item process](history/work-item-process.md) |

## Product and architecture routing

| Work type | Read first | Consult on demand |
|---|---|---|
| Aura Core domain change | [Index](README.md), [module boundaries](architecture/module-boundaries.md), relevant focused specification | [Architecture handover](architecture/aura-ai-architecture-handover.md) |
| Agent runtime change | [Agents and execution](specifications/agents-and-execution.md), [module boundaries](architecture/module-boundaries.md) | [Agent and run architecture](architecture/aura-ai-architecture-handover.md#7-agent-and-run-architecture) |
| Memory or retrieval change | [Memory and knowledge](specifications/memory-and-knowledge.md), [module boundaries](architecture/module-boundaries.md) | Catalogue [`MEM`](specifications/aura-ai-envisioned-feature-catalogue.md#8-long-term-memory-and-world-model) and [`KNO`](specifications/aura-ai-envisioned-feature-catalogue.md#9-local-documents-and-filesystem-knowledge) sections |
| Tool or integration change | [Tools, automation, and integrations](specifications/tools-automation-and-integrations.md), [module boundaries](architecture/module-boundaries.md) | Catalogue [`TOL`](specifications/aura-ai-envisioned-feature-catalogue.md#11-tool-runtime-and-integrations) and [`INT`](specifications/aura-ai-envisioned-feature-catalogue.md#24-envisioned-integration-targets) sections |
| Home Assistant change | [Tools, automation, and integrations](specifications/tools-automation-and-integrations.md), [module boundaries](architecture/module-boundaries.md) | Catalogue [`HOM`](specifications/aura-ai-envisioned-feature-catalogue.md#12-home-assistant-and-household-control) section |
| Aura frontend change | [Clients and voice](specifications/clients-and-voice.md), [frontend boundaries](architecture/module-boundaries.md#frontend-boundaries), [Aura Web design foundation](design/README.md) | Catalogue [`AUI`](specifications/aura-ai-envisioned-feature-catalogue.md#15-aura-web-application) or [`WAL`](specifications/aura-ai-envisioned-feature-catalogue.md#16-aura-wall-application) section; focused design document for the surface being changed |
| Observatory change | [Observatory and evaluation](specifications/observatory-and-evaluation.md), [module boundaries](architecture/module-boundaries.md) | [Observatory architecture](architecture/aura-ai-architecture-handover.md#11-aura-observatory-architecture) and catalogue [`OBS`](specifications/aura-ai-envisioned-feature-catalogue.md#19-aura-observatory-operational-monitoring) section |
| Evaluation change | [Observatory and evaluation](specifications/observatory-and-evaluation.md) | Catalogue [`EVA`](specifications/aura-ai-envisioned-feature-catalogue.md#20-evaluation-experiments-and-regression-analysis) and [`CMP`](specifications/aura-ai-envisioned-feature-catalogue.md#21-component-specific-evaluation-coverage) sections |
| Infrastructure change | [Architecture overview](architecture/overview.md), [repository structure](architecture/repository-structure.md) | Catalogue [`OPS`](specifications/aura-ai-envisioned-feature-catalogue.md#23-deployment-infrastructure-and-operations) section |
| Architecture-wide change | [Architecture overview](architecture/overview.md), [module boundaries](architecture/module-boundaries.md), [open decisions](specifications/open-decisions.md), applicable ADRs | [Architecture handover](architecture/aura-ai-architecture-handover.md) |
| Technology, dependency, or provider selection | [Technology matrix](architecture/technology-stack.md), [ADR index](adr/README.md), relevant focused summary | [Architecture handover](architecture/aura-ai-architecture-handover.md), applicable ADR |
| Deployment or CI tooling | [Technology matrix](architecture/technology-stack.md), [ADR-0013](adr/0013-postgresql-nats-valkey-garage-consistency.md), [ADR-0015](adr/0015-authentik-bff-secrets-extensions.md) | [Architecture handover](architecture/aura-ai-architecture-handover.md), deployment catalogue section |
| API, frontend, or voice client | [Clients and voice](specifications/clients-and-voice.md), [technology matrix](architecture/technology-stack.md), [ADR-0012](adr/0012-python-angular-tailwind-toolchain.md), [ADR-0016](adr/0016-api-realtime-pwa-and-voice-protocols.md) | [Aura Web design foundation](design/README.md), relevant catalogue group |
| Runtime, queue, storage, or agent execution | [Agents and execution](specifications/agents-and-execution.md), [technology matrix](architecture/technology-stack.md), [ADR-0013](adr/0013-postgresql-nats-valkey-garage-consistency.md), [ADR-0014](adr/0014-aura-owned-execution-langgraph-backend.md) | [Architecture handover](architecture/aura-ai-architecture-handover.md), open decisions |
| Product-scope lookup | [Product overview](specifications/product-overview.md) | [Feature catalogue](specifications/aura-ai-envisioned-feature-catalogue.md) |

## Selective architecture locator

Use these links to enter the canonical handover at the relevant section:

- [Product definition](architecture/aura-ai-architecture-handover.md#2-product-definition)
- [Architectural baseline](architecture/aura-ai-architecture-handover.md#3-architectural-baseline)
- [Core terminology](architecture/aura-ai-architecture-handover.md#4-core-terminology)
- [System context](architecture/aura-ai-architecture-handover.md#5-system-context-and-service-topology)
- [Aura Core logical architecture](architecture/aura-ai-architecture-handover.md#6-aura-core-logical-architecture)
- [Agents and runs](architecture/aura-ai-architecture-handover.md#7-agent-and-run-architecture)
- [Memory and knowledge](architecture/aura-ai-architecture-handover.md#8-memory-and-knowledge-architecture)
- [Tools and integrations](architecture/aura-ai-architecture-handover.md#9-tool-and-integration-architecture)
- [Frontend](architecture/aura-ai-architecture-handover.md#10-frontend-architecture)
- [Aura Observatory](architecture/aura-ai-architecture-handover.md#11-aura-observatory-architecture)
- [Data ownership](architecture/aura-ai-architecture-handover.md#12-data-and-storage-ownership)
- [Contracts and SDKs](architecture/aura-ai-architecture-handover.md#14-contracts-and-shared-sdks)
- [Dependency rules](architecture/aura-ai-architecture-handover.md#15-dependency-and-module-rules)
- [Security and governance](architecture/aura-ai-architecture-handover.md#16-security-and-governance)
- [Target repository tree](architecture/aura-ai-architecture-handover.md#18-full-target-repository-tree)
- [Technology baseline](architecture/aura-ai-architecture-handover.md#20-current-technology-baseline)
- [Authoritative technology matrix](architecture/technology-stack.md)
- [Accepted ADR index](adr/README.md)
- [Unresolved decisions](architecture/aura-ai-architecture-handover.md#21-intentionally-unresolved-decisions)

## Feature-prefix locator

Each prefix links to its section in the canonical envisioned feature catalogue.

| Prefix | Capability area |
|---|---|
| [`GEN`](specifications/aura-ai-envisioned-feature-catalogue.md#2-product-wide-characteristics) | Product-wide characteristics |
| [`AGT`](specifications/aura-ai-envisioned-feature-catalogue.md#3-agents-and-personas) | Agents and personas |
| [`RUN`](specifications/aura-ai-envisioned-feature-catalogue.md#4-conversations-runs-and-tasks) | Conversations, runs, and tasks |
| [`DLG`](specifications/aura-ai-envisioned-feature-catalogue.md#5-delegation-and-multi-agent-collaboration) | Delegation |
| [`MOD`](specifications/aura-ai-envisioned-feature-catalogue.md#6-model-runtime-and-ai-workloads) | Models and inference |
| [`CTX`](specifications/aura-ai-envisioned-feature-catalogue.md#7-prompting-and-context-assembly) | Prompting and context |
| [`MEM`](specifications/aura-ai-envisioned-feature-catalogue.md#8-long-term-memory-and-world-model) | Memory and world model |
| [`KNO`](specifications/aura-ai-envisioned-feature-catalogue.md#9-local-documents-and-filesystem-knowledge) | Document knowledge |
| [`WEB`](specifications/aura-ai-envisioned-feature-catalogue.md#10-web-research) | Web research |
| [`TOL`](specifications/aura-ai-envisioned-feature-catalogue.md#11-tool-runtime-and-integrations) | Tools and integrations |
| [`HOM`](specifications/aura-ai-envisioned-feature-catalogue.md#12-home-assistant-and-household-control) | Home Assistant |
| [`AUT`](specifications/aura-ai-envisioned-feature-catalogue.md#13-timers-reminders-schedules-workflows-and-notifications) | Automation |
| [`VOI`](specifications/aura-ai-envisioned-feature-catalogue.md#14-voice-and-room-aware-interaction) | Voice |
| [`AUI`](specifications/aura-ai-envisioned-feature-catalogue.md#15-aura-web-application) | Aura Web |
| [`WAL`](specifications/aura-ai-envisioned-feature-catalogue.md#16-aura-wall-application) | Aura Wall |
| [`ART`](specifications/aura-ai-envisioned-feature-catalogue.md#17-artifacts-and-attachments) | Artifacts |
| [`GOV`](specifications/aura-ai-envisioned-feature-catalogue.md#18-identity-permissions-approvals-and-privacy) | Governance |
| [`OBS`](specifications/aura-ai-envisioned-feature-catalogue.md#19-aura-observatory-operational-monitoring) | Observatory |
| [`EVA`](specifications/aura-ai-envisioned-feature-catalogue.md#20-evaluation-experiments-and-regression-analysis) | Evaluation |
| [`CMP`](specifications/aura-ai-envisioned-feature-catalogue.md#21-component-specific-evaluation-coverage) | Component evaluation coverage |
| [`DEV`](specifications/aura-ai-envisioned-feature-catalogue.md#22-developer-platform-and-extensibility) | Developer platform |
| [`OPS`](specifications/aura-ai-envisioned-feature-catalogue.md#23-deployment-infrastructure-and-operations) | Deployment and operations |
| [`INT`](specifications/aura-ai-envisioned-feature-catalogue.md#24-envisioned-integration-targets) | Integration targets |

## Constraints on instructions and agents

- Don't copy either deep reference into a `CLAUDE.md`, an agent definition or a skill, and don't configure one as an automatically loaded instruction file.
- Don't tell agents to read all of `docs/`, and don't embed the full repository tree or feature catalogue in instructions.
- Root `CLAUDE.md` stays a short set of non-negotiable rules pointing at [`docs/README.md`](README.md); nested `CLAUDE.md` files and agent definitions point at the smallest relevant summaries instead of repeating them.

The earlier agent process declared context per work item (`required_context` and `optional_context` fields); that convention is archived with the [work-item process](history/work-item-process.md) and is not used for new work.
