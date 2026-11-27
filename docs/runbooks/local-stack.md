# Local stack

How the Compose stacks fit together, how to run the disposable local stack,
and how to debug the hardened parts (image pins, healthchecks, CSP, seccomp).
For the e2e harnesses see [E2E runners](e2e-runners.md); for checks see
[Checks](../development/checks.md).

## The stacks

| Stack | What it is | Start it with |
|---|---|---|
| Normal (HTTPS) | Core runtime only: `aura-web`, Core API/worker/scheduler/migrate, Postgres, NATS, Valkey, document parser, Garage. Durable mounts live under the encrypted `AURA_STATE_ROOT`. Expects an external OIDC issuer. | `docker compose up --build --detach --wait` |
| Disposable local HTTP | Normal stack + temporary Authentik + Observatory, loopback HTTP only, state in project-scoped named volumes. | `./deploy/compose/local-http.sh up` |
| E2E fixtures | Separate, disposable Compose projects with fixture credentials. Never read `.env`. | See [E2E runners](e2e-runners.md) |

Local URLs (launcher): Aura Web `http://aura.localhost:4200`, Observatory
`http://observatory.localhost:4300`, Authentik `http://authentik.localhost:9000`.
All three are published on `127.0.0.1` only.

Every durable mount of the normal stack lives under the encrypted `AURA_STATE_ROOT`.
The disposable local HTTP overlay is the sole exception: it keeps its state in
project-scoped named volumes, which `reset` deletes.

## Overlays and profiles

Profiles (a service with a profile starts only when that profile is selected):

| Profile | Defined in | Adds |
|---|---|---|
| none | `compose.yaml` | Core runtime (see above) |
| `observatory` | `compose.yaml` | Observatory API, workers, evaluation scheduler, migrate, web, Postgres, ClickHouse, session Valkey, OTel collector; Core evaluation runner; their NATS, DB and Garage bootstrap jobs |
| `checks` | `compose.yaml` | `frontend-checks`, `frontend-e2e` test images |
| `local-identity` | `deploy/compose/local-identity.yaml` | Authentik Postgres, server, worker, Valkey |
| `local-http-bootstrap` | `deploy/compose/local-http.yaml` | One-shot `authentik-owner-bootstrap` (launcher only) |
| `research-providers` | `deploy/compose/research-providers.yaml` | SearXNG, static fetcher, browser fetcher (see [ADR-0018](../adr/0018-governed-web-research-providers.md)) |
| `research-providers-e2e` | `deploy/compose/e2e/research-providers.yaml` | Static fixture server for provider tests |

`deploy/compose/observatory-collector.yaml` is not an overlay: it is the OTel
collector config mounted into `observatory-collector`.

Every `-f` combination in use:

| Files (`-f`, in order) | Profiles | Used by |
|---|---|---|
| `compose.yaml` | none, or `observatory` | Normal stack |
| `compose.yaml` + `local-identity.yaml` | `local-identity` | Normal stack with temporary Authentik on stable HTTPS hosts ([relocation](authentik-relocation.md)) |
| `compose.yaml` + `local-identity.yaml` + `local-http.yaml` | `local-identity`, `observatory` (+ `local-http-bootstrap` for the owner bootstrap run) | `local-http.sh` |
| `compose.yaml` + `google-calendar.yaml` | any | Opt-in read-only Google Calendar; needs the client ID, client secret file and key ring file |
| `compose.yaml` + `research-providers.yaml` | `research-providers` | Governed research providers; needs the external egress network and the values in `deploy/compose/research-providers.env.example` |
| `e2e/provider.yaml` (own project) | none | Fake OIDC and Ollama for `run-full-stack-e2e.sh` and `run-observatory-full-stack-e2e.sh` |
| `compose.yaml` + `e2e/external-aura.yaml` | `checks` | `run-full-stack-e2e.sh`, external mode |
| `compose.yaml` + `local-identity.yaml` + `e2e/local-aura.yaml` | `local-identity`, `checks` | `run-full-stack-e2e.sh`, local-identity mode |
| `compose.yaml` + generated `compose.e2e.yaml` | `observatory` | `run-evaluation-runner-e2e.sh`, `run-evaluation-orchestration-e2e.sh` |
| `compose.yaml` + generated `compose.override.yaml` | `observatory`, `checks` | `run-observatory-full-stack-e2e.sh` |
| `e2e/governed-research/compose.yaml` (alone) | none | `run-governed-research-e2e.sh` |

Paths without a directory are in `deploy/compose/`. Validate a combination
without starting anything:

