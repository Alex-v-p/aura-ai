"""Deterministic reminder failures, re-exported by ``public.py``."""

from __future__ import annotations


class ReminderError(Exception):
    """Base class for deterministic reminder failures."""


class ReminderSeriesError(ReminderError):
    pass


class ReminderSeriesNotFound(ReminderSeriesError):
    pass


class ReminderSeriesVersionConflict(ReminderSeriesError):
    pass


class ReminderSeriesIdempotencyConflict(ReminderSeriesError):
    pass


class ReminderSeriesTransitionError(ReminderSeriesError):
    pass


class ReminderNotFound(ReminderError):
    pass


class ReminderValidationError(ReminderError):
    pass


class ReminderVersionConflict(ReminderError):
    pass


class ReminderIdempotencyConflict(ReminderError):
    pass


class ReminderTransitionError(ReminderError):
    pass


__all__ = [
    "ReminderError",
    "ReminderIdempotencyConflict",
    "ReminderNotFound",
    "ReminderSeriesError",
    "ReminderSeriesIdempotencyConflict",
    "ReminderSeriesNotFound",
    "ReminderSeriesTransitionError",
    "ReminderSeriesVersionConflict",
    "ReminderTransitionError",
    "ReminderValidationError",
    "ReminderVersionConflict",
]
