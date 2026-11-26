#!/usr/bin/env python3
"""Run every architecture validator and print one combined result.

Validators are discovered as ``tooling/architecture/validate-*.py``; a check's
name is the file name without ``validate-`` and ``.py``. Base-ref checks get
``--base``. Exit 0 when every check passed or skipped, 1 otherwise, 2 on a
usage error.

    uv run python tooling/architecture/check.py [--base REF] [--json]
        [--only a,b] [--list]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
# Checks that diff against a base ref and therefore accept --base.
BASE_REF_CHECKS = frozenset({"generated-sync", "protected-paths"})
STATUSES = ("passed", "failed", "skipped")


def discover(directory: Path = HERE) -> dict[str, Path]:
    return {
        path.stem.removeprefix("validate-"): path
        for path in sorted(directory.glob("validate-*.py"))
    }


def run_check(
    name: str, script: Path, base: str | None, strict_base: bool = False
) -> dict[str, Any]:
    command = [sys.executable, str(script)]
    if base and name in BASE_REF_CHECKS:
        command += ["--base", base]
    if strict_base and name in BASE_REF_CHECKS:
        command.append("--strict-base")
    result = subprocess.run(
        command, cwd=ROOT, check=False, text=True, capture_output=True, encoding="utf-8"
    )
    try:
        payload = json.loads(result.stdout)
        status = payload["status"]
        messages = [str(message) for message in payload.get("messages", [])]
    except json.JSONDecodeError, KeyError, TypeError:
        output = (result.stderr or result.stdout).strip().splitlines()
        return {
            "check": name,
            "status": "failed",
            "messages": [f"{script.name} did not print a JSON result (exit {result.returncode})"]
            + output[-10:],
        }
    if status not in STATUSES:
        status, messages = "failed", [f"unknown status {status!r}", *messages]
    if status != "failed" and result.returncode:
        status = "failed"
        messages.append(f"{script.name} exited {result.returncode}")
    return {"check": name, "status": status, "messages": messages}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run every architecture validator.")
    parser.add_argument(
        "--base",
        help="base ref or SHA for base-ref checks (default: CHECK_BASE, origin/dev, else HEAD~1)",
    )
    parser.add_argument(
        "--strict-base",
        action="store_true",
        help="fail base-ref checks when the base does not resolve (CI); default: HEAD~1",
    )
    parser.add_argument("--json", action="store_true", help="print one JSON object")
    parser.add_argument("--only", help="comma-separated check names to run")
    parser.add_argument("--list", action="store_true", help="list check names and exit")
    args = parser.parse_args(argv)
    checks = discover()
    if args.list:
        for name in checks:
            print(f"{name}{'  (uses --base)' if name in BASE_REF_CHECKS else ''}")
        return 0
    if args.only:
        wanted = [name.strip() for name in args.only.split(",") if name.strip()]
        unknown = [name for name in wanted if name not in checks]
        if unknown or not wanted:
            parser.print_usage(sys.stderr)
            print(
                f"check.py: unknown check(s) {unknown or wanted}; known: {', '.join(checks)}",
                file=sys.stderr,
            )
            return 2
        checks = {name: checks[name] for name in wanted}
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(
            pool.map(
                lambda item: run_check(item[0], item[1], args.base, args.strict_base),
                checks.items(),
            )
        )
    failed = any(result["status"] == "failed" for result in results)
    overall = "failed" if failed else "passed"
    if args.json:
        print(json.dumps({"status": overall, "checks": results}, indent=2))
    else:
        for result in results:
            print(f"{result['status'].upper():8} {result['check']}")
            if result["status"] != "passed":
                for message in result["messages"]:
                    print(f"         {message}")
        print(f"architecture checks {overall}")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
