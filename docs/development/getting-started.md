# Getting started

The one page for a first-time setup: tools, clone, backend, frontend, the local stack and the daily loop. Commands run from the repository root unless a step says otherwise. Where PowerShell and Git Bash differ, both are shown; Linux and macOS use the Bash lines.

Deeper detail lives elsewhere and is linked, not repeated: [local stack runbook](../runbooks/local-stack.md), [e2e runners](../runbooks/e2e-runners.md), [checks](checks.md).

## 1. Prerequisites

| Tool | Version (read from the repo) | Windows | macOS | Debian/Ubuntu |
|---|---|---|---|---|
| Git (with Git Bash on Windows) | any recent | `winget install Git.Git` | `brew install git` | `sudo apt install git` |
| uv | recent; it installs the Python below | `winget install astral-sh.uv` | `brew install uv` | see the uv install docs |
| Python | 3.14 (`.python-version`; `requires-python = ">=3.14,<3.15"` in `pyproject.toml`) | `uv python install` (no separate install needed) | same | same |
| Node.js | `>=24.0.0` (`engines` in `frontend/package.json`) | `winget install OpenJS.NodeJS` | `brew install node` | NodeSource or nvm |
| pnpm | `pnpm@12.5.0` (`packageManager`; `engines` asks `>=12.0.0`) | `corepack enable` (then pnpm follows `packageManager`) | same | same |
| Docker with Compose v2 (`docker compose`) | for the local stack and the deploy checks | Docker Desktop | Docker Desktop | Docker Engine + `docker-compose-plugin` |
| gitleaks (optional) | for the secret scan (`node scripts/gitleaks.mjs`) | `winget install gitleaks` | `brew install gitleaks` | release binary |
| Ollama (optional) | local models for Core and the Observatory judge | `winget install Ollama.Ollama` | `brew install ollama` | ollama.com install script |

Notes:

- **uv on Windows:** if `uv` is not found after installing, the folder holding `uv.exe` (the installer's or Python's user `Scripts` folder) is not on `PATH`. Add it, or open a new terminal.
- **Python on Windows:** use `py`, not `python3` (`python3` is usually a Microsoft Store stub). You rarely call Python directly: `uv run ...` uses the project environment.
- **corepack:** if `corepack` is missing from your Node install, `npm install -g corepack`, then `corepack enable`.
- **Git Bash** is needed on Windows for every `.sh` script (the launcher, the seed, the e2e runners).

Check what you have:

```powershell
git --version; uv --version; node --version; pnpm --version; docker compose version
```

## 2. Clone

```powershell
git clone <repository-url> aura-ai
cd aura-ai
```

### Windows line endings

`.gitattributes` forces LF for `*.sh`, `*.bash`, `*.py`, `*.sql`, `*.toml`, Dockerfiles and everything under `deploy/`, because those files run inside Linux containers. A fresh clone gets this right. A checkout made **before** `.gitattributes` existed can still hold CRLF working copies, which show up as `/bin/sh^M: bad interpreter`, `exec format error` or `$'\r': command not found`.

`git status` usually shows those files as clean, and `git add --renormalize .` only rewrites the index, not your working copies. The safe fix re-checks out just the affected files, and only those without real local edits. Never `git reset --hard` or delete-and-reset the whole tree to fix this.

List the affected files:

```powershell
# PowerShell
git -c core.quotePath=false ls-files --eol | ForEach-Object { if ($_ -match '^\S+\s+w/crlf\s+attr/[^\t]*eol=lf[^\t]*\t(.+)$') { $Matches[1] } }
```

```bash
# Git Bash
git -c core.quotePath=false ls-files --eol | awk -F'\t' '{ split($1, f, " +"); if (f[2] == "w/crlf" && $1 ~ /eol=lf/) print $2 }'
```

Re-check out each one that has no content changes (a file with real edits is skipped and printed):

```powershell
# PowerShell
git -c core.quotePath=false ls-files --eol | ForEach-Object { if ($_ -match '^\S+\s+w/crlf\s+attr/[^\t]*eol=lf[^\t]*\t(.+)$') { $Matches[1] } } | ForEach-Object {
  git diff --quiet -- $_
  if ($LASTEXITCODE -eq 0) { Remove-Item -LiteralPath $_; git checkout -- $_ } else { "skipped (has edits): $_" }
}
```

