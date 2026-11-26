# Architecture enforcement

Aura enforces its architecture in four layers, from earliest to last:

1. **Guidance.** `CLAUDE.md` (root and nested), the agents in `.claude/agents/` and the skills tell every session the rules before it writes anything.
2. **The guard hook.** `.claude/hooks/guard.mjs` (Claude Code) blocks forbidden actions before a tool call runs: pushes to protected branches, force pushes, merges, reading or editing secrets, edits to `.claude/settings*.json` and to protected evaluation baselines, and it runs gitleaks before commits, pushes and PRs.
3. **Validators.** Machine-readable manifests under `tooling/architecture/` (the modules that actually exist, dependency rules, module size ceilings, protected paths) and Python validators that reject invalid repository state. `tooling/architecture/check.py` runs them all.
4. **CI.** `.github/workflows/ci.yml` ([ADR-0020](../adr/0020-continuous-integration.md)) runs the validators with `--strict-base` plus the full verify on every PR; `ci-ok` is the one status to require once the owner enables branch protection (until then CI informs but does not block), and protected paths need the `protected-change-approved` label after the review `.github/CODEOWNERS` requires.

Commands for every layer are in [`checks.md`](checks.md).

```powershell
uv run python tooling/architecture/check.py               # every validator
uv run python tooling/architecture/check.py --list        # adr-index, frontend-tags, generated-sync, import-boundaries, module-registry, module-size, observability, protected-paths, repository-shape, service-isolation
uv run python tooling/architecture/check.py --only import-boundaries,service-isolation
uv run pytest tooling/architecture/tests                  # the validators' own tests
```

PyYAML, which the validators need, is a dev dependency (`uv sync --dev` installs it); call them through `uv run python`, not `python3`.

A missing subsystem is reported as `skipped` with a reason. The observability
check validates the complete component-manifest catalogue. Import, frontend, generated-client,
and instrumentation enforcement becomes substantive as their source roots and
manifests appear.

The guard hook sees only Claude Code tool calls: a commit made by hand or by another tool never passes through it. It is a guard rail, not the boundary; the validators and the required CI check are.
