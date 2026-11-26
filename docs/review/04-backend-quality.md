# 04 — Backend code quality and consistency

Scope: the four Python services under `services/` (aura-core, aura-observatory, the two research fetchers) and the shared Ruff/pyright config in `pyproject.toml`. Findings were produced by a finder and then adversarially verified by opening the cited files and re-counting with grep; counts below are the verified numbers, not the finder's. No tests or tools were run beyond read-only grep/wc/diff.

## What's good

- One central Ruff and pyright configuration in `pyproject.toml` covers all services (`[tool.ruff]` line-length 100, py314, `select = E,F,I,B,UP`).
- aura-core has a central error layer in `services/aura-core/src/aura_core/entrypoints/api/errors.py` (`http_exception_handler`, `validation_exception_handler`, `unhandled_exception_handler`) emitting `application/problem+json` with stable codes. The generic 500 body does not leak internals.
- Typed configuration through pydantic settings in the two main services (`aura_core/platform/auth.py` `Settings`, `aura_observatory/settings.py` `Settings`).
- Predictable domain layout in aura-core (`domains/<area>/{public,repository,persistence,application}.py`) and an Observatory `ports.py` / `adapters/` split.
- Observatory uses one logging idiom (`_LOGGER = logging.getLogger(__name__)`) across 12 modules, and the observatory API handlers deliberately fail closed (503) with a trace id and no submitted values (`entrypoints/api/app.py`: `protected_runtime_problem`, `request_validation_problem`).
- The two fetchers share an identical bounded telemetry design.

## Findings

### BACK-2 — Silent `except Exception` handlers swallow errors and core has almost no logging
**Priority:** high · **Effort:** M · **Touches:** `services/aura-core/src/aura_core/platform/`, `services/aura-core/src/aura_core/domains/artifacts/generated/public.py`, `services/aura-core/src/aura_core/domains/automation/briefings/`, `services/aura-core/src/aura_core/bootstrap/*_uow.py`, `pyproject.toml`

**Problem.** There are 768 `except Exception` clauses in service sources. A grep for a clause immediately followed by `pass` / `continue` / `return` (optionally None/[]/False) finds 85 (the finder said "at least 36"). Examples: `domains/artifacts/generated/public.py` lines 483 (`except Exception: pass`), 552/660 (`result = None`), 778-874 (`outcome = "unknown"`); `bootstrap/conversation_uow.py` around 2516-2540 (`except Exception: return` in the telemetry helper and `_record_persona_configuration_rejection`); `domains/automation/briefings/context.py` lines 338, 383; `bootstrap/memory_uow.py` 1125 (comment says telemetry is advisory). Some are legitimately best-effort telemetry, but the same pattern covers business fallbacks. In aura-core only `entrypoints/scheduler/app.py` uses `logging.getLogger` (the finder also named `worker/app.py`; that is wrong). `entrypoints/api/errors.py:unhandled_exception_handler` does `del exc` and never logs, so unexpected failures leave no trace anywhere unless telemetry catches them.

**Recommendation.** Add one helper in `aura_core/platform` (a context manager or `best_effort(..., logger)`) that logs at WARNING with a bounded error class and replace silent sites first, starting with non-telemetry ones. Make `unhandled_exception_handler` log the exception with the trace id. Then triage remaining broad catches and consider enabling Ruff `BLE001`/`S110`/`SIM105` with a ratchet baseline (do not lower existing rules).

**Reproduce / test.** Force a failure in a swallowed telemetry call and assert a WARNING record is emitted; raise in a route and assert the unhandled handler logs once with trace id.

### BACK-1 — Core routes catch bare `Exception`, map ValueError/TypeError to 422 with `str(exc)`
**Priority:** med · **Effort:** M · **Touches:** `services/aura-core/src/aura_core/entrypoints/api/errors.py`, `services/aura-core/src/aura_core/entrypoints/api/routes/*.py`

