# Orchestration (web app sessions and long runs)

How a long run works: a session in the Claude Code web app, or a local session explicitly asked to orchestrate (a milestone with several slices, an overnight run). The SessionStart hook (`.claude/hooks/session-mode.mjs`) loads this file into every web app session; local sessions get [`quick-changes.md`](quick-changes.md) instead. The shared rules in the root `CLAUDE.md` apply to both.

The main session plans and orchestrates; agents in `.claude/agents/` do the focused work.

## What drives the work

- **What to build:** the brief for the run, the specifications in `docs/specifications/` and accepted ADRs. The envisioned feature catalogue is context, not scope.
- **How to build it:** the architecture rules in `CLAUDE.md`, `docs/architecture/module-boundaries.md`, the handover section for the area, the contract in `contracts/`, and `docs/design/` plus the design artifact for UI.
- A slice brief names the goal, the paths the agent owns, the contract or shared piece it codes against, and the checks that prove it done.

## Per milestone

1. **Plan** (plan mode when it spans several slices). Split into slices with disjoint files (by service, domain or frontend library). The plan names the owner of every shared piece (a contract version, a migration chain, a shared UI component, a generated client, a fixture): it is built first, or by exactly one slice while the others code against its contract.
2. **Fan out** with the `parallel-slices` skill: one `implementer` per slice, each in its own `node scripts/wt.mjs new` worktree (own dev ports) on a branch from the milestone base. Aim for about 12 agents at once; more when the slices are truly independent or Alex asks.
3. **Reviewer per slice**, as soon as that slice is done: `reviewer` checks the diff against the brief and the architecture rules. One fix round by the implementer, then merge the slice into the milestone branch and run `node scripts/check-changed.mjs --base HEAD~1` so a break traces to one slice.
4. **PR.** Push the milestone branch and open its PR into `dev` (`create-pr`). CI runs the full suites; fix failures with `gh pr checks` and `gh run view --log-failed` (or Auto-fix). No local full suites.
5. **UX pass**, only for real UI features or a milestone: one `ux-evaluator` per affected app or role, in parallel, each on its own worktree dev server. Fix findings through `implementer`.
6. **Close:** run `drift-checker` on the branch, finish the PR description ("Not verified" included), send a push notification and stop for Alex. Other running milestones continue.

## Rules for the run

- One status line per wave or milestone; a push notification when done or blocked on Alex.
- Use `test-runner` for check runs and `Explore` for searches; small edits (docs, config, one-liners) can be done directly.
- Models are the repo-configured ones per agent type. If an implementer fails its checks twice on a task, re-dispatch it with `model: "claude-opus-5-5"`.
- Laptop limits: one Docker stack, about four dev servers in total, few heavy commands at once.
- Before handing over a dev-server URL, state the branch, commit and database it runs against.
- **Cleanup:** `node scripts/wt.mjs rm <name>` for every worktree you created, stop the dev servers you started, and check `git worktree list` before finishing.
