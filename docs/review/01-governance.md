# 01 — Rules and governance

Scope: the architecture validators and manifests in `tooling/architecture/` and how they are (not) enforced. Findings were produced by a finder and then adversarially re-checked against the code (validators, manifests, `frontend/eslint.config.mjs`, project.json files, evidence JSON). The Codex setup (`.codex/`, `.agents/`, `AGENTS.md`, `work-items/`) is being replaced by another session and is only referenced where validators depend on it.

## What's good

- The structural validators (import boundaries, service isolation, frontend boundaries, repository shape, module registry, generated sync) are small, stdlib plus PyYAML, deterministic, and emit JSON with a nonzero exit on failure, so they are easy to wire into a hook (`tooling/architecture/common.py:emit`).
- `tooling/architecture/validate-module-registry.py` is a real consistency check: it resolves relative imports from module identity and requires every `.py` under `aura_core` to belong to exactly one source set (`modules.yaml`, 313 root entries).
- Product boundaries exist in two layers: `frontend/eslint.config.mjs` (`@nx/enforce-module-boundaries` with `scope:aura|observatory|shared` depConstraints; all libs carry scope tags in their `project.json`) and `tooling/architecture/dependency-rules.yaml` for Python.
- `evaluations/**/*threshold*.yaml` and golden/baseline patterns in `tooling/architecture/critical-paths.yaml` (`baseline_permission: true`) protect eval thresholds and baselines. That intent is worth keeping. `validate-observability.py:catalogue_errors` is a real telemetry-contract consistency check.

## Findings

### GOVE-1 — Work-item validators are Codex-flow ceremony and should go with the work-item system
**Priority:** high · **Effort:** M · **Touches:** `tooling/architecture/validate-work-item.py`, `tooling/architecture/validate-changed-paths.py`, `tooling/architecture/common.py`, `tooling/architecture/tests/test_hooks.py`, `tooling/architecture/tests/test_common.py`, `work-items/schema/**`

**Problem.** `validate-work-item.py`, `validate-changed-paths.py` and the work-item halves of `validate-contract-changes.py` and `validate-baseline-protection.py` only enforce Codex process: a valid `AURA_WORK_ITEM`, allowed/forbidden paths, `required_agents.implementation` containing `contract_steward` or `test_evaluation_engineer`, `human_approval_required`. With no work item they fail closed ("Protected changes require a valid work item"). The dependency lives in `common.py` (`resolve_work_item`, `validate_schema`, `validate_document`, `repository_reference_errors`, `semantic_work_item_errors`, `critical_path_errors`, `scope_errors`, hook helpers `hook_input`, `hook_block`, `continuation`, `extract_patch_paths`, `likely_write_command`) and in the four `work-items/schema/*.schema.json` files.

**Recommendation.** Delete `validate-work-item.py` and `validate-changed-paths.py`; delete the work-item, scope, schema and hook helpers from `common.py`, keeping `emit`, `read_yaml`, `norm_path`, `path_matches`, `git_changed_paths`. Delete `work-items/schema/**` together with `work-items/` (coordinate with the session removing `.codex/`/`.agents/`). Remove `tests/test_hooks.py` and the `test_common.py` cases for removed helpers. Keep the remaining checks (GOVE-4) working without a work item. Do not weaken the protections themselves (see GOVE-2).

### GOVE-2 — Contract and baseline protection guard real risks but are tied to the work item and to uncommitted diffs
**Priority:** high · **Effort:** M · **Touches:** `tooling/architecture/validate-baseline-protection.py`, `tooling/architecture/validate-contract-changes.py`, `tooling/architecture/critical-paths.yaml`, `tooling/architecture/common.py`

**Problem.** The risks are real (editing `contracts/**` without regenerating clients; weakening `evaluations/research/release-thresholds.yaml`). Two flaws: (1) authorization comes only from a work item (`contracts.changes_allowed`, `baseline_changes_allowed`, `human_approval_required`); (2) both use `common.git_changed_paths`, which runs `git diff --name-only HEAD` plus untracked files, so on a clean committed branch they report "skipped". `deploy/compose/e2e/governed-research/integration-evidence-v1.json` already records "has no uncommitted paths to validate".

**Recommendation.** Merge into one small `validate-protected-paths.py` taking `--base` (default `origin/dev`) and using `git diff --name-only <base>...HEAD`. If protected paths changed, require a visible human acknowledgement (e.g. `Protected-Change: <reason>` trailer) or, for contracts, that generated clients changed too. Keep every protected pattern.

**Reproduce / test.** On a clean branch with a committed change to `contracts/**`, run `py tooling/architecture/validate-contract-changes.py`; it reports `skipped`. Add a test with a temp git repo and a base ref that must fail without the acknowledgement.

