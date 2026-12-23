"""Domain coverage for conversation pinning and save-to-Library.

Uses the in-memory conversation store twin and the in-memory generated
artifact composition, mirroring the archive coverage in
``test_aura0032_conversation_metadata.py``.
"""

from typing import Any, cast
from uuid import uuid4

import pytest
from aura_core.bootstrap.artifact_uow import artifact_service
from aura_core.bootstrap.conversation_library import (
    ConversationLibraryService,
    library_idempotency_key,
)
from aura_core.domains.execution.runs.dto import Run, RunStatus
from aura_core.domains.interaction.conversations.dto import (
    Conversation,
    ConversationArchiveState,
    ConversationListFilters,
    Message,
    MessageState,
)
from aura_core.domains.interaction.conversations.public import (
    AnswerNotFound,
    AnswerStillStreaming,
    ArchivedConversationConflict,
    ConversationNotFound,
    ConversationStore,
    IdempotencyConflict,
    VersionConflict,
    filters_fingerprint,
    library_title,
    metadata_fingerprint,
)
from aura_core.domains.interaction.conversations.store import _fingerprint
from aura_core.platform.telemetry import MetadataMetrics
from aura_core.providers.models.ollama.fake import FakeChatModel
from aura_core.runtime.models.ports import ModelDescriptor

ISSUER = "https://issuer.example"
SUBJECT = "owner"
ANSWER = "## Weekly meal plan\n\nMonday: soup.\nTuesday: pasta with a secret sauce."


async def _store() -> tuple[ConversationStore, tuple[ModelDescriptor, ...]]:
    return ConversationStore(), tuple(await FakeChatModel().list_models())


async def _conversation(
    store: ConversationStore, models: tuple[ModelDescriptor, ...], message: str = "prompt"
) -> tuple[Conversation, Message, Run]:
    return await store.create(ISSUER, SUBJECT, message, "fake", models, str(uuid4()))


async def _pin(
    store: ConversationStore,
    conversation: Conversation,
    pinned: bool,
    *,
    key: str | None = None,
    version: int | None = None,
    archived: bool | None = None,
) -> Conversation:
    return await store.update_metadata(
        conversation.id,
        SUBJECT,
        title=None,
        archived=archived,
        pinned=pinned,
        version=conversation.version if version is None else version,
        idempotency_key=key or str(uuid4()),
        issuer=ISSUER,
    )


async def _answered(
    store: ConversationStore, models: tuple[ModelDescriptor, ...], text: str = ANSWER
) -> tuple[Conversation, Message]:
    conversation, _, run = await _conversation(store, models)
    await store.start_run(run.id)
    assistant = await store.append_assistant(run.id, text)
    await store.finish_run(run.id, RunStatus.COMPLETED)
    return conversation, assistant


# --- pinning -----------------------------------------------------------------


@pytest.mark.asyncio
async def test_pin_and_unpin_set_timestamp_bump_version_and_audit_once() -> None:
    store, models = await _store()
    conversation, _, _ = await _conversation(store, models)
    assert conversation.pinned_at is None

    pinned = await _pin(store, conversation, True)
    assert pinned.pinned_at is not None
    assert pinned.version == 2
    first_pin = pinned.pinned_at

    # Pinning an already pinned chat keeps its original pin time.
    again = await _pin(store, pinned, True)
    assert again.pinned_at == first_pin
    assert again.version == 3

    unpinned = await _pin(store, again, False)
    assert unpinned.pinned_at is None
    actions = [item["action"] for item in store.auth_audit]
    assert actions.count("conversation.pin") == 1
    assert actions.count("conversation.unpin") == 1
    for item in store.auth_audit:
        if item["action"] in {"conversation.pin", "conversation.unpin"}:
            assert item["metadata"] == {"conversationId": str(conversation.id)}


