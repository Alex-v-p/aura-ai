# Contributing to Aura AI

This page is for people and AI agents. It says how a change gets from an idea into `dev`. The rules themselves live in [`CLAUDE.md`](CLAUDE.md); this page links to them rather than repeating them.

First-time setup (tools, the uv and pnpm workspaces, the local stack) is in [`docs/development/getting-started.md`](docs/development/getting-started.md).

## Workflow

1. **One worktree per change, cut from fresh `origin/dev`.** Don't work in the main checkout:

   ```powershell
   node scripts/wt.mjs new <name> --branch <type>/<name>   # .claude/worktrees/<name>, own dev ports
   node scripts/wt.mjs rm <name>                           # when the branch is merged
   ```

   `node scripts/wt.mjs --help` lists the options (from `frontend/`: `pnpm wt:new`, `pnpm wt:rm`).
2. **Small branches, one goal each.** Name them `<type>/<short-name>` (`feat/`, `fix/`, `docs/`, `chore/`, ...). Don't bundle unrelated fixes.
3. **Conventional Commits** (`feat(core): ...`, `fix(frontend): ...`, `docs: ...`). Each commit is coherent and passes its checks; no secrets, generated-only or noise commits.
4. **Open a pull request into `dev`** as soon as the goal is done. `dev` is the integration branch; the owner merges `dev` into `main`. Never push to `main` or `dev` directly and never force-push.
5. **CI must be green.** The PR is ready when the single `ci-ok` status passes (the status branch protection will require once the owner enables it) ([ADR-0020](docs/adr/0020-continuous-integration.md)). Read failures with `gh pr checks` and `gh run view --log-failed`.

## Checks while you work

Run only the blast radius of your change:

```powershell
node scripts/check-changed.mjs
```

It runs ruff and the tests next to the changed Python files, vitest and `nx lint` for changed frontend projects, the architecture validators when `tooling/architecture/` changes, and the hook and script tests. CI runs the full verify on the PR, so you don't run full suites locally. Everything about checks, verify groups and what CI runs is in [`docs/development/checks.md`](docs/development/checks.md).

## Architecture rules

Read [`CLAUDE.md`](CLAUDE.md) (architecture rules) and [`docs/architecture/module-boundaries.md`](docs/architecture/module-boundaries.md) before changing product code. In short: Core and Observatory stay isolated, each service owns its data, cross-boundary shapes are versioned contracts in `contracts/`, Core depends on ports and not providers, entrypoints stay thin, and frontend apps don't import each other.

New top-level directories, deployable services, packages, frameworks, cross-boundary dependencies or exceptions need an accepted ADR ([`docs/adr/`](docs/adr/README.md)) or the owner's explicit decision. Without one, stop and say `ADR_REQUIRED`. The validators under `tooling/architecture/` enforce much of this:

```powershell
uv run python tooling/architecture/check.py          # every validator; --list, --only <name>
```

## Protected paths

The contracts, the evaluation golden results, baselines and thresholds, and the rules themselves (`tooling/architecture/**`, `tooling/ci/**`, `.github/**`, `.claude/**`, every `CLAUDE.md`, `docs/adr/**`) are protected. A PR that changes them passes CI only with the `protected-change-approved` label after a code-owner review; locally a `Protected-Change-Ack: <paths> -- <reason>` commit trailer acknowledges them. Details: [`docs/development/checks.md`](docs/development/checks.md#protected-paths) and [`tooling/architecture/README.md`](tooling/architecture/README.md).

Never weaken tests, validators, evaluation thresholds, golden results or baselines to make a check pass.

## Tests

- New behaviour comes with tests next to the code it changes; a bug fix comes with a test that fails without it.
- Tests that need PostgreSQL run against a disposable database only (see [`checks.md`](docs/development/checks.md#database-tests)); CI runs them for real.
- Test data and credentials are fictional. Never use real personal data or real secrets in tests or fixtures.

## Documentation

Update the docs in the same PR as the change they describe: the nearest `README.md`, the relevant page under [`docs/`](docs/README.md), a runbook when you change how something runs, and a new ADR for a new architectural decision. Link to the single page that owns a topic instead of copying it.

## Secrets and private data

Never commit `.env*` files (except `.env.example`), anything under `.secrets/`, tokens, keys, or personal data. gitleaks runs in pre-commit and in CI. See [`SECURITY.md`](SECURITY.md) for how to report a vulnerability.

## AI agents

Claude Code sessions follow [`CLAUDE.md`](CLAUDE.md), the nested `CLAUDE.md` files, the agents under `.claude/agents/` and the workflows in [`docs/workflows/`](docs/workflows/quick-changes.md) ([ADR-0019](docs/adr/0019-claude-code-development-workflow.md)). A guard hook blocks the forbidden actions (pushes to `main`/`dev`, force pushes, secret reads, edits of protected baselines and settings). Agents hold to the same rules as people: worktree, small branch, blast-radius checks, PR into `dev`.

## License

The repository has no license yet; the owner has not chosen one. Until a `LICENSE` file is added, all rights are reserved, so ask before reusing the code elsewhere.
