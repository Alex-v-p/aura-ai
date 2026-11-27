"""Operator-diagnostic logging for Aura Core processes.

Telemetry (metrics and spans) lives in ``platform/telemetry.py``; this module is only
for operator diagnostics. Module loggers follow ``LOGGER = logging.getLogger(__name__)``.

Privacy: records carry fixed messages plus bounded fields (operation names, ids and
``error_class``). Exception messages, user content, prompts, tokens and provider error
text are never logged at any level. At DEBUG a swallowed failure also gets a record
with its stack frames only (file, line, function, source line), never the exception
message or the messages of chained exceptions.
"""

from __future__ import annotations

import logging
import os
import sys
import threading
import time
import traceback
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from typing import TextIO

LOG_LEVEL_ENV = "AURA_LOG_LEVEL"
DEFAULT_LEVEL = logging.INFO
ROOT_LOGGER_NAME = "aura_core"
LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"
WARNING_INTERVAL_SECONDS = 60.0
# Bounded, privacy-safe ``extra`` fields the Core formatter renders after the message.
CONTEXT_FIELDS = ("operation", "error_class", "suppressed", "run_id", "trace_id")
_MAX_OPERATION_CHARS = 128
_MAX_TRACKED_OPERATIONS = 1024
_MAX_FRAMES_CHARS = 4000


class _StderrHandler(logging.StreamHandler):  # type: ignore[type-arg]
    """Writes to the current ``sys.stderr`` so swapped streams (tests) never go stale."""

    def __init__(self) -> None:
        super().__init__()

    @property  # type: ignore[override]
    def stream(self) -> TextIO:
        return sys.stderr

    @stream.setter
    def stream(self, value: TextIO) -> None:
        del value

    def emit(self, record: logging.LogRecord) -> None:
        # When the process already has a root handler (basicConfig, a log config file),
        # the record reaches it by propagation; writing it here too would print it twice.
        if _root_outputs(record):
            return
        super().emit(record)


def _root_outputs(record: logging.LogRecord) -> bool:
    """Whether a root handler other than pytest's capture handlers will emit ``record``."""

    return any(
        record.levelno >= handler.level and not type(handler).__module__.startswith("_pytest")
        for handler in logging.getLogger().handlers
    )


class _ContextFormatter(logging.Formatter):
    """Appends the allow-listed ``CONTEXT_FIELDS`` present on a record as ``key=value``."""

    def formatMessage(self, record: logging.LogRecord) -> str:  # noqa: N802 - stdlib name
        text = super().formatMessage(record)
        fields = [
            f"{name}={getattr(record, name)}" for name in CONTEXT_FIELDS if hasattr(record, name)
        ]
        return f"{text} {' '.join(fields)}" if fields else text


class _AuraHandlerMarker:
    """Marks the handler ``configure_logging`` installed, so repeat calls reuse it."""


_MARKER = _AuraHandlerMarker()


def _resolve_level(level: int | str | None) -> int:
    raw: int | str | None = level if level is not None else os.environ.get(LOG_LEVEL_ENV)
    if isinstance(raw, int):
        return raw
    if isinstance(raw, str) and raw.strip():
        candidate = logging.getLevelName(raw.strip().upper())
        if isinstance(candidate, int):
            return candidate
    return DEFAULT_LEVEL


def configure_logging(level: int | str | None = None) -> logging.Logger:
    """Install the one Core log format on the ``aura_core`` logger tree.

    Call once at process startup from each Core entrypoint. The level comes from
    ``level``, else ``AURA_LOG_LEVEL``, else INFO (unknown names fall back to INFO).
    Repeat calls only update the level. Root and ``uvicorn.*`` loggers are untouched
    and records still propagate, so uvicorn logging and pytest ``caplog`` keep working.
    When the root logger has its own handler, the Core handler stays quiet so a record
    is printed once.
    """

    logger = logging.getLogger(ROOT_LOGGER_NAME)
    logger.setLevel(_resolve_level(level))
    if not any(getattr(handler, "_aura", None) is _MARKER for handler in logger.handlers):
        handler = _StderrHandler()
        handler._aura = _MARKER  # type: ignore[attr-defined]
        handler.setFormatter(_ContextFormatter(LOG_FORMAT))
        logger.addHandler(handler)
    return logger


