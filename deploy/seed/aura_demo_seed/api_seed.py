"""Seed data created through the real Aura Core API (as the owner).

Every create call carries a deterministic Idempotency-Key, so a rerun replays
the original command instead of creating duplicates. Everything here is
fictional.
"""

# Fictional prose lives in long string literals.
# ruff: noqa: E501

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any

from .client import AuraApi, SeedHttpError
from .ids import demo_uuid

PERSONAS = [
    (
        "Warm coach",
        "Encouraging and practical, nudges toward the next small step.",
        "Be warm and encouraging. Offer one concrete next step. Keep answers short.",
    ),
    (
        "Concise analyst",
        "Brief, structured, numbers first.",
        "Lead with the answer, then at most three supporting bullets. State assumptions.",
    ),
    (
        "Plain explainer",
        "Explains things without jargon.",
        "Explain as if to a smart friend new to the topic. Avoid jargon; define terms once.",
    ),
]

AGENTS = [
    (
        "Lantern Row planner",
        "Plans the week for the fictional Lantern Row Bakery.",
        "You help run Lantern Row Bakery: ordering flour and butter, staffing the Saturday "
        "rush and planning seasonal specials. Ask before changing any plan.",
        "Warm coach",
    ),
    (
        "Trip scout",
        "Compares options for a fictional autumn trip to the coast.",
        "You compare train times, small hotels and walking routes for a four-day trip. "
        "Always list the trade-offs and ask about budget before recommending.",
        "Concise analyst",
    ),
    (
        "Reading companion",
        "Summarises and discusses the books and articles in the library.",
        "You discuss documents the owner has added. Quote briefly, say where a claim comes "
        "from, and say when something is not in the library.",
        "Plain explainer",
    ),
]

# kind, content, confidence, importance, half-life days, pinned
MEMORIES = [
    (
        "preference",
        "Maya prefers morning meetings before 10:00 and no calls on Fridays.",
        0.92,
        0.8,
        365,
        True,
    ),
    (
        "semantic",
        "Lantern Row Bakery supplies three cafes on Tuesdays and Fridays.",
        0.88,
        0.7,
        180,
        True,
    ),
    (
        "preference",
        "Maya is vegetarian and likes to see allergen notes in every menu draft.",
        0.9,
        0.7,
        365,
        False,
    ),
    (
        "episodic",
        "In October the sourdough starter was rebuilt after a cold weekend.",
        0.75,
        0.4,
        60,
        False,
    ),
    (
        "procedural",
        "Weekly order check: count flour and butter on Thursday, order by noon.",
        0.85,
        0.8,
        365,
        False,
    ),
    (
        "semantic",
        "The autumn coast trip is planned for four days in late November.",
        0.8,
        0.6,
        90,
        False,
    ),
    ("preference", "Prefers train over car for trips under six hours.", 0.7, 0.5, 365, False),
    (
        "episodic",
        "Nadia from the Harbour Cafe asked for a gluten-free option on the Friday order.",
        0.82,
        0.5,
        45,
        False,
    ),
]

DOCUMENTS = [
    (
        "lantern-row-recipes.md",
        "text/markdown",
        "# Lantern Row recipe notes (fictional)\n\n## Seeded sourdough\n"
        "Hydration 72 percent. Bulk ferment 5 hours at 24 C. Fold every 45 minutes.\n\n"
        "## Brown butter shortbread\n250 g butter, 100 g sugar, 350 g flour, pinch of salt. "
        "Brown the butter, cool it, then bake at 160 C for 22 minutes.\n\n"
        "## Seasonal special\nPear and cardamom buns are on the menu from late October.\n",
    ),
    (
        "coast-trip-plan.md",
        "text/markdown",
        "# Autumn coast trip (fictional)\n\n- Day 1: train to Marlow Bay, check in at the Salt House.\n"
        "- Day 2: cliff walk to Fennick Head, lunch at the harbour.\n"
        "- Day 3: rest day, museum of small boats.\n- Day 4: morning market, train home.\n\n"
        "Budget: 420 for lodging, 120 for trains, 160 for food.\n",
    ),
    (
        "reading-notes.txt",
        "text/plain",
        "Reading notes (fictional)\n\nThe Long Rise: a history of bread in coastal towns. "
        "Key idea: communal ovens shaped how neighbourhoods scheduled their days.\n\n"
        "Slow Maps: essays on walking routes. Key idea: choose the route you can repeat.\n",
    ),
]


ONE_OFF_REMINDERS = [
    ("Call Nadia at Harbour Cafe about the Friday gluten-free order", timedelta(hours=3)),
    ("Count flour and butter before the Thursday order", timedelta(days=1, hours=2)),
    ("Book the Salt House for the coast trip", timedelta(days=3)),
    ("Renew the farmers market stall permit", timedelta(days=9)),
]

REMINDER_SERIES = [
    (
        "Water the sourdough starter and note its rise",
        {"frequency": "daily", "interval": 1, "weekdays": [], "monthDay": None},
    ),
    (
        "Send the Tuesday and Friday cafe delivery list",
        {"frequency": "selected_weekday", "interval": 1, "weekdays": [2, 5], "monthDay": None},
    ),
    (
        "Review last month's bakery numbers",
        {"frequency": "monthly", "interval": 1, "weekdays": [], "monthDay": 1},
    ),
]


