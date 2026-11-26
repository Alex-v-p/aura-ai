#!/usr/bin/env python3
"""Fail when an ADR file is missing from an ADR index, or an index links a missing ADR.

Indexes: ``docs/adr/README.md`` and the ADR list in the architecture handover.
"""

from __future__ import annotations

import re
from pathlib import Path

from common import ROOT, emit

CHECK = "adr-index"
ADR_FILE = re.compile(r"\d{4}-[a-z0-9-]+\.md")
INDEXES = (
    Path("docs/adr/README.md"),
    Path("docs/architecture/aura-ai-architecture-handover.md"),
)


def errors_for(root: Path = ROOT) -> list[str]:
    adr_dir = root / "docs" / "adr"
    records = sorted(path.name for path in adr_dir.glob("*.md") if ADR_FILE.fullmatch(path.name))
    errors: list[str] = []
    for index in INDEXES:
        path = root / index
        if not path.is_file():
            errors.append(f"{index.as_posix()}: ADR index is missing")
            continue
        text = path.read_text(encoding="utf-8")
        linked = set(re.findall(r"\(((?:\.\./adr/)?\d{4}-[a-z0-9-]+\.md)\)", text))
        linked_names = {link.rsplit("/", 1)[-1] for link in linked}
        errors.extend(
            f"{index.as_posix()}: does not link docs/adr/{name}"
            for name in records
            if name not in linked_names
        )
        errors.extend(
            f"{index.as_posix()}: links docs/adr/{name}, which does not exist"
            for name in sorted(linked_names)
            if name not in records
        )
    return errors


if __name__ == "__main__":
    problems = errors_for()
    raise SystemExit(
        emit(
            "failed" if problems else "passed",
            CHECK,
            problems or ["Every ADR is linked from each ADR index."],
        )
    )
