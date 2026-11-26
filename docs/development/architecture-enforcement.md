# Architecture enforcement

Aura applies four layers:

1. `CLAUDE.md` files, the agents in `.claude/agents/`, and skills guide behavior.
2. The Claude Code guard hook (`.claude/hooks/guard.mjs`) blocks forbidden actions (protected branches, force pushes, secrets, protected evaluation baselines) before a tool call runs.
3. Machine-readable manifests and Python validators reject invalid repository state.
4. Branch protection, required checks, and CODEOWNERS provide the final merge boundary when configured.

The manifests under `tooling/architecture/` define the modules that actually exist, dependency rules, module size ceilings and protected paths. See [`checks.md`](checks.md) for every command.

Run the full current suite with:

```bash
uv run python tooling/architecture/check.py
uv run pytest tooling/architecture/tests
```

A missing subsystem is reported as `skipped` with a reason. The observability
check validates the complete component-manifest catalogue. Import, frontend, generated-client,
and instrumentation enforcement becomes substantive as their source roots and
manifests appear.

Hooks cannot see every hosted or specialized tool and may be untrusted or time out. Command rules govern commands outside the sandbox, not arbitrary file edits. Neither mechanism replaces validators or protected-branch settings.
