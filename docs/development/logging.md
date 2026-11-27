# Core logging

Telemetry and logging are separate in Aura Core:

- **Telemetry** (`aura_core/platform/telemetry.py`) records metrics and spans. It is
  metadata-only and is what Observatory reads.
- **Logging** (`aura_core/platform/logging.py`) is for operator diagnostics: what failed,
  where, and how often. Logs never go to Observatory.

## Setup and naming

- Each Core process entrypoint (API, worker, scheduler, evaluation runner) calls
  `configure_logging()` once at startup. It sets one format on the `aura_core` logger
  tree and leaves root and `uvicorn.*` loggers alone. Repeat calls only update the level.
  The API calls it in its lifespan, not at import time, so importing the app has no
  logging side effect. When the root logger already has a handler, the Core handler
  stays quiet and the record is printed once, by the root handler.
- The level comes from `AURA_LOG_LEVEL` (`DEBUG`, `INFO`, `WARNING`, `ERROR`); default `INFO`.
- Module loggers: `LOGGER = logging.getLogger(__name__)`. No `_LOGGER`, no custom names.

## Levels

- `ERROR`: a request, job or scan failed and nothing recovered it.
- `WARNING`: something failed but the caller continued (best-effort work, a fallback).
- `INFO`: process lifecycle (startup, shutdown, configuration chosen).
- `DEBUG`: local diagnosis only, adding stack frames (no exception messages) to
  swallowed failures. Never enable it in production.

## Privacy rule

Logs must never contain user content, prompts, memory or reminder text, tokens,
secrets, emails or raw provider error text. Do not log `str(exc)` or `exc.args`.
Log a fixed message plus bounded fields only: `operation`, `error_class`
(`type(exc).__name__`), `run_id`, `trace_id` and other ids. The formatter renders those
`extra` fields after the message.

## Choosing how to handle an exception

1. **Let it propagate** (default); an outer boundary records it. In the API, the unhandled-exception handler logs it
   once. In the worker, every loop (recovery, housekeeping and the memory, resume,
   workflow, document and research delivery consumers in `entrypoints/worker/`) records
   it with `log_swallowed` under a fixed `worker.<loop>.*` operation and retries.
2. **Narrow the except** when you handle a specific, expected error
   (`except KeyError:`). A narrow, expected case needs no log.
3. **`log_swallowed(LOGGER, "domain.operation", exc)`** inside an `except Exception`
   block that keeps a business fallback (return an empty list, mark an outcome
   `unknown`). The fallback stays; the failure becomes visible.
4. **`with best_effort(LOGGER, "domain.operation"):`** around work whose failure must not
   break the caller, mainly telemetry emission. It replaces
   `try: ... except Exception: pass`.

Both helpers catch `Exception` only (`CancelledError`, `KeyboardInterrupt` and
`SystemExit` propagate), log a WARNING with `operation` and `error_class`, add the
stack frames only (never the exception message or chained exception messages) as a
separate DEBUG record, and allow at most one WARNING per logger and operation
per 60 seconds. The next WARNING after a quiet period reports `suppressed=<count>`.
Operation names are fixed dotted strings such as `briefings.context.load`; never build
them from user data.

## Clock

Use `aura_core.platform.clock.utc_now()` for the current instant (aware UTC) and inject a
`Clock` (`Callable[[], datetime]`) where tests need control. `as_utc` and `ensure_aware`
normalise injected clock readings; see the module docstring for which to use.
