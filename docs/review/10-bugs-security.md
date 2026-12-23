# 10 — Bugs and security issues

Scope: runtime bugs and security posture across aura-core, aura-observatory, the research fetchers, the nginx edge and the compose deploy files. A finder produced the candidate list. A second adversarial pass re-opened the cited files and confirmed the evidence for every finding below (the Codex agent setup is out of scope, as it is being replaced elsewhere).

## What's good

- Core API CSRF coverage is systematic. Every mutating route in `services/aura-core/src/aura_core/entrypoints/api/routes/*.py` is guarded by `require_csrf` (directly or via wrappers). `require_csrf` in `routes/dependencies.py` uses a constant-time token comparison and a strict Origin check.
- `require_session` in `routes/dependencies.py` returns 503 when `oidc_issuer` or `owner_subject` is unset, then enforces issuer and owner subject.
- BFF sessions: random ids stored hashed, `__Host-` Secure HttpOnly cookies, login state consumed atomically, previous session revoked on login (`platform/auth.py`, `domains/governance/identity/application.py`).
- Research fetchers have strong SSRF controls: `policy.py` in both fetchers (https, port 443, all resolved addresses must be public), `_PinnedNetworkBackend` DNS pinning, manual redirect re-validation, byte/redirect/deadline caps, Ed25519-signed requests with replay cache.
- Deploy posture: file-based Docker secrets, loopback-bound ports, non-root read-only containers with `cap_drop: ALL`, digest-pinned images, isolated internal networks.
- Frontend: assistant markdown goes through marked then DOMPurify with allow-lists (`frontend/libs/aura/interaction/conversations/src/lib/safe-markdown.ts`); no `bypassSecurityTrust*` usage found.
- Observatory SSE re-checks the session each loop iteration (`aura_observatory/entrypoints/api/app.py`, `session_is_authorized`).

## Findings

### BUGS-1 — Approvals SSE wake event is never reset, so every stream hot-loops
**Priority:** high · **Effort:** S · **Touches:** `services/aura-core/src/aura_core/domains/governance/approvals/repository.py`, `services/aura-core/tests/test_approval_stream.py`

**Problem.** `MemoryApprovalRepository.notify_wakeup` / `notify_resume_wakeup` (about lines 596-602) and `SqlApprovalRepository.notify_wakeup` / `notify_resume_wakeup` (about lines 1160-1166) only call `self._wake.set()`. Unlike the notifications repository (`domains/automation/notifications/repository.py`, `notify_wakeup`: `set()` then `self._wake = asyncio.Event()`), they never replace the Event. After the first wakeup, `wait_for_wakeup` returns True immediately forever. In `entrypoints/api/routes/approvals.py` (`stream_approval_events.generate`) the loop therefore runs `replay()` against PostgreSQL continuously and never reaches the 15 s wait or the heartbeat. Each open approvals stream becomes a busy DB and CPU loop for the life of the process.

**Recommendation.** In both approval repositories make both notify methods do `self._wake.set(); self._wake = asyncio.Event()`. Optionally extract one shared wake-broadcaster helper later; keep this fix to the repository file and its test.

**Reproduce / test.** With `MemoryApprovalRepository`: `await repo.notify_wakeup(uuid4())`, then `await repo.wait_for_wakeup(timeout=0.05)` returns True; it should return False. Add to `test_approval_stream.py`: after one wakeup is consumed, a second `wait_for_wakeup(timeout=0.05)` returns False, for both notify methods and for the SQL repository with a stub session factory.

### BUGS-2 — Core SSE streams keep delivering after logout or session expiry
**Priority:** med · **Effort:** M · **Touches:** `services/aura-core/src/aura_core/entrypoints/api/routes/{dependencies,approvals,notifications,runs,tasks,workflows}.py`

**Problem.** The Core SSE routes authenticate once through `Depends(require_session)` at connect time. The generator in `approvals.py` (`stream_approval_events.generate`) loops until disconnect or the nginx read timeout without re-checking the session. Logout, idle expiry and absolute expiry do not end an open stream, so events keep flowing to a client whose cookie was revoked. Observatory re-validates per loop iteration (`session_is_authorized`), so the two services are inconsistent.

**Recommendation.** Add one helper in `routes/dependencies.py` (for example `session_still_valid(request)`) that re-reads the session and compares the principal. Call it each loop iteration, and before each yield, in all five SSE generators, ending the stream when false.

