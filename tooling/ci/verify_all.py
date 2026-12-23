"""Full verify, one group per CI job. Locally, run `check_changed.py` instead.

    uv run python tooling/ci/verify_all.py [--group <name>]... [--fail-on-skip]
                                           [--junit-dir <dir>] [--base <ref>] [--dry-run]

Groups (default: architecture, python, frontend, deploy, node):
  architecture  tooling/architecture/check.py (--base is passed through)
  python        pytest once per test tree, each in its own process (ci_inventory.PYTEST_TREES)
  frontend      in frontend/ with NX_DAEMON=false: nx run-many lint, test, check-generated,
                validate-contract, build (--parallel=2). Needs `pnpm install` done first.
  deploy        docker compose config -q per stack (no containers; env from .env.example plus
                placeholders), pytest deploy/tests and deploy/compose, deploy/compose/e2e/test_*.sh
  node          node --test on the hook and scripts/*.test.mjs tests
  lint          ruff check over services, contracts, deploy, tooling, evaluations (has a
                baseline of findings: run it as a non-blocking job until clean)
  typecheck     pyright (strict) over the pyright include (baseline unknown, CI-5: non-blocking)

--fail-on-skip  fail when pytest skips a test that tooling/ci/allowed-skips.yaml does not allow
--junit-dir     write one JUnit report per pytest tree there (pytest-<tree>.xml)
Exit 0 when every step passed, 1 otherwise, 2 on usage errors.
"""

from __future__ import annotations

import argparse
import sys
import tempfile
from pathlib import Path

import ci_inventory as inv


def plan(
    groups: list[str], junit_dir: Path | None, base: str | None, env_file: str
) -> list[inv.Step]:
    steps: list[inv.Step] = []
    for group in groups:
        if group == "architecture":
            steps.append(inv.architecture_step(base))
        elif group == "python":
            steps += [
                inv.pytest_step(t, junit_dir=junit_dir)
                for t in inv.PYTEST_TREES
                if t.group == "python"
            ]
        elif group == "frontend":
            steps += [inv.nx_step(target) for target in inv.FRONTEND_TARGETS]
        elif group == "deploy":
            steps += inv.compose_steps(env_file)
            steps += [
                inv.pytest_step(t, junit_dir=junit_dir)
                for t in inv.PYTEST_TREES
                if t.group == "deploy"
            ]
            steps += inv.shell_test_steps()
        elif group == "node":
            steps.append(inv.node_step(inv.node_tests()))
        elif group == "lint":
            steps += inv.ruff_steps(inv.LINT_PATHS, fmt=False)
        elif group == "typecheck":
            steps.append(inv.Step("pyright", inv.python_module("pyright")))
    return steps


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--group", action="append", choices=inv.GROUPS, help="repeatable")
    parser.add_argument("--fail-on-skip", action="store_true")
    parser.add_argument("--junit-dir", type=Path)
    parser.add_argument("--base", help="base ref for the architecture checks")
    parser.add_argument(
        "--dry-run", action="store_true", help="print the steps without running them"
    )
    args = parser.parse_args(argv)
    groups = args.group or list(inv.DEFAULT_GROUPS)

    with tempfile.TemporaryDirectory(prefix="aura-verify-") as tmp:
        junit_dir = args.junit_dir
        if junit_dir is None and args.fail_on_skip:
            junit_dir = Path(tmp, "junit")
        if junit_dir is not None:
            junit_dir = junit_dir.resolve()
        env_file = Path(tmp, "compose.env")
        if "deploy" in groups:
            env_file.write_text(inv.compose_placeholder_env(), encoding="utf-8")
        steps = plan(groups, junit_dir, args.base, env_file.as_posix())
        print(f"verify_all: groups {', '.join(groups)}")
        return inv.run_steps(steps, dry_run=args.dry_run, fail_on_skip=args.fail_on_skip)


if __name__ == "__main__":
    sys.exit(main())
