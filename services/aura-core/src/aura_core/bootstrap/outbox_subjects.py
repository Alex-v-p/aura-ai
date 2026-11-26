"""The JetStream subjects every Core outbox publisher adds to the AURA_RUNS stream.

The API, the worker and the scheduler share one transactional outbox table and one
stream. A command whose topic is not captured by the stream has nowhere to land, and the
dispatcher retries it forever, blocking the rows behind it. So every process passes the
same complete list instead of a hand-maintained subset; the run command subject is the
``NatsOutbox`` default and is not repeated here.

``deploy/tests/test_nats_core_acl.py`` fails when an outbox topic is missing here or from
the Core user's NATS ACL in ``deploy/docker/nats-entrypoint.sh``.
"""

from __future__ import annotations

from aura_core.domains.automation.notifications.public import NOTIFICATION_TOPIC
from aura_core.domains.automation.reminders.public import REMINDER_TOPIC
from aura_core.domains.execution.tasks.contracts import TASK_SOURCE_INVALIDATED_TOPIC
from aura_core.domains.knowledge.memory.public import MEMORY_PROCESSING_TOPIC
from aura_core.platform.outbox import (
    APPROVAL_EVENT_TOPIC,
    ATTACHMENT_EVENT_TOPIC,
    BRIEFING_EVENT_SUBJECT,
    BRIEFING_WAKE_SUBJECT,
    RUN_RESUME_TOPIC,
    WORKFLOW_WAKE_TOPIC,
)

CORE_STREAM_SUBJECTS: tuple[str, ...] = (
    MEMORY_PROCESSING_TOPIC,
    REMINDER_TOPIC,
    "aura.automation.reminder-series.v1",
    NOTIFICATION_TOPIC,
    APPROVAL_EVENT_TOPIC,
    RUN_RESUME_TOPIC,
    ATTACHMENT_EVENT_TOPIC,
    "aura.artifacts.generated.events.v1",
    "aura.knowledge.documents.process.v1",
    "aura.knowledge.documents.delete.v1",
    "aura.knowledge.documents.events.v1",
    "aura.knowledge.research.execute.v1",
    BRIEFING_EVENT_SUBJECT,
    BRIEFING_WAKE_SUBJECT,
    WORKFLOW_WAKE_TOPIC,
    TASK_SOURCE_INVALIDATED_TOPIC,
)

__all__ = ["CORE_STREAM_SUBJECTS"]
