# Architecture enforcement

Aura applies four layers:

1. `CLAUDE.md` files, the agents in `.claude/agents/`, and skills guide behavior.
2. The Claude Code guard hook (`.claude/hooks/guard.mjs`) blocks forbidden actions (protected branches, force pushes, secrets, protected evaluation baselines) before a tool call runs.
3. Machine-readable manifests and Python validators reject invalid repository state.
4. Branch protection, required checks, and CODEOWNERS provide the final merge boundary when configured.

The manifests under `tooling/architecture/` define modules that actually exist, path ownership, critical paths, and dependency rules. Archived work items in `docs/history/work-items/` may still be passed to the validators with `--work-item`. Governance, architecture, contracts, golden results, baselines, security policies, and CI are protected from ordinary workers.

Run the full current suite with:

```bash
python3 -m unittest discover -s tooling/architecture/tests -v
python3 tooling/architecture/validate-repository-shape.py
python3 tooling/architecture/validate-import-boundaries.py
python3 tooling/architecture/validate-service-isolation.py
python3 tooling/architecture/validate-frontend-boundaries.py
python3 tooling/architecture/validate-contract-changes.py
python3 tooling/architecture/validate-generated-sync.py
python3 tooling/architecture/validate-observability.py
python3 tooling/architecture/validate-baseline-protection.py
```

A missing subsystem is reported as `skipped` with a reason. The no-argument
observability command validates the complete component-manifest catalogue;
passing `--work-item` additionally checks that work item's declared affected
components, metrics, evaluators, and capture policy. This is intentionally
distinct from passing an architecture check. Import, frontend, generated-client,
and instrumentation enforcement becomes substantive as their source roots and
manifests appear.

Hooks cannot see every hosted or specialized tool and may be untrusted or time out. Command rules govern commands outside the sandbox, not arbitrary file edits. Neither mechanism replaces validators or protected-branch settings.
