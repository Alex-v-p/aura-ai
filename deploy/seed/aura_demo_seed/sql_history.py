"""Owner history that has no creation API (it normally comes from model runs).

Conversations with messages and runs, memory candidates, a finished research
run, approvals, notifications, briefing history and task projections are
inserted with SQL, in one transaction, replacing this module's previous rows by
their deterministic ids. Everything is fictional.
"""

# Fictional prose lives in long string literals.
# ruff: noqa: E501

from __future__ import annotations

import hashlib
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from .api_seed import ONE_OFF_REMINDERS
from .ids import demo_uuid
from .sqlutil import in_list, insert, lit
from .stack import Stack, psql, psql_json

# Namespace used by the tasks API to derive an owner scope from the principal.
OWNER_SCOPE_NAMESPACE = uuid.UUID("8edc7ad7-8f83-4f13-b34b-1fa37d4c6bf4")
MODEL_ID = "llama3.1:latest"

# agent name, title, archived, list of (role, text)
CONVERSATIONS = [
    (
        "Lantern Row planner",
        "Planning the Saturday rush",
        False,
        [
            (
                "user",
                "Saturday is the market day and we sold out of sourdough by 11 last week. How much extra should I bake?",
            ),
            (
                "assistant",
                "Last Saturday you sold out around 11:00, so demand was above supply by an unknown amount. A safe step is to bake about 20 percent more loaves, then note the sell-out time again. Do you want a short prep timeline for Friday evening?",
            ),
            ("user", "Yes please, and keep the starter feeding in it."),
            (
                "assistant",
                "Friday plan: 16:00 feed the starter, 18:30 mix the dough, 21:00 shape and refrigerate. Saturday: 05:00 bake the first batch, 07:30 the second. If the starter is slow after a cold night, move the feed to 15:00.",
            ),
            ("user", "Great. Remind me to count the flour on Thursday."),
            (
                "assistant",
                "I can set a reminder for Thursday morning to count flour and butter. It would need your approval first, so you will see it in your approvals.",
            ),
        ],
    ),
    (
        "Trip scout",
        "Autumn coast trip options",
        False,
        [
            ("user", "Compare a four day trip to Marlow Bay by train versus by car."),
            (
                "assistant",
                "By train: about 3h10 each way, roughly 60 per person return, no parking worries, and the cliff walk starts near the station. By car: 2h20 each way but about 35 in fuel and 18 per night for parking at the Salt House. Train wins if you want to relax; car wins if you carry baking gear.",
            ),
            ("user", "We will take the train. What about the weather in late November?"),
            (
                "assistant",
                "Late November on this coast is usually cool and windy with short bright spells. Pack a waterproof layer and plan the cliff walk for midday. The museum of small boats is a good fallback for a wet day.",
            ),
            ("user", "Please research ferries and small hotels so I can compare them."),
            (
                "assistant",
                "I started a research run on small hotels near Marlow Bay and the winter ferry timetable. It finished with a short report and a source list; both are in your artifacts.",
            ),
        ],
    ),
    (
        "Reading companion",
        "Notes on The Long Rise",
        False,
        [
            ("user", "What did my notes say about communal ovens?"),
            (
                "assistant",
                "Your reading notes say communal ovens shaped how neighbourhoods scheduled their days. That is the key idea you wrote down for The Long Rise.",
            ),
            ("user", "Is there anything about walking routes too?"),
            (
                "assistant",
                "Yes, in the same notes: for Slow Maps the key idea is to choose the route you can repeat.",
            ),
        ],
    ),
    (
        "Lantern Row planner",
        "Brown butter shortbread tweaks",
        False,
        [
            ("user", "The shortbread came out a bit greasy. Any tweak?"),
            (
                "assistant",
                "Greasy shortbread usually means the browned butter was too warm when mixed. Cool it until it is soft but not liquid, and chill the shaped dough for 20 minutes before baking at 160 C.",
            ),
            ("user", "Chilling worked. Thanks."),
            (
                "assistant",
                "Glad it worked. I can note the chilling step in your recipe document if you add it to your library.",
            ),
        ],
    ),
    (
        "Trip scout",
        "Weekend menu draft (archived)",
        True,
        [
            ("user", "Draft a small weekend menu with allergen notes."),
            (
                "assistant",
                "Saturday: seeded sourdough (gluten, sesame), pear and cardamom bun (gluten, milk, egg), brown butter shortbread (gluten, milk). Please confirm allergens with the supplier sheet before printing.",
            ),
        ],
    ),
]

