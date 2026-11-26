---
name: create-pr
description: 'Open a pull request for the current branch into dev. Use when the user asks to create, open or prepare a PR / pull request / merge request, or says "/create-pr". Pushes the branch, writes a Conventional Commits title and an English description (Summary, Changes, Not verified), and opens the PR with the GitHub CLI (or a prefilled compare page when gh is unavailable).'
allowed-tools: Bash, PowerShell
---

# Create PR

## Repo rules (non-negotiable)

- **Base branch is `dev`**, the integration branch. `main` only takes PRs from `dev`, and those are the owner's.
- **Never open a PR from `main` or `dev` itself.** Work branches come from the `conventional-branch` skill.
- Agents may push their own work branch and open its PR into `dev` without asking. **Never force-push. Never merge a PR**, not even your own: merging is the owner's call.
- After opening it, follow CI with `gh pr checks <number>`; fix a failure from `gh run view <run-id> --log-failed` on the branch and push again. Never ask the user to paste logs.
- **Never** read, print or use stored git credentials or tokens directly.

## PR format

**Title**: Conventional Commits, in English, same rules as the `git-commit` skill (`<type>(<scope>): <description>`, imperative, lowercase, no period, ≤ 72 chars). It describes the PR as a whole.

**Description**: in English, ready for review (not a draft), exactly these sections:

```markdown
## Summary

<2–3 sentences: what changes and why.>

## Changes

- **<area>**: <change>
- **<area>**: <change>

## Not verified

- <what you did not check, or "Nothing: ...">

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

- Group the bullets by area, using the commit scopes (`core`, `observatory`, `web`, `contracts`, `governance`, `claude`, `docs`, …). Keep them about the outcome, not a file list.
- Call out explicitly: a new contract version, a new migration and the service that owns it, and anything that needs an ADR or owner decision.
- Keep the attribution line from the harness at the end (it may differ from the example above; use the current one).
- Don't add other sections (no test plan, no checklist) unless the user asks.

## Workflow

### 1. Check the branch

```bash
git branch --show-current
git status --porcelain
git fetch origin dev
git log --oneline origin/dev..HEAD
git grep -l -e '^<!-- delete-before-merge -->'
```

- On `main` or `dev`: stop and offer to create a work branch.
- Uncommitted changes: commit them first (`git-commit`) if they belong to the task; otherwise ask, or leave them out.
- No commits ahead of `origin/dev`: stop, there is nothing to open a PR for.
- The grep lists files: stop. They are temporary work docs that must be deleted before the branch merges. Tell the user which files, and ask whether their work is done and they can be deleted now.
- The blast-radius checks pass (`node scripts/check-changed.mjs`). Don't run the full verify: CI runs it on the PR.

### 2. Read what changed

```bash
git log --format='%s%n%b' origin/dev..HEAD
git diff --stat origin/dev...HEAD
```

Write the title and description from the commits and diff. Save the body to a file in the scratchpad.

### 3. Push and open

```bash
git push -u origin <branch>
gh pr create --base dev --head <branch> --title "<title>" --body-file <body-file>
```

**Without `gh`** (not installed or not logged in): build GitHub's prefilled compare page with Node so everything is encoded correctly, and open it in the default browser (PowerShell: `Start-Process "<url>"`):

```bash
node -e '
const fs = require("fs");
const [repo, branch, titleFile, bodyFile] = process.argv.slice(1);
const q = new URLSearchParams({
  expand: "1",
  title: fs.readFileSync(titleFile, "utf8").trim(),
  body: fs.readFileSync(bodyFile, "utf8"),
});
console.log(`https://github.com/${repo}/compare/dev...${branch}?${q}`);
' <owner/repo> <branch> <title-file> <body-file>
```

Get `owner/repo` from `git remote get-url origin`. The user then clicks **Create pull request**.

### 4. Follow CI

`gh pr checks <number> --watch`; on a failure read `gh run view <run-id> --log-failed`, fix it on the branch with a new commit and push again.

### 5. Report

The PR URL, the title, the CI state and the "Not verified" list. Merging is the owner's call.
