#!/usr/bin/env python3
"""Enforce that services never import each other's implementation.

Reads the `service.*` rules of dependency-rules.yaml and checks every Python file of
every service directory (src, tests, scripts). Each service under `services/` must be
covered by a `service.*` rule, and each rule must forbid every other service package,
so a new service cannot slip past the check.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

from common import ROOT, emit, read_yaml
from imports import (
    ImportRef,
    evaluate_rules,
    file_imports,
    module_name,
    path_glob_matches,
    python_rules,
    relative_posix,
    service_src_roots,
)

CHECK = "service-isolation"
RULES = ROOT / "tooling" / "architecture" / "dependency-rules.yaml"
SKIP_PARTS = {".venv", "__pycache__", "node_modules", ".pytest_cache", ".ruff_cache"}


def service_packages(repo_root: Path = ROOT) -> dict[str, set[str]]:
    """Map each service directory name to the top-level packages in its src tree."""
    packages: dict[str, set[str]] = {}
    for service, src in service_src_roots(repo_root):
        packages[service] = {
            child.name for child in src.iterdir() if (child / "__init__.py").is_file()
        }
    return packages


def collect(
    repo_root: Path = ROOT,
) -> tuple[list[tuple[str, str | None, list[ImportRef]]], list[str]]:
    files: list[tuple[str, str | None, list[ImportRef]]] = []
    errors: list[str] = []
    services = repo_root / "services"
    for service_dir in sorted(path for path in services.iterdir() if path.is_dir()):
        src = service_dir / "src"
        for path in sorted(service_dir.rglob("*.py")):
            if SKIP_PARTS.intersection(path.parts):
                continue
            inside_src = src.is_dir() and path.is_relative_to(src)
            module = module_name(path, src) if inside_src else None
            refs, parse_errors = file_imports(path, module)
            display = relative_posix(path, repo_root)
            if inside_src:
                errors.extend(f"{display}: {error}" for error in parse_errors)
            files.append((display, module, refs))
    return files, errors


def coverage_errors(rules: list[dict[str, Any]], repo_root: Path = ROOT) -> list[str]:
    errors: list[str] = []
    packages = service_packages(repo_root)
    for service, own in packages.items():
        probe = f"services/{service}/src/{min(own, default='x')}/__init__.py"
        covering = [rule for rule in rules if path_glob_matches(probe, str(rule.get("source")))]
        if not covering:
            errors.append(f"service {service} has no service.* rule in dependency-rules.yaml")
            continue
        forbidden = {str(item) for rule in covering for item in rule.get("forbidden_imports", [])}
        others = set().union(*(pkgs for name, pkgs in packages.items() if name != service))
        for package in sorted(others - forbidden):
            errors.append(f"service {service} is not forbidden from importing {package}")
    return errors


def check(rules_path: Path = RULES, repo_root: Path = ROOT) -> list[str]:
    try:
        rules = python_rules(read_yaml(rules_path), service_rules=True)
    except Exception as exc:
        return [f"unable to read dependency rules: {exc}"]
    files, errors = collect(repo_root)
    return sorted(errors) + coverage_errors(rules, repo_root) + evaluate_rules(rules, files)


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
        problems or ["Service implementation imports remain isolated."],
    )


if __name__ == "__main__":
    raise SystemExit(main())
