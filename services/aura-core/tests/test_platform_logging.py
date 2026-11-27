"""Core logging setup and best-effort helpers (BACK-2, BACK-7)."""

from __future__ import annotations

import asyncio
import io
import logging
from collections.abc import Iterator

import pytest
from aura_core.platform import logging as aura_logging
from aura_core.platform.logging import (
    WarningRateLimiter,
    best_effort,
    configure_logging,
    log_swallowed,
)

SECRET = "user prompt sk-secret-token alice@example.com"
LOGGER_NAME = "aura_core.tests.platform_logging"


class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def core_logger() -> Iterator[logging.Logger]:
    root = logging.getLogger("aura_core")
    handlers, level = list(root.handlers), root.level
    yield logging.getLogger(LOGGER_NAME)
    root.handlers[:] = handlers
    root.setLevel(level)


@pytest.fixture
def limiter() -> tuple[WarningRateLimiter, FakeClock]:
    clock = FakeClock()
    return WarningRateLimiter(60.0, clock=clock), clock


def _aura_handlers() -> list[logging.Handler]:
    return [h for h in logging.getLogger("aura_core").handlers if hasattr(h, "_aura")]


def test_configure_logging_is_idempotent_and_updates_level(core_logger, monkeypatch) -> None:
    monkeypatch.delenv(aura_logging.LOG_LEVEL_ENV, raising=False)
    configure_logging()
    configure_logging()
    assert len(_aura_handlers()) == 1
    assert logging.getLogger("aura_core").level == logging.INFO
    configure_logging("debug")
    assert len(_aura_handlers()) == 1
    assert logging.getLogger("aura_core").level == logging.DEBUG


def test_configure_logging_reads_env_and_falls_back(core_logger, monkeypatch) -> None:
    monkeypatch.setenv(aura_logging.LOG_LEVEL_ENV, "warning")
    configure_logging()
    assert logging.getLogger("aura_core").level == logging.WARNING
    monkeypatch.setenv(aura_logging.LOG_LEVEL_ENV, "not-a-level")
    configure_logging()
    assert logging.getLogger("aura_core").level == logging.INFO


def test_configure_logging_leaves_root_and_uvicorn_alone(core_logger) -> None:
    root, uvicorn = logging.getLogger(), logging.getLogger("uvicorn.error")
    before = (list(root.handlers), root.level, list(uvicorn.handlers), uvicorn.level)
    configure_logging()
    assert (list(root.handlers), root.level, list(uvicorn.handlers), uvicorn.level) == before
    assert logging.getLogger("aura_core").propagate is True


def test_formatter_renders_bounded_context_fields(core_logger, monkeypatch) -> None:
    stream = io.StringIO()
    monkeypatch.setattr("sys.stderr", stream)
    configure_logging("INFO")
    core_logger.warning("fixed message", extra={"operation": "op.x", "error_class": "E"})
    line = stream.getvalue().strip()
    assert "WARNING aura_core.tests.platform_logging fixed message" in line
    assert line.endswith("operation=op.x error_class=E")


def test_core_handler_stays_quiet_when_root_has_a_handler(core_logger, monkeypatch) -> None:
    stderr, root_stream = io.StringIO(), io.StringIO()
    monkeypatch.setattr("sys.stderr", stderr)
    configure_logging("INFO")
    root_handler = logging.StreamHandler(root_stream)
    logging.getLogger().addHandler(root_handler)
    try:
        core_logger.warning("fixed message")
    finally:
        logging.getLogger().removeHandler(root_handler)
    assert stderr.getvalue() == ""
    assert root_stream.getvalue().count("fixed message") == 1


def test_best_effort_logs_warning_with_error_class_never_message(
    core_logger, limiter, caplog
) -> None:
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        with best_effort(core_logger, "telemetry.emit", limiter=limiter[0]):
            raise ValueError(SECRET)
    [record] = caplog.records
    assert record.levelno == logging.WARNING
    assert record.operation == "telemetry.emit"
    assert record.error_class == "ValueError"
    assert record.exc_info is None
    assert SECRET not in caplog.text
    assert "sk-secret" not in record.getMessage()