def _key(*parts: object) -> dict[str, str]:
    return {"Idempotency-Key": demo_uuid("idem", *parts)}


@dataclass
class ApiSeedResult:
    persona_revisions: dict[str, str] = field(default_factory=dict)
    agent_ids: dict[str, str] = field(default_factory=dict)
    agent_revisions: dict[str, str] = field(default_factory=dict)
    memory_ids: list[str] = field(default_factory=list)
    document_ids: list[str] = field(default_factory=list)
    reminder_ids: list[str] = field(default_factory=list)
    series_ids: list[str] = field(default_factory=list)
    briefing_ids: list[str] = field(default_factory=list)
    workflows: dict[str, dict[str, Any]] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def seed_personas(api: AuraApi, result: ApiSeedResult) -> None:
    for name, description, instructions in PERSONAS:
        created = api.post(
            "/api/v1/personas",
            {"displayName": name, "description": description, "instructions": instructions},
            headers=_key("persona", name),
        )
        result.persona_revisions[name] = created["currentRevision"]["id"]


# Each demo agent may search memories and the document library.
AGENT_TOOL_GRANTS = (("memory.search", 1), ("document.search", 1))
AGENT_MEMORY_POLICY = {
    "sharedUserRead": True,
    "currentAgentRead": True,
    "sharedUserPromotion": False,
    "fallbackRelevanceThreshold": 0.5,
    "maxMemories": 4,
    "contextBudgetFraction": 0.1,
    "recallMode": "automatic",
    "automaticRecallThreshold": 0.6,
}


def legacy_sql_agent_id(name: str) -> str:
    """Profile id the earlier SQL seed wrote for a demo agent (retired on rerun)."""

    return demo_uuid("agent", name)


def seed_agents(api: AuraApi, result: ApiSeedResult) -> None:
    """Create the demo agents through POST /api/v1/agents and retire the SQL-written ones.

    The service writes the profile, revision, memory policy and tool policy together, so
    chat resolves every policy revision. The fixed Idempotency-Key makes a rerun replay
    the original create. Agents an earlier seed inserted with SQL (fixed ids) had no
    resolvable tool policy and broke chat; they are disabled, never deleted, so old
    conversations keep their references.
    """

    legacy = {legacy_sql_agent_id(name): name for name, *_ in AGENTS}
    for item in api.get("/api/v1/agents").get("items", []):
        name = legacy.get(item.get("id"))
        if name is not None and item.get("status") == "active":
            api.call(
                "PATCH",
                f"/api/v1/agents/{item['id']}",
                {"status": "disabled", "expectedVersion": item["version"]},
                headers=_key("agent-retire-sql", name, item["version"]),
            )
            result.notes.append(f"retired the SQL-seeded agent {name}")
    for name, purpose, instructions, persona in AGENTS:
        created = api.post(
            "/api/v1/agents",
            {
                "displayName": name,
                "purpose": purpose,
                "instructions": instructions,
                "personaRevisionId": result.persona_revisions[persona],
                "initialToolGrants": [
                    {"toolId": tool, "toolVersion": version} for tool, version in AGENT_TOOL_GRANTS
                ],
                "initialMemoryPolicy": AGENT_MEMORY_POLICY,
            },
            headers=_key("agent-api", name),
        )
        result.agent_ids[name] = created["id"]
        result.agent_revisions[name] = created["currentRevision"]["id"]


def seed_memories(api: AuraApi, result: ApiSeedResult) -> None:
    anchor = datetime(2026, 11, 20, 9, 0, tzinfo=UTC)  # fixed so reruns replay exactly
    for index, (kind, content, confidence, importance, half_life, pinned) in enumerate(MEMORIES):
        created = api.post(
            "/api/v1/memories",
            {
                "content": content,
                "kind": kind,
                "scope": {"type": "user"},
                "confidence": confidence,
                "importance": importance,
                "halfLifeDays": half_life,
                "observedAt": _iso(anchor - timedelta(days=3 * index)),
            },
            headers=_key("memory-v2", index),
        )
        memory = created.get("memory", created)
        result.memory_ids.append(memory["id"])
        if pinned and not memory.get("pinned"):
            try:
                api.call(
                    "PATCH",
                    f"/api/v1/memories/{memory['id']}/pin",
                    {"pinned": True, "expectedVersion": memory.get("version", 1)},
                    headers=_key("memory-pin-v2", index),
                )
            except SeedHttpError as error:
                result.notes.append(f"memory pin skipped: HTTP {error.status}")