# content, kind, action, confidence, state, importance, conversation index
CANDIDATES = [
    (
        "Maya wants every menu draft to include allergen notes.",
        "preference",
        "create",
        0.86,
        "proposed",
        0.7,
        3,
    ),
    ("Saturday market stall opens at 07:30.", "semantic", "create", 0.79, "proposed", 0.5, 0),
    ("The coast trip is by train, not by car.", "semantic", "create", 0.9, "proposed", 0.6, 1),
    (
        "Chilling shortbread dough for 20 minutes prevents greasy results.",
        "procedural",
        "review",
        0.64,
        "review",
        0.5,
        3,
    ),
    ("Maya dislikes calls on Friday afternoons.", "preference", "create", 0.55, "rejected", 0.3, 0),
]

RESEARCH_QUESTION = "Which small hotels near Marlow Bay stay open in winter, and what does the winter ferry timetable look like?"
RESEARCH_ANSWER = (
    "Two small hotels near Marlow Bay stay open through winter: the Salt House and the Gull Lantern Inn. "
    "The winter ferry to Fennick Head runs on Saturdays and Sundays only, with the first sailing at 10:15."
)
RESEARCH_SOURCES = [
    (
        "Salt House winter opening notice",
        "example.org",
        "https://example.org/fictional/salt-house-winter",
    ),
    (
        "Gull Lantern Inn rooms and rates",
        "example.org",
        "https://example.org/fictional/gull-lantern-inn",
    ),
    (
        "Marlow Bay winter ferry timetable",
        "example.org",
        "https://example.org/fictional/marlow-bay-ferry",
    ),
]

BRIEFINGS = [
    ("Morning bakery briefing", "07:30:00", "Lantern Row planner"),
    ("Evening wind-down briefing", "18:45:00", "Reading companion"),
]

BRIEFING_TEXT = [
    "Good morning. Today you have two reminders: call Nadia about the Friday order and count flour before Thursday. The cafe delivery list is due tomorrow. Nothing urgent is overdue.",
    "Good morning. Three reminders are open. The sourdough starter note is due today. The Salt House booking is still pending.",
    "Evening wrap-up: you finished the Saturday plan and chilled the shortbread dough. Tomorrow starts with the starter feed at 08:30.",
]


@dataclass(frozen=True)
class Owner:
    issuer: str
    subject: str
    principal_id: str

    @property
    def scope_id(self) -> str:
        return str(uuid.uuid5(OWNER_SCOPE_NAMESPACE, f"{self.issuer}:{self.subject}"))


def load_owner(stack: Stack) -> Owner:
    rows = psql_json(
        stack,
        "aura-core-postgres",
        f"select id, issuer, subject from principals where subject = {lit(stack.owner_subject)}",
    )
    if not rows:
        raise RuntimeError(
            "the owner has not signed in yet; sign in once or run the api step first"
        )
    return Owner(str(rows[0]["issuer"]), str(rows[0]["subject"]), str(rows[0]["id"]))


def _ts(moment: datetime) -> datetime:
    return moment.astimezone(UTC).replace(microsecond=0)


def conversation_ids() -> list[str]:
    return [demo_uuid("conversation", index) for index in range(len(CONVERSATIONS))]