**Problem.** Seven route modules each define their own `_error(exc)`: `routes/approvals.py`, `briefings.py`, `memories.py`, `notifications.py`, `reminders.py`, `tasks.py`, `workflows.py`. Each maps domain not-found/conflict classes to 404/409, then `(ValueError, TypeError)` to `HTTPException(422, str(exc))`, else a generic 500. There are 124 `except Exception` occurrences under `routes/` (finder said 68). Routes wrap service calls as `except Exception as exc: raise _error(exc) from exc` (e.g. `routes/tasks.py` lines 104, 118, 181). Consequences: a genuine bug raising TypeError/ValueError becomes a client 422 carrying an internal message; nothing is logged at the route; the mapping is copy-pasted. Note the generic 500 text is safe and the domain 404/409 mapping is correct, so the exposure is limited to the 422 path (hence med, not high).

**Recommendation.** Add a small shared domain-error base/registry (NotFound, Conflict, InvalidInput with a public message) in `entrypoints/api/errors.py`, register handlers once, make domain exceptions derive from or be registered with it, and delete the per-route helpers and try/except wrappers. Only an explicit public-safe exception type should produce 422; everything else reaches `unhandled_exception_handler` (which should log, see BACK-2). Keep status codes and bodies of existing domain mappings unchanged.

**Reproduce / test.** Make a service method raise `TypeError("internal detail")`; today the route returns 422 containing that text. Add a test per route family asserting 500 problem+json without internal detail, and that domain NotFound/Conflict still map to 404/409.

### BACK-3 — Monolithic modules (RunCoordinator and others over 3,000 lines)
**Priority:** high · **Effort:** L · **Touches:** `services/aura-core/src/aura_core/domains/execution/runs/`, `services/aura-core/src/aura_core/platform/telemetry.py`, `services/aura-core/src/aura_core/bootstrap/conversation_uow.py`, `services/aura-observatory/src/aura_observatory/{evaluation_api,query}.py`, `services/aura-observatory/src/aura_observatory/adapters/query.py`

**Problem.** Verified line counts: `domains/execution/runs/service.py` 5,143 (class `RunCoordinator`), `aura_observatory/evaluation_api.py` 4,536, `platform/telemetry.py` 4,138, `adapters/query.py` 4,035, `query.py` 3,906, `bootstrap/conversation_uow.py` 3,026 (the finder also cited memory/reminders/workflows repositories at 3.1-3.9k; not re-counted). Files this size cannot be reviewed or edited safely in one pass and make parallel slices collide.

**Recommendation.** Split by responsibility behind unchanged public facades, one slice per file (for example RunCoordinator into prompt/context assembly, model-call/streaming, tool loop, settlement, failure handling; telemetry into per-signal modules; evaluation_api by endpoint group). Keep public import paths stable so tests and architecture validators do not change. Add a soft max-lines check in `tooling/architecture` with a baseline of current offenders.

### BACK-5 — Observatory top-level and `adapters/` modules overlap in name and role
**Priority:** med · **Effort:** L · **Touches:** `services/aura-observatory/src/aura_observatory/{query,evaluation_storage,evaluation_experiments,evaluation_orchestration}.py`, `services/aura-observatory/src/aura_observatory/adapters/`, `contracts/`

**Problem.** Same-named pairs exist at top level and in `adapters/` (`query.py` 3,906 vs 4,035; `evaluation_storage.py` 1,622 vs 1,662; `evaluation_experiments.py` 1,584 vs 2,662; `evaluation_orchestration.py` 2,315 vs 1,863). The module docstring of `adapters/query.py` states that legacy retention primitives are "inherited temporarily" for migration/recovery compatibility. The role split is not obvious to a new maintainer. The finder also suspects duplicated constants between `aura_core/platform/{run_evidence,evaluation_transport}.py` and the Observatory counterparts (both files exist; sizes 1,383/1,220 and 648/217 reported); the actual duplication was not verified and should be confirmed first.