def seed_documents(api: AuraApi, result: ApiSeedResult) -> None:
    for index, (filename, media_type, text) in enumerate(DOCUMENTS):
        body = text.encode("utf-8")
        session = api.post(
            "/api/v1/documents/uploads",
            {"filename": filename, "mediaType": media_type, "byteCount": len(body)},
            headers=_key("document-upload", index),
        )
        result.document_ids.append(session["documentId"])
        try:
            api.call(
                "PUT",
                f"/api/v1/documents/uploads/{session['id']}/content",
                raw=body,
                headers={
                    **_key("document-content", index),
                    "Content-Type": media_type,
                    "X-Expected-Version": str(session["version"]),
                },
            )
        except SeedHttpError as error:
            # A replay of an already-completed upload is not an error for a rerun.
            if error.status not in (404, 409):
                raise
            result.notes.append(
                f"document {filename}: upload already complete (HTTP {error.status})"
            )


def _fresh_key(*parts: object) -> dict[str, str]:
    """A new key each run: reminders are time-relative, so a rerun replaces them."""

    return {"Idempotency-Key": str(uuid.uuid4())}


def _cancel_demo_reminders(api: AuraApi) -> None:
    contents = {text for text, _ in ONE_OFF_REMINDERS}
    for item in api.get("/api/v1/reminders?limit=100").get("items", []):
        if item.get("content") in contents and item.get("status") == "scheduled":
            api.post(
                f"/api/v1/reminders/{item['id']}/cancel",
                {"expectedVersion": item["version"]},
                headers=_fresh_key(),
                expect=(200, 204, 409),
            )
    series_contents = {text for text, _ in REMINDER_SERIES}
    for item in api.get("/api/v1/reminder-series?limit=100").get("items", []):
        if item.get("content") in series_contents and item.get("status") in ("active", "paused"):
            api.post(
                f"/api/v1/reminder-series/{item['id']}/cancel",
                {"expectedVersion": item["version"]},
                headers=_fresh_key(),
                expect=(200, 204, 409),
            )


def seed_reminders(api: AuraApi, result: ApiSeedResult) -> None:
    _cancel_demo_reminders(api)
    now = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    for content, offset in ONE_OFF_REMINDERS:
        created = api.post(
            "/api/v1/reminders",
            {"content": content, "dueAt": _iso(now + offset)},
            headers=_fresh_key(),
        )
        result.reminder_ids.append(created["id"])
    start = (datetime.now(UTC) + timedelta(days=1)).strftime("%Y-%m-%dT08:30")
    for content, rule in REMINDER_SERIES:
        created = api.post(
            "/api/v1/reminder-series",
            {
                "content": content,
                "recurrence": {
                    **rule,
                    "localStart": start,
                    "timeZone": "Europe/London",
                    "count": None,
                    "endDate": None,
                },
            },
            headers=_fresh_key(),
        )
        result.series_ids.append(created["id"])


def seed_briefings(api: AuraApi, result: ApiSeedResult) -> None:
    capabilities = api.get("/api/v1/briefing-capabilities")
    agents = {item["id"]: item for item in api.get("/api/v1/agents")["items"]}
    schedules = [
        ("Morning bakery briefing", "07:30:00", "Lantern Row planner"),
        ("Evening wind-down briefing", "18:45:00", "Reading companion"),
    ]
    for index, (name, local_time, agent_name) in enumerate(schedules):
        revision = agents[result.agent_ids[agent_name]]["currentRevision"]
        created = api.post(
            "/api/v1/briefing-schedules",
            {
                "displayName": name,
                "cadence": {"kind": "daily", "localTime": local_time, "timeZone": "Europe/London"},
                "sources": {"includeReminders": True, "calendarIds": [], "documentIds": []},
                "agentRevisionId": revision["id"],
                "executionPolicies": {
                    "executionPolicyRevisionId": capabilities["executionPolicyRevisionId"],
                    "promptBundleRevisionId": revision["promptBundleRevisionId"],
                    "modelPolicyRevisionId": revision["modelPolicyRevisionId"],
                    "toolPolicyRevisionId": revision["toolPolicyRevisionId"],
                },
            },
            headers=_key("briefing", index),
        )
        result.briefing_ids.append(created["id"])


def _selector_input(name: str) -> dict[str, str]:
    return {"source": "instance_input", "field": name}


WORKFLOWS = {
    "Weekly order check": {
        "inputFields": [{"name": "supplier_note", "valueType": "bounded_text"}],
        "steps": [
            {"kind": "owner_notification", "content": _selector_input("supplier_note")},
            {"kind": "owner_approval"},
        ],
    },
    "Trip packing nudge": {
        "inputFields": [
            {"name": "trip_note", "valueType": "bounded_text"},
            {"name": "remind_at", "valueType": "instant"},
        ],
        "steps": [
            {"kind": "wait_until", "dueAt": _selector_input("remind_at")},
            {"kind": "owner_notification", "content": _selector_input("trip_note")},
        ],
    },
}


def seed_workflows(api: AuraApi, result: ApiSeedResult) -> None:
    for name, definition in WORKFLOWS.items():
        created = api.post(
            "/api/v1/workflows",
            {"displayName": name, **definition},
            headers=_key("workflow", name),
        )
        result.workflows[name] = created


def wait_for(predicate: Any, seconds: float = 45, step: float = 1.5) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(step)
    return False


def run_all(api: AuraApi) -> ApiSeedResult:
    result = ApiSeedResult()
    seed_personas(api, result)
    return result
