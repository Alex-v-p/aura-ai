# ADR-0019: Claude Code development workflow replaces the Codex agent system

- **Status:** Accepted
- **Date:** 2026-11-26
- **Scope:** Repository governance, agent tooling, top-level repository shape, and the development process
- **Decision owner:** Repository owner (overnight redesign run, Phase 0)

## Context

Aura was developed with a Codex agent system: a Delivery Lead primary thread, fourteen custom roles under `.codex/agents/`, Python hooks under `.codex/hooks/` that required a valid `AURA_WORK_ITEM` and enforced its `allowed_paths`, workflow skills under `.agents/skills/`, `AGENTS.md` instruction files, and one YAML work item per nontrivial change under `work-items/`.

The owner now develops Aura with Claude Code, using the same workflow as their other projects: a small set of focused agents, a guard hook that blocks the few forbidden actions, blast-radius checks while working, full suites in CI, and a worktree per writing session. Keeping two agent systems would leave two sources of truth for the process, and the work-item scope gate does not fit parallel worktree sessions.

The architecture itself does not change. Core/Observatory isolation, service-owned data, versioned contracts, provider direction, thin entrypoints and frontend product boundaries stay as the handover and ADRs 0012–0018 define them, and the Python validators under `tooling/architecture/` remain authoritative.

## Decision

1. **Instructions.** `CLAUDE.md` at the root and nested `CLAUDE.md` files (`docs/`, `services/`, `frontend/`) replace `AGENTS.md` and `docs/AGENTS.md`. They keep the architecture rules and drop the Delivery Lead role, the `AURA_WORK_ITEM` requirement, `allowed_paths`, and the Codex plan → implement → review → integrate lifecycle.
2. **Claude Code configuration** lives in `.claude/`: agents (Explore, implementer, reviewer, test-runner, ux-evaluator, drift-checker), hooks (`guard.mjs` with `guard.test.mjs`, `format.mjs`, `session-mode.mjs`, `docs-only.mjs`), skills, and a project `settings.json`. `.claude/worktrees/` and `.claude/settings.local.json` are gitignored.
3. **Guard hook protections** replace the Codex hooks and execution rules. It blocks: pushes to `main`/`dev`, force pushes (`--force`, `--force-with-lease`, `+refspec`), `gh pr merge` into `dev`/`main`, commits or merges on `main`/`dev`, skipped git hooks, `git reset --hard`, `git clean -f`, broad recursive deletes, remote infrastructure changes, reading or editing `.env*` and `.secrets/` (except `.env.example` and the two local test-login password files), environment dumps, edits of `.claude/settings*.json`, hand edits of lock files, and edits of `evaluations/golden-results/**`, `evaluations/**/baselines/**`, `evaluations/**/*baseline*.yaml` and `evaluations/**/*threshold*.yaml`. It runs gitleaks before commits, pushes and PRs. It has no "ask" rules, so unattended runs are never interrupted.
4. **Top-level shape.** `.claude/`, `CLAUDE.md`, `.worktreeinclude` and `scripts/` are authorized top-level paths; `.codex/`, `.agents/`, `AGENTS.md` and `work-items/` are removed from the allowlist. `scripts/` holds repository scripts only: `wt.mjs` (one worktree per session, each with its own dev ports), `check-changed.mjs` (blast-radius checks) and `gitleaks.mjs` (secret scan). There is no root `package.json`; the scripts run with `node scripts/<name>.mjs`, and `frontend/package.json` has `wt:new`, `wt:rm`, `check:changed` and `secrets:check` aliases.
5. **History.** `work-items/` moves to `docs/history/work-items/` unchanged, together with the work-item and worktree process documents. Code that reads archived work items from the working tree points to the new location. Evidence manifests keep the old `work-items/...` paths, because they name files at pinned historical commits (`git show <commit>:<path>`) and must stay byte-identical. The work-item validators keep working against that archive; new work does not need a work item.
6. **Removed:** `.codex/`, `.agents/skills/`, `docs/development/codex-agent-system.md`, and `tooling/architecture/tests/test_hooks.py`, which only tested the Codex hooks.

## Consequences

- A session needs a brief and the architecture rules, not a work item. Review happens through the `reviewer` agent and the PR, and CI runs the full suites.
- Protections that were enforced by the work-item scope gate (path ownership per role) are no longer enforced at write time. The architecture validators, the guard hook and PR review remain. `tooling/architecture/path-ownership.yaml` and `critical-paths.yaml` still describe ownership and critical paths, now for `.claude/**`, `scripts/**` and `CLAUDE.md`.
- `tooling/architecture/` validators and their tests run unchanged apart from the path updates; repository-shape, module-boundary and observability checks stay green.
- Reintroducing a second agent system, or new top-level paths beyond those listed here, needs a new ADR.
