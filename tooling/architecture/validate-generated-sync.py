#!/usr/bin/env python3
"""Fail when an OpenAPI contract changed since the base ref but its generated client did not.

This is the fast co-change hint. The real regeneration diff is the Nx
``check-generated`` target of each client (run in ``frontend/``:
``pnpm nx run-many -t check-generated``), which CI runs. The generated file
embeds the contract's SHA-256, so any contract byte change must change it.
A generated client changing on its own (a generator upgrade) is allowed.
"""

from __future__ import annotations

import argparse
from pathlib import Path

from common import ROOT, changed_paths_or_skip, emit

CHECK = "generated-sync"
GENERATED_CLIENTS = {
    "contracts/openapi/aura-v1.yaml": (
        "frontend/libs/platform/aura-api-client/src/lib/generated/aura-api.ts"
    ),
    "contracts/openapi/observatory-v1.yaml": (
        "frontend/libs/platform/observatory-api-client/src/lib/generated/observatory-api.ts"
    ),
}


def errors_for(paths: list[str]) -> list[str]:
    changed = set(paths)
    errors = []
    for contract, client in GENERATED_CLIENTS.items():
        if contract in changed and client not in changed:
            library = client.split("/src/", 1)[0].removeprefix("frontend/")
            errors.append(
                f"{contract} changed but {client} did not; regenerate it "
                f"(in frontend/: node {library}/tools/generate-client.mjs)."
            )
    return errors


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--base", help="base ref or SHA (default: CHECK_BASE, origin/dev, else HEAD~1)"
    )
    parser.add_argument(
        "--strict-base", action="store_true", help="fail when the base does not resolve"
    )
    args = parser.parse_args(argv)
    paths, _base, note, done = changed_paths_or_skip(
        CHECK, args.base, root, strict=args.strict_base
    )
    if done is not None:
        return done
    errors = errors_for(paths)
    return emit(
        "failed" if errors else "passed",
        CHECK,
        errors or [f"Changed OpenAPI contracts have regenerated clients ({note})."],
    )


if __name__ == "__main__":
    raise SystemExit(main())