```bash
# Git Bash
git -c core.quotePath=false ls-files --eol | awk -F'\t' '{ split($1, f, " +"); if (f[2] == "w/crlf" && $1 ~ /eol=lf/) print $2 }' |
  while IFS= read -r f; do
    if git diff --quiet -- "$f"; then rm -- "$f" && git checkout -- "$f"; else echo "skipped (has edits): $f"; fi
  done
```

Run the list command again: it should print nothing. If `git status` instead shows files as modified only because of line endings, commit or set aside your real work first, then run `git add --renormalize .` and check `git status` before committing.

## 3. Backend (Python)

```powershell
uv sync --dev
```

This creates `.venv/` with Python 3.14 (uv downloads it when missing) and the dev tools (pytest, ruff, pyright, pre-commit). The root `pyproject.toml` is one environment for all services (`[tool.uv] package = false`).

| Service | Code | Entry points (module paths, as the images run them) |
|---|---|---|
| Aura Core | `services/aura-core/src/aura_core` | API `aura_core.entrypoints.api.app:app` (uvicorn), worker `aura_core.entrypoints.worker.app:main()`, scheduler `aura_core.entrypoints.scheduler.app:main()` (no `__main__` block: run them as the images do, `python -c "from aura_core.entrypoints.worker.app import main; main()"`), evaluation runner `aura_core.entrypoints.evaluation_runner.main`, CLI `aura_core.entrypoints.cli` (`migrate`, `seed`); migrations in `services/aura-core/migrations` (`alembic.ini`) |
| Aura Observatory | `services/aura-observatory/src/aura_observatory` | API `aura_observatory.entrypoints.api.app:app`, `entrypoints.worker`, `entrypoints.evaluation_worker`, `entrypoints.evaluation_scheduler`, CLI `entrypoints.cli` (no subcommand runs `migrate`; also `sync-manifests`) |
| Static fetcher | `services/aura-research-static-fetcher/src` | `aura_research_static_fetcher.app:app` (uvicorn, port 8080) |
| Browser fetcher | `services/aura-research-browser-fetcher/src` | `aura_research_browser_fetcher.app:app` (uvicorn, port 8080) |

`pyproject.toml` also declares the scripts `aura-core` and `aura-observatory`, but `[tool.uv] package = false` means uv does not install them and the service sources are not on `sys.path`: set `PYTHONPATH` to the service's `src` folder first (`$env:PYTHONPATH = "services/aura-core/src"` in PowerShell, `export PYTHONPATH=services/aura-core/src` in Git Bash), as the images do, then run the module, e.g. `uv run python -m aura_core.entrypoints.cli --help` (the worker and scheduler need the `python -c "... import main; main()"` form shown above). Each service README has the full list. The services need their databases, NATS, Valkey, Garage and OIDC configured, so the normal way to run them is the local stack (section 5); the Dockerfiles in `deploy/docker/` show the exact commands.

Run one service's tests (one pytest process per test tree; the full map is in [checks](checks.md#test-trees)):

```powershell
uv run pytest services/aura-core/tests
uv run pytest services/aura-observatory/tests
uv run pytest services/aura-core/tests/<path or file>   # narrower
uv run ruff check services/aura-core
```

