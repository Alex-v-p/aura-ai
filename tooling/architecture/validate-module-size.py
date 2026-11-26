#!/usr/bin/env python3
"""Size ratchet for Python service modules and thin-entrypoint line budgets.

Budgets live in size-ratchet.yaml:

- every Python file under `services/*/src` stays at or below `module_max_lines`;
- every file under an `entrypoints/` package stays at or below `entrypoint_max_lines`;
- every function in an entrypoint file stays at or below `entrypoint_function_max_lines`
  (long functions in entrypoints are where business logic hides).

Files and functions that were already over budget are listed under `ceilings` with
their size on the day they were recorded. A listed item may shrink but never grow.
Ceilings only go down:

- `--tighten` lowers each ceiling to the current size and deletes entries that are
  back under budget or no longer exist. Commit the result.
- To lower one ceiling by hand, edit its number down to the current size or below.
- Never raise a ceiling or add a new entry to make a check pass: split the code.

A ceiling for a file or function that no longer exists, or is back under budget, fails
the check until `--tighten` removes it, so the list cannot go stale.
"""

from __future__ import annotations

import argparse
import ast
from pathlib import Path
from typing import Any

import yaml
from common import ROOT, emit, read_yaml
from imports import count_code_lines, relative_posix, service_src_roots

CHECK = "module-size"
RATCHET = ROOT / "tooling" / "architecture" / "size-ratchet.yaml"
BUDGET_KEYS = ("module_max_lines", "entrypoint_max_lines", "entrypoint_function_max_lines")


def is_entrypoint(path: str) -> bool:
    return "/entrypoints/" in f"/{path}"


def function_sizes(text: str) -> dict[str, int]:
    """Map qualified function names (``outer.inner``) to their line counts."""
    sizes: dict[str, int] = {}

    def visit(node: ast.AST, prefix: str) -> None:
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                name = f"{prefix}{child.name}"
                if not isinstance(child, ast.ClassDef):
                    start = min([child.lineno, *(item.lineno for item in child.decorator_list)])
                    length = (child.end_lineno or child.lineno) - start + 1
                    sizes[name] = max(sizes.get(name, 0), length)
                visit(child, f"{name}.")
            else:
                visit(child, prefix)

    try:
        visit(ast.parse(text), "")
    except SyntaxError:
        return {}
    return sizes


def measure(repo_root: Path = ROOT) -> tuple[dict[str, int], dict[str, int]]:
    """Return (file -> lines, 'file::function' -> lines for entrypoint functions)."""
    files: dict[str, int] = {}
    functions: dict[str, int] = {}
    for _service, src in service_src_roots(repo_root):
        for path in sorted(src.rglob("*.py")):
            if "__pycache__" in path.parts:
                continue
            text = path.read_text(encoding="utf-8")
            display = relative_posix(path, repo_root)
            files[display] = count_code_lines(text)
            if is_entrypoint(display):
                for name, size in function_sizes(text).items():
                    functions[f"{display}::{name}"] = size
    return files, functions


def _budgets(document: Any) -> tuple[dict[str, int], dict[str, int], dict[str, int], list[str]]:
    errors: list[str] = []
    if not isinstance(document, dict):
        return {}, {}, {}, ["size ratchet must be a mapping"]
    budgets: dict[str, int] = {}
    for key in BUDGET_KEYS:
        value = document.get(key)
        if not isinstance(value, int) or value < 1:
            errors.append(f"{key} must be a positive integer")
        else:
            budgets[key] = value
    ceilings = document.get("ceilings") or {}
    if not isinstance(ceilings, dict):
        return budgets, {}, {}, [*errors, "ceilings must be a mapping"]
    tables: list[dict[str, int]] = []
    for key in ("files", "functions"):
        table = ceilings.get(key) or {}
        if not isinstance(table, dict) or any(
            not isinstance(name, str) or not isinstance(limit, int) or limit < 1
            for name, limit in table.items()
        ):
            errors.append(f"ceilings.{key} must map names to positive integers")
            table = {}
        tables.append(table)
    return budgets, tables[0], tables[1], errors


