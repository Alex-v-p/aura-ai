# 09 — Developer experience and docs

Scope: onboarding, contributor guidance, check commands, docs structure and standard repo files. Verified by opening the cited files (README.md, docs/, tooling/architecture/, deploy/compose/local-http.sh, pyproject.toml, uv.lock, frontend/package.json) and listing which standard files exist. The Codex agent setup is being replaced elsewhere; it only appears here where the docs link to it.

## What's good

- [docs/README.md](../README.md) and [docs/context-routing.md](../context-routing.md) give an authority order and a task-to-document routing table, which keeps agent context small.
- [docs/adr/README.md](../adr/README.md) is explicit about missing ADRs and numbering rules; `docs/specifications/open-decisions.md` keeps unresolved choices visible.
- [tooling/architecture/README.md](../../tooling/architecture/README.md) documents every `validate-*.py` command and `tooling/architecture/tests` exists, so the validators are usable as a check backend.
- [docs/runbooks/observatory-reliability.md](../runbooks/observatory-reliability.md) and [authentik-relocation.md](../runbooks/authentik-relocation.md) are concrete runbooks. Root `README.md` states the provider-disabled default and the privacy boundary clearly.

## Findings

### DX-D-1 — Quick start is bash-only and leaves Core secrets unexplained
**Priority:** high · **Effort:** M · **Touches:** `README.md`, `docs/README.md`, `docs/development/getting-started.md`, `deploy/compose/local-http.sh`

**Problem.** `README.md` "Quick start" says `cp .env.example .env` then `./deploy/compose/local-http.sh up`, after "create the referenced Core and Authentik secret files". `.env.example` lists `AURA_CORE_DATABASE_PASSWORD_FILE`, `AURA_OIDC_CLIENT_SECRET_FILE`, `AURA_NATS_PASSWORD_FILE` under `./.secrets/`, and `deploy/compose/local-http.sh` never references those three: its `ensure_local_secret` calls (lines ~452-469) only generate the NATS bootstrap/dispatch/runner/run-evidence, evaluation-runner database and Garage keys. A newcomer is not told how to create the three Core secrets. No doc says the script needs bash (Git Bash or WSL on Windows), versions of Docker/uv/Node, or what success looks like.

**Recommendation.** Add `docs/development/getting-started.md` (PowerShell and bash blocks): prerequisites, a copy-paste block creating every secret the launcher does not manage, the `up` command, expected URLs and a health check. Optionally teach the launcher to generate the three Core secrets. Link it from `README.md`; shrink the duplicated prose in `docs/README.md`.

### DX-D-2 — No CLAUDE.md; contributor text is tied to the work-item process
**Priority:** high · **Effort:** S · **Touches:** `CLAUDE.md`, `AGENTS.md`, `README.md`

**Problem.** Only `AGENTS.md` and `docs/AGENTS.md` exist; no `CLAUDE.md`. `README.md` "Contributing" and "Project status" (lines ~244-253) require a valid work item, handoffs and "aggregate checks recorded by the integration report", and tell contributors to start with `docs/development/work-item-process.md`. None of the real check commands live in a file Claude Code loads.

**Recommendation.** Short root `CLAUDE.md` (~40 lines): pointers to `docs/README.md` and `docs/context-routing.md`, the blast-radius commands from DX-D-3, invariants (Core/Observatory isolation, never weaken tests/evals/baselines), branch/PR convention. Rewrite README Contributing/Project status as branch, PR, checks. Coordinate with the session replacing the Codex setup.

### DX-D-3 — Blast-radius checks are undocumented and there is no CI
**Priority:** high · **Effort:** M · **Touches:** `docs/development/checks.md`, `frontend/package.json`, `README.md`, `tooling/check-changed.ps1`

**Problem.** `README.md` "Local development" lists only whole-repo `uv run pytest`, `uv run ruff check services`, `pnpm test`, `pnpm build:production`, then says to "run the checks named by the active work item". `frontend/package.json` `scripts` has no affected/changed script (`test` is `vitest run --config vitest.workspace.ts`, `lint` is `nx run-many -t lint`). `pyproject.toml` has `[tool.pyright]` and pytest config, yet no doc maps area to command. `.github` is absent, so nothing defines what "full verify" is.

