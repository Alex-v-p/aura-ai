---
name: parallel-slices
description: "Run several implementer agents at the same time, each in its own git worktree (node scripts/wt.mjs new), with a reviewer per slice, then merge their results into the feature branch, check the blast radius, open the PR into dev and clean up. Use when the user asks to build several things in parallel, or says '/parallel-slices'."
---

# Parallel slices

The pattern for larger work: one implementer per slice in its own worktree, its own reviewer, merged one slice at a time. It follows [`docs/workflows/orchestration.md`](../../../docs/workflows/orchestration.md): plan → fan out → review per slice → merge → PR into `dev`. Aim for ~12 concurrent agents for most features.

## 1. Plan the slices

Before launching, know for every slice:

- **What** it builds: the spec or brief and its acceptance criteria, plus any design reference (`ui-design` skill).
- **Boundaries:** the paths it may change, disjoint from every other slice. Split along ownership zones: one service, one Core domain, one frontend library. Serialize or give exactly one owner to the shared pieces: a contract under `contracts/` (one contract author until it is fixed), a service's migration chain (one writer per chain), generated API clients, `frontend/libs/shared/**`, lockfiles (`uv.lock`, `frontend/pnpm-lock.yaml`), `tooling/architecture/modules.yaml`, shared fixtures. When slices need the same mock, helper or component, the plan names the slice that builds it; the others code against its contract.
- **Base:** the feature branch has everything committed (worktrees start from a commit); note its sha.

In an attended run, ask all open questions up front in one round, with a concrete split as the recommended option. Unattended, choose the split yourself and log the decision. Never invent scope beyond the spec; a cross-boundary need without an ADR is `ADR_REQUIRED`.

## 2. Create the worktrees

One per slice, from the main session, before launching:

```
node scripts/wt.mjs new <slice-name> --base <feature branch> --branch <type>/<slice-name>
```

Each gets its own app ports and database (printed in the summary). Create them one after another and keep a list of every worktree, branch, port and database you create.

## 3. Launch

Launch all slices in **one message**: one `Agent` call per slice with `subagent_type: "implementer"` and `run_in_background: true` (no `isolation`: the worktree exists already). The brief:

```
Work only in: <worktree path> (branch <slice branch>, base <base sha>).
Build: <spec or doc>, criteria <...>.
Look: <design reference, if any>.
You may change only: <paths>
You may read and call, but not change: <paths>
Shared pieces: <which slice builds what; use its contract>
Checks: node scripts/check-changed.mjs (or ruff + pytest next to the change; frontend vitest + nx lint with NX_DAEMON=false) and the architecture validators that cover the change. No full suite.
Then commit on your branch.
```

Tell the user what's running in one line (skip in an unattended run).

## 4. Review per slice

As soon as a slice reports (don't wait for the others), launch a `reviewer` on its branch with the brief, the diff range (`<base sha>...<slice branch>`) and the implementer's report. Reviewers never repair code: blockers and majors go back to the same implementer for **one** fix round, and the same reviewer verifies the fix. An implementer that fails its checks twice is re-dispatched with `model: "claude-opus-5-5"`.

## 5. Merge and ship

1. Merge each reviewed slice into the feature branch, one at a time, in dependency order: `git merge --no-ff <slice branch>`, then `node scripts/check-changed.mjs` against `HEAD~1` plus `uv run python tooling/architecture/validate-import-boundaries.py`, `validate-service-isolation.py` and `validate-frontend-boundaries.py`. Fix a break before the next merge; return semantic conflicts to the slice owner.
2. Apply what the agents listed as "Needed outside my scope", then rerun the checks.
3. For real UI features: one `ux-evaluator` per affected app, in parallel, each on its own worktree's dev server. Then use the feature in the browser yourself. After renames or contract changes: one `drift-checker`.
4. Push the feature branch and open the PR into `dev` (`create-pr`). The full verify runs in CI; fix failures from `gh pr checks` / `gh run view <id> --log-failed`. Never merge the PR, never push `main` or `dev`, never force-push.

## 6. Clean up (required)

For every worktree you created: `node scripts/wt.mjs rm <slice-name>`. It stops that worktree's dev servers, drops its database and removes the worktree; delete the slice branch once it is merged into the feature branch. Then check that `git worktree list` shows nothing of yours and no dev server you started is still running.

## 7. Report

What each slice built, reviewer verdicts and fixes, what you merged, check results, the PR link, the cleanup confirmation, and **"Not verified:"**. Unattended: the decisions you logged.