**Reproduce / test.** Sign in, open `GET /api/v1/approvals/stream`, call logout, emit an approval event: it is still delivered. Test with `create_app(testing=True)`: open the stream, revoke the session, emit an event, assert the stream closes without it. Parametrize across the five stream endpoints.

### BUGS-3 — No CSP, framing protection, nosniff or Referrer-Policy on the public edge
**Priority:** med · **Effort:** M · **Touches:** `deploy/docker/aura-web.nginx.conf`, `deploy/docker/observatory-web.nginx.conf`, `deploy/compose/test_topology.py`, `services/aura-core/src/aura_core/entrypoints/api/routes/attachments.py`

**Problem.** Every `add_header` in both nginx configs is `Cache-Control`; no Content-Security-Policy, `frame-ancestors` / X-Frame-Options, X-Content-Type-Options or Referrer-Policy is set. The app renders model- and web-derived content, so CSP is the backstop if sanitising is bypassed, and the approve/reject UI can be framed. `attachments.py:get_preview` serves user-supplied image bytes without `nosniff`. `aura-web.nginx.conf` also proxies `location = /health/ready` unauthenticated, which fans out to DB, NATS, Valkey and OIDC probes.

**Recommendation.** Add an `add_header ... always` set to both server blocks: CSP (`default-src 'self'`, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, `form-action 'self'`, with img/style/connect sources tuned against the Angular build), nosniff, `Referrer-Policy: no-referrer`, X-Frame-Options DENY; HSTS only behind TLS. Restrict or briefly cache `/health/ready`. Add `nosniff` to the attachment preview response. Note that nginx `add_header` in a `location` block overrides inherited server-level headers, so repeat the set per location or use an include.

**Reproduce / test.** `curl -sI http://127.0.0.1:4200/` shows no security headers. Test: parse both nginx confs in `deploy/compose/test_topology.py` and assert the headers exist for every location that sets its own `add_header`. Add an e2e run that fails on console CSP violations.

### BUGS-4 — Browser fetcher: WebSockets bypass `page.route`, so validated egress has a hole
**Priority:** med · **Effort:** M · **Touches:** `services/aura-research-browser-fetcher/src/aura_research_browser_fetcher/fetcher.py`, `services/aura-research-browser-fetcher/tests/`, `deploy/compose/e2e/research-fixtures/hostile.html`

**Problem.** `_fetch` registers only `await page.route("**/*", bounded_route)` (about line 277). Playwright's `page.route` does not intercept WebSocket connections (that needs `route_web_socket`). The `resource_type in {"image","font","media","websocket"}` abort in `_route_request` (line 459) and the matching check at line 539 therefore never fire for sockets. JavaScript on a hostile page can open a WebSocket (or WebRTC) from Chromium directly to an internal host, bypassing the DNS-pinning and public-IP checks. The remaining barrier is the operator-provisioned egress network. `_route_request` also forwards the page's chosen HTTP method and body to public hosts.

**Recommendation.** Call `await context.route_web_socket("**/*", lambda ws: ws.close())` in `_fetch`; add launch args disabling non-proxied WebRTC UDP; restrict non-GET/HEAD subrequests unless the top-level navigation needs them.

**Reproduce / test.** Serve a page with `new WebSocket("ws://<internal-host>/")` through the browser fetcher on a network that reaches that host; the upgrade leaves Chromium unrouted. Add a unit test that a WebSocket handler is registered and closes sockets, plus a hostile e2e fixture observing no connection on a private listener.

### BUGS-7 — Provider seccomp profile is only statically linted and omits syscalls the runtimes need
**Priority:** med · **Effort:** M · **Touches:** `deploy/research/provider-seccomp.json`, `deploy/compose/research-providers.yaml`, `deploy/tests/test_aura0144_research_provider_security.py`, `docs/adr/0018-governed-web-research-providers.md`

