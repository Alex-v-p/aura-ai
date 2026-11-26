"""Blast-radius checks: only the cheap checks for what changed. The full verify runs in CI.

    uv run python tooling/ci/check_changed.py [--base <ref>] [--dry-run]
    node scripts/check-changed.mjs [same args]       (thin wrapper around this file)

Changed files are committed, uncommitted and untracked changes vs the merge-base of HEAD and the
base: --base, else $CHECK_BASE, else origin/dev, falling back to origin/main and then to the
working tree vs HEAD.

What runs, by changed path (a subset of the verify_all.py groups):
  *.py                         ruff check and ruff format --check on those files
  a test file                  pytest on it, in its own tree's process (one run per tree)
  services/*/src/**.py         pytest on the tests in that service's tree that import the module
  tooling/architecture/**, contracts/**, evaluations/**, services/*/src/**, docs/adr/**,
  frontend/libs/platform/*-api-client/**
                               architecture checks (tooling/architecture/check.py --base <ref>)
  tooling/architecture/**      pytest tooling/architecture/tests
  tooling/ci/**                pytest tooling/ci/tests
  contracts/**                 pytest contracts/tests, nx check-generated
  deploy/**, compose.yaml      the deploy group: compose config, deploy pytest, shell tests
  frontend/**                  vitest on changed specs and specs beside changed files, nx lint
                               on the owning projects (in frontend/, NX_DAEMON=false)
  .claude/hooks/**, scripts/** node --test on the hook and script tests
Never runs evaluations/ suites or whole service trees; conftest/fixture changes print a note.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

import ci_inventory as inv

ROOT = inv.ROOT
MAX_IMPORTERS = 30
ARCHITECTURE_PREFIXES = (
    "tooling/architecture/",
    "tooling/ci/",
    ".github/",
    ".claude/",
    "contracts/",
    "evaluations/",
    "docs/adr/",
    "frontend/libs/platform/aura-api-client/",
    "frontend/libs/platform/observatory-api-client/",
)
_SERVICE_SRC = re.compile(r"^services/[^/]+/src/")
_TEST_FILE = re.compile(r"(^|/)test_[^/]+\.py$|_test\.py$")
_SPEC = re.compile(r"\.spec\.[cm]?[jt]sx?$")
_E2E = re.compile(r"(^|/)apps/[^/]+-e2e/")
_SCRIPT = re.compile(r"\.[cm]?[jt]sx?$")
_LINTABLE = re.compile(r"\.([cm]?[jt]sx?|html)$")


def git(*args: str) -> list[str] | None:
    try:
        out = subprocess.run(
            ["git", *args], cwd=ROOT, capture_output=True, text=True, check=True
        ).stdout
    except OSError, subprocess.CalledProcessError:
        return None
    return [line.strip() for line in out.splitlines() if line.strip()]


def resolve_base(requested: str | None) -> tuple[str | None, str]:
    """(merge-base sha or None, the ref it came from). None means: vs HEAD only."""
    candidates = (
        [requested] if requested else [os.environ.get("CHECK_BASE") or "origin/dev", "origin/main"]
    )
    for ref in candidates:
        if ref and (found := git("merge-base", "HEAD", ref)):
            return found[0], ref
    return None, candidates[0] or "HEAD"


def changed_files(merge_base: str | None) -> tuple[list[str], list[str]]:
    """(existing changed files, every changed path incl. deletions), repo-relative posix."""
    against = merge_base or "HEAD"
    touched = set(git("diff", "--name-only", against) or [])
    touched |= set(git("ls-files", "--others", "--exclude-standard") or [])
    paths = sorted(p.replace("\\", "/") for p in touched)
    return [p for p in paths if (ROOT / p).is_file()], paths


@dataclass
class Plan:
    steps: list[inv.Step] = field(default_factory=list[inv.Step])
    notes: list[str] = field(default_factory=list[str])


def module_of(path: str) -> str | None:
    """services/x/src/a/b.py -> a.b"""
    m = re.search(r"(?:^|/)src/(.+)\.py$", path)
    if not m:
        return None
    return re.sub(r"/__init__$", "", m.group(1)).replace("/", ".")


def imports_module(source: str, mod: str) -> bool:
    esc = re.escape(mod)
    patterns = [rf"^\s*from\s+{esc}(\.[\w.]+)?\s+import\b", rf"^\s*import\s+{esc}(\.|\s|$|,)"]
    if "." in mod:
        parent, leaf = mod.rsplit(".", 1)
        patterns.append(rf"^\s*from\s+{re.escape(parent)}\s+import\s+[^\n]*\b{re.escape(leaf)}\b")
    return any(re.search(p, source, re.M) for p in patterns)


def tree_test_files(tree: inv.TestTree) -> list[str]:
    base = ROOT / tree.path
    return sorted(
        inv.rel(p)
        for p in base.rglob("*.py")
        if _TEST_FILE.search(p.name) and "__pycache__" not in p.parts
    )


def service_tree(path: str) -> inv.TestTree | None:
    m = re.match(r"^(services/[^/]+)/", path)
    return inv.tree_of(f"{m.group(1)}/tests") if m else None


def frontend_project(rel_path: str, cache: dict[str, str | None]) -> str | None:
    """The Nx project owning a frontend-relative path: `name` of the nearest project.json."""
    d = Path(rel_path).parent
    while str(d) not in ("", "."):
        key = d.as_posix()
        if key not in cache:
            name = None
            pj = inv.FRONTEND / d / "project.json"
            if pj.exists():
                try:
                    name = json.loads(pj.read_text(encoding="utf-8")).get("name")
                except ValueError:
                    name = None
            cache[key] = name
        if cache[key]:
            return cache[key]
        d = d.parent
    return None


def build_plan(
    existing: list[str], touched: Iterable[str], base_ref: str | None, env_file: str
) -> Plan:
    plan = Plan()
    touched = list(touched)
    any_under = lambda *prefixes: any(p.startswith(prefixes) for p in touched)  # noqa: E731

    # Python lint
    py = [f for f in existing if f.endswith(".py")]
    plan.steps += inv.ruff_steps(py)

    # Architecture (also runs the protected-paths check for CLAUDE.md files)
    claude_md = any(p == "CLAUDE.md" or p.endswith("/CLAUDE.md") for p in touched)
    if (
        any_under(*ARCHITECTURE_PREFIXES)
        or claude_md
        or any(_SERVICE_SRC.match(p) for p in touched)
    ):
        plan.steps.append(inv.architecture_step(base_ref))

    # Workflows: actionlint when installed, else a YAML parse of every workflow file.
    workflows = [f for f in existing if f.startswith(".github/") and f.endswith((".yml", ".yaml"))]
    if workflows:
        actionlint = shutil.which("actionlint")
        if actionlint:
            plan.steps.append(inv.Step("actionlint", [actionlint, *workflows]))
        else:
            plan.notes.append("actionlint is not installed: workflow files get a YAML parse only.")
            plan.steps.append(
                inv.Step(
                    "workflow YAML parse",
                    [
                        sys.executable,
                        "-c",
                        "import sys, yaml\n"
                        "for f in sys.argv[1:]:\n"
                        "    yaml.safe_load(open(f, encoding='utf-8'))",
                        *workflows,
                    ],
                )
            )

    # pytest, one process per tree
    targets: dict[str, set[str]] = {}
    whole: set[str] = set()
    deploy = any_under("deploy/") or "compose.yaml" in touched
    for f in py:
        if f.startswith("evaluations/"):
            continue
        tree = inv.tree_of(f)
        if tree:
            if tree.group == "deploy" and deploy:
                continue  # the deploy group below runs the whole tree
            if _TEST_FILE.search(f):
                targets.setdefault(tree.name, set()).add(f)
            elif not tree.path.startswith("tooling/"):
                plan.notes.append(f"{f} is test support: its tree is not run here; CI runs it.")
            continue
        mod = module_of(f)
        stree = service_tree(f)
        if not mod or not stree:
            continue
        importers = [
            t
            for t in tree_test_files(stree)
            if imports_module((ROOT / t).read_text(encoding="utf-8", errors="replace"), mod)
        ]
        if len(importers) > MAX_IMPORTERS:
            plan.notes.append(
                f"{mod} is imported by {len(importers)} tests in {stree.path}; "
                f"running {MAX_IMPORTERS}."
            )
        for t in importers[:MAX_IMPORTERS]:
            targets.setdefault(stree.name, set()).add(t)
    if any_under("tooling/architecture/"):
        whole.add("tooling-architecture")
    if any_under("tooling/ci/"):
        whole.add("tooling-ci")
    if any_under("contracts/"):
        whole.add("contracts")
    for tree in inv.PYTEST_TREES:
        if tree.name in whole:
            plan.steps.append(inv.pytest_step(tree))
        elif tree.name in targets:
            for part in inv.chunks(sorted(targets[tree.name])):
                plan.steps.append(inv.pytest_step(tree, part))

    # Deploy group
    if deploy:
        plan.steps += inv.compose_steps(env_file)
        plan.steps += [inv.pytest_step(t) for t in inv.PYTEST_TREES if t.group == "deploy"]
        plan.steps += inv.shell_test_steps()

    # Frontend
    fe = [f.removeprefix("frontend/") for f in existing if f.startswith("frontend/")]
    if fe:
        specs = {f for f in fe if _SPEC.search(f) and not _E2E.search(f)}
        for f in fe:
            if _SPEC.search(f) or not _SCRIPT.search(f):
                continue
            stem = _SCRIPT.sub("", f)
            specs |= {
                f"{stem}.spec.{e}"
                for e in ("ts", "tsx", "mts")
                if (inv.FRONTEND / f"{stem}.spec.{e}").exists()
            }
        for part in inv.chunks(sorted(specs)):
            plan.steps.append(
                inv.Step(
                    "vitest (changed specs)",
                    [
                        inv.tool("pnpm"),
                        "exec",
                        "vitest",
                        "run",
                        "--config",
                        "vitest.workspace.ts",
                        "--maxWorkers=2",
                        *part,
                    ],
                    cwd=inv.FRONTEND,
                    env=inv.FRONTEND_ENV,
                )
            )
        if not specs:
            plan.notes.append("vitest: no specs changed or beside the changed frontend files.")
        cache: dict[str, str | None] = {}
        lintable = [f for f in fe if _LINTABLE.search(f)]
        projects = sorted({p for f in lintable if (p := frontend_project(f, cache))})
        orphans = [f for f in lintable if not frontend_project(f, cache)]
        if orphans:
            plan.notes.append(f"no Nx project owns: {', '.join(orphans)} (not linted here).")
        if projects:
            plan.steps.append(inv.nx_step("lint", projects))
        if not (inv.FRONTEND / "node_modules").exists():
            plan.notes.append(
                "frontend/node_modules is missing: run `pnpm install` in frontend/ first."
            )
    if any_under(
        "contracts/",
        "frontend/libs/platform/aura-api-client/",
        "frontend/libs/platform/observatory-api-client/",
    ):
        plan.steps.append(inv.nx_step("check-generated"))

    # Node
    node: list[str] = []
    if any_under(".claude/hooks/"):
        node += [t for t in inv.HOOK_TESTS if (ROOT / t).exists()]
    if any_under("scripts/"):
        node += inv.script_tests()
    if node:
        plan.steps.append(inv.node_step(node))

    if any(p in ("pyproject.toml", "uv.lock") for p in touched):
        plan.notes.append(
            "pyproject.toml/uv.lock changed: every Python tree is affected; CI runs them all."
        )
    return plan


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--base", help="compare against this ref (default $CHECK_BASE or origin/dev)"
    )
    parser.add_argument("--dry-run", action="store_true", help="print the plan without running it")
    args = parser.parse_args(argv)
    if args.base == "":
        parser.error("--base needs a value")
    if git("rev-parse", "--show-toplevel") is None:
        print("check_changed: not inside a git repository.", file=sys.stderr)
        return 2

    merge_base, ref = resolve_base(args.base)
    if merge_base is None:
        print(f"check_changed: {ref} not found; checking the working tree vs HEAD only.")
    existing, touched = changed_files(merge_base)
    if not touched:
        print(f"No changed files vs {ref}. Nothing to check.")
        return 0
    print(f"Changed files vs {ref} ({len(touched)}):")
    for p in touched:
        print(f"  {p}{'' if p in existing else '  (deleted)'}")

    with tempfile.TemporaryDirectory(prefix="aura-check-") as tmp:
        env_file = Path(tmp, "compose.env")
        plan = build_plan(existing, touched, ref if merge_base else None, env_file.as_posix())
        if any(s.label.startswith("compose config") for s in plan.steps):
            env_file.write_text(inv.compose_placeholder_env(), encoding="utf-8")
        for note in plan.notes:
            print(f"note: {note}")
        print()
        return inv.run_steps(plan.steps, dry_run=args.dry_run)


if __name__ == "__main__":
    sys.exit(main())