def file_budget(path: str, budgets: dict[str, int]) -> int:
    module = budgets["module_max_lines"]
    return min(module, budgets["entrypoint_max_lines"]) if is_entrypoint(path) else module


def evaluate(
    document: Any, files: dict[str, int], functions: dict[str, int]
) -> tuple[list[str], list[str]]:
    """Return (errors, notes). Notes name ceilings that can be lowered."""
    budgets, file_ceilings, function_ceilings, errors = _budgets(document)
    if errors:
        return errors, []
    notes: list[str] = []
    function_budget = budgets["entrypoint_function_max_lines"]
    for label, sizes, ceilings, budget_of in (
        ("file", files, file_ceilings, lambda name: file_budget(name, budgets)),
        ("function", functions, function_ceilings, lambda _name: function_budget),
    ):
        for name, size in sorted(sizes.items()):
            budget = budget_of(name)
            ceiling = ceilings.get(name)
            if ceiling is None:
                if size > budget:
                    errors.append(
                        f"{label} {name} has {size} lines, over the budget of {budget}; split it"
                    )
            elif size > ceiling:
                errors.append(
                    f"{label} {name} grew to {size} lines, over its ratchet ceiling of "
                    f"{ceiling}; shrink it (ceilings never go up)"
                )
            elif size <= budget:
                errors.append(
                    f"{label} {name} is back under budget ({size} <= {budget}); "
                    "remove its ceiling (validate-module-size.py --tighten)"
                )
            elif size < ceiling:
                notes.append(f"{label} {name} ceiling can be lowered from {ceiling} to {size}")
        for name in sorted(set(ceilings) - set(sizes)):
            errors.append(
                f"{label} ceiling {name} matches nothing any more; remove it "
                "(validate-module-size.py --tighten)"
            )
    return errors, notes


def tighten(document: dict[str, Any], files: dict[str, int], functions: dict[str, int]) -> None:
    """Lower ceilings to current sizes; never raises one or adds an entry."""
    budgets, file_ceilings, function_ceilings, errors = _budgets(document)
    if errors:
        raise ValueError("; ".join(errors))
    function_budget = budgets["entrypoint_function_max_lines"]
    new_files = {
        name: min(limit, files[name])
        for name, limit in file_ceilings.items()
        if name in files and files[name] > file_budget(name, budgets)
    }
    new_functions = {
        name: min(limit, functions[name])
        for name, limit in function_ceilings.items()
        if name in functions and functions[name] > function_budget
    }
    document["ceilings"] = {"files": new_files, "functions": new_functions}


HEADER = """\
# Size ratchet for services/*/src (checked by validate-module-size.py).
# Ceilings record files and entrypoint functions that were already over budget.
# They may only go down: run `uv run python tooling/architecture/validate-module-size.py
# --tighten` after shrinking code, or lower a number by hand. Never raise one or add
# an entry to make the check pass; split the module instead (ARCH-3, ARCH-4, BACK-3).
"""


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ratchet", type=Path, default=RATCHET)
    parser.add_argument(
        "--tighten", action="store_true", help="lower ceilings to the current sizes"
    )
    args = parser.parse_args()
    if not (ROOT / "services").is_dir():
        return emit("skipped", CHECK, ["No services tree exists yet."])
    try:
        document = read_yaml(args.ratchet)
    except Exception as exc:
        return emit("failed", CHECK, [f"unable to read size ratchet: {exc}"])
    files, functions = measure(ROOT)
    if args.tighten:
        try:
            tighten(document, files, functions)
        except ValueError as exc:
            return emit("failed", CHECK, [str(exc)])
        text = yaml.safe_dump(document, sort_keys=False, width=120)
        args.ratchet.write_text(HEADER + text, encoding="utf-8", newline="\n")
    errors, notes = evaluate(document, files, functions)
    if errors:
        return emit("failed", CHECK, errors + notes)
    return emit("passed", CHECK, ["Module sizes are within their budgets and ceilings.", *notes])


if __name__ == "__main__":
    raise SystemExit(main())