**Recommendation.** Add `docs/development/checks.md`: table of changed area to fast command (per-service `uv run pytest services/<svc>/tests/<path>`, `uv run ruff check <path>`, pyright, `pnpm nx affected -t lint,test`, architecture validators), a "full verify before PR" list, and a plain statement that there is no CI. Optionally add `pnpm check:changed` and a PowerShell wrapper.

### DX-D-5 — Development governance docs describe the Codex system and are linked as primary
**Priority:** med · **Effort:** M · **Touches:** `docs/development/codex-agent-system.md`, `docs/development/work-item-process.md`, `docs/development/worktree-collaboration.md`, `docs/context-routing.md`, `docs/README.md`, `README.md`

**Problem.** `README.md` "Documentation" links `docs/development/codex-agent-system.md` as "Development and work-item process"; `docs/README.md` "Development governance" links all four development docs. `docs/context-routing.md` still has "Context-packet convention" (work-item `required_context`) and "Future instruction and agent constraints", which says no agent configuration "are created by this policy" (stale; `AGENTS.md` exists).

**Recommendation.** After the replacement lands, delete or archive the Codex and work-item docs, rewrite `worktree-collaboration.md` around fresh worktree per branch, one goal per branch, disjoint ownership and per-worktree ports/databases, cut the two stale sections from `context-routing.md`, and fix the links.

### DX-D-6 — Frontend README is a stub
**Priority:** med · **Effort:** S · **Touches:** `frontend/README.md`

**Problem.** `frontend/README.md` is 11 lines of product prose with "Run `pnpm start`". It omits `engines` (node >=24, pnpm >=12; `packageManager` pnpm@12.5.0), that `start` is `nx serve aura-web` only, how to run observatory-web, the `storybook`/`e2e` scripts, the lib layout and boundary rules (`tooling/architecture/validate-frontend-boundaries.py`), generated-client sync (`validate-generated-sync.py`), and that a Core API must be reachable.

**Recommendation.** Rewrite as a quickstart: prerequisites, script table, `nx serve observatory-web`, app/lib map with boundary rules, the real generated-client regeneration command (locate it first), and how the dev server finds Core.

### DX-D-7 — Backend prerequisites and per-service entry points are undiscoverable
**Priority:** med · **Effort:** M · **Touches:** `docs/development/getting-started.md`, `services/aura-core/README.md`, `services/aura-observatory/README.md`, `services/aura-research-static-fetcher/README.md`, `services/aura-research-browser-fetcher/README.md`, `README.md`

**Problem.** `pyproject.toml` has `requires-python = ">=3.14,<3.15"` (root `.python-version` exists) but `README.md` does not say uv fetches it, nor which suites need Postgres/NATS/Docker. No `services/*/README.md` exists, so migration (`services/aura-core/alembic.ini`) and `[project.scripts]` CLIs are undiscoverable.

**Recommendation.** Add a Backend section to the getting-started page (unit-only vs infrastructure suites, one-service test command, CLIs) and a ~15-line README per service; link from the repo map.

### DX-D-9 — Missing standard repository files
**Priority:** med · **Effort:** S · **Touches:** `.gitattributes`, `.editorconfig`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE`

**Problem.** Confirmed absent at repo root: `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `.gitattributes`, `.editorconfig` (only `frontend/.editorconfig`). `deploy/compose/local-http.sh` is a bash script that breaks if checked out with CRLF on Windows. A public project without a license is not reusable by default.

**Recommendation.** Add `.gitattributes` (`* text=auto`, `*.sh text eol=lf`, `*.yaml`/`*.yml` eol=lf), root `.editorconfig`, `SECURITY.md` (reporting path, never commit `.env`/`.secrets`), short `CONTRIBUTING.md`. Ask the owner which `LICENSE`; do not choose one.

