"""Idempotency command fingerprints and opaque conversation-list cursors."""

import base64
import binascii
import hashlib
import json
from datetime import UTC, datetime
from uuid import UUID

from aura_core.domains.interaction.conversations.dto import ConversationListFilters


class InvalidConversationCursor(ValueError):
    """Raised only when an opaque conversation pagination cursor is invalid."""


def _fingerprint(*parts: object) -> str:
    """Hash structured command fields without delimiter-collision ambiguity."""

    canonical = json.dumps(
        [str(part) if part is not None else None for part in parts],
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def filters_fingerprint(filters: ConversationListFilters) -> str:
    value = filters.normalized()
    return _fingerprint(
        "conversation-list-v1",
        value.q,
        value.agent_profile_id,
        value.model_id,
        value.run_status,
        value.archive_state,
        value.activity_from.isoformat() if value.activity_from else None,
        value.activity_to.isoformat() if value.activity_to else None,
        # Appended only when set so cursors issued before the pinned filter
        # existed keep their fingerprint.
        *(() if value.pinned is None else (f"pinned={str(value.pinned).lower()}",)),
    )


def metadata_fingerprint(
    conversation_id: UUID,
    normalized_title: str | None,
    archived: bool | None,
    version: int,
    pinned: bool | None = None,
) -> str:
    """Fingerprint a metadata command; ``pinned`` is appended only when set."""

    return _fingerprint(
        "metadata",
        conversation_id,
        normalized_title,
        archived,
        version,
        *(() if pinned is None else (f"pinned={str(pinned).lower()}",)),
    )


def encode_cursor(activity_at: datetime, conversation_id: UUID, fingerprint: str) -> str:
    payload = json.dumps(
        {"v": 1, "a": activity_at.isoformat(), "i": str(conversation_id), "f": fingerprint},
        separators=(",", ":"),
    )
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, UUID, str]:
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        decoded = base64.urlsafe_b64decode(padded.encode()).decode()
        if decoded.startswith("{"):
            payload = json.loads(decoded)
            if payload.get("v") != 1:
                raise ValueError
            parsed = datetime.fromisoformat(str(payload["a"]))
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=UTC)
            return parsed, UUID(str(payload["i"])), str(payload["f"])
        timestamp, identifier = decoded.split("|", 1)
        parsed = datetime.fromisoformat(timestamp)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=UTC)
        return parsed, UUID(identifier), filters_fingerprint(ConversationListFilters())
    except (
        ValueError,
        KeyError,
        TypeError,
        binascii.Error,
        UnicodeDecodeError,
        json.JSONDecodeError,
    ):
        raise InvalidConversationCursor("invalid cursor") from None
