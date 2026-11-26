---
name: conventional-branch
description: 'Create or name git branches in this repo following the Conventional Branch spec (feature/, fix/, refactor/, hotfix/, release/, chore/), always branching from origin/dev in its own worktree. Use when creating a new branch, starting new work, naming a branch, or checking whether a branch name is valid.'
allowed-tools: Bash, PowerShell
---

# Conventional Branch

Adapted from [github/awesome-copilot `skills/conventional-branch`](https://github.com/github/awesome-copilot/tree/main/skills/conventional-branch) (MIT), tailored to this repo. Spec: <https://conventional-branch.github.io>.

## Branch model for this repo

| Branch                 | Role                                                                            |
| ---------------------- | ------------------------------------------------------------------------------- |
| `main`                 | Release branch. Only updated via PR from `dev`. Never commit or push here.      |
| `dev`                  | Integration branch. Only updated via PR. Never commit or push here.             |
| `<type>/<description>` | Short-lived work branches, **created from `origin/dev` and merged back through a PR**. |

If the integration branch ever changes, switch it here, in `create-pr`, `git-commit` and `parallel-slices` together.

## Name format

```
<type>/<description>
```

| Type        | Alias     | Purpose                                       | Base         |
| ----------- | --------- | --------------------------------------------- | ------------ |
| `feature/`  | `feat/`   | New features or enhancements                  | `origin/dev` |
| `fix/`      | `bugfix/` | Bug fixes                                     | `origin/dev` |
| `refactor/` | —         | Restructuring code without changing behaviour | `origin/dev` |
| `chore/`    | —         | Docs, config, tooling, dependencies           | `origin/dev` |
| `release/`  | —         | Release prep, e.g. `release/v1.2.0`           | `origin/dev` |
| `hotfix/`   | —         | Urgent fix on `main` (ask the user first)     | `origin/main`|

Prefer the full names `feature/` and `fix/`.

## Naming rules

- Lowercase only; `a-z`, `0-9`, `-` (dots only in `release/` versions)
- kebab-case, 2–5 words, ~50 characters total
- No spaces, underscores, `--`, `..`, `-.`/`.-`, or leading/trailing `-`/`.`
- Include an issue number when there is one: `feature/issue-12-memory-recall`

| ✅ Valid                          | ❌ Invalid (why)                    |
| --------------------------------- | ----------------------------------- |
| `feature/issue-12-memory-recall`  | `Feature/Search` (uppercase)        |
| `fix/stream-reconnect-focus`      | `fix/stream_focus` (underscore)     |
| `chore/update-design-tokens`      | `feature/new--page` (double hyphen) |
| `refactor/split-run-events`       | `stuff/my-work` (unknown type)      |
| `release/v0.1.0`                  |                                     |

## Workflow

1. **Determine type and description.** Infer them from the task; ask the user only if it's genuinely unclear. Default to `feature/`.
2. **Validate the name** against the rules above and normalize it: lowercase, spaces/underscores → `-`, collapse `--`, strip edge `-`.
3. **Make sure the working tree is clean:** `git status --porcelain`. If there are uncommitted changes, ask whether to commit them first (`git-commit` skill) or leave them where they are. Never use a bare `git stash`: the stash is shared across worktrees.
4. **Create it in its own worktree from a fresh `origin/dev`** (never switch the main checkout):
   ```bash
   node scripts/wt.mjs new <short-name> --branch <type>/<description>
   ```
   It fetches, branches from `origin/dev` and gives the worktree its own ports and database. Inside an existing worktree that is yours: `git fetch origin` then `git switch -c <type>/<description> origin/dev`.
5. **Report** the new branch name and worktree path. Pushing your own work branch (`git push -u origin <branch>`) and opening its PR into `dev` (`create-pr` skill) is fine; never push `main` or `dev`.

When the work is done, it goes back into `dev` via a PR. Never merge PRs yourself. Remove the worktree afterwards with `node scripts/wt.mjs rm <short-name>`.