### DX-D-4 — Validator docs use `python3` and work-item examples
**Priority:** low · **Effort:** S · **Touches:** `tooling/architecture/README.md`, `docs/development/architecture-enforcement.md`

**Problem.** `tooling/architecture/README.md` "Common commands" uses `python3 tooling/architecture/validate-*.py`, and several examples take `--work-item work-items/archived/AURA-0001.yaml`, which disappears with the work-item system. Correction to the finder: the "PyYAML is required" claim is not a real gap, since `pyyaml` is in `uv.lock` (transitive via uvicorn's standard extras), so it works under `uv run`; it is just not a direct dependency.

**Recommendation.** Use `uv run python tooling/architecture/...`, state that PyYAML comes via the uv environment (or add it to the dev group), and replace work-item examples after the migration decision. Run each listed validator once before publishing.

### DX-D-8 — Compose prose duplicated in docs/README.md
**Priority:** low · **Effort:** S · **Touches:** `docs/README.md`, `docs/runbooks/local-stack.md`, `README.md`

**Problem.** `docs/README.md` (177 lines) holds long Compose/Authentik/Ollama-relay detail under "Local platform stack", duplicating `README.md` Quick start. It hardcodes `AURA_LOCAL_OLLAMA_RELAY_TARGET=192.168.0.40:11434` (a private LAN address) and relies on `systemd-run`, `systemctl`, `socat` (see `local-http.sh`, `OLLAMA_RELAY_UNIT`), unavailable on native Windows.

**Recommendation.** Move it to `docs/runbooks/local-stack.md` with a WSL/Windows caveat and a placeholder IP; make `docs/README.md` links only.

### DX-D-10 — README repo map and status refer to work-items as the quality process
**Priority:** low · **Effort:** S · **Touches:** `README.md`, `docs/README.md`, `docs/design/governed-research-artifacts-and-tasks.md`, `docs/design/daily-action-and-workflow-initiative.md`

**Problem.** `README.md` "Repository map" describes `work-items` as approved scope/handoffs/reviews/integration records; 825 tracked files sit under `work-items/`. `docs/review/decision-log.md` is not linked from `docs/README.md`. `docs/design/governed-research-artifacts-and-tasks.md` cites `AURA-0141` through `AURA-0148` (lines ~7, 453, 684), which will dangle.

**Recommendation.** After the migration decision, drop or mark historical the work-items row, add a `review/` entry to the docs index, and rewrite or annotate the AURA-#### references.

## Suggested slices

1. **Onboarding docs** — DX-D-1, DX-D-3, DX-D-7, DX-D-8, DX-D-6. Owns: `docs/development/getting-started.md`, `docs/development/checks.md`, `docs/runbooks/local-stack.md`, `services/*/README.md`, `frontend/README.md`, the Compose section of `docs/README.md`, README Quick start/Local development sections. Optional launcher secret generation touches `deploy/compose/local-http.sh` (coordinate with any deploy area).
2. **Repo hygiene and contributor entry** — DX-D-2, DX-D-9, DX-D-4. Owns: `CLAUDE.md`, `AGENTS.md` (pointer only, after the Codex replacement), `.gitattributes`, `.editorconfig`, `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE` (owner decision), `tooling/architecture/README.md`, `docs/development/architecture-enforcement.md`, README Contributing/Project status sections. Depends on the session replacing `.codex`/work-items.
3. **Governance doc cleanup** — DX-D-5, DX-D-10. Owns: `docs/development/{codex-agent-system,work-item-process,worktree-collaboration}.md`, `docs/context-routing.md`, `docs/design/*` AURA-id references, README repo map and Documentation list. Must run after the work-items decision; README edits must be sequenced with slices 1 and 2 (shared file, different sections).

## Rejected during verification

None rejected. Corrections: DX-D-1 narrowed to the three Core secrets the launcher does not generate; DX-D-4 lowered to low and the PyYAML claim removed (`pyyaml` is in `uv.lock`); DX-D-10 file count corrected to 825.
