# Aura AI documentation

Aura AI is a local-first, extensible personal AI platform. Aura Observatory is its separate operational monitoring and evaluation service. This page is the index: read it, then open only what the task needs. [Context routing](context-routing.md) says which documents fit which kind of task.

## Documentation authority

When sources differ, follow this order (the same as the root [`CLAUDE.md`](../CLAUDE.md)):

1. The owner's decisions and the current task brief.
2. Accepted [ADRs](adr/README.md) and approved [specifications](specifications/).
3. The [architecture handover](architecture/aura-ai-architecture-handover.md).
4. Versioned contracts in `contracts/`.
5. Implementation guidance, then existing code as evidence of current state (not as architectural authority).

**Architecture baseline** means a settled boundary or constraint in the handover. **Envisioned** means a catalogue capability, not a priority, sequence, release commitment, or settled implementation. **Open decision** means the sources intentionally leave the choice unresolved.

## Getting started

- [Getting started](development/getting-started.md): first-time setup, prerequisites, and running the backend and frontend.
- [Local stack](runbooks/local-stack.md): the Compose stacks, the local launcher, overlays, secrets, the Ollama relay, seccomp and image pins.

## How sessions work

- [`CLAUDE.md`](../CLAUDE.md): the non-negotiable rules for every Claude Code session and agent; nested `CLAUDE.md` files in `docs/`, `services/` and `frontend/` add area rules.
- [Quick changes](workflows/quick-changes.md): a local session: worktree, blast-radius checks, report.
- [Orchestration](workflows/orchestration.md): long runs: slices, reviewers, PRs into `dev`, cleanup.
- [ADR-0019](adr/0019-claude-code-development-workflow.md): why the Claude Code workflow replaced the earlier agent process.

## Checks

- [Checks](development/checks.md): blast-radius checks, verify groups, architecture validators, protected paths, and CI.
- [Architecture enforcement](development/architecture-enforcement.md): manifests, the guard hook, validators, and current limitations.
- [ADR-0020](adr/0020-continuous-integration.md): continuous integration.

## Architecture

Focused summaries (read these first):

- [Overview](architecture/overview.md): product boundaries, principles, logical architecture, and technology baseline.
- [System context](architecture/system-context.md): services, clients, telemetry, storage, and communication boundaries.
- [Terminology](architecture/terminology.md): stable meanings for core project concepts.
- [Module boundaries](architecture/module-boundaries.md): ownership, dependency direction, and prohibited coupling.
- [Repository structure](architecture/repository-structure.md): target placement map without the full repository tree.
- [Technology stack](architecture/technology-stack.md): selected major lines, feature-to-tool mappings, provider boundaries, and licensing cautions.

Deep reference: the [architecture and repository handover](architecture/aura-ai-architecture-handover.md). Search it by section (for example `§11.4`); don't read it whole.

## Architecture decisions

- [ADR index](adr/README.md): accepted decisions from `0012` on (toolchain, data and coordination, execution, security, client and voice protocols, run evidence, web research, the development workflow, CI, Observatory insights, research-provider seccomp profiles). Read only the ADRs that apply.

## Specifications

- [Product overview](specifications/product-overview.md): envisioned capability areas and product constraints.
- [Agents and execution](specifications/agents-and-execution.md)
- [Memory and knowledge](specifications/memory-and-knowledge.md)
- [Tools, automation, and integrations](specifications/tools-automation-and-integrations.md)
- [Clients and voice](specifications/clients-and-voice.md)
- [Observatory and evaluation](specifications/observatory-and-evaluation.md)
- [Open decisions](specifications/open-decisions.md): unresolved choices preserved without selecting an outcome.

Deep reference: the [envisioned feature catalogue](specifications/aura-ai-envisioned-feature-catalogue.md). It is context, never scope or priority; search it by feature ID.

## Design

- [Aura Web design foundation](design/README.md): themes, visual foundations, component interactions, failure recovery, accessibility, and reference research. Read it first, then only the focused design document for the surface you change.
- [Governed research, artifacts, and Task Center](design/governed-research-artifacts-and-tasks.md) and [daily action and workflow initiative](design/daily-action-and-workflow-initiative.md): approved designs for those areas.
- [Redesign summary](redesign/design-summary.md), [redesign contracts](redesign/contracts.md) and [before screenshots](redesign/before/README.md): the current redesign of Aura Web and the Observatory.

Design guidance is visual and interaction direction. It does not create runtime contracts, architecture decisions, frontend packages, or a delivery roadmap.

## Runbooks

- [Local stack](runbooks/local-stack.md): run and debug the Compose stacks.
- [E2E runners](runbooks/e2e-runners.md): the disposable acceptance harnesses.
- [Observatory reliability and acceptance](runbooks/observatory-reliability.md): full-stack and evaluation resilience harnesses, bounded outages, privacy-safe evidence.
- [Authentik relocation](runbooks/authentik-relocation.md): move the temporary local identity provider to an external instance while keeping Aura's OIDC issuer and subject boundary.

## Review

- [Repo review](review/README.md): the findings and suggested slices from the repository review.
- [Decision log](review/decision-log.md): decisions taken during the redesign run.

## History

Read-only archive ([ADR-0019](adr/0019-claude-code-development-workflow.md)); new work doesn't use it.

- [Archived work items](history/work-items/README.md): the earlier per-change records, handoffs, reviews and integration reports.
- [Work-item process](history/work-item-process.md) and [worktree collaboration](history/worktree-collaboration.md): the earlier agent process.
