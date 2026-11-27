"""Content-free briefing failures, re-exported by ``public.py``."""

from __future__ import annotations


class BriefingError(RuntimeError):
    """Base class for content-free briefing failures."""


class BriefingValidationError(BriefingError, ValueError):
    pass


class BriefingNotFound(BriefingError):
    pass


class BriefingVersionConflict(BriefingError):
    pass


class BriefingIdempotencyConflict(BriefingError):
    pass


class BriefingTransitionError(BriefingError):
    pass


__all__ = [
    "BriefingError",
    "BriefingIdempotencyConflict",
    "BriefingNotFound",
    "BriefingTransitionError",
    "BriefingValidationError",
    "BriefingVersionConflict",
]
