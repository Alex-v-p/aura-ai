# Quick changes (local sessions)

How a chat on a developer's own machine (Claude desktop app, VS Code extension or CLI) works. The SessionStart hook (`.claude/hooks/session-mode.mjs`) loads this file into every local session; web app sessions, and local sessions asked to orchestrate (several slices, a redesign wave), use [`orchestration.md`](orchestration.md) instead. The shared rules in the root `CLAUDE.md` (architecture rules, checks, worktrees, git, test logins) apply to both.

A local chat is for simple, actionable results, fast. The developer asks; you answer or make the change yourself, in this session.

## The loop

1. **Find.** Locate the files with Grep/Glob and read only the part you need. Use the recipe below to know which doc section to open. Search the architecture handover by section (`§11.4`), don't read it whole.
2. **Edit.** Never in the main checkout: `node scripts/wt.mjs new <name>` gives you a worktree from fresh `origin/dev` (unless you're already in your own). Touch only this task's files and never discard changes you didn't make.
3. **Check.** `node scripts/check-changed.mjs`: ruff and the tests next to changed Python files, vitest and `nx lint` for changed frontend projects, the architecture validators when `tooling/architecture/` changed, the hook and script tests. Run the validator that matches a boundary you touched (`uv run python tooling/architecture/validate-<name>.py`). Fix what fails in your files; report failures elsewhere instead of fixing them. No full suites: CI runs them on the PR.
4. **Look.** A visible change: open it in the browser pane on the worktree's own dev port, signed in as the role that uses it (test logins in `CLAUDE.md`), at 375 and 1280 px.
5. **Report.** A few lines: what changed, where (clickable paths), the branch and PR when there is one, and a **"Not verified:"** list. Then `node scripts/wt.mjs rm <name>` once the branch is pushed or no longer needed.

Not in a local chat unless asked: parallel agents (`implementer`, `reviewer`, `ux-evaluator`), resetting the shared local stack. Commit, push the work branch and open its PR into `dev` (`create-pr`) when the developer asks or the change is clearly finished.

## Recipes

| Change | Read (minimum) | Check | Too big for a quick chat when |
| --- | --- | --- | --- |
| **UI tweak** (spacing, a variant, a component state) | The `ui-design` skill and the design artifact screen; the `docs/design/` section you touch | `check:changed`; browser at 375/1280 px | it needs a new page, a new shared UI primitive or a new design token |
| **Text or copy** | The screen in the design artifact; `docs/architecture/terminology.md` for product terms | `check:changed` | the wording is a product decision: log it and take the safest default |
| **Bug fix** | The failing file and its callers; `module-boundaries.md` only if code moves between layers | `check:changed`; the matching validator | the cause spans services or needs a migration |
| **Backend use case or API** | The domain's `public.py`, the contract in `contracts/`, the handover section for that engine or domain | `check:changed`; `validate-import-boundaries.py`, `validate-contract-changes.py` | it changes a contract version, adds a module, or crosses Core/Observatory |
| **Docs or config** | The doc map in `CLAUDE.md` | `check:changed` | it renames or moves files other docs point to: suggest `drift-checker` |

## Handing over

When a task is too big (more than about five files, a migration, a contract version, a new page, a redesign), say so in one line and offer a handover prompt instead of starting. The prompt, ready to paste into an orchestrating session:

```
Goal: <one sentence>
Where: <services/libs, files and design-artifact screens found so far>
Constraints: <architecture rules, contracts and ADRs that matter>
Open points: <questions still open>
Done when: <the acceptance check>
```
