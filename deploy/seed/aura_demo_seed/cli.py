"""Command line entry point: ``py -3 deploy/seed/seed_demo.py``."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import api_seed, artifacts_seed, identity, observatory_seed, sql_agents, sql_history
from .client import AuraApi, SeedHttpError, read_secret, sign_in
from .stack import (
    AURA_ORIGIN,
    AUTHENTIK_ORIGIN,
    OBSERVATORY_ORIGIN,
    OWNER_USERNAME,
    SeedRefused,
    Stack,
    guard_local_http_stack,
)

STEPS = ("identity", "api", "history", "observatory")


def log(message: str) -> None:
    print(f"seed-demo: {message}", file=sys.stderr, flush=True)


def owner_session(stack: Stack) -> AuraApi:
    password = read_secret(str(stack.owner_password_file))
    return sign_in(AURA_ORIGIN, AUTHENTIK_ORIGIN, OWNER_USERNAME, password)


def observatory_session(stack: Stack) -> AuraApi:
    password = read_secret(str(stack.owner_password_file))
    return sign_in(
        OBSERVATORY_ORIGIN,
        AUTHENTIK_ORIGIN,
        OWNER_USERNAME,
        password,
        session_path="/api/v1/auth/me",
    )


def run(stack: Stack, steps: set[str]) -> int:
    if "identity" in steps:
        identity.ensure_test_user(stack)
    if "observatory" in steps:
        try:
            for note in observatory_seed.seed_observatory(observatory_session(stack)):
                log(note)
            log("Observatory queries, dashboard and alert rule ready")
        except (SeedHttpError, RuntimeError) as error:
            log(f"Observatory step skipped: {str(error)[:200]}")
    if not steps & {"api", "history"}:
        return 0
    api = owner_session(stack)
    log("signed in as the local owner")
    result = api_seed.ApiSeedResult()
    api_seed.seed_personas(api, result)
    agents = sql_agents.seed_agents(stack, result.persona_revisions)
    for name, agent in agents.items():
        result.agent_ids[name] = agent.profile_id
        result.agent_revisions[name] = agent.revision_id
    log(f"{len(agents)} agents and {len(result.persona_revisions)} personas ready")
    if "api" in steps:
        api_seed.seed_memories(api, result)
        api_seed.seed_documents(api, result)
        api_seed.seed_reminders(api, result)
        try:
            api_seed.seed_workflows(api, result)
        except SeedHttpError as error:
            log(f"workflows skipped: HTTP {error.status} from the workflow API")
        for note in result.notes:
            log(note)
        log("memories, documents, reminders ready")
    if "history" in steps:
        names = {filename for filename, _, _ in api_seed.DOCUMENTS}
        documents = [
            item["id"]
            for item in api.get("/api/v1/documents?limit=50").get("items", [])
            if item.get("filename") in names
        ]
        persona_for_agent = {
            name: result.persona_revisions[persona] for name, _, _, persona in api_seed.AGENTS
        }
        pairs = {name: (agent.profile_id, agent.revision_id) for name, agent in agents.items()}
        sql_history.seed_history(stack, pairs, persona_for_agent, documents)
        owner = sql_history.load_owner(stack)
        artifacts_seed.seed_artifacts(stack, owner)
        log("conversations, research, artifacts, approvals, notifications, briefings, tasks ready")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--stack-dir",
        type=Path,
        default=Path.cwd(),
        help="directory holding .env.local-http and .secrets (default: current directory)",
    )
    parser.add_argument("--project", default="aura", help="Compose project name")
    parser.add_argument(
        "--only", nargs="+", choices=STEPS, help="run only these steps (default: all)"
    )
    args = parser.parse_args(argv)
    try:
        stack = guard_local_http_stack(args.stack_dir.resolve(), args.project)
    except SeedRefused as refusal:
        print(refusal, file=sys.stderr)
        return 2
    return run(stack, set(args.only or STEPS))
