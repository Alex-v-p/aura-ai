"""Agents inserted with SQL.

POST /api/v1/agents currently fails with a foreign-key violation (the revision
row is flushed before its memory policy), so the demo agents are written
directly. The rows mirror what the service writes for its built-in agent.
"""

from __future__ import annotations

from dataclasses import dataclass

from .api_seed import AGENTS
from .ids import demo_uuid
from .sqlutil import insert, lit
from .stack import Stack, psql, psql_json

TOOL_GRANTS = ("memory.search", "document.search")
SCOPES = ["memory:read", "documents:read"]


@dataclass(frozen=True)
class SeededAgent:
    profile_id: str
    revision_id: str
    name: str


def agent_ids(name: str) -> SeededAgent:
    return SeededAgent(demo_uuid("agent", name), demo_uuid("agent-revision", name, 1), name)


def seed_agents(stack: Stack, persona_revisions: dict[str, str]) -> dict[str, SeededAgent]:
    base = psql_json(
        stack,
        "aura-core-postgres",
        "select ar.model_policy_revision_id, ar.prompt_bundle_revision_id "
        "from agent_profiles ap join agent_revisions ar on ar.id = ap.current_revision_id "
        "where ap.slug = 'general-assistant'",
    )
    if not base:
        raise RuntimeError("the built-in agent is missing; start the stack first")
    model_policy = base[0]["model_policy_revision_id"]
    prompt_bundle = base[0]["prompt_bundle_revision_id"]
    seeded = {name: agent_ids(name) for name, *_ in AGENTS}
    statements = ["begin;"]
    # Upserts keep conversations that reference these revisions intact on rerun.
    for name, purpose, instructions, persona in AGENTS:
        agent = seeded[name]
        memory_policy = demo_uuid("agent-memory-policy", name, 1)
        tool_policy = demo_uuid("agent-tool-policy", name, 1)
        statements.append(
            insert(
                "agent_profiles",
                _skip_existing=True,
                id=agent.profile_id,
                slug="demo-" + name.lower().replace(" ", "-"),
                display_name=name,
                status="active",
                version=1,
            )
        )
        statements.append(
            insert(
                "memory_policy_revisions",
                _skip_existing=True,
                id=memory_policy,
                principal_issuer="",
                principal_subject="",
                agent_profile_id=agent.profile_id,
                revision=1,
                shared_user_read=True,
                current_agent_read=True,
                fallback_relevance_threshold=0.5,
                max_memories=4,
                context_budget_fraction=0.1,
                allow_shared_user_promotion=False,
                recall_mode="automatic",
                automatic_recall_threshold=0.6,
            )
        )
        statements.append(
            insert(
                "tool_policy_revisions",
                _skip_existing=True,
                id=tool_policy,
                principal_issuer="",
                principal_subject="",
                agent_profile_id=agent.profile_id,
                revision=1,
                max_calls_per_run=1,
                timeout_ms=30000,
                retry_limit=0,
                permission_scopes=SCOPES,
            )
        )
        for tool in TOOL_GRANTS:
            statements.append(
                insert(
                    "tool_policy_grants",
                    _skip_existing=True,
                    policy_id=tool_policy,
                    tool_id=tool,
                    tool_version=1,
                )
            )
        statements.append(
            insert(
                "agent_revisions",
                _skip_existing=True,
                id=agent.revision_id,
                agent_profile_id=agent.profile_id,
                revision=1,
                display_name=name,
                system_prompt=instructions,
                purpose=purpose,
                instructions=instructions,
                persona_revision_id=persona_revisions[persona],
                prompt_bundle_revision_id=prompt_bundle,
                model_policy_revision_id=model_policy,
                memory_policy_revision_id=memory_policy,
                tool_policy_revision_id=tool_policy,
            )
        )
        statements.append(
            f"update agent_profiles set current_revision_id = {lit(agent.revision_id)} "
            f"where id = {lit(agent.profile_id)};"
        )
    statements.append("commit;")
    psql(stack, "aura-core-postgres", "\n".join(statements))
    return seeded
