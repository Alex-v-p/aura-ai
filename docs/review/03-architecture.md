# 03 — Architecture decisions and boundary adherence

Scope: ADRs, boundary rules, module layout, contracts and architecture tooling. Findings were produced by a finder and then adversarially re-checked against the code (file existence, line counts, validator logic, grep). The Codex agent setup is being replaced by another session and is mentioned only where architecture tooling depends on it.

## What's good

- Core/Observatory isolation holds: no `aura_observatory` import under `services/aura-core/src`, no `aura_core` import under `services/aura-observatory/src`. Rules live in `tooling/architecture/dependency-rules.yaml` (`service.observatory-no-core-implementation`, `service.core-no-observatory`) and are checked by `validate-service-isolation.py`.
- Machine-enforced boundaries exist for backend and frontend: `validate-import-boundaries.py` (provider imports and cross-domain `adapters`/`persistence` imports from `domains/**`), `validate-frontend-boundaries.py`, `validate-service-isolation.py`.
- Contracts are versioned: `contracts/telemetry/v1` and `v2`, `contracts/evaluation/v1`, `contracts/openapi/`, plus contract tests under `contracts/tests`. Observatory tests validate real payloads against the v1 telemetry schema (`services/aura-observatory/tests/test_aura0078_contract.py`).
- ADRs 0012-0018 are contiguous and `docs/adr/README.md` explains the reserved 0001-0011 range. The research fetchers are separate deployables.

## Findings

### ARCH-6 — Telemetry v2 and event contracts are not schema-validated against real emitters
**Priority:** med · **Effort:** M · **Touches:** `contracts/tests/`, `services/aura-core/tests/`, `services/aura-observatory/tests/`, `contracts/README.md`, `tooling/architecture/validate-contract-changes.py`

**Problem.** Both services hand-mirror the envelope: Core `services/aura-core/src/aura_core/platform/telemetry.py` (`_METADATA_OBSERVATION_V2_SCHEMA_URL`, line 2214) and Observatory `services/aura-observatory/src/aura_observatory/otlp.py` (`_V2_SCHEMA_URL`, line 38). Observatory tests load the v1 schema (`test_aura0078_contract.py`, `SCHEMA_PATH`), but for v2 the only references are a `schemaUrl` suffix assertion (`services/aura-core/tests/test_telemetry.py:2625`) and a string literal in `test_aura0088_comparison.py:809`. No test validates a Core-emitted v2 envelope against `contracts/telemetry/v2/*.schema.json`, and `jsonschema` is used by only one contract test (`contracts/tests/test_aura0117_run_evidence_contract.py`). `contracts/events/*` has no emitter-to-schema check found.
**Recommendation.** Add a test that builds a v2 envelope through the real Core emitter, validates it with jsonschema against `contracts/telemetry/v2`, then feeds it through Observatory ingest. Repeat for `contracts/events/*`. Add `contracts/README.md` with the version-bump rule and have `validate-contract-changes.py` enforce it.
**Reproduce / test.** The new tests are the reproduction; they should fail if the Core emitter and the v2 schema diverge.

### ARCH-9 — Architecture validators depend on work items and nothing runs them automatically
**Priority:** med · **Effort:** M · **Touches:** `tooling/architecture/` (`validate-work-item.py`, `validate-changed-paths.py`, `validate-contract-changes.py`, `common.py`, `README.md`, new `run_all.py`)

**Problem.** `validate-contract-changes.py` fails with "Contract changes require a valid work item" when none resolves (`resolve_work_item`). `validate-changed-paths.py` and `validate-work-item.py` are built entirely on work items, and `modules.yaml` carries `source_work_item: AURA-0016`. There is no `.github`, so no validator runs unless someone remembers to.
**Recommendation.** Add one entrypoint (for example `py tooling/architecture/run_all.py --changed`) running the work-item-independent validators: import boundaries, frontend boundaries, service isolation, repository shape, module registry. Make the work-item validators optional or retire them, and let `validate-contract-changes.py` run without a work item. Keep `path-ownership.yaml` for slice ownership (superseded at synthesis: GOVE-5 in [01-governance.md](01-governance.md) deletes it, slice ownership lives in [README.md](README.md); the frontend-boundaries validator is deleted per GOVE-4, so it is not part of the entrypoint). Coordinate with the session replacing the Codex setup.

### ARCH-3 — "Thin entrypoints" rule is prose-only and Core entrypoints hold logic
**Priority:** med · **Effort:** L · **Touches:** `services/aura-core/src/aura_core/entrypoints/worker/app.py`, `services/aura-core/src/aura_core/entrypoints/api/state.py`, `services/aura-core/src/aura_core/bootstrap/**`, `tooling/architecture/validate-import-boundaries.py`, `tooling/architecture/dependency-rules.yaml`

**Problem.** `dependency-rules.yaml` rule `core.thin-entrypoints` is only a `policy:` string. `entrypoints/worker/app.py` is 1582 lines: `_verify_memory_trace_links`, `_memory_context`, `_is_terminal_settlement`, `_memory_error_class`, `emit_memory_activity` (line 476, about 170 lines), `_resume_approval` (line 785, about 140 lines), `_retry_delay`, and `run_forever` (line 970 to 1553, about 580 lines of composition). `entrypoints/api/state.py` is 1094 lines.
**Recommendation.** Move `run_forever` composition to `bootstrap/` (e.g. `worker_runtime.py`), keeping `app.py` as `main()` plus consumer loops. Move memory-activity and approval-resume logic behind public domain APIs. Add a mechanical check (size ceiling and forbidden imports for `entrypoints/**`).