def build_conversations(
    owner: Owner,
    agents: dict[str, tuple[str, str]],
    persona_for_agent: dict[str, str],
    policy: dict[str, str],
    now: datetime,
    document_ids: list[str],
) -> list[str]:
    statements: list[str] = []
    for index, (agent_name, title, archived, script) in enumerate(CONVERSATIONS):
        profile_id, revision_id = agents[agent_name]
        conversation_id = demo_uuid("conversation", index)
        branch_id = demo_uuid("branch", index)
        start = now - timedelta(days=5 - index, hours=index)
        message_ids = [demo_uuid("message", index, step) for step in range(len(script))]
        last = start + timedelta(minutes=3 * len(script))
        statements.append(
            insert(
                "conversations",
                id=conversation_id,
                principal_id=owner.principal_id,
                title=title,
                title_state="generated",
                agent_profile_id=profile_id,
                agent_revision_id=revision_id,
                persona_override_revision_id=None,
                client_time_zone="Europe/London",
                model_id=MODEL_ID,
                version=1,
                created_at=_ts(start),
                updated_at=_ts(last),
                archived_at=_ts(last + timedelta(hours=1)) if archived else None,
            )
        )
        statements.append(
            insert(
                "conversation_agent_assignments",
                id=demo_uuid("agent-assignment", index),
                conversation_id=conversation_id,
                agent_profile_id=profile_id,
                agent_revision_id=revision_id,
                reason="initial",
                effective_after_message_id=None,
                created_at=_ts(start),
            )
        )
        statements.append(
            insert(
                "conversation_persona_assignments",
                id=demo_uuid("persona-assignment", index),
                conversation_id=conversation_id,
                persona_revision_id=persona_for_agent[agent_name],
                source="agent_default",
                reason="initial",
                effective_after_message_id=None,
                created_at=_ts(start),
            )
        )
        statements.append(
            insert(
                "conversation_branches",
                id=branch_id,
                conversation_id=conversation_id,
                parent_branch_id=None,
                forked_from_message_id=None,
                head_message_id=None,
                created_at=_ts(start),
                origin="root",
            )
        )
        run_ids = [demo_uuid("run", index, step // 2) for step in range(len(script))]
        for step, (role, text) in enumerate(script):
            created = start + timedelta(minutes=3 * step)
            extra: dict[str, object] = {}
            if index == 2 and role == "assistant" and step == 1 and document_ids:
                extra["citations"] = [{"documentId": document_ids[2], "locator": "line 3"}]
            if index == 1 and step == len(script) - 1:
                extra["research_activity"] = {
                    "taskId": demo_uuid("research", 0),
                    "mode": "quick",
                    "admissionState": "admitted",
                }
                extra["artifact_refs"] = [
                    {"artifactId": demo_uuid("artifact", "report")},
                    {"artifactId": demo_uuid("artifact", "manifest")},
                ]
            statements.append(
                insert(
                    "messages",
                    id=message_ids[step],
                    conversation_id=conversation_id,
                    run_id=run_ids[step],
                    role=role,
                    content=text,
                    state="complete",
                    created_at=_ts(created),
                    updated_at=_ts(created),
                    branch_id=branch_id,
                    parent_message_id=message_ids[step - 1] if step else None,
                    **extra,
                )
            )
        statements.append(
            f"update conversation_branches set head_message_id = {lit(message_ids[-1])} "
            f"where id = {lit(branch_id)};"
        )
        for turn in range(len(script) // 2):
            user_message, assistant_message = message_ids[2 * turn], message_ids[2 * turn + 1]
            created = start + timedelta(minutes=3 * (2 * turn))
            statements.append(
                insert(
                    "runs",
                    id=run_ids[2 * turn],
                    conversation_id=conversation_id,
                    user_message_id=user_message,
                    assistant_message_id=assistant_message,
                    agent_revision_id=revision_id,
                    model_policy_revision_id=policy["model"],
                    persona_revision_id=persona_for_agent[agent_name],
                    prompt_bundle_revision_id=policy["prompt"],
                    tool_call_limit=1,
                    tool_calls_used=0,
                    tool_timeout_ms=30000,
                    tool_retry_limit=0,
                    client_time_zone="Europe/London",
                    document_search_used=False,
                    provider="ollama",
                    model_id=MODEL_ID,
                    status="completed",
                    attempt_count=1,
                    created_at=_ts(created),
                    started_at=_ts(created + timedelta(seconds=1)),
                    finished_at=_ts(created + timedelta(seconds=9)),
                    branch_id=branch_id,
                )
            )
    return statements


def build_memory_candidates(
    owner: Owner, agents: dict[str, tuple[str, str]], now: datetime
) -> list[str]:
    statements: list[str] = []
    for index, (content, kind, action, confidence, state, importance, conv) in enumerate(
        CANDIDATES
    ):
        agent_name = CONVERSATIONS[conv][0]
        profile_id, revision_id = agents[agent_name]
        job_id = demo_uuid("memory-job", index)
        # One processing job per run: the n-th candidate of a conversation uses its n-th turn.
        turn = sum(1 for earlier in CANDIDATES[:index] if earlier[6] == conv)
        run_id = demo_uuid("run", conv, turn)
        user_message = demo_uuid("message", conv, 2 * turn)
        assistant_message = demo_uuid("message", conv, 2 * turn + 1)
        stamp = _ts(now - timedelta(hours=2 + index))
        statements.append(
            insert(
                "memory_processing_jobs",
                id=job_id,
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                run_id=run_id,
                conversation_id=demo_uuid("conversation", conv),
                agent_revision_id=revision_id,
                agent_profile_id=profile_id,
                user_message_ids=[user_message],
                assistant_message_ids=[assistant_message],
                evidence_digest=hashlib.sha256(content.encode()).hexdigest(),
                status="completed",
                attempt_count=1,
                available_at=stamp,
                completed_at=stamp,
                created_at=stamp,
                updated_at=stamp,
                allow_shared_user_promotion=False,
            )
        )
        statements.append(
            insert(
                "memory_candidates",
                id=demo_uuid("memory-candidate", index),
                job_id=job_id,
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                action=action,
                content=content,
                kind=kind,
                scope_type="user",
                confidence=confidence,
                importance=importance,
                half_life_days=180.0,
                grounded_message_ids=[user_message],
                state=state,
                decision_reason="owner declined" if state == "rejected" else None,
                created_at=stamp,
                decided_at=stamp if state == "rejected" else None,
                retention_basis="personal",
            )
        )
    return statements


def build_research(owner: Owner, now: datetime) -> list[str]:
    research_id = demo_uuid("research", 0)
    start = now - timedelta(days=4, hours=2)
    finish = start + timedelta(minutes=6)
    budget = {
        "wallTimeSeconds": 300,
        "fetchedSources": 12,
        "searchRequests": 6,
        "browserPages": 0,
        "modelCalls": 8,
    }
    used = {
        "wallTimeSeconds": 212,
        "fetchedSources": 3,
        "searchRequests": 2,
        "browserPages": 0,
        "modelCalls": 4,
    }
    statements = [
        insert(
            "research_tasks",
            id=research_id,
            principal_issuer=owner.issuer,
            principal_subject=owner.subject,
            question=RESEARCH_QUESTION,
            synthesized_answer=RESEARCH_ANSWER,
            mode="quick",
            stage="terminal",
            outcome="completed",
            content_state="active",
            version=4,
            admitted_budget=budget,
            consumed_budget=used,
            extension_accepted=False,
            seed_urls=[],
            domains=[],
            artifact_refs=[demo_uuid("artifact", "report"), demo_uuid("artifact", "manifest")],
            capability_snapshot={
                "admission": True,
                "search": True,
                "staticFetch": True,
                "browserFetch": False,
                "settings": {},
            },
            origin={"surface": "research_api", "issuer": owner.issuer, "subject": owner.subject},
            policy_revision="research.v1",
            deadline_at=_ts(start + timedelta(seconds=300)),
            cancellation_requested=False,
            created_at=_ts(start),
            updated_at=_ts(finish),
            finished_at=_ts(finish),
        )
    ]
    for order, (stage, operation) in enumerate(
        [
            ("queued", "admit"),
            ("planning", "plan"),
            ("searching", "search"),
            ("synthesizing", "synthesize"),
            ("terminal", "complete"),
        ]
    ):
        statements.append(
            insert(
                "research_checkpoints",
                id=demo_uuid("research-checkpoint", order),
                research_id=research_id,
                version=order + 1,
                stage=stage,
                operation=operation,
                occurred_at=_ts(start + timedelta(minutes=order + 1)),
            )
        )
    for order, (label, publisher, url) in enumerate(RESEARCH_SOURCES):
        source_id = demo_uuid("research-source", order)
        statements.append(
            insert(
                "research_evidence",
                id=source_id,
                research_id=research_id,
                label=label,
                url=url,
                publisher=publisher,
                retrieved_at=_ts(start + timedelta(minutes=3)),
                media_type="text/html",
                extraction_method="static_fetch",
                freshness_at=_ts(start - timedelta(days=2)),
                excerpts=[f"Fictional excerpt {order + 1} for the demo source: {label}."],
                content_sha256=hashlib.sha256(url.encode()).hexdigest(),
                locator=None,
            )
        )
        statements.append(
            insert(
                "research_citations",
                id=demo_uuid("research-citation", order),
                research_id=research_id,
                source_id=source_id,
                label=label,
                url=url,
                retrieved_at=_ts(start + timedelta(minutes=3)),
                locator=None,
            )
        )
    return statements


def build_reminder_side(
    owner: Owner, now: datetime, reminders: list[dict[str, object]]
) -> list[str]:
    """Pending approvals (with their reminder proposals) and reminder notifications."""

    statements: list[str] = []
    approvals = [
        ("Reminder to call the flour supplier on Monday", timedelta(days=4)),
        ("Reminder to print the weekend menu on Friday", timedelta(days=2)),
    ]
    run_id = demo_uuid("run", 0, 1)
    conversation_id = demo_uuid("conversation", 0)
    for index, (content, due) in enumerate(approvals):
        proposal_id = demo_uuid("reminder-proposal", index)
        created = _ts(now - timedelta(hours=1 + index))
        statements.append(
            insert(
                "reminder_proposals",
                id=proposal_id,
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                content=content,
                due_at=_ts(now + due),
                run_id=run_id,
                conversation_id=conversation_id,
                tool_call_id=demo_uuid("tool-call", index),
                created_at=created,
                expires_at=_ts(now + timedelta(days=1)),
            )
        )
        statements.append(
            insert(
                "approvals",
                id=demo_uuid("approval", index),
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                proposal_id=proposal_id,
                run_id=run_id,
                conversation_id=conversation_id,
                tool_call_id=demo_uuid("tool-call", index),
                tool_id="reminder.create",
                tool_version=1,
                status="pending",
                execution_status="not_started",
                version=1,
                created_at=created,
                updated_at=created,
                expires_at=_ts(now + timedelta(days=1)),
            )
        )
    for index, reminder in enumerate(reminders[:3]):
        notification_id = demo_uuid("notification", "reminder", index)
        created = _ts(now - timedelta(hours=3 * (index + 1)))
        acknowledged = index == 2
        statements.append(
            insert(
                "notifications",
                id=notification_id,
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                source_kind="reminder",
                reminder_id=str(reminder["id"]),
                status="acknowledged" if acknowledged else "delivered",
                version=2 if acknowledged else 1,
                created_at=created,
                updated_at=created,
                delivered_at=created,
                acknowledged_at=created + timedelta(minutes=5) if acknowledged else None,
            )
        )
        statements.append(
            insert(
                "notification_events",
                id=demo_uuid("notification-event", "reminder", index),
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                notification_id=notification_id,
                source_kind="reminder",
                reminder_id=str(reminder["id"]),
                status="acknowledged" if acknowledged else "delivered",
                version=2 if acknowledged else 1,
                occurred_at=created,
            )
        )
    return statements


def build_briefings(
    owner: Owner, agents: dict[str, tuple[str, str]], policy: dict[str, str], now: datetime
) -> list[str]:
    statements: list[str] = []
    text_index = 0
    for index, (name, local_time, agent_name) in enumerate(BRIEFINGS):
        schedule_id = demo_uuid("briefing-schedule", index)
        _, revision_id = agents[agent_name]
        # Display-only history: these schedules cannot run on a demo stack (no connected
        # calendar; the demo agents grant tools, briefings need a zero-call tool policy), so
        # they are written paused, exactly as POST .../pause leaves a schedule, and the
        # scheduler never picks them up. Their past occurrences and results still render.
        hour, minute, _ = (int(part) for part in local_time.split(":"))
        statements.append(
            insert(
                "briefing_schedules",
                id=schedule_id,
                principal_issuer=owner.issuer,
                principal_subject=owner.subject,
                display_name=name,
                status="paused",
                version=1,
                local_time=local_time,
                time_zone="Europe/London",
                include_reminders=True,
                calendar_ids=[demo_uuid("briefing-calendar")],
                document_ids=[],
                agent_revision_id=revision_id,
                execution_policies={
                    "executionPolicyRevisionId": policy["briefing"],
                    "promptBundleRevisionId": policy["prompt"],
                    "modelPolicyRevisionId": policy["model"],
                    "toolPolicyRevisionId": policy["tool"],
                },
                next_due_at=None,
                created_at=_ts(now - timedelta(days=8)),
                updated_at=_ts(now - timedelta(days=8)),
            )
        )
        outcomes = ["completed", "partial"] if index == 0 else ["completed"]
        for sequence, outcome in enumerate(outcomes, start=1):
            occurrence_id = demo_uuid("briefing-occurrence", index, sequence)
            result_id = demo_uuid("briefing-result", index, sequence)
            due = (now - timedelta(days=len(outcomes) - sequence + 1)).replace(
                hour=hour, minute=minute, second=0, microsecond=0
            )
            completeness = "complete" if outcome == "completed" else "partial"
            statements.append(
                insert(
                    "briefing_occurrences",
                    id=occurrence_id,
                    schedule_id=schedule_id,
                    principal_issuer=owner.issuer,
                    principal_subject=owner.subject,
                    occurrence_sequence=sequence,
                    status=outcome,
                    due_at=_ts(due),
                    due_local_date=due.date().isoformat(),
                    due_local_time=local_time,
                    time_zone="Europe/London",
                    source_completeness=completeness,
                    result_id=None,
                    version=2,
                    created_at=_ts(due),
                    updated_at=_ts(due + timedelta(minutes=1)),
                    started_at=_ts(due),
                    finished_at=_ts(due + timedelta(minutes=1)),
                )
            )
            statements.append(
                insert(
                    "briefing_results",
                    id=result_id,
                    schedule_id=schedule_id,
                    occurrence_id=occurrence_id,
                    principal_issuer=owner.issuer,
                    principal_subject=owner.subject,
                    status=outcome,
                    original_status=outcome,
                    version=1,
                    source_completeness=completeness,
                    content=BRIEFING_TEXT[text_index % len(BRIEFING_TEXT)],
                    created_at=_ts(due + timedelta(minutes=1)),
                    updated_at=_ts(due + timedelta(minutes=1)),
                )
            )
            text_index += 1
            statements.append(
                f"update briefing_occurrences set result_id = {lit(result_id)} "
                f"where id = {lit(occurrence_id)};"
            )
            if index == 0 and sequence == len(outcomes):
                statements.append(
                    insert(
                        "notifications",
                        id=demo_uuid("notification", "briefing", index),
                        principal_issuer=owner.issuer,
                        principal_subject=owner.subject,
                        source_kind="briefing",
                        briefing_schedule_id=schedule_id,
                        briefing_occurrence_id=occurrence_id,
                        briefing_result_id=result_id,
                        status="delivered",
                        version=1,
                        created_at=_ts(due + timedelta(minutes=1)),
                        updated_at=_ts(due + timedelta(minutes=1)),
                        delivered_at=_ts(due + timedelta(minutes=1)),
                    )
                )
    return statements


def build_tasks(owner: Owner, now: datetime, document_ids: list[str]) -> list[str]:
    statements: list[str] = []
    research_start = now - timedelta(days=4, hours=2)
    statements.append(
        insert(
            "task_projection",
            owner_scope_id=owner.scope_id,
            source_kind="research",
            source_id=demo_uuid("research", 0),
            source_version=4,
            status="completed",
            source_status="terminal",
            source_outcome="completed",
            stage="terminal",
            progress=1.0,
            can_cancel=False,
            can_retry=False,
            has_source_detail=True,
            route_key="research_detail",
            created_at=_ts(research_start),
            updated_at=_ts(research_start + timedelta(minutes=6)),
            finished_at=_ts(research_start + timedelta(minutes=6)),
            source_deleted=False,
            projection_version=1,
        )
    )
    for index, document_id in enumerate(document_ids):
        created = _ts(now - timedelta(minutes=10 * (index + 1)))
        statements.append(
            insert(
                "task_projection",
                owner_scope_id=owner.scope_id,
                source_kind="document_processing",
                source_id=document_id,
                source_version=1,
                status="queued",
                source_status="queued",
                stage="queued",
                progress=0.0,
                can_cancel=False,
                can_retry=False,
                has_source_detail=True,
                route_key="document_detail",
                created_at=created,
                updated_at=created,
                source_deleted=False,
                projection_version=1,
            )
        )
    due = (now - timedelta(days=1)).replace(hour=7, minute=30, second=0, microsecond=0)
    statements.append(
        insert(
            "task_projection",
            owner_scope_id=owner.scope_id,
            source_kind="briefing_occurrence",
            source_id=demo_uuid("briefing-occurrence", 0, 2),
            source_version=2,
            status="completed",
            source_status="partial",
            source_outcome="partial",
            stage="terminal",
            progress=1.0,
            can_cancel=False,
            can_retry=False,
            has_source_detail=True,
            route_key="briefing_occurrence_detail",
            created_at=_ts(due),
            updated_at=_ts(due + timedelta(minutes=1)),
            finished_at=_ts(due + timedelta(minutes=1)),
            source_deleted=False,
            projection_version=1,
        )
    )
    return statements


def purge_statements(owner: Owner, document_ids: list[str]) -> list[str]:
    conversations = in_list(conversation_ids())
    research = lit(demo_uuid("research", 0))
    approvals = in_list(demo_uuid("approval", i) for i in range(2))
    proposals = in_list(demo_uuid("reminder-proposal", i) for i in range(2))
    schedules = in_list(demo_uuid("briefing-schedule", i) for i in range(len(BRIEFINGS)))
    notifications = in_list(
        [demo_uuid("notification", "reminder", i) for i in range(3)]
        + [demo_uuid("notification", "briefing", 0)]
    )
    jobs = in_list(demo_uuid("memory-job", i) for i in range(len(CANDIDATES)))
    task_sources = in_list(
        [demo_uuid("research", 0), demo_uuid("briefing-occurrence", 0, 2), *document_ids]
    )
    # Once seeded, the briefing worker adds its own occurrences, results, run
    # lineage, tasks and notifications under the demo schedules. Purge those by
    # demo schedule id, children first: briefing_run_lineage references
    # briefing_occurrences without ON DELETE CASCADE. Locking the schedule rows
    # first keeps the worker from adding rows under them mid-purge.
    occurrence_sources = (
        "source_kind = 'briefing_occurrence' and source_id in "
        f"(select id from briefing_occurrences where schedule_id in {schedules})"
    )
    schedule_notifications = (
        f"(select id from notifications where briefing_schedule_id in {schedules})"
    )
    return [
        f"select id from briefing_schedules where id in {schedules} for update;",
        f"delete from notification_events where notification_id in {notifications};",
        f"delete from notifications where id in {notifications};",
        f"delete from notification_events where briefing_schedule_id in {schedules};",
        "delete from notification_command_idempotency "
        f"where notification_id in {schedule_notifications};",
        f"delete from notifications where briefing_schedule_id in {schedules};",
        f"delete from task_projection_events where source_id in {task_sources};",
        f"delete from task_projection where source_id in {task_sources};",
        f"delete from task_projection_events where {occurrence_sources};",
        f"delete from task_projection_reconciliation_queue where {occurrence_sources};",
        f"delete from task_projection_command_receipts where {occurrence_sources};",
        f"delete from task_projection where {occurrence_sources};",
        f"delete from approval_events where approval_id in {approvals};",
        f"delete from approvals where id in {approvals};",
        f"delete from reminder_proposals where id in {proposals};",
        f"delete from briefing_run_lineage where schedule_id in {schedules};",
        f"delete from briefing_results where schedule_id in {schedules};",
        f"delete from briefing_occurrences where schedule_id in {schedules};",
        f"delete from briefing_schedules where id in {schedules};",
        f"delete from memory_candidates where job_id in {jobs};",
        f"delete from memory_processing_jobs where id in {jobs};",
        f"delete from research_citations where research_id = {research};",
        f"delete from research_evidence where research_id = {research};",
        f"delete from research_checkpoints where research_id = {research};",
        f"delete from research_tasks where id = {research};",
        f"delete from runs where conversation_id in {conversations};",
        f"delete from messages where conversation_id in {conversations};",
        f"delete from conversation_branches where conversation_id in {conversations};",
        f"delete from conversation_agent_assignments where conversation_id in {conversations};",
        f"delete from conversation_persona_assignments where conversation_id in {conversations};",
        f"delete from conversations where id in {conversations};",
    ]


def seed_history(
    stack: Stack,
    agents: dict[str, tuple[str, str]],
    persona_for_agent: dict[str, str],
    document_ids: list[str],
) -> None:
    owner = load_owner(stack)
    base = psql_json(
        stack,
        "aura-core-postgres",
        "select ar.model_policy_revision_id as model, ar.prompt_bundle_revision_id as prompt, "
        "ar.tool_policy_revision_id as tool from agent_profiles ap "
        "join agent_revisions ar on ar.id = ap.current_revision_id where ap.slug = 'general-assistant'",
    )[0]
    policy = {
        "model": str(base["model"]),
        "prompt": str(base["prompt"]),
        "tool": str(base["tool"]),
        # Fixed execution policy id published by GET /api/v1/briefing-capabilities.
        "briefing": "e80e8c61-575a-5a8c-862e-0c7cc91baa61",
    }
    reminders = psql_json(
        stack,
        "aura-core-postgres",
        "select id, content from reminders "
        f"where principal_subject = {lit(owner.subject)} and status = 'scheduled' "
        f"and content in {in_list(content for content, _ in ONE_OFF_REMINDERS)} "
        "order by due_at limit 3",
    )
    now = datetime.now(UTC)
    statements = ["begin;", *purge_statements(owner, document_ids)]
    statements += build_conversations(owner, agents, persona_for_agent, policy, now, document_ids)
    statements += build_memory_candidates(owner, agents, now)
    statements += build_research(owner, now)
    statements += build_reminder_side(owner, now, reminders)
    statements += build_briefings(owner, agents, policy, now)
    statements += build_tasks(owner, now, document_ids)
    statements.append("commit;")
    psql(stack, "aura-core-postgres", "\n".join(statements))