```sh
docker compose -f compose.yaml -f deploy/compose/local-identity.yaml -f deploy/compose/local-http.yaml --profile local-identity --profile observatory config --quiet
```

## Launcher: `deploy/compose/local-http.sh`

Run from the repository root in bash (Linux, macOS, WSL) or Git Bash on
Windows. From PowerShell, call it through Git Bash:

```powershell
& "$env:ProgramFiles\Git\bin\bash.exe" ./deploy/compose/local-http.sh up
```

| Command | What it does |
|---|---|
| `up` (default) | Creates missing local secrets, starts the optional Ollama relay, starts Authentik, bootstraps the owner, writes `.env.local-http`, then starts everything with `--wait`. Idempotent. |
| `down` | Stops the relay and the stack. Named volumes are kept. |
| `reset` | Stops the relay, runs `down --volumes`, deletes `.env.local-http`. The owner password file is kept. Run `up` again afterwards. |
| `verify-idempotency` | Runs `up` twice and checks the owner password and subject did not change. |

```bash
./deploy/compose/local-http.sh up      # start or update the disposable stack
./deploy/compose/local-http.sh down    # stop it; named volumes stay
./deploy/compose/local-http.sh reset   # stop it and delete the disposable state
```

First run: copy `.env.example` to `.env` (`cp .env.example .env` or
`Copy-Item .env.example .env`). `up` fails fast without it.

The launcher removes the fixed identity and relay variables (`AURA_PUBLIC_ORIGIN`,
`AURA_OIDC_*`, `AURA_OWNER_SUBJECT`, `AURA_OLLAMA_URL`, ...) from its own
environment so the generated `.env.local-http` wins over values exported in
your shell.

### Demo data

`./deploy/compose/seed-demo.sh` seeds rerunnable, fictional data into a running
launcher stack. `--only <step>` runs one step (`identity`, `api`, `history`,
`observatory`). It refuses to run unless `.env.local-http` points at the fixed
`*.localhost` origins. It also creates the non-admin user `aura-test-user`; its
password goes to `.secrets/test-user-password` and is never printed.

### Windows (Git Bash) notes

- Python: the launcher uses `py -3` when it works, then `python3`/`python`.
  On Windows `python3` is usually a Microsoft Store stub.
- On Windows the no-follow, `fchmod` and owner-only permission checks on secret
  files are skipped (Windows Python has no `O_NOFOLLOW` or POSIX mode bits).
  Linux and macOS keep the strict checks.