@pytest.mark.asyncio
async def test_pin_replays_idempotently_and_rejects_changed_payload_or_stale_version() -> None:
    store, models = await _store()
    conversation, _, _ = await _conversation(store, models)
    first = await _pin(store, conversation, True, key="pin-1", version=1)
    replay = await _pin(store, conversation, True, key="pin-1", version=1)
    assert replay.version == first.version == 2

    with pytest.raises(IdempotencyConflict):
        await _pin(store, conversation, False, key="pin-1", version=1)
    with pytest.raises(VersionConflict):
        await _pin(store, conversation, False, key="pin-stale", version=1)


@pytest.mark.asyncio
async def test_pin_is_rejected_on_archived_chat_but_pin_survives_archive_and_restore() -> None:
    store, models = await _store()
    conversation, _, run = await _conversation(store, models)
    await store.finish_run(run.id, RunStatus.COMPLETED)
    pinned = await _pin(store, conversation, True)
    archived = await store.update_metadata(
        conversation.id,
        SUBJECT,
        title=None,
        archived=True,
        version=pinned.version,
        idempotency_key=str(uuid4()),
        issuer=ISSUER,
    )
    assert archived.pinned_at is not None
    with pytest.raises(ArchivedConversationConflict):
        await _pin(store, archived, False)
    restored = await store.update_metadata(
        conversation.id,
        SUBJECT,
        title=None,
        archived=False,
        version=archived.version,
        idempotency_key=str(uuid4()),
        issuer=ISSUER,
    )
    assert restored.pinned_at is not None
    with pytest.raises(ArchivedConversationConflict):
        await _pin(store, restored, True, archived=True)


@pytest.mark.asyncio
async def test_list_filter_pinned_true_and_false() -> None:
    store, models = await _store()
    first, _, _ = await _conversation(store, models, "first")
    second, _, _ = await _conversation(store, models, "second")
    await _pin(store, first, True)

    pinned_items, _ = await store.list(
        SUBJECT, issuer=ISSUER, filters=ConversationListFilters(pinned=True)
    )
    unpinned_items, _ = await store.list(
        SUBJECT, issuer=ISSUER, filters=ConversationListFilters(pinned=False)
    )
    everything, _ = await store.list(SUBJECT, issuer=ISSUER)
    assert [item.id for item in pinned_items] == [first.id]
    assert [item.id for item in unpinned_items] == [second.id]
    assert {item.id for item in everything} == {first.id, second.id}


def test_fingerprints_stay_stable_when_pinned_is_absent() -> None:
    conversation_id = uuid4()
    assert metadata_fingerprint(conversation_id, "Title", None, 3) == _fingerprint(
        "metadata", conversation_id, "Title", None, 3
    )
    assert metadata_fingerprint(conversation_id, None, None, 3, True) != metadata_fingerprint(
        conversation_id, None, None, 3, False
    )
    default = ConversationListFilters()
    assert filters_fingerprint(default) == filters_fingerprint(ConversationListFilters(pinned=None))
    assert filters_fingerprint(default) != filters_fingerprint(ConversationListFilters(pinned=True))
    assert filters_fingerprint(
        ConversationListFilters(pinned=True, archive_state=ConversationArchiveState.ALL)
    ) != filters_fingerprint(ConversationListFilters(pinned=False))


# --- library title -----------------------------------------------------------


@pytest.mark.parametrize(
    ("content", "expected"),
    [
        ("## Weekly meal plan\n\nBody", "Weekly meal plan"),
        ("\n\n  **Bold start** and more\nsecond", "Bold start and more"),
        ("- first bullet\n- second", "first bullet"),
        ("> quoted line", "quoted line"),
        ("   \n\t\n", "Saved answer"),
        ("x" * 200, "x" * 79 + "…"),
    ],
)
def test_library_title_uses_first_line_or_heading_trimmed_to_80(
    content: str, expected: str
) -> None:
    title = library_title(content)
    assert title == expected
    assert len(title) <= 80


# --- save to library ---------------------------------------------------------


def _service(
    store: ConversationStore, metrics: Any = None
) -> tuple[ConversationLibraryService, Any]:
    artifacts = artifact_service(testing=True)
    return ConversationLibraryService(lambda: store, lambda: artifacts, metrics=metrics), artifacts