**Problem.** `provider-seccomp.json` is a strict allowlist (`defaultAction: SCMP_ACT_ERRNO`) with a single ALLOW group that does not include `socketpair` (asyncio's loop self-pipe), `fcntl`, `dup`/`dup2`, `eventfd2`, `memfd_create`, `kill`/`tgkill` or `epoll_pwait`. The same profile is applied to the SearXNG adapter, static fetcher and browser fetcher, and Chromium (`chromium_sandbox=True`, fetcher.py line 251) needs more again. The only tests (`test_seccomp_profile_is_restrictive...`, `test_seccomp_allowlist_excludes_namespace_mount_and_kernel_escape_syscalls`) check JSON shape and exclusions; nothing starts a container under the profile. Providers are off by default, so the likely outcome is a provider that will not start, then an operator switching to unconfined and losing the promised hardening. (Not run here; Docker was out of scope.)

**Recommendation.** Derive per-image profiles from a traced run (Docker default profile minus dangerous calls). Decide and document how Chromium's sandbox obtains its namespaces versus `--no-sandbox` inside the container. Add a gated compose smoke test that starts each provider under its profile and hits `/health/live`. Keep the existing exclusion test unweakened; record any `clone`/namespace decision in the ADR.

**Reproduce / test.** `docker run --rm --security-opt seccomp=deploy/research/provider-seccomp.json <static-fetcher image>` and check that uvicorn starts; run one fixture fetch on the browser fetcher. Add a docker-gated integration test in `deploy/compose/e2e`.

### BUGS-5 — OIDC login has no PKCE and state is not bound to the initiating browser
**Priority:** low · **Effort:** M · **Touches:** `services/aura-core/src/aura_core/platform/oidc.py`, `services/aura-core/src/aura_core/domains/governance/identity/application.py`, `services/aura-core/src/aura_core/domains/governance/identity/models.py`, `services/aura-core/src/aura_core/entrypoints/api/routes/auth.py`, `services/aura-observatory/src/aura_observatory/auth.py`, `services/aura-observatory/src/aura_observatory/entrypoints/api/app.py`

**Problem.** `platform/oidc.py` contains no `code_challenge` or `code_verifier`; only the calendar provider (`providers/calendars/google_calendar.py`) uses a verifier. The login state is stored server-side keyed by the state value and is not tied to a browser cookie, so a browser presenting a valid state and code completes login (login CSRF / session fixation shape). The impact is limited because only the single configured owner subject is authorised, which is why this is rated low rather than med.

**Recommendation.** Generate a per-login `code_verifier`, store it in the login state, send an S256 `code_challenge`, and send the verifier in the token request. Also set a short-lived `__Host-` HttpOnly login-binding cookie in `start_login`, store its hash in the login state, and verify it in the callback. Same change in Observatory `auth.py`.

**Reproduce / test.** The authorization URL has no `code_challenge`. Tests: assert `code_challenge` and `S256` in the URL; assert the token request carries the matching verifier; assert a callback without the binding cookie returns 400.

### BUGS-6 — Session sliding refresh can resurrect a session after logout
**Priority:** low · **Effort:** S · **Touches:** `services/aura-core/src/aura_core/platform/auth.py`, `services/aura-observatory/src/aura_observatory/auth.py`, `services/aura-core/tests/`, `services/aura-observatory/tests/`

**Problem.** `SessionService.get` (`platform/auth.py` around lines 694-703) and `ObservatoryAuth.get_session` (`aura_observatory/auth.py` lines 453-480) read the session, then rewrite it with `put` whenever `refreshed_idle != idle_expires_at`, which is true on almost every request because it is derived from now. A request in flight during `revoke` can finish its `put` after the delete and recreate a valid session until absolute expiry. It also costs one Valkey write per request, including SSE reconnects.

**Recommendation.** Refresh only after a threshold (for example 5 minutes) has elapsed, and make the write conditional on the key existing (Redis `SET ... XX`) through a new `refresh` backend method. Apply to both services.

**Reproduce / test.** With a gated fake backend, pause `get()` between read and `put`, run `revoke()`, release; `get()` then returns a session again. Test that after revoke `get` returns None even with an in-flight earlier call, and that a `get` within the threshold performs zero puts.

### BUGS-8 — `require_memory_session` is a drifted copy of `require_session`
**Priority:** low · **Effort:** S · **Touches:** `services/aura-core/src/aura_core/entrypoints/api/routes/models.py`, `services/aura-core/src/aura_core/entrypoints/api/routes/dependencies.py`, `services/aura-core/tests/`

**Problem.** `models.py:require_memory_session` (lines 30-41) duplicates `require_session` but lacks its 503 guard for unset `oidc_issuer` / `owner_subject` and returns 404 instead of 403 for a non-owner subject. Related wrappers exist in `conversations.py` (`_branch_session`, `_branch_csrf`), `runs.py` (`_regenerate_csrf`) and `personas.py` (`require_preview_csrf`); these were not re-verified in detail. Note that comparing against an empty configured `owner_subject` is the main risk when the guard is missing.

**Recommendation.** Make `require_memory_session` delegate to `require_session` (keeping the 404 mapping only if the contract requires it). Add a route-inventory test asserting every non-allow-listed route resolves to `require_session`, and every mutating route to `require_csrf` directly or via a registered wrapper.

**Reproduce / test.** Configure an empty `owner_subject` and call the memory model configuration endpoint with a session: other routes return 503, this one does not. Add the inventory test described above.

### BUGS-10 — Valkey password appears on the process command line and in healthcheck argv
**Priority:** low · **Effort:** S · **Touches:** `compose.yaml`, `deploy/compose/local-identity.yaml`, `deploy/compose/test_topology.py`

**Problem.** `compose.yaml` lines 371 and 1482 run `valkey-server ... --requirepass "$VALKEY_PASSWORD"` and lines 374 and 1488 run `valkey-cli -a "$(cat /run/secrets/...)"`; `deploy/compose/local-identity.yaml` lines 138 and 141 do the same for Authentik's Valkey. The expanded secret is visible in `/proc/*/cmdline` and `docker top`. This is inconsistent with the no-secrets-on-argv posture of `deploy/docker/nats-entrypoint.sh`. Exposure is limited to host-level observers (ports are loopback-bound), hence low.

**Recommendation.** Write a 0600 tmpfs config containing `requirepass` at start and run `valkey-server /tmp/valkey.conf`; use `REDISCLI_AUTH` for healthchecks instead of `-a`.

**Reproduce / test.** `docker compose exec aura-valkey cat /proc/1/cmdline | tr '\0' ' '` shows the password. Extend `deploy/compose/test_topology.py` to fail on `--requirepass` or `valkey-cli -a` combined with a secret expansion.

### BUGS-9 — Generated-artifact download filename loses its extension
**Priority:** low · **Effort:** S · **Touches:** `services/aura-core/src/aura_core/domains/artifacts/generated/public.py`, `services/aura-core/tests/test_generated_artifact_api.py`, `contracts/`

**Problem.** `safe_filename` (public.py lines 374-380) appends the suffix and then returns `f"{base}-r{revision}"`, yielding `Title.txt-r1`; the extension is not last, so the OS cannot associate the file. `test_generated_artifact_api.py` line 27 pins `"Title.txt-r1"`, and `routes/artifacts.py` uses it for Content-Disposition.

**Recommendation.** Build the name as stem, `-r{revision}`, then suffix, stripping an existing suffix from the stem first. Update the test expectation to `Title-r1.txt` as a deliberate correction (this changes an expected value to fix a real defect; confirm `contracts/` and the frontend do not depend on the old string).

**Reproduce / test.** Download any text artifact; the saved name ends in `.txt-r1`. Parametrized test: result ends in `.md`, `.txt` or `.json` per media type, no duplicated suffix, length within `MAX_FILENAME_LENGTH` plus revision.

## Suggested slices

1. **Core SSE and session correctness** — BUGS-1, BUGS-2, BUGS-6 (Core part), BUGS-8, BUGS-9. Owns `services/aura-core/src/aura_core/domains/governance/approvals/`, `.../entrypoints/api/routes/`, `.../platform/auth.py`, `.../domains/artifacts/generated/public.py`, `services/aura-core/tests/`. BUGS-1 is the quick win and should land first. No dependencies on other areas.
2. **Auth hardening across Core and Observatory** — BUGS-5 and the Observatory part of BUGS-6. Owns `services/aura-core/src/aura_core/platform/oidc.py`, `.../domains/governance/identity/`, `services/aura-observatory/src/aura_observatory/auth.py` and `.../entrypoints/api/app.py`. Depends on slice 1 only for `platform/auth.py` (sequence after it, or hand BUGS-6 Core to this slice).
3. **Deploy and edge hardening** — BUGS-3 (nginx files and the attachment preview header, coordinate the one-line `attachments.py` change with slice 1), BUGS-4, BUGS-7, BUGS-10. Owns `deploy/`, `compose.yaml`, `services/aura-research-browser-fetcher/`. Overlaps area 08 (deployment) for compose and seccomp files; agree a single owner there.

## Rejected during verification

None. All ten findings were confirmed against the code. Adjustments made: BUGS-5 downgraded from med to low (owner-only login limits impact); finder id typo "BUGS-2," corrected; BUGS-3 note added about nginx `add_header` inheritance; BUGS-8 wrapper claims beyond `require_memory_session` were not re-verified in detail and are marked as such.

## Follow-up: Observatory part of BUGS-5 / BUGS-6 (spec)

Core is fixed in slice S05 (group S05-core-auth). Observatory was not touched; apply the same design there, reusing the Core implementation as the reference: `aura_core/domains/governance/identity/application.py` (`LoginService.start`/`complete`, `pkce_s256_challenge`, `browser_binding_digest`), `aura_core/platform/oidc.py` (`OidcClient.authorization_url`, `exchange_code`), `aura_core/platform/auth.py` (`Settings.login_binding_cookie`, `SessionBackend.refresh`, `SessionService.get`) and `aura_core/entrypoints/api/routes/auth.py`. Observatory must keep its own copy (Core/Observatory isolation); do not import from `aura_core`.

**BUGS-5 (PKCE and browser-bound state), `services/aura-observatory/src/aura_observatory/auth.py`.**
- `LoginState`: add `code_verifier: str` and `browser_binding_hash: str` (SHA-256 hex of the cookie value; never store the raw value).
- `RedisLoginStateBackend.put`/`consume`: serialise both fields; on `consume`, read them with `.get(...)` and default to `""` so states written before the change are rejected, not trusted. `MemoryLoginStateBackend` needs no change.
- `ObservatoryAuth.begin_login`: also generate `code_verifier = secrets.token_urlsafe(64)` and a `browser_binding = secrets.token_urlsafe(32)`, store the verifier and `_digest(browser_binding)`, and return the binding alongside state and nonce (extend the tuple or return a small dataclass).
- `ObservatoryAuth.authorization_url`: add `code_challenge` (base64url, unpadded SHA-256 of the verifier) and `code_challenge_method=S256` to the query; return the URL and the binding so the route can set the cookie.
- `ObservatoryAuth.authenticate_code`: take `code_verifier` and send it in the token request form data.
- Add a `verify_browser_binding(login_state, presented)` helper (or do it inline in the callback) that uses `hmac.compare_digest` and rejects a missing cookie, an empty stored hash or an empty verifier.

**BUGS-5, `services/aura-observatory/src/aura_observatory/entrypoints/api/app.py`.**
- `login`: set a cookie named `__Host-aura_observatory_login` when `settings.secure_cookies`, otherwise `aura_observatory_login`. Use `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=settings.login_state_ttl_seconds`, and `Secure` exactly when `secure_cookies` is set. Follow `_set_session_cookie`.
- `callback`: after `login_states.consume(state)` (keep consume first so a mismatched browser burns the state), reject when the binding does not match. Use the existing `state_invalid` recovery marker through `_callback_recovery_response`, record stage `login_binding` through `_record_auth_callback`, and do not call `authenticate_code`. On success, pass `login_state.code_verifier` to `authenticate_code` and delete the binding cookie on the redirect response.

**BUGS-6 (no session resurrection), `auth.py`.**
- `SessionBackend`: add `refresh(session_id, session, ttl_seconds) -> bool` that only overwrites an existing key. `RedisSessionBackend.refresh` uses `client.set(key, payload, ex=ttl_seconds, xx=True)`. `MemorySessionBackend.refresh` writes only if the key is present.
- `ObservatoryAuth.get_session`: refresh only when `refreshed - session.idle_expires_at >= 5 minutes` (named constant), call `sessions.refresh` instead of `sessions.put`, and return `None` when it returns `False`.

**Tests to add (under `services/aura-observatory/tests/`, next to `test_aura0079_auth.py` / `test_aura0084_auth_recovery.py`).**
- The login redirect carries `code_challenge` and `code_challenge_method=S256`, and sets the binding cookie with the attributes above for both secure and non-secure settings.
- The token request carries a `code_verifier` whose S256 hash equals the challenge (mock the httpx transport, as Core's `test_oidc_token_request_carries_code_verifier` does).
- A callback with no binding cookie, or the wrong one, returns the `state_invalid` recovery response, never calls the token endpoint, and leaves the state consumed.
- A pre-change Redis state payload (no new fields) is rejected.
- `get_session` within the refresh interval performs zero backend writes, and an interval-due `get_session` extends the idle expiry.
- A gated backend pauses `get_session` between read and refresh, `revoke` runs, and the in-flight call returns `None` without recreating the key (see Core `tests/test_session_refresh.py`). Plus a fake-Valkey test that `RedisSessionBackend.refresh` returns `False` after delete.
- Update existing Observatory fakes and fixtures that build `LoginState(...)` or call `authenticate_code(...)` to the new signatures as a deliberate change.