- `C:/...` and `C:\...` paths are accepted in `*_FILE` settings.
- `.gitattributes` forces LF for scripts and everything under `deploy/`. If a
  container fails with `/bin/sh^M` or `exec format error`, your checkout still
  has CRLF working copies from before `.gitattributes` existed. `git add
  --renormalize .` does not fix that (it only rewrites the index); follow the
  safe re-checkout in [Windows line endings](../development/getting-started.md#windows-line-endings).
- The relay is a detached Python process (no `systemd-run`/`socat`); its PID is
  in `.local-ollama-relay.pid` and `down`/`reset` kill it.

## Ollama relay

Core reaches Ollama at `AURA_OLLAMA_URL` (default
`http://host.docker.internal:11434`). If containers cannot route to your
Ollama host directly, set in `.env`:

```sh
AURA_LOCAL_OLLAMA_RELAY_TARGET=<ollama-ip>:11434   # or [::1]:11434
AURA_LOCAL_OLLAMA_RELAY_PORT=11435                 # optional, default 11435
```

- Accepted targets: IPv4 `address:port` in loopback (`127.*`) or RFC 1918
  ranges, or bracketed IPv6 `[address]:port` for loopback (`[::1]`) or
  unique-local (`fc00::/7`). Use `[::1]:11434` when Ollama listens on IPv6
  loopback because something else holds `127.0.0.1:11434`.
- The relay listens on `127.0.0.1:<relay port>` only and is never bound to the
  LAN. Docker Desktop forwards `host.docker.internal` to the host's
  `127.0.0.1`, so containers on a non-internal network reach it. Containers
  on `internal: true` networks cannot reach the host at all.
- The launcher writes `AURA_OLLAMA_URL` and `AURA_OBSERVATORY_LOCAL_JUDGE_ORIGIN`
  as `http://host.docker.internal:<relay port>` into `.env.local-http`.
- Linux/WSL uses a transient user unit `aura-local-ollama-relay.service`
  (`systemd-run`, `systemctl`, `socat` required). Git Bash on Windows uses
  `deploy/compose/ollama-relay.py`.
- A `127.*` target on the relay port itself is refused (it would forward to
  itself).

Leave the target empty when direct routing works.

## Secrets

All runtime secrets are files mounted as Compose secrets; defaults are under
`./.secrets/` (ignored by Git), each overridable with its `*_FILE` variable in
`.env`. Never `cat`, echo, paste or commit them. To check one exists without
printing it: `test -s .secrets/<name> && echo present` (bash) or
`(Get-Item .secrets/<name>).Length -gt 0` (PowerShell).

The launcher creates these when missing (owner-only, random values):

| Created by `local-http.sh` | Files |
|---|---|
| Authentik owner | `authentik-owner-password` |
| NATS | `aura-nats-bootstrap-password`, `aura-nats-dispatch-password`, `aura-nats-runner-password`, `aura-nats-run-evidence-password`, `aura-nats-run-evidence-bootstrap-password` |
| Evaluation runner DB | `aura-evaluation-runner-database-password` |
| Garage keys (Observatory, run evidence, judge, evaluation runner) | `observatory-*-access-key` / `-secret-key`, `aura-evaluation-runner-garage-*-key` |

A Garage key at its default path that has the wrong format is rotated
automatically; one at a custom path makes `up` fail instead.

**Upgrading an existing stack:** every Garage bootstrap job now runs the same
fail-closed script (`deploy/docker/garage-bootstrap.sh`). The Core bootstrap is
stricter than it used to be: it also denies the owner flag, rejects a Core key that
already holds a grant on any other bucket, and requires exactly one read-write row
on the Core bucket. A key that picked up an extra grant makes the job exit 78 and
the stack stop at that dependency. Fix it by removing the extra grant with
`garage bucket deny` (or by `reset` on a disposable local stack); never relax the
script.

You create the rest yourself before the first `up` (one random single-line
value per file): `aura-core-database-password`, `aura-oidc-client-secret`,
`aura-nats-password`, `aura-valkey-password`, `aura-garage-rpc-secret`,
`aura-garage-access-key`, `aura-garage-secret-key`, `aura-artifact-access-key`,
`aura-artifact-secret-key`, `observatory-database-password`,
`observatory-oidc-client-secret`, `observatory-session-password`,
`observatory-ingest-credential`, `observatory-clickhouse-password`, and for
Authentik `authentik-database-password`, `authentik-secret-key`,
`authentik-bootstrap-password`, `authentik-valkey-password`. The full list with
defaults is the `secrets:` block of each Compose file.

### Valkey passwords

Core's `aura-valkey`, Observatory's `observatory-session` and
`authentik-valkey` are separate, non-persistent instances on separate
networks. The password is read from the secret file, rejected if empty or
multi-line, and written to a `0600` config file on a private tmpfs
(`/run/valkey`); it never appears on argv (`/proc/*/cmdline`, `docker top`).
The healthcheck passes it through `REDISCLI_AUTH`. To debug, use the same
pattern inside the container instead of `-a <password>`:

```sh
docker compose exec aura-valkey sh -c 'REDISCLI_AUTH="$(cat "$VALKEY_PASSWORD_FILE")" valkey-cli ping'
```

## Image pinning

`deploy/images.env` is the single list of third-party images, one
`<repository>:<tag>@sha256:<index digest>` per line. `.env.example` mirrors the
Compose keys; Compose defaults and Dockerfile `ARG` defaults repeat the same
values. `deploy/tests/test_images_pinned.py` fails when any of them drift.

To bump a pin:

1. Look up the multi-platform index digest (read-only):
   `docker buildx imagetools inspect <repository>:<new-tag>` and copy the
   top-level `Digest:`.
2. Update the line in `deploy/images.env` and every matching default: the
   `${VAR:-...}` defaults in `compose.yaml` and `deploy/compose/*.yaml`, the
   `ARG` default in `deploy/docker/*.Dockerfile`, and `.env.example`.
3. Run `uv run pytest deploy/tests/test_images_pinned.py` and, if Compose
   files changed, `uv run pytest deploy/compose/test_topology.py -q`.

Provider images are a reviewed refresh: rerun the seccomp verification in
[ADR-0022](../adr/0022-research-provider-seccomp-profiles.md) when you bump them.

## Healthchecks

| Service | Check |
|---|---|
| `aura-web`, `observatory-web` | `GET /healthz` on nginx returns `ok` (static; does not touch the API) |
| `aura-core-api` | `GET /health/live` on port 8000 (liveness; readiness `/health/ready` probes Postgres, NATS, Valkey and OIDC, and nginx serves it only to callers inside the `aura-web` container) |
| `aura-core-worker`, `aura-core-scheduler`, `observatory-worker`, `observatory-evaluation-worker`, `observatory-evaluation-scheduler`, `aura-evaluation-runner` | The entrypoint process is present in `/proc` (process liveness, no network call) |
| `aura-core-postgres`, `observatory-postgres`, `authentik-postgres` | PID 1 is the final `postgres` (not the initdb server) and `pg_isready` |
| `aura-nats` | Monitoring `GET :8222/healthz` reports `ok` |
| `aura-valkey`, `observatory-session`, `authentik-valkey` | Authenticated `valkey-cli ping` returns `PONG` |
| `aura-document-parser` | `GET /healthz` returns `ok` |
| `aura-garage` | `garage status` succeeds |
| `observatory-api` | `GET /health` on port 8000 |
| `observatory-clickhouse` | `GET :8123/ping` |
| `authentik-server` | `GET /-/health/ready/` |
| Research providers | `GET /health/live` on port 8080 |
| `aura-core-migrate` and one-shot bootstrap jobs | None (they exit) |

See why a service is unhealthy:

```sh
docker inspect --format '{{json .State.Health}}' <container>
```

## nginx security headers and CSP

Both edges set the same header set: `Content-Security-Policy`,
`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
`Permissions-Policy`, `Cross-Origin-Opener-Policy`. Files:
`deploy/docker/aura-web.nginx.conf` and `deploy/docker/observatory-web.nginx.conf`.

- nginx drops inherited `add_header` lines in any `location` that sets its own,
  so the full set is repeated per location.
  `deploy/tests/test_nginx_security_headers.py` enforces this; keep it green
  when you add a location.
- Documents get the app CSP (`script-src 'self'` plus one `sha256-...`).
  API, health and `/healthz` responses get `default-src 'none'`.
- No HSTS: the edge is plain HTTP on loopback. A TLS terminator in front must
  add `Strict-Transport-Security`.

The `sha256-...` in `script-src` allows the one inline script that Angular's
production build adds for critical CSS (it flips the deferred stylesheet from
`media="print"` to `all`). If an Angular or build-tool upgrade changes that
script, the browser blocks it and the page renders without the full
stylesheet. Alternatives: update the hash, or set `inlineCritical: false` in
the build's `optimization.styles` options so no inline script is emitted (then
drop the hash).

Debug a CSP block:

1. Open DevTools, Console. A block is logged as `Refused to execute inline
   script because it violates ... Content-Security-Policy` and names the
   expected `sha256-...`.
2. Network tab, select the document, Response Headers: confirm which CSP was
   served (a `default-src 'none'` CSP on a document means the request hit an
   API or health location).
3. Put the new hash into every document CSP line in the nginx config, rebuild
   the web image and rerun `uv run pytest deploy/tests/test_nginx_security_headers.py`.

## Seccomp profiles (research providers)

| Profile | Used by |
|---|---|
| `deploy/research/provider-seccomp.json` | SearXNG, static fetcher |
| `deploy/research/browser-provider-seccomp.json` | Browser fetcher (adds Chromium's sandbox surface: `unshare`, unrestricted `clone`, `chroot`, `seccomp`, `memfd_create`, ...) |

Both are allowlists with `defaultAction: SCMP_ACT_ERRNO`: a syscall outside
the list fails with `EPERM` ("Operation not permitted") instead of killing the
process. `clone3` returns `ENOSYS` so glibc falls back to the filtered
`clone`. Rationale and the always-denied list are in
[ADR-0022](../adr/0022-research-provider-seccomp-profiles.md). Never switch a
provider to `seccomp=unconfined`. The browser profile needs a host that
allows unprivileged user namespaces.

Debug a seccomp failure:

1. Logs: `docker compose logs <service>`. Look for `operation not permitted` from
   runc (`fstatfs`, `reopen exec fifo`) or the application.
2. Exit code: `docker inspect --format '{{.State.ExitCode}}' <container>`.
   With the shipped `ERRNO` profiles the code is the application's own. Exit
   code `159` (128 + `SIGSYS`) appears only when you trace with a profile
   whose default is `SCMP_ACT_KILL` or `SCMP_ACT_TRAP`.
3. Find the syscall: on the Docker host (WSL2 VM for Docker Desktop) run
   `dmesg | grep -i seccomp` or check the audit log
   (`ausearch -m SECCOMP`); a temporary copy of the profile with
   `SCMP_ACT_LOG` or `SCMP_ACT_TRAP` as default makes the denied syscall
   visible. Add a syscall only with a rationale row in ADR-0022, and rerun
   `uv run pytest deploy/tests/test_aura0144_research_provider_security.py`.