@pytest.mark.asyncio
async def test_save_copies_stored_answer_with_lineage_and_replays_idempotently() -> None:
    store, models = await _store()
    conversation, assistant = await _answered(store, models)
    metrics = MetadataMetrics()
    service, artifacts = _service(store, metrics)

    saved = await service.save_answer(ISSUER, SUBJECT, conversation.id, assistant.id, "key-1")
    assert saved.title == "Weekly meal plan"
    item = await artifacts.get(ISSUER, SUBJECT, saved.artifact_id)
    assert item.kind == "generated_text"
    assert item.lineage.conversation_id == conversation.id
    assert item.lineage.run_id == assistant.run_id
    _, _, content = await artifacts.content(ISSUER, SUBJECT, saved.artifact_id)
    assert content.decode("utf-8") == ANSWER

    replay = await service.save_answer(ISSUER, SUBJECT, conversation.id, assistant.id, "key-1")
    assert replay.artifact_id == saved.artifact_id
    other = await service.save_answer(ISSUER, SUBJECT, conversation.id, assistant.id, "key-2")
    assert other.artifact_id != saved.artifact_id

    audit = [item for item in store.auth_audit if item["action"] == "conversation.save_to_library"]
    assert audit and audit[0]["metadata"] == {
        "conversationId": str(conversation.id),
        "messageId": str(assistant.id),
        "artifactId": str(saved.artifact_id),
    }

    # Telemetry carries identifiers only, never the answer text or title.
    snapshot = metrics.snapshot()
    saves = [m for m in snapshot if m.metric == "conversation_library_save_outcome"]
    assert saves and dict(saves[0].dimensions)["outcome"] == "ok"
    assert dict(saves[0].trace_attributes)["assistant_message_id"] == str(assistant.id)
    serialized = repr(snapshot)
    assert "meal plan" not in serialized
    assert "secret sauce" not in serialized


@pytest.mark.asyncio
async def test_save_rejects_user_message_unknown_ids_and_other_owners() -> None:
    store, models = await _store()
    conversation, assistant = await _answered(store, models)
    user_message = next(item for item in conversation.messages if item.id != assistant.id)
    service, _ = _service(store)

    with pytest.raises(AnswerNotFound):
        await service.save_answer(ISSUER, SUBJECT, conversation.id, user_message.id, "k")
    with pytest.raises(AnswerNotFound):
        await service.save_answer(ISSUER, SUBJECT, conversation.id, uuid4(), "k")
    with pytest.raises(ConversationNotFound):
        await service.save_answer(ISSUER, SUBJECT, uuid4(), assistant.id, "k")
    with pytest.raises(ConversationNotFound):
        await service.save_answer(ISSUER, "someone-else", conversation.id, assistant.id, "k")


@pytest.mark.asyncio
async def test_save_rejects_answer_that_is_still_streaming() -> None:
    store, models = await _store()
    conversation, _, run = await _conversation(store, models)
    await store.start_run(run.id)
    partial = await store.append_assistant(run.id, "Half an ans", MessageState.PARTIAL)
    service, _ = _service(store)
    with pytest.raises(AnswerStillStreaming):
        await service.save_answer(ISSUER, SUBJECT, conversation.id, partial.id, "k")

    # Once the run stops, the interrupted answer can be saved.
    await store.finish_run(run.id, RunStatus.CANCELED)
    saved = await service.save_answer(ISSUER, SUBJECT, conversation.id, partial.id, "k")
    assert saved.title == "Half an ans"


def test_library_idempotency_key_is_scoped_to_the_answer() -> None:
    conversation_id, message_id = uuid4(), uuid4()
    key = library_idempotency_key(conversation_id, message_id, "client")
    assert key.startswith(f"conversation-answer:{conversation_id}:{message_id}:")
    assert key != library_idempotency_key(conversation_id, uuid4(), "client")
    assert cast(str, key) == library_idempotency_key(conversation_id, message_id, "client")