class WarningRateLimiter:
    """Allows at most one record per key (logger and operation) per ``interval_seconds``.

    ``allow`` returns how many records were suppressed since the last allowed one, or
    ``None`` when this record must be dropped. The clock is injectable for tests.
    """

    def __init__(
        self,
        interval_seconds: float = WARNING_INTERVAL_SECONDS,
        *,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._interval = interval_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._state: dict[str, tuple[float, int]] = {}

    def allow(self, operation: str) -> int | None:
        now = self._clock()
        with self._lock:
            previous = self._state.get(operation)
            if previous is not None and now - previous[0] < self._interval:
                self._state[operation] = (previous[0], previous[1] + 1)
                return None
            if previous is None and len(self._state) >= _MAX_TRACKED_OPERATIONS:
                self._state.clear()
            self._state[operation] = (now, 0)
            return previous[1] if previous is not None else 0

    def reset(self) -> None:
        with self._lock:
            self._state.clear()


DEFAULT_RATE_LIMITER = WarningRateLimiter()


def _bounded_operation(operation: str) -> str:
    return str(operation)[:_MAX_OPERATION_CHARS]


def _bounded_frames(exc: BaseException) -> str:
    """Stack frames of ``exc`` only, newest kept; no message, no chained exceptions."""

    frames = "".join(traceback.format_tb(exc.__traceback__)).rstrip()
    return frames[-_MAX_FRAMES_CHARS:]


def log_swallowed(
    logger: logging.Logger,
    operation: str,
    exc: BaseException,
    *,
    message: str = "operation failed; fallback used",
    level: int = logging.WARNING,
    limiter: WarningRateLimiter | None = None,
) -> None:
    """Record an exception an ``except`` block deliberately handles with a fallback.

    Logs ``message`` (must be a fixed string) with ``operation`` and the exception class
    only, rate limited per logger and operation. When DEBUG is enabled a separate DEBUG record
    carries the bounded stack frames only. Never logs ``str(exc)``, ``exc.args`` or
    chained exception messages.
    """

    name = _bounded_operation(operation)
    # Keyed by logger and operation, so two modules reusing an operation name never
    # suppress each other's records.
    suppressed = (limiter or DEFAULT_RATE_LIMITER).allow(f"{logger.name}:{name}")
    if suppressed is None:
        return
    extra: dict[str, object] = {"operation": name, "error_class": type(exc).__name__}
    if suppressed:
        extra["suppressed"] = suppressed
    logger.log(level, message, extra=extra)
    if logger.isEnabledFor(logging.DEBUG):
        logger.debug(
            "stack frames for swallowed failure\n%s",
            _bounded_frames(exc),
            extra={"operation": name, "error_class": type(exc).__name__},
        )


@contextmanager
def best_effort(
    logger: logging.Logger,
    operation: str,
    *,
    limiter: WarningRateLimiter | None = None,
) -> Iterator[None]:
    """Run a block whose failure must not break the caller (mainly telemetry).

    Catches ``Exception`` only: ``asyncio.CancelledError``, ``KeyboardInterrupt`` and
    ``SystemExit`` propagate. A failure is logged through :func:`log_swallowed`.
    """

    try:
        yield
    except Exception as exc:  # noqa: BLE001 - best-effort boundary, logged below
        log_swallowed(
            logger,
            operation,
            exc,
            message="best-effort operation failed",
            limiter=limiter,
        )


__all__ = [
    "CONTEXT_FIELDS",
    "DEFAULT_RATE_LIMITER",
    "LOG_LEVEL_ENV",
    "WarningRateLimiter",
    "best_effort",
    "configure_logging",
    "log_swallowed",
]