def test_best_effort_rate_limits_per_operation(core_logger, limiter, caplog) -> None:
    rate, clock = limiter
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        for _ in range(5):
            with best_effort(core_logger, "telemetry.emit", limiter=rate):
                raise RuntimeError("boom")
        with best_effort(core_logger, "telemetry.other", limiter=rate):
            raise RuntimeError("boom")
        assert [r.operation for r in caplog.records] == ["telemetry.emit", "telemetry.other"]
        clock.now += 60.0
        with best_effort(core_logger, "telemetry.emit", limiter=rate):
            raise RuntimeError("boom")
    assert len(caplog.records) == 3
    assert caplog.records[-1].suppressed == 4


def test_rate_limit_is_scoped_per_logger(core_logger, limiter, caplog) -> None:
    other = logging.getLogger(f"{LOGGER_NAME}.other_module")
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        with best_effort(core_logger, "shared.operation", limiter=limiter[0]):
            raise RuntimeError("boom")
        with best_effort(other, "shared.operation", limiter=limiter[0]):
            raise RuntimeError("boom")
    assert [r.name for r in caplog.records] == [LOGGER_NAME, other.name]


@pytest.mark.parametrize("error", [asyncio.CancelledError, KeyboardInterrupt, SystemExit])
def test_best_effort_reraises_base_exceptions(core_logger, limiter, caplog, error) -> None:
    with caplog.at_level(logging.DEBUG, logger=LOGGER_NAME):
        with pytest.raises(error):
            with best_effort(core_logger, "telemetry.emit", limiter=limiter[0]):
                raise error()
    assert caplog.records == []


def test_best_effort_without_failure_logs_nothing(core_logger, limiter, caplog) -> None:
    with caplog.at_level(logging.DEBUG, logger=LOGGER_NAME):
        with best_effort(core_logger, "telemetry.emit", limiter=limiter[0]):
            pass
    assert caplog.records == []


def test_debug_frames_never_carry_exception_text(core_logger, limiter, caplog) -> None:
    with caplog.at_level(logging.DEBUG, logger=LOGGER_NAME):
        with best_effort(core_logger, "telemetry.emit", limiter=limiter[0]):
            try:
                raise KeyError(SECRET)
            except KeyError as cause:
                raise ValueError(SECRET) from cause
    warning, debug = caplog.records
    assert warning.levelno == logging.WARNING and warning.exc_info is None
    assert debug.levelno == logging.DEBUG and debug.exc_info is None
    assert "test_debug_frames_never_carry_exception_text" in debug.getMessage()
    assert debug.error_class == "ValueError"
    assert SECRET not in caplog.text
    assert "KeyError" not in caplog.text


def test_no_frames_record_without_debug(core_logger, limiter, caplog) -> None:
    with caplog.at_level(logging.INFO, logger=LOGGER_NAME):
        with best_effort(core_logger, "telemetry.emit", limiter=limiter[0]):
            raise ValueError(SECRET)
    [warning] = caplog.records
    assert warning.levelno == logging.WARNING
    assert SECRET not in caplog.text


def test_log_swallowed_records_fallback(core_logger, limiter, caplog) -> None:
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        try:
            raise KeyError(SECRET)
        except KeyError as exc:
            log_swallowed(core_logger, "briefings.context.load", exc, limiter=limiter[0])
            log_swallowed(core_logger, "briefings.context.load", exc, limiter=limiter[0])
    [record] = caplog.records
    assert record.getMessage() == "operation failed; fallback used"
    assert record.operation == "briefings.context.load"
    assert record.error_class == "KeyError"
    assert SECRET not in caplog.text


def test_log_swallowed_bounds_operation_name(core_logger, limiter, caplog) -> None:
    with caplog.at_level(logging.WARNING, logger=LOGGER_NAME):
        log_swallowed(core_logger, "x" * 500, RuntimeError(), limiter=limiter[0])
    assert len(caplog.records[0].operation) == 128
