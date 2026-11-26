#!/usr/bin/env python3
"""Enforce the in-service Python import rules of dependency-rules.yaml.

Every rule with `forbidden_imports` or `forbidden_segments` whose id does not start
with `service.` is checked against the source of all services under `services/*/src`
(service-to-service rules are validate-service-isolation.py). Imports are resolved by
imports.py: relative imports, `from pkg import submodule`, aliases, literal importlib
calls and TYPE_CHECKING blocks count.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from common import ROOT, emit, read_yaml
from imports import (
    ImportRef,
    evaluate_rules,
    file_imports,
    iter_service_sources,
    python_rules,
    relative_posix,
)

CHECK = "python-import-boundaries"
RULES = ROOT / "tooling" / "architecture" / "dependency-rules.yaml"


def collect(
    repo_root: Path = ROOT,
) -> tuple[list[tuple[str, str | None, list[ImportRef]]], list[str]]:
    files: list[tuple[str, str | None, list[ImportRef]]] = []
    errors: list[str] = []
    for source in iter_service_sources(repo_root):
        path = relative_posix(source.path, repo_root)
        refs, parse_errors = file_imports(source.path, source.module)
        errors.extend(f"{path}: {error}" for error in parse_errors)
        files.append((path, source.module, refs))
    return files, errors


def check(rules_path: Path = RULES, repo_root: Path = ROOT) -> list[str]:
    try:
        rules = python_rules(read_yaml(rules_path), service_rules=False)
    except Exception as exc:
        return [f"unable to read dependency rules: {exc}"]
    if not rules:
        return ["dependency rules define no in-service Python import rule"]
    files, errors = collect(repo_root)
    return sorted(errors) + evaluate_rules(rules, files)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rules", type=Path, default=RULES)
    args = parser.parse_args()
    if not (ROOT / "services").is_dir():
        return emit("skipped", CHECK, ["No services tree exists yet."])
    problems = check(args.rules)
    return emit(
        "failed" if problems else "passed",
        CHECK,
        problems or ["Python import boundaries hold."],
    )


if __name__ == "__main__":
    raise SystemExit(main())