**Recommendation.** Document each module's role in its docstring; move SQL/ClickHouse execution to `adapters/` and keep use-case logic at top level; remove the temporary inheritance once migration paths are confirmed; verify whether shared limits/constants for run evidence and evaluation transport can be validated against `contracts/` instead of hand-copied.

### BACK-4 — Two research fetchers are near-copies
**Priority:** med · **Effort:** M · **Touches:** `services/aura-research-static-fetcher/src/`, `services/aura-research-browser-fetcher/src/`, `docs/adr/`, `deploy/`

**Problem.** `telemetry.py` is identical in both fetchers apart from one docstring word (verified by diff; 254 lines each). `models.py` differs by 116 diff lines and `app.py` by 190 (511 vs 529 lines). `app.py` in both contains `_verify` (signature check plus replay cache), `_error`, `_verification_error`, `_configured`, `RuntimeControl`. A fix to signature or replay logic must be applied twice, a security drift risk.

**Recommendation.** Needs an ADR or owner decision first (a shared package or a single package with a mode switch). Minimum interim step: a test asserting the two `telemetry.py` files remain identical, or generating one from the other at build time. Do not change the provider envelope contract.

### BACK-6 — Small helpers copy-pasted (`_now` and JSON helpers)
**Priority:** low · **Effort:** M · **Touches:** `services/aura-core/src/aura_core/platform/`, `services/aura-core/src/aura_core/domains/**/repository.py`, `services/aura-core/src/aura_core/domains/execution/runs/dto.py`, `services/aura-observatory/src/aura_observatory/`

**Problem.** `def _now() -> datetime` is redefined as a module-level function in 8 core modules (`artifacts/generated/repository.py`, `automation/briefings/context.py`, `briefings/repository.py`, `notifications/repository.py`, `reminders/repository.py`, `execution/runs/dto.py`, `governance/approvals/repository.py`, `runtime/replay/application.py`) plus a different-signature variant in `workflows/state.py` and about 7 `_now` methods on classes. Observatory has separate `_now_iso` (`entrypoints/api/app.py`), `_json_digest`, `_json_object`, `_json_mapping` helpers. Semantics (aware vs naive, clock injection) may differ silently. Low priority because each is a one-liner.

**Recommendation.** Add `aura_core/platform/clock.py` (`utc_now()` plus an injectable clock) and migrate with a mechanical grep-verified slice; confirm tooling/architecture ownership allows the new module. Do the same for JSON helpers only if semantics are identical.

### BACK-7 — Logging approach differs between services
**Priority:** low · **Effort:** M · **Touches:** `services/aura-core/src/aura_core/entrypoints/`, `services/aura-core/src/aura_core/platform/`, `services/aura-observatory/src/aura_observatory/entrypoints/`, `docs/development/`

**Problem.** Observatory uses stdlib `_LOGGER` in 12 modules; aura-core uses `getLogger` only in `entrypoints/scheduler/app.py` and relies on `platform/telemetry.py` for metrics and events. There is no shared logging setup (format, level from settings, trace-id correlation) and the naming differs (`LOGGER` vs `_LOGGER`). Compounds BACK-2.

**Recommendation.** One logging setup function per service entrypoint and a short doc stating telemetry = metrics/spans, logging = operator diagnostics. Do together with BACK-2.

### BACK-8 — Blanket file-level `# ruff: noqa` in 85 files
**Priority:** low · **Effort:** M · **Touches:** `pyproject.toml`, `services/*/src/**`

**Problem.** 85 source files have a file-level `# ruff: noqa`: 42 only E501, 20 involve B008 (FastAPI `Depends`, route modules), and others disable F401, E701/E702, I001, F841, B007 (for example `# ruff: noqa: E501,E701,E702,F401,I001` in 8 files). `generated/public.py` line 1 carries `E501` and contains very long one-line calls. There are 81 `type: ignore` comments (finder said 78). F401/F841 suppression hides dead code.

