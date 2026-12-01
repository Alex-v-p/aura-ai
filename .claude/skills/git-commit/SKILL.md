---
name: git-commit
description: 'Create git commits in this repo using Conventional Commits. Use whenever committing changes, writing a commit message, or when the user says "commit" or "/git-commit". Analyzes the diff, stages logically grouped files, picks type and scope, and commits. Never commits to or pushes main or dev.'
allowed-tools: Bash
---

# Git Commit (Conventional Commits)

Adapted from [github/awesome-copilot `skills/git-commit`](https://github.com/github/awesome-copilot/tree/main/skills/git-commit) (MIT), tailored to this repo.

## Repo rules (non-negotiable)

- **Never commit directly to `main` or `dev`.** They only change through a PR. Work happens on a branch created from `origin/dev` (see the `conventional-branch` skill).
- Commit a coherent, reviewed, validated milestone (a finished slice, an ownership-zone handoff, a risky transition). An implementer commits only when its brief says so; never commit an unreviewed implementation.
- No broken, unrelated, secret-bearing, temporary, generated-only or noisy micro-commits.
- **Never** change git config, skip hooks (`--no-verify`), force-push, or amend/rewrite already-pushed commits.
- Push only your own work branch, and only when the user or your brief says so. Never push `main` or `dev`.
- **Never commit secrets** (`.env`, credentials, keys, tokens). If one is staged, stop and warn the user. For made-up test values use obviously fake, low-entropy ones.

## Message format

```
<type>(<scope>): <description>

[optional body: what and why, wrapped at 72 chars]

[optional footer(s)]
Co-Authored-By: <the trailer given by the harness>
```

- `description`: imperative mood, lowercase start, no trailing period, ≤ 72 characters total in the header ("add", not "added" or "adds").
- Body when the change isn't self-explanatory: explain **why**, not a file list.
- Footers: `BREAKING CHANGE: …`, `Closes #12`, `Refs #34`.
- When Claude creates the commit, end it with the `Co-Authored-By:` attribution trailer from the current session instructions, exactly as given.

### Types

| Type       | Use for                                    |
| ---------- | ------------------------------------------ |
| `feat`     | New feature                                |
| `fix`      | Bug fix                                    |
| `docs`     | Documentation only                         |
| `style`    | Formatting, no logic change                |
| `refactor` | Code change that's neither feature nor fix |
| `perf`     | Performance improvement                    |
| `test`     | Adding or updating tests                   |
| `build`    | Build system or dependencies               |
| `ci`       | CI configuration                           |
| `chore`    | Maintenance, tooling, repo config          |
| `revert`   | Reverting a commit                         |

Breaking change: `feat(api)!: …` and/or a `BREAKING CHANGE:` footer. A breaking contract change also needs a new contract version.

### Scopes

Use the area of the repo the change touches. Match the scopes already in `git log`:

| Scope           | Area                                                              |
| --------------- | ----------------------------------------------------------------- |
| `core`          | `services/aura-core` (cross-cutting)                              |
| `observatory`   | `services/aura-observatory`, `frontend/apps/observatory-web`, `frontend/libs/observatory` |
| `research`      | the research fetcher services and research features               |
| `web`           | `frontend/apps/aura-web` and shared frontend                      |
| `contracts`     | `contracts/`                                                      |
| `governance`    | `tooling/architecture/` and repository governance                 |
| `compose`       | `compose.yaml`, `deploy/`                                         |
| `docs`          | `docs/`, README files                                             |
| `claude`        | `.claude/` (agents, skills, hooks, settings)                      |
| `repo`          | Repo-level config (`.gitignore`, `.gitattributes`, …)             |

Feature areas use their domain name when the change stays inside it: `memory`, `conversations`, `automation`, `briefings`, `calendar`, `workflows`, `streaming`, `observability`, `platform`, `ollama`.

If a change doesn't fit any scope, propose a new one to the user instead of inventing one silently, then add it to this table. Omit the scope only for truly repo-wide changes.

Examples:

```
chore(claude): add git-commit and conventional-branch skills
feat(memory): rank recall results by recency and confidence
fix(web): keep the composer focused after a stream reconnect
```

## Workflow

### 1. Check where you are

```bash
git branch --show-current
git status --porcelain
```

If the current branch is `main` or `dev`, **stop**: tell the user and offer to create a work branch (`conventional-branch` skill).

### 2. Analyze the diff

```bash
git diff --staged     # if something is already staged
git diff              # otherwise
git log --oneline -10 # match existing style
```

### 3. Stage deliberately

- Stage specific paths (`git add path/to/file`), never blindly `git add -A`.
- **One logical change per commit.** If the diff contains unrelated changes, split them into multiple commits and tell the user.
- Re-check `git diff --staged` before committing.

### 4. Write the message and commit

Pick type + scope from the diff, then commit with a heredoc so multi-line messages survive:

```bash
git commit -m "$(cat <<'EOF'
fix(web): keep the composer focused after a stream reconnect

A reconnect re-rendered the composer and dropped focus, so keyboard
users lost their place mid-sentence.

Co-Authored-By: <attribution trailer>
EOF
)"
```

### 5. Verify and report

```bash
git log --oneline -3
git status -sb
```

Report the commit hash and header and whether the branch is ahead of its remote. To push a new work branch (when allowed): `git push -u origin <branch>`.

If a pre-commit hook fails: fix the underlying issue and create a **new** commit; don't bypass the hook.
