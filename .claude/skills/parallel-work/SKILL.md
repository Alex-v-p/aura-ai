---
name: parallel-work
description: Do a task using parallel agent workflows (aim for ~12 agents at once, more when the task needs it), test only within the change's blast radius (full verify runs in CI), give each worktree its own dev server and database, and clean up worktrees, branches, servers and databases before finishing. Use when the user invokes /parallel-work or asks to work "the usual way" with parallel agents.
---

# Parallel work

The user has explicitly opted into multi-agent orchestration for this task. **Implementation runs through the Workflow tool** (load the `workflow-authoring` skill first), not ad-hoc Agent calls. Plain subagents are fine for a quick read-only search.

Task: $ARGUMENTS

## 0. Before starting
- `git fetch origin` and base all work on fresh `origin/dev`. Never work in the main checkout.
- Ask every open question up front in one round (multiple choice where possible), then run without check-ins.
- Use plan mode only if the task spans several slices; otherwise state the split in 2–3 lines and start.

## 1. Parallel agents
- Run as many agents as the task needs. For most features aim for **~12 at a time**; go higher when the slices are truly independent or the user asks.
- Split work so slices never touch the same files. When slices need a shared piece (mock, helper, component, module), one slice owns it and is named in the plan; others wait for it or use its contract.
- Shared contract first: if slices depend on shared types/files, change those in a small serial step before fanning out.

## 2. Context and budget
- Keep your own context lean: delegate wide reading to agents and keep only their conclusions.
- Give each agent a tight brief: goal, exact files/area, what's ruled out, what "done" looks like. One slice per agent, fresh agent per slice.
- Ask for short structured results, not logs or file dumps.
- Don't spawn agents for things a few tool calls settle.

## 3. Testing
- While working, agents run **only blast-radius checks** (the repo's `check:changed` with the slice base, or the tests next to changed files). **No agent runs the full verify/test suite locally**; that is what freezes the machine.
- The full verify runs in CI on the PR. Fix CI failures with `gh pr checks` / `gh run view --log-failed` or Auto-fix; never ask the user to paste logs.
- Report results honestly, including failures.

## 4. Done means
- Before calling a feature done, use it in the browser yourself as a non-technical user would.
- End with a **"Not verified:"** list.

## 5. Worktrees, dev servers and databases
- Create worktrees with the repo's `wt:new` script when it has one (it copies env files, links node_modules, sets up an isolated DB and port).
- Otherwise give each worktree/agent a unique DB and port, prefixed `pw-<short-task-name>-`.
- Keep a running list of everything you create: worktrees, branches, servers and ports, DBs, containers, temp files.
- Status: one line per milestone/wave; push notification when done or blocked on the user.

## 6. Cleanup (required before finishing)
- Stop every dev server and drop every database/container you created.
- Remove every worktree you created (`wt:rm` when available; unlink any node_modules junction **before** `git worktree remove`), and delete their branches once merged into the integration branch.
- Check nothing is left running (ports free, DBs gone, `git worktree list` clean of your entries).
- In the final message, confirm the cleanup and list anything you couldn't remove.