**Recommendation.** Move B008 to `[tool.ruff.lint.flake8-bugbear] extend-immutable-calls` for FastAPI `Depends`/`Query`/`Header`; then remove F401/I001/E70x suppressions with `ruff check --fix` file by file. Fix the code rather than widening ignores.

### BACK-9 — Fetcher apps read env ad hoc and hold module-global mutable state
**Priority:** low · **Effort:** S · **Touches:** `services/aura-research-static-fetcher/src/aura_research_static_fetcher/app.py`, `services/aura-research-browser-fetcher/src/aura_research_browser_fetcher/app.py`

**Problem.** In the static fetcher `app.py`: module-level `_seen` replay cache (line 67) and `_enabled` read from `os.getenv` at import (line 69); `RuntimeControl.__init__` reads env (line 89); `_verify` reads `AURA_PROVIDER_PUBLIC_KEY_FILE` and the key file on every request (line 157) and raises `HTTPException`, which `_verification_error` re-maps back from status codes (409 to `replayed`, 5xx to `provider_unavailable`). A missing key file is only discovered per request (503). The browser fetcher mirrors this per the finder (not re-read in full).

**Recommendation.** Load settings once at startup, keep the replay cache and runtime control on `app.state`, and raise a typed verification error carrying the provider error code. Pair with BACK-4 if consolidated.

### BACK-10 — Observatory `entrypoints/api/app.py` is a 2,442-line single file
**Priority:** low · **Effort:** L · **Touches:** `services/aura-observatory/src/aura_observatory/entrypoints/api/`

**Problem.** `app.py` has 95 `HTTPException` references and about 61 route decorators in one file, with `_now_iso` (line 1381) and a `uuid4` trace-id fallback (line 102). Verified correction: it does have central handlers (`problem_response`, `storage_unavailable_response`, `protected_runtime_problem`, `request_validation_problem`) returning `{code, message, retryable, traceId}` and fail-closed 503s, so error mapping is not "inline"; the real gap is no router split and a body shape and media type (plain JSON) that differ from core's `application/problem+json`.

**Recommendation.** Split into routers (ingest, query, evaluation, annotations, dashboards) and move handlers to an `errors.py`. Do not change the wire format without checking `frontend/libs/observatory` error parsing; keep status codes stable.

## Suggested slices

1. **core-errors-and-logging** — BACK-1, BACK-2, BACK-7 (core part), BACK-6. Owns `services/aura-core/src/aura_core/entrypoints/api/**`, `aura_core/platform/` (new helpers only), the silent-catch sites in `domains/**` and `bootstrap/*_uow.py`. Depends on: BACK-3 slice should run after it to avoid conflicts in `runs/service.py` and `conversation_uow.py`; `pyproject.toml` lint edits shared with slice 3.
2. **core-and-observatory-splits** — BACK-3, BACK-5, BACK-10. Owns `runs/`, `platform/telemetry.py`, `bootstrap/conversation_uow.py`, and all of `services/aura-observatory/src/`. Depends on: slice 1 finishing first for shared core files; BACK-5 may need a `contracts/` decision from area 03 (architecture).
3. **fetchers-and-lint** — BACK-4, BACK-9, BACK-8. Owns both `services/aura-research-*/src/`, `docs/adr/` (new ADR), and the `pyproject.toml` lint section. BACK-4 needs an owner decision/ADR; BACK-8 touches many files, so run it last, directory by directory, after the other slices merge.

Note: the Codex agent setup (`.codex/`, `.agents/`, `AGENTS.md`, `work-items/`) is being replaced elsewhere and is out of scope here.

## Rejected during verification

None rejected outright; several were corrected (counts in BACK-1, BACK-2, BACK-7, BACK-8; BACK-1 and BACK-10 priority lowered; BACK-6 lowered to low; BACK-5 duplication claim marked unverified; BACK-10 "inline error mapping" claim refuted).
