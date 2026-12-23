# ADR-0022: Research provider seccomp profiles

- **Status:** Accepted
- **Date:** 2026-11-26
- **Scope:** Research provider containers (`deploy/research/*-seccomp.json`, `deploy/compose/research-providers.yaml`)
- **Decision owner:** Repository owner (overnight redesign run, deploy-hardening slice)
- **Refines:** [ADR-0018](0018-governed-web-research-providers.md), section *Secrets, process, filesystem, and resource boundary* ("restrictive seccomp profile"). ADR-0018 itself is unchanged.

## Context and decision

Review finding BUGS-7 showed that the single provider allowlist could not start
any container: runc's own `fstatfs` after the filter is loaded was denied
(`reopen exec fifo ... fstatfs ... operation not permitted`), and asyncio's
`socketpair` self-pipe, `fcntl`, `dup2`, `kill`, `wait4` and others were
missing. This decision replaces the "restrictive seccomp profile" wording in
*Secrets, process, filesystem, and resource boundary* with two reviewed
profiles. Both keep `defaultAction: SCMP_ACT_ERRNO` and are never replaced by
`unconfined`.

| Profile | Applied to | Shape |
|---|---|---|
| `deploy/research/provider-seccomp.json` | SearXNG, static fetcher | Allowlist; `clone` only without namespace flags (mask `0x7E020000`, as Docker's default profile does without `CAP_SYS_ADMIN`); `clone3` returns `ENOSYS` so glibc falls back to the filtered `clone`. |
| `deploy/research/browser-provider-seccomp.json` | Browser fetcher | The provider allowlist plus the Chromium surface below, including unrestricted `clone` and `unshare`. |

Rationale by group:

| Syscalls | Why | Evidence |
|---|---|---|
| `fstatfs`, `openat2`, `close_range`, `access`, `faccessat2` | runc/tini after the filter loads, before and around `execve` | traced |
| `socketpair`, `epoll_*`, `fcntl`, `dup*`, `pipe2`, `getpeername`, `accept4`, `rt_sigtimedwait` | asyncio loop, uvicorn, httpx, ssl | traced |
| `vfork`, `clone` (filtered), `execve`, `wait4`, `kill`, `setpgid`, `pidfd_open`, `close_range` | egress attestation probe via `subprocess.run`, SearXNG entrypoint's `sh` `&`/`kill`/`wait` | traced |
| `link`, `mkdir`, `chmod`, `chdir`, `unlink`, `rt_sigsuspend` | SearXNG worker processes (`multiprocessing` spawn/forkserver in `/tmp`) | traced |
| `sendmmsg`, `recvmmsg` | glibc resolver sends A and AAAA queries together | analysed (no network in probe) |
| `eventfd2`, `epoll_pwait`, `epoll_pwait2`, `fork`, `tgkill`, `waitid` | tokio/granian or musl runtimes in the SearXNG image, thread signalling | analysed |
| `unshare`, unrestricted `clone`, `chroot`, `seccomp` | Chromium's namespace sandbox (`chromium_sandbox=True`) creates a user namespace and chroots into an empty directory; renderers install seccomp-bpf | browser profile only; user-namespace create plus `chroot` verified under the profile |
| `memfd_create`, `fallocate`, `ftruncate`, `symlink`, `flock`, `setsid`, `capget`/`capset`, `timerfd_*`, `inotify_*`, `sched_*`, `pkey_*` | Chromium shared memory, profile `SingletonLock`, detached process group, capability drop, V8/Node runtime | browser profile only; analysed |

Still denied in both profiles (enforced by
`deploy/tests/test_aura0144_research_provider_security.py`): `mount` family and
new mount API, `pivot_root`, `setns`, `ptrace`, `process_vm_*`, `bpf`,
`perf_event_open`, `kexec_*`, module loading, `keyctl`, `userfaultfd`,
`io_uring_*`, `open_by_handle_at`, clock/host setters, `personality`, and
`setuid`/`setgid` family. `memfd_create` stays out of the non-browser profile
because it allows fileless execution that bypasses the `noexec` tmpfs.

The trade-off for the browser fetcher is deliberate: allowing user-namespace
creation exposes more kernel surface than Docker's default, but it keeps
Chromium's renderer sandbox between hostile pages and the browser process,
which is the more likely attack path. Switching to `--no-sandbox` requires a
new review of this decision. The host must permit unprivileged user
namespaces (for example Ubuntu's AppArmor userns restriction must allow it).

Verification scope (2026-11-26, Docker Desktop on a WSL2 6.6 kernel): the
provider images were not built locally, so both profiles were exercised with
a present CPython 3.14 + httpx + uvicorn image under the compose restrictions
(`--read-only`, `cap-drop ALL`, `no-new-privileges`, `init`, noexec tmpfs,
non-root user, no network). The traced runs used `SCMP_ACT_TRAP` as default
so any syscall outside the allowlist killed the run; each traced syscall was
confirmed necessary by removing it. Starting the real SearXNG image (granian)
and launching Chromium under the browser profile remain unverified and must be
checked with a fixture fetch before a provider is enabled.

The provider image references in `deploy/compose/research-providers.yaml` are
plain local tags (DEPL-9): the integrity pin is the digest-pinned base image
passed as a build argument and used by each Dockerfile `FROM`. The browser
fetcher uses Playwright 1.56 (Python image) while the frontend test images use
Playwright 1.63; Playwright for the provider comes from that pinned base
image, so the split is intentional and the provider pin moves only in a
reviewed provider image refresh that re-runs the seccomp verification.
