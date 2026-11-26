# Overnight redesign: decision log

- Start: 2026-11-26 16:54 Europe/Brussels
- Starting weekly usage: 98% (all models); 5-hour window 19%. Weekly window resets by itself 2026-11-27 ~12:00.
- Wind-down: 2026-11-27 07:00. Hard stop: 2026-11-27 08:30 (Brussels).
- Integration branch: `feature/overnight-redesign` (from origin/dev `fb80e48`). One draft PR into `dev`.
- Budget thresholds (80% / 90% / 95%) apply only after a RESET line appears below.

## Usage readings
- 16:54 — weekly 98% (pre-reset, log only)

## Decisions
- 16:54 orchestrator: an earlier attempt in this session family stopped at minute 0 because usage was 97%. The prompt says the thresholds do not apply before the reset, so this run proceeds. Alternative (stop) rejected.
- 16:55 orchestrator: worktrees live under `.claude/worktrees/` (integration + stack); Phase 0 adds that path to `.gitignore`.

## State snapshots
- 16:56 — integration branch created; stack worktree at `.claude/worktrees/stack` (detached, origin/dev). Next: push, draft PR, crons, auditor, stack build, Phase 0 / 0.1 / 0.2.