### GOVE-3 — Nothing runs the validators: no CI, no pre-commit, no scripts
**Priority:** high · **Effort:** M · **Touches:** `tooling/architecture/check.py` (new), `tooling/architecture/README.md`, `pyproject.toml`, `.pre-commit-config.yaml` (new), `.github/workflows/architecture.yml` (new)

**Problem.** There is no `.github`, `.pre-commit-config.yaml` or `justfile`, and no `package.json`, `project.json` or `pyproject.toml` references `tooling/architecture`. `pyproject.toml` `[tool.pytest.ini_options] testpaths` lists only `services/aura-core/tests`, so `tooling/architecture/tests` never run. `validate-repository-shape.py:ALLOWED_TOP_LEVEL` allow-lists `.github`, `.pre-commit-config.yaml`, `justfile`, `CODEOWNERS`, `SECURITY.md` that do not exist. README commands use `python3`, a Store stub on this machine.

**Recommendation.** Add one `tooling/architecture/check.py` that runs the kept validators and the architecture tests and prints a combined result; expose it as a pnpm/Nx script and a pre-push hook, and add a PR workflow to `dev`. Rewrite the README command block with `py` / `uv run`.

### GOVE-7 — Python boundary checks are shallow and miss uncovered services
**Priority:** med · **Effort:** M · **Touches:** `tooling/architecture/validate-import-boundaries.py`, `tooling/architecture/validate-service-isolation.py`, `tooling/architecture/validate-module-registry.py`, `tooling/architecture/common.py`, `tooling/architecture/dependency-rules.yaml`, `tooling/architecture/tests/test_modules.py`

**Problem.** `validate-import-boundaries.py:imported_names` only takes `ast.ImportFrom` with `node.module` and compares absolute prefixes, so `from ..providers.x import Y` (relative, `level>0`) and `from aura_core import providers` are not flagged. Rules are hard-coded rather than read from `dependency-rules.yaml`; `core.thin-entrypoints` and `core.bootstrap-composition-only` are policy text only. `validate-service-isolation.py:scan` is a line-start regex over only `services/aura-core` and `services/aura-observatory`; the two fetcher services are never checked for importing `aura_core`/`aura_observatory`.

**Recommendation.** One AST-based `validate-python-boundaries.py` that resolves relative imports (reuse the resolver in `validate-module-registry.py`, moved into `common.py`), reads forbidden imports from `dependency-rules.yaml`, and covers all four services; or adopt import-linter. Mark policy-only rules as documentation.

**Reproduce / test.** Fixture under a temp `domains/<x>/` with `from ..providers.foo import Bar` and `from aura_core import providers` should fail; a fetcher module with `import aura_core` must be rejected. Put tests in `tooling/architecture/tests`.

### GOVE-4 — Per-validator verdict: keep, simplify, delete
**Priority:** med · **Effort:** S · **Touches:** `tooling/architecture/validate-frontend-boundaries.py`, `tooling/architecture/validate-generated-sync.py`, `tooling/architecture/validate-repository-shape.py`, `tooling/architecture/tests/test_repository_shape.py`

**Problem.** KEEP: import-boundaries, service-isolation, module-registry, observability catalogue. DELETE: work-item and changed-paths (GOVE-1). MERGE: contract + baseline (GOVE-2). SIMPLIFY: `validate-frontend-boundaries.py:scan` is a substring grep that duplicates `@nx/enforce-module-boundaries` in `frontend/eslint.config.mjs` (all libs are tagged). `validate-generated-sync.py` has `GENERATED_ROOTS` entries under `packages/python/*` that do not exist, and errors when generated output changes without a contract change (fires on legitimate generator upgrades); the Nx `check-generated` target in `frontend/libs/platform/*/project.json` already does a real regeneration diff. `validate-repository-shape.py` is a fragile allow-list.

**Recommendation.** Delete the frontend validator and rely on Nx lint (verify untagged apps/storybook projects). In generated-sync drop the reverse-direction branch and `packages/python/*`, or replace it with `check-generated`. Replace repository-shape with a short real list or delete it.

### GOVE-5 — `path-ownership.yaml` models Codex agent roles
**Priority:** med · **Effort:** S · **Touches:** `tooling/architecture/path-ownership.yaml`, `tooling/architecture/common.py`, `tooling/architecture/README.md`

**Problem.** Entries map patterns to Codex roles (`core_worker`, `contract_steward`, `platform_worker`, `delivery_lead`, ...) plus `architectural_owner`. It lists paths that do not exist (`satellites/**`, `infra/**`, `packages/python/**`). Correction to the finder: it is read, but only by the work-item path `common.py:scope_errors`, which goes away in GOVE-1.

