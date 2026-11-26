#!/usr/bin/env python3
"""Fail when a frontend Nx project has no ``scope:*`` tag.

Frontend product boundaries are enforced by ESLint ``@nx/enforce-module-boundaries``
(``frontend/eslint.config.mjs``), which only constrains projects that carry tags. An
untagged project silently escapes the boundary rules, so every ``project.json`` under
``frontend/`` must declare exactly one ``scope:<name>`` tag.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from common import ROOT, emit

CHECK = "frontend-tags"


def project_files(root: Path = ROOT) -> list[str]:
    result = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard", "frontend"],
        cwd=root,
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    return sorted(
        line
        for line in result.stdout.splitlines()
        if line.endswith("/project.json") and "/node_modules/" not in line
    )


def problems(root: Path = ROOT) -> list[str]:
    errors = []
    for relative in project_files(root):
        path = root / relative
        if not path.is_file():
            continue
        try:
            tags = json.loads(path.read_text(encoding="utf-8")).get("tags", [])
        except json.JSONDecodeError as exc:
            errors.append(f"{relative}: invalid JSON ({exc.msg})")
            continue
        scopes = [tag for tag in tags if isinstance(tag, str) and tag.startswith("scope:")]
        if len(scopes) != 1:
            errors.append(
                f"{relative}: needs exactly one scope:* tag for Nx module boundaries, "
                f"has {scopes or 'none'}"
            )
    return errors


def main(root: Path = ROOT) -> int:
    if not (root / "frontend").is_dir():
        return emit("skipped", CHECK, ["No frontend/ directory."])
    files = project_files(root)
    errors = problems(root)
    if errors:
        return emit("failed", CHECK, errors)
    return emit("passed", CHECK, [f"All {len(files)} frontend projects carry one scope:* tag."])


if __name__ == "__main__":
    raise SystemExit(main())
