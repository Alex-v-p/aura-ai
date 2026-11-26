# Aura AI architecture decision records

This directory contains accepted, durable architecture decisions. ADRs refine the [architecture handover](../architecture/aura-ai-architecture-handover.md) and [authoritative technology stack](../architecture/technology-stack.md); they do not create runtime code, contracts, manifests, or delivery scope by themselves.

## Numbering and authority

The handover reserved ADR numbers `0001`–`0011` for the earliest decisions (modular monolith, domain modules, versioned agent configurations, scoped memory, event outbox, generated clients, Observatory separation, OpenTelemetry-compatible instrumentation, replayable component contracts, ClickHouse telemetry storage, asynchronous telemetry). Those records were never written and have not been superseded: the decisions live in the [architecture handover](../architecture/aura-ai-architecture-handover.md). The range stays closed; new accepted records begin at `0012`. Do not reuse a number or write the missing records as if they predated the code. A new decision that materially changes one of these records must add a new ADR and update the handover and affected focused specifications.

Authority follows the repository documentation policy: the owner and the current task brief, accepted ADRs and approved specifications, then implementation guidance. The feature catalogue remains envisioned context and never becomes implementation scope through an ADR.

## Accepted records

| ADR | Decision | Applies to |
|---|---|---|
| [0012](0012-python-angular-tailwind-toolchain.md) | Python, Angular, Tailwind, workspace, and test toolchain | Core, clients, shared quality gates |
| [0013](0013-postgresql-nats-valkey-garage-consistency.md) | Data authority, transport, cache, storage, scheduling, and consistency | Core and Observatory platform services |
| [0014](0014-aura-owned-execution-langgraph-backend.md) | Aura-owned execution with optional LangGraph backend | Agent runtime and evaluation |
| [0015](0015-authentik-bff-secrets-extensions.md) | Authentik BFF sessions, SOPS/age, and isolated extensions | Identity, secrets, integrations, extensions |
| [0016](0016-api-realtime-pwa-and-voice-protocols.md) | API/realtime, generated clients, PWA, gRPC/WebRTC, and local voice | Web, Wall, satellites, Core API |
| [0017](0017-governed-production-run-evidence.md) | Owner-enabled full production run evidence on a separate governed channel | Core evidence export, Observatory storage and inspection |
| [0018](0018-governed-web-research-providers.md) | Isolated web-research providers, bounded durable research, generated text artifacts, and federated task projection | Core research, provider deployables, artifacts, Task Center |
| [0019](0019-claude-code-development-workflow.md) | Claude Code development workflow replaces the Codex agent system; `.claude/`, `CLAUDE.md`, `.worktreeinclude` and `scripts/` top-level paths | Repository governance, agent tooling, development process |
| [0020](0020-continuous-integration.md) | GitHub Actions CI calling the repository's own check entry points, a single required `ci-ok` gate, real PostgreSQL for DB-gated tests, and the `protected-change-approved` label; `.github/` top-level path | Repository governance, quality gates, CI |
| [0021](0021-observatory-insights-usage-cost-and-quality.md) | Observatory insights: health summary, estimated usage and cost with a price table, failed runs, run logs, sanitized error summaries, and a read-only quality rollup | Observatory API, Core `input_tokens` measurement |
| [0022](0022-research-provider-seccomp-profiles.md) | Two reviewed seccomp profiles for the research providers (base and browser), derived by syscall tracing; refines ADR-0018's process boundary | Research provider containers |

## Review expectation

Reviewers should check that implementation changes preserve the decision's context, consequences, security and privacy constraints, and replaceable boundaries. A provider update within the stated major line is not an ADR change; a new authority, trust boundary, language, protocol, or ownership relationship is.
