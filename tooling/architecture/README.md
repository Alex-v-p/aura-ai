# Architecture checks

Manifests and validators for Aura's architecture rules. Run them with `uv run python` (PyYAML comes from the uv environment); they need no network and work the same from PowerShell and Git Bash.

## Run everything

```bash
uv run python tooling/architecture/check.py                  # all checks, readable output
uv run python tooling/architecture/check.py --json           # one JSON object
uv run python tooling/architecture/check.py --base origin/dev
uv run python tooling/architecture/check.py --only protected-paths,repository-shape
uv run python tooling/architecture/check.py --list
```

`check.py` discovers every `validate-*.py` here (the check name is the file name without `validate-` and `.py`), runs them, and exits `0` when every check passed or skipped, `1` otherwise, `2` on a usage error (unknown `--only` name, bad flag). `--json` prints `{"status": "passed|failed", "checks": [{"check", "status", "messages"}]}`; a validator that prints no JSON, or exits nonzero, counts as failed.

`--base` (a ref or a raw SHA) goes to the base-ref checks only (`--list` marks them). Without it they use `origin/dev`, else `HEAD~1`. A `--base` that does not resolve (not fetched, or the all-zero SHA of a new-branch push) falls back to `HEAD~1` and says so in the message; when nothing resolves (a single-commit clone) they report `skipped` with the reason, never `passed`. CI passes the PR base with full history (`fetch-depth: 0`). Base-ref checks diff the merge base of the base and HEAD against the working tree, so they see committed, uncommitted and untracked changes.

The architecture tests: `uv run pytest tooling/architecture/tests -q`.

## Checks

| Check | What fails it | Inputs |
|---|---|---|
| `adr-index` | A `docs/adr/NNNN-*.md` not linked from `docs/adr/README.md` and from the architecture handover's ADR list, or a link to an ADR that does not exist | `docs/adr/`, handover |
| `generated-sync` (base-ref) | `contracts/openapi/*-v1.yaml` changed but its generated frontend client did not. The full regeneration diff is the Nx `check-generated` target (`pnpm nx run-many -t check-generated` in `frontend/`), which CI runs | — |
| `import-boundaries` | Core domain code importing providers or another domain's internals | `dependency-rules.yaml`, `imports.py` |
| `module-registry` | `modules.yaml` roots, kinds, public APIs and declared dependencies not matching the real import graph | `modules.yaml`, `dependency-rules.yaml` |
| `module-size` | A `services/*/src` file or thin entrypoint growing past its line budget or recorded ceiling | `size-ratchet.yaml` |
| `observability` | A component manifest under `services/*/resources/component-manifests/` breaking the catalogue rules or its typed metric contract | `observability-rules.yaml` |
| `protected-paths` (base-ref) | A protected path changed without a human acknowledgement (below) | `protected-paths.yaml` |
| `repository-shape` | A top-level path Git would commit that is not in `ALLOWED_TOP_LEVEL`, or a global `helpers`/`managers`/`models`/`utils` directory. Ignored local state (`.venv`, `.env`) never counts. A new top-level directory needs an accepted ADR | — |
| `service-isolation` | Core importing Observatory implementation or the reverse | `dependency-rules.yaml` |

Frontend product boundaries are enforced by `@nx/enforce-module-boundaries` in `frontend/eslint.config.mjs` (every project is tagged `scope:*`); run `pnpm nx lint <project>` in `frontend/`.

## Protected paths

`protected-paths.yaml` lists `contracts/**`, `evaluations/golden-results/**`, `evaluations/**/baselines/**`, `evaluations/**/*baseline*.yaml` and `evaluations/**/*threshold*.yaml`. A change to any of them since the base passes only when:

- a commit on the branch (merge base..HEAD) has the trailer `Protected-Change-Ack: <reason>` in its last paragraph, or
- the environment sets `AURA_PROTECTED_CHANGE_ACK=<reason>` (CI sets it from the PR label `protected-change-approved`, and on pushes to `dev`/`main`), or
- every changed protected path is a contract file **added** under a version directory (`contracts/.../vN/`) that does not exist at the merge base. A new version is the prescribed non-breaking route. Editing or deleting an existing version, adding a file to an existing version, `contracts/openapi/*`, `contracts/tests/**`, or any evaluation baseline/threshold always needs an acknowledgement.

The acknowledgement records that a human approved the change; it never makes weakening a threshold or baseline acceptable. Never remove a pattern to make the check pass.

## Validator contract

Each validator prints one JSON object `{"status": "passed|failed|skipped", "check": ..., "messages": [...]}` and exits `0` for passed/skipped, `1` for failed. `skipped` means the thing checked does not exist (with the reason); it is not a pass. Shared helpers (`emit`, `read_yaml`, `path_matches`, base-ref resolution and diffs) live in `common.py`. A new `validate-<name>.py` is picked up by `check.py` automatically; add it to `BASE_REF_CHECKS` in `check.py` if it takes `--base`.

The archived work-item flow (`docs/history/work-items/`) has no validators any more; evidence files that quote the old `python3 tooling/architecture/validate-*.py --work-item ...` commands are frozen history and are not re-run.
