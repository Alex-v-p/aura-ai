"""Generated artifacts, written through Core's own artifact service.

The script runs inside the aura-core-api container (through its entrypoint, which
supplies database and object-store credentials), so object bytes land in Garage
exactly as a research run would store them.
"""

# Fictional prose lives in long string literals.
# ruff: noqa: E501

from __future__ import annotations

import json

from .ids import demo_uuid
from .sql_history import RESEARCH_ANSWER, RESEARCH_QUESTION, RESEARCH_SOURCES, Owner
from .stack import Stack, _docker, container_for

REPORT = (
    "# Winter stay and ferry options near Marlow Bay (fictional)\n\n"
    f"**Question:** {RESEARCH_QUESTION}\n\n"
    f"**Answer:** {RESEARCH_ANSWER}\n\n"
    "## Hotels\n\n- Salt House: open all winter, four rooms, breakfast included.\n"
    "- Gull Lantern Inn: open all winter, eight rooms, harbour view.\n\n"
    "## Ferry\n\nThe winter ferry to Fennick Head runs on weekends only; the first sailing is at 10:15.\n"
)

_SCRIPT = """
import asyncio, json, uuid
from aura_core.platform.auth import Settings
from aura_core.platform.database.engine import make_engine, session_factory
from aura_core.bootstrap.artifact_uow import artifact_service
from aura_core.domains.artifacts.generated.public import (
    GeneratedArtifactLineage, GeneratedArtifactNotFound)

SPEC = json.loads({spec!r})


async def main():
    settings = Settings()
    engine = make_engine(settings.database_url)
    service = artifact_service(session_factory(engine), settings=settings)
    issuer, subject = SPEC["issuer"], SPEC["subject"]
    for item in SPEC["artifacts"]:
        artifact_id = uuid.UUID(item["id"])
        try:
            await service.get(issuer, subject, artifact_id)
            print("exists", item["title"])
            continue
        except GeneratedArtifactNotFound:
            pass
        await service.create_generated_artifact(
            issuer, subject, kind=item["kind"], title=item["title"],
            media_type=item["mediaType"], content=item["content"],
            creator_component="aura.research.worker@1", artifact_id=artifact_id,
            lineage=GeneratedArtifactLineage(task_id=uuid.UUID(SPEC["taskId"])),
            idempotency_key="demo-seed-" + item["id"])
        print("created", item["title"])
    await engine.dispose()


asyncio.run(main())
"""


def seed_artifacts(stack: Stack, owner: Owner) -> None:
    manifest = {
        "sources": [
            {"label": label, "url": url, "publisher": publisher}
            for label, publisher, url in RESEARCH_SOURCES
        ]
    }
    spec = {
        "issuer": owner.issuer,
        "subject": owner.subject,
        "taskId": demo_uuid("research", 0),
        "artifacts": [
            {
                "id": demo_uuid("artifact", "report"),
                "kind": "research_report",
                "title": "Marlow Bay winter stay and ferry report",
                "mediaType": "text/markdown; charset=utf-8",
                "content": REPORT,
            },
            {
                "id": demo_uuid("artifact", "manifest"),
                "kind": "research_source_manifest",
                "title": "Marlow Bay research sources",
                "mediaType": "application/json",
                "content": manifest,
            },
        ],
    }
    container = container_for(stack, "aura-core-api")
    output = _docker(
        [
            "exec",
            "-i",
            container,
            "/usr/local/bin/aura-core-entrypoint",
            "uv",
            "run",
            "python",
            "-",
        ],
        stdin=_SCRIPT.format(spec=json.dumps(spec)),
    )
    for line in output.splitlines():
        if line.startswith(("created", "exists")):
            print(f"seed-demo: artifact {line}")