**Recommendation.** Delete after GOVE-1. If ownership info is still wanted, write a short docs table by area, not role names.

### GOVE-6 — `critical-paths.yaml` mixes baseline protection with Codex/governance paths
**Priority:** med · **Effort:** S · **Touches:** `tooling/architecture/critical-paths.yaml`, `tooling/architecture/common.py`

**Problem.** Entries for `.codex/**`, `.agents/**`, `**/AGENTS.md`, `CODEOWNERS`, `.github/workflows/**` and the `change_classes` vocabulary are consumed only by `common.critical_path_errors` against work-item `change_class`. Only `baseline_permission: true` entries feed a real check. `**/*security*policy*` and `**/*permission*policy*` match no real file.

**Recommendation.** Reduce to a flat `protected:` list (`contracts/**`, `evaluations/golden-results/**`, `evaluations/**/baselines/**`, `evaluations/**/*baseline*.yaml`, `evaluations/**/*threshold*.yaml`) consumed by the merged check. Keep `release-thresholds.yaml` covered and do not touch thresholds themselves.

### GOVE-8 — `modules.yaml` is a 3,378-line hand-maintained registry
**Priority:** med · **Effort:** L · **Touches:** `tooling/architecture/modules.yaml`, `tooling/architecture/validate-module-registry.py`, `tooling/architecture/tests/test_modules.py`

**Problem.** 313 module roots, 67 with `source_files`, metadata `source_work_item: AURA-0016` / `integrated_from: AURA-0015`. `validate_manifest` requires every file under `aura_core` in exactly one source set, so any new or moved file breaks the check until the YAML is hand-edited. It currently passes.

**Recommendation.** Prefer deriving the import graph automatically and keeping `modules.yaml` as a coarse list of roots without per-file `source_files`; otherwise add a regenerate mode. Remove work-item metadata either way.

### GOVE-9 — `validate-observability.py` hard-codes component names and work-item coupling
**Priority:** low · **Effort:** M · **Touches:** `tooling/architecture/validate-observability.py`, `tooling/architecture/tests/test_validate_observability.py`, `tooling/architecture/tests/test_observability.py`

**Problem.** 603 lines; `OBSERVATORY_TYPED_COMPONENTS`, `RUNNER_ALLOWED_DEPENDENCIES`, `RUNNER_ALLOWED_LABEL_VALUES` and the `aura.evaluation.runner` special case require a Python edit per component. `work_item_errors` only serves the work-item flow; `catalogue_errors` is worth keeping.

**Recommendation.** Remove `work_item_errors` and `--work-item`, run `catalogue_errors` unconditionally, move typed-component lists into manifests. Do not loosen any metric or evaluator requirement.

### GOVE-10 — Docs and evidence still use removed commands with `python3`
**Priority:** low · **Effort:** S · **Touches:** `tooling/architecture/README.md`, `docs/development/**`

**Problem.** `tooling/architecture/README.md` "Common commands" lists `python3 ... validate-work-item.py` and `--work-item work-items/archived/AURA-0001.yaml`. `deploy/compose/e2e/governed-research/integration-evidence-v1.json` (`requestedCommand` entries) records the same strings as frozen evidence.

**Recommendation.** After GOVE-1 to GOVE-3, rewrite the README around `check.py` with `py`/`uv run`; leave the evidence JSON untouched and ensure nothing re-runs its commands. See also: TEST-4 in [06-tests-evals.md](06-tests-evals.md); if evidence files move off `work-items/`, they move byte-identical and only their readers change.

## Suggested slices

1. **Governance tooling rewrite** — GOVE-1, GOVE-2, GOVE-4, GOVE-5, GOVE-6, GOVE-9, GOVE-10 (and GOVE-3 entrypoint). Owns `tooling/architecture/**` except boundary scripts, `work-items/schema/**`. Depends on the session removing `.codex/`/`.agents/`/`work-items/`.
2. **Boundary validators** — GOVE-7, GOVE-8. Owns `validate-import-boundaries.py`, `validate-service-isolation.py`, `validate-module-registry.py`, `modules.yaml`, `dependency-rules.yaml`, `tests/test_modules.py`. Should land before or be merged with slice 1's `common.py` cleanup; agree on who edits `common.py` first.
3. **Enforcement wiring** — GOVE-3. Owns `pyproject.toml` testpaths, `.pre-commit-config.yaml`, `.github/workflows/architecture.yml`. Depends on slices 1 and 2 and on the repo-structure review area for CI.

## Rejected during verification

- None rejected. Corrections: GOVE-5 "nothing reads it" was inaccurate (only `common.scope_errors` does); GOVE-4 frontend-validator deletion needs a check that every project is tagged (libs are, apps/storybook not verified).
