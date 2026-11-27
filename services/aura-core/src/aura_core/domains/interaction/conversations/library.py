"""Rules for copying a stored assistant answer into the owner's Library.

The answer text is always read from the conversation's own durable record;
callers never supply content.  Only identifiers leave this module for
telemetry or audit.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from uuid import UUID

from aura_core.domains.execution.runs.dto import RunStatus
from aura_core.domains.interaction.conversations.dto import (
    Conversation,
    MessageRole,
    MessageState,
)

LIBRARY_TITLE_MAX_LENGTH = 80
LIBRARY_FALLBACK_TITLE = "Saved answer"
LIBRARY_ARTIFACT_KIND = "generated_text"
LIBRARY_MEDIA_TYPE = "text/markdown; charset=utf-8"
LIBRARY_CREATOR_COMPONENT = "aura.interaction.conversation_persistence@1"

_ACTIVE_RUN_STATUSES = frozenset({RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.CANCEL_REQUESTED})
_LEADING_MARKUP = re.compile(r"^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+")
_INLINE_MARKUP = re.compile(r"[*_`~]+")
_CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f  ]")


class AnswerNotFound(LookupError):
    """The message is unknown, not owned, not an assistant answer or has no text."""


class AnswerStillStreaming(RuntimeError):
    """The assistant answer is still being generated."""


@dataclass(frozen=True, slots=True)
class LibraryAnswer:
    """A stored assistant answer ready to be copied into the Library."""

    conversation_id: UUID
    message_id: UUID
    run_id: UUID | None
    title: str
    content: str


def library_title(content: str) -> str:
    """Derive a plain title from the answer's first non-empty line or heading."""

    for raw_line in content.splitlines():
        line = _CONTROL.sub(" ", raw_line).strip()
        line = _LEADING_MARKUP.sub("", line)
        line = _INLINE_MARKUP.sub("", line)
        line = " ".join(line.split())
        if not line:
            continue
        if len(line) > LIBRARY_TITLE_MAX_LENGTH:
            line = line[: LIBRARY_TITLE_MAX_LENGTH - 1].rstrip() + "…"
        return line
    return LIBRARY_FALLBACK_TITLE


def answer_for_library(conversation: Conversation, message_id: UUID) -> LibraryAnswer:
    """Select one owner-loaded assistant answer, enforcing the save rules."""

    message = next((item for item in conversation.messages if item.id == message_id), None)
    if message is None or message.role is not MessageRole.ASSISTANT:
        raise AnswerNotFound("assistant answer not found")
    run = next(
        (item for item in conversation.runs if item.id == message.run_id),
        None,
    )
    if message.state is MessageState.PARTIAL and (
        run is None or run.status in _ACTIVE_RUN_STATUSES
    ):
        raise AnswerStillStreaming("assistant answer is still streaming")
    if not message.content.strip():
        raise AnswerNotFound("assistant answer has no text")
    return LibraryAnswer(
        conversation_id=conversation.id,
        message_id=message.id,
        run_id=message.run_id,
        title=library_title(message.content),
        content=message.content,
    )
