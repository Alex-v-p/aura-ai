#!/usr/bin/env python3
"""Fail on an unapproved top-level path or a global dumping-ground directory.

Only paths Git would commit count (tracked plus untracked, not ignored), so
local runtime state such as ``.venv`` or ``.env`` never matters. A new
top-level directory needs an accepted ADR (CLAUDE.md); add it here with it.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

from common import ROOT, emit

ALLOWED_TOP_LEVEL = {
    # Repository and tool configuration.
    ".claude",  # ADR-0019
    ".dockerignore",
    ".editorconfig",  # standard repository file (DX-D-9)
    ".env.example",
    ".gitattributes",
    ".github",  # ADR-0020
    ".gitignore",
    ".pre-commit-config.yaml",
    ".python-version",
    ".worktreeinclude",  # ADR-0019
    "CLAUDE.md",  # ADR-0019
    "CONTRIBUTING.md",  # standard repository file (DX-D-9)
    "README.md",
    "SECURITY.md",  # standard repository file (DX-D-9)
    "compose.yaml",
    "pyproject.toml",
    "uv.lock",
    # Product and governance trees (architecture handover, repository structure).
    "contracts",
    "deploy",
    "docs",
    "evaluations",
    "frontend",
    "scripts",  # ADR-0019
    "services",
    "tooling",
}
DUMPING_GROUNDS = {"helpers", "managers", "models", "utils"}


def top_level_entries(root: Path) -> set[str]:
    result = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
        cwd=root,
        check=False,
        text=True,
        capture_output=True,
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "git ls-files failed")
    return {line.split("/", 1)[0] for line in result.stdout.splitlines() if line.strip()}


def errors_for(root: Path = ROOT) -> list[str]:
    errors = []
    for name in sorted(top_level_entries(root)):
        if name not in ALLOWED_TOP_LEVEL:
            errors.append(f"Unauthorized top-level path: {name}")
        if name in DUMPING_GROUNDS:
            errors.append(f"Global dumping-ground directory is prohibited: {name}")
    return errors


if __name__ == "__main__":
    try:
        problems = errors_for()
    except RuntimeError as exc:
        raise SystemExit(emit("failed", "repository-shape", [str(exc)])) from exc
    raise SystemExit(
        emit(
            "failed" if problems else "passed",
            "repository-shape",
            problems or ["Repository shape is authorized."],
        )
    )