### ARCH-4 — 3-5k-line modules undermine public-API boundaries and parallel work
**Priority:** med · **Effort:** L · **Touches:** `services/aura-core/src/aura_core/domains/execution/runs/service.py` (5143 lines), `services/aura-observatory/src/aura_observatory/evaluation_api.py` (4536), `services/aura-core/src/aura_core/platform/telemetry.py` (4138), `services/aura-core/src/aura_core/bootstrap/conversation_uow.py` (3026), `services/aura-core/src/aura_core/domains/knowledge/documents/public.py` (2554), `services/aura-core/src/aura_core/domains/knowledge/research/public.py` (2547), `tooling/architecture/modules.yaml`

**Problem.** Line counts verified. `public.py` files of about 2.5k lines mean the public API is the whole implementation, and parallel slices will collide on these files.
See also: BACK-3 in [04-backend-quality.md](04-backend-quality.md) (same issue, merged).
**Recommendation.** Convert each to a package whose `__init__.py` re-exports the current public names (e.g. `runs/{service,leases,resume,settlement}.py`, `telemetry/{envelope,v1,v2,exporters}.py`), one file per slice. Add a size-ratchet warning to the validators.

### ARCH-5 — Observatory ports/adapters split leaks private names
**Priority:** med · **Effort:** M · **Touches:** `services/aura-observatory/src/aura_observatory/adapters/evaluation_orchestration.py`, `services/aura-observatory/src/aura_observatory/evaluation_orchestration.py`, `services/aura-observatory/src/aura_observatory/query.py`, `services/aura-observatory/src/aura_observatory/adapters/query.py`, `tooling/architecture/dependency-rules.yaml`

**Problem.** Parallel pairs exist (`query.py` 3906 lines vs `adapters/query.py` 4035; `evaluation_orchestration.py` vs `adapters/evaluation_orchestration.py`). The adapter imports `_deterministic_attempt_id`, `_deterministic_cancel_id`, `_deterministic_job_id`, `_deterministic_uuid` (lines 38-41) with `pyright: ignore[reportPrivateUsage]`; there are 12 such ignores across Observatory source.
**Recommendation.** Promote these helpers into a public module with honest names, delete the ignores, then group Observatory into packages and add an adapter-uses-public-ports rule.

### ARCH-1 — ADR 0001-0011 are planned but absent
**Priority:** med · **Effort:** M · **Touches:** `docs/adr/`, `docs/adr/README.md`, `docs/architecture/aura-ai-architecture-handover.md`

**Problem.** `docs/adr/README.md` ("Numbering and authority") says 0001-0011 are not present in a "documentation-only repository snapshot", which is stale. The handover tree (around lines 2423-2433) names 0001-0011 (modular monolith, Observatory separation, async telemetry, and others) and section 20.1 says they stay reserved. The core decisions have no citable record.
**Recommendation.** Write short retroactive ADRs (status "Accepted (retroactive)") from text the handover already contains, update the README table and drop the stale wording.

### ARCH-8 — Only part of the Core layering rules is enforced
**Priority:** low · **Effort:** S · **Touches:** `tooling/architecture/validate-import-boundaries.py`, `tooling/architecture/dependency-rules.yaml`, `tooling/architecture/tests/`

**Problem (corrected).** `validate-import-boundaries.py` does enforce no provider imports and no cross-domain `adapters`/`persistence` imports from `domains/**`. It does not check that domains avoid `aura_core.bootstrap` and `aura_core.entrypoints`; `core.bootstrap-composition-only` is prose. The finder's database-per-service claim was not verified and is dropped.
**Recommendation.** Add the domain-to-bootstrap/entrypoints check plus a test in `tooling/architecture/tests/`.

### ARCH-2 — Handover ADR index omits ADR-0018
**Priority:** low · **Effort:** S · **Touches:** `docs/architecture/aura-ai-architecture-handover.md`, `docs/architecture/repository-structure.md`, `tooling/architecture/validate-repository-shape.py`

**Problem.** `docs/adr/README.md` lists ADR-0018, but handover section 20.1 ends at ADR-0017 (line 2562).
**Recommendation.** Add ADR-0018 there, sweep the other architecture docs for ADR lists, and add a check that each `docs/adr/NNNN-*.md` is linked from README and handover.

### ARCH-7 — Tests named after work-item numbers
**Priority:** low · **Effort:** M · **Touches:** `contracts/tests/test_aura*.py`, `services/aura-core/tests/test_aura*.py`, `services/aura-observatory/tests/test_aura*.py`, `tooling/architecture/*.yaml`

**Problem.** About 105 test files across the service test directories carry `aura00NN` names (plus several in `contracts/tests`); for example `test_aura0078_isolation_and_migrations.py` is the isolation test.
**Recommendation.** Rename by `git mv` only, then update references in tooling and docs. See also: REPO-4, TEST-10, DEPL-8 (one rename slice in [README.md](README.md); synthesis recount: 139 tracked `test_aura0*` files).


## Suggested slices

1. **Contract and ADR hygiene.** ARCH-6, ARCH-1, ARCH-2. Owns `contracts/**`, `docs/adr/**`, the handover, new contract tests. No dependencies.
2. **Architecture tooling.** ARCH-9, ARCH-8, ARCH-7 (tooling references). Owns `tooling/architecture/**` and test renames. Coordinate with the Codex-replacement session.
3. **Structural refactors.** ARCH-3, ARCH-4, ARCH-5. Owns the named service source files; one file per sub-slice. Should follow slice 2 so ratchet checks exist.

## Rejected during verification

None rejected outright. ARCH-6, ARCH-8, ARCH-9, ARCH-3, ARCH-1 and ARCH-4 were narrowed or re-prioritised from the finder's claims.