Tests that need PostgreSQL skip without a database and say which variable to set; see [Database tests](checks.md#database-tests).

## 4. Frontend

```powershell
cd frontend
pnpm install
```

Nx runs with its daemon off in this repo. Set it for the shell before Nx commands:

```powershell
$env:NX_DAEMON = "false"        # PowerShell
```

```bash
export NX_DAEMON=false          # Git Bash
```

| App | Serve | Default port |
|---|---|---|
| Aura Web | `pnpm nx serve aura-web` (or `pnpm start`) | 4200 (Angular default; `project.json` sets none) |
| Observatory Web | `pnpm nx serve observatory-web --port 4300` | pass a port: it would also default to 4200 |

The dev servers serve the UI only (no API proxy is configured), and the local stack also publishes `127.0.0.1:4200` and `:4300`, so stop one before starting the other, or use a worktree's ports (section 6). More in [`frontend/README.md`](../../frontend/README.md).

## 5. Local stack

The disposable stack (Core, Observatory, a temporary Authentik, loopback HTTP only). Full reference: [local stack runbook](../runbooks/local-stack.md).

### 5.1 Settings

```powershell
Copy-Item .env.example .env     # PowerShell
```

```bash
cp .env.example .env            # Git Bash
```

### 5.2 Secrets you create first

All secrets are files under `.secrets/` (ignored by Git). `deploy/compose/local-http.sh up` creates the NATS role passwords, the evaluation-runner database password, the Observatory/judge/run-evidence/evaluation-runner Garage keys and the Authentik owner password. These **you** create before the first `up` (list from the runbook's [Secrets](../runbooks/local-stack.md#secrets) section; the launcher never touches them):

`aura-core-database-password`, `aura-oidc-client-secret`, `aura-nats-password`, `aura-valkey-password`, `aura-garage-rpc-secret`, `aura-garage-access-key`, `aura-garage-secret-key`, `aura-artifact-access-key`, `aura-artifact-secret-key`, `observatory-database-password`, `observatory-oidc-client-secret`, `observatory-session-password`, `observatory-ingest-credential`, `observatory-clickhouse-password`, `authentik-database-password`, `authentik-secret-key`, `authentik-bootstrap-password`, `authentik-valkey-password`.

These one-liners write a random single-line value into each missing file and print nothing. Existing files are left alone. Garage access keys get Garage's `GK` + 24 hex format; everything else is 64 hex characters (also valid for the Garage RPC secret and secret keys).

```powershell
# PowerShell
$names = 'aura-core-database-password','aura-oidc-client-secret','aura-nats-password','aura-valkey-password','aura-garage-rpc-secret','aura-garage-access-key','aura-garage-secret-key','aura-artifact-access-key','aura-artifact-secret-key','observatory-database-password','observatory-oidc-client-secret','observatory-session-password','observatory-ingest-credential','observatory-clickhouse-password','authentik-database-password','authentik-secret-key','authentik-bootstrap-password','authentik-valkey-password'
New-Item -ItemType Directory -Force .secrets | Out-Null
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
function New-HexValue([int]$bytes) { $b = New-Object byte[] $bytes; $rng.GetBytes($b); ($b | ForEach-Object { $_.ToString('x2') }) -join '' }
foreach ($n in $names) {
  $p = Join-Path (Resolve-Path .secrets) $n
  if ((Test-Path $p) -and (Get-Item $p).Length -gt 0) { continue }
  $v = if ($n -like '*-access-key') { 'GK' + (New-HexValue 12) } else { New-HexValue 32 }
  [IO.File]::WriteAllText($p, $v)
}
```

```bash
# Git Bash, Linux, macOS
mkdir -p .secrets
for n in aura-core-database-password aura-oidc-client-secret aura-nats-password aura-valkey-password \
  aura-garage-rpc-secret aura-garage-access-key aura-garage-secret-key aura-artifact-access-key \
  aura-artifact-secret-key observatory-database-password observatory-oidc-client-secret \
  observatory-session-password observatory-ingest-credential observatory-clickhouse-password \
  authentik-database-password authentik-secret-key authentik-bootstrap-password authentik-valkey-password; do
  f=.secrets/$n; [ -s "$f" ] && continue
  case $n in *-access-key) v="GK$(openssl rand -hex 12)" ;; *) v="$(openssl rand -hex 32)" ;; esac
  (umask 077; printf '%s' "$v" > "$f")
done
```

Check a file exists without printing it: `test -s .secrets/<name> && echo present` (bash) or `(Get-Item .secrets/<name>).Length -gt 0` (PowerShell). Never `cat`, echo, paste or commit a secret.

### 5.3 Start it

```bash
./deploy/compose/local-http.sh up          # Git Bash / Linux / macOS
```

```powershell
& "$env:ProgramFiles\Git\bin\bash.exe" ./deploy/compose/local-http.sh up    # PowerShell
```

`up` is idempotent and waits until the services are healthy. The first run builds the images and takes a while.

| What | URL (published on `127.0.0.1` only) |
|---|---|
| Aura Web | http://aura.localhost:4200 |
| Observatory | http://observatory.localhost:4300 |
| Authentik | http://authentik.localhost:9000 |

**Sign in:** `up` bootstraps an Authentik owner account (username `aura-owner` unless `AUTHENTIK_OWNER_USERNAME` is set) and keeps its generated password in `.secrets/authentik-owner-password`. Copy it without printing it, for example `Get-Content .secrets/authentik-owner-password | Set-Clipboard` (PowerShell) or `clip < .secrets/authentik-owner-password` (Git Bash). Authentik asks for the username and the password on separate screens; the first sign-in to each app shows a one-time consent screen.

### 5.4 Ollama (optional)

Core reaches Ollama at `AURA_OLLAMA_URL` (default `http://host.docker.internal:11434`). When that works, leave the relay off. If the containers cannot reach your Ollama directly, set a relay target in `.env`:

```sh
AURA_LOCAL_OLLAMA_RELAY_TARGET=<ollama-ip>:11434   # an IPv4 loopback/private address, or:
AURA_LOCAL_OLLAMA_RELAY_TARGET=[::1]:11434         # Ollama on IPv6 loopback, e.g. when another program holds 127.0.0.1:11434
```

The relay listens on `127.0.0.1:11435` only (`AURA_LOCAL_OLLAMA_RELAY_PORT`); details in the runbook's [Ollama relay](../runbooks/local-stack.md#ollama-relay) section.

### 5.5 Demo data

```bash
./deploy/compose/seed-demo.sh              # into the running launcher stack; fictional and rerunnable
```

It also creates the non-admin user `aura-test-user` (password in `.secrets/test-user-password`, never printed). From PowerShell call it through Git Bash as in 5.3.

### 5.6 Stop and reset

```bash
./deploy/compose/local-http.sh down        # stop; named volumes stay
./deploy/compose/local-http.sh reset       # stop and delete the disposable state (keeps the owner password file)
```

## 6. Daily loop

1. **A worktree per task**, never the main checkout: `node scripts/wt.mjs new <name>` (from fresh `origin/dev`, copies `.env`, never `.secrets/`, reserves its own dev ports), `node scripts/wt.mjs ports` inside it for the serve commands, `node scripts/wt.mjs rm <name>` when done. From `frontend/`: `pnpm wt:new <name>` / `pnpm wt:rm <name>`.
2. **Blast-radius checks while working:** `node scripts/check-changed.mjs` (or `pnpm check:changed` in `frontend/`). Never the full suites locally. Everything about checks: [checks.md](checks.md).
3. **Before a commit:** `uv run pre-commit install` once per clone; it runs `ruff check`, `ruff format --check`, the architecture checks (`tooling/architecture/check.py`) and the secret scan (see `.pre-commit-config.yaml`).
4. **PR into `dev`:** CI runs the full verify ([ADR-0020](../adr/0020-continuous-integration.md)); `ci-ok` is the one status to make required once the owner enables branch protection; until then CI informs but does not block. The agent workflow is in [`CLAUDE.md`](../../CLAUDE.md) and [ADR-0019](../adr/0019-claude-code-development-workflow.md).

## 7. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `/bin/sh^M: bad interpreter`, `exec format error`, `$'\r': command not found` | CRLF working copies from an old checkout | [Windows line endings](#windows-line-endings) |
| `python3` not found, or opens the Microsoft Store | Store stub on Windows | Use `py`, or `uv run python ...` |
| `uv` not found | uv's install folder is not on `PATH` | Add the folder holding `uv.exe` to `PATH`; open a new terminal |
| `pnpm` not found or wrong version | corepack not enabled | `corepack enable` (install corepack with npm if missing) |
| `up` fails at once about `.env` | `.env` missing | [5.1](#51-settings) |
| A container fails reading a secret file | a secret you create is missing or empty | [5.2](#52-secrets-you-create-first) |
| `port is already allocated` / address in use on 4200, 4300, 9000 or 11435 | a dev server, another stack or the relay holds it | Stop the other process (`Get-NetTCPConnection -LocalPort 4200` in PowerShell, `lsof -i :4200` elsewhere), or use a worktree's ports |
| Ollama unreachable from Core on Docker Desktop | containers on `internal: true` networks cannot reach the host at all; others reach it only via `host.docker.internal` | Use the relay ([5.4](#54-ollama-optional)); do not change the network to non-internal |
| `the gitleaks binary was not found` | gitleaks not installed | Install it (section 1); CI runs the scan on every PR anyway |
| A Garage bootstrap job exits 78 | a key picked up an extra grant | Runbook [Secrets](../runbooks/local-stack.md#secrets); `reset` on a disposable stack |
| Unhealthy service | see its health check | `docker inspect --format '{{json .State.Health}}' <container>`; runbook [Healthchecks](../runbooks/local-stack.md#healthchecks) |
