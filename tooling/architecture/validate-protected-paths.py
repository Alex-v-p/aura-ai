#!/usr/bin/env python3
"""Fail when protected paths changed since the base ref without an acknowledgement.

Protected patterns live in ``protected-paths.yaml``. A change passes when:

* a commit in ``<merge-base>..HEAD`` carries the trailer
  ``Protected-Change-Ack: <reason>``, or
* the environment sets ``AURA_PROTECTED_CHANGE_ACK=<reason>`` (CI sets it from
  the ``protected-change-approved`` PR label), or
* every changed protected path is a contract file *added* under a version
  directory (``.../vN/``) that does not exist at the merge base. A new contract
  version is the prescribed non-breaking route, so it needs no acknowledgement.
  Editing or deleting an existing version, an OpenAPI file, ``contracts/tests``
  or any evaluation baseline/threshold always needs one.
"""

from __future__ import annotations

import argparse
import os
import re
from pathlib import Path

from common import ROOT, changed_paths_or_skip, emit, git, merge_base, path_matches, read_yaml

CHECK = "protected-paths"
MANIFEST = Path(__file__).resolve().parent / "protected-paths.yaml"
TRAILER = "Protected-Change-Ack"
ENV_ACK = "AURA_PROTECTED_CHANGE_ACK"
VERSION_SEGMENT = re.compile(r"v\d+")


def protected_patterns(manifest: Path = MANIFEST) -> list[str]:
    patterns = read_yaml(manifest).get("protected", [])
    if not patterns or not all(isinstance(item, str) and item for item in patterns):
        raise RuntimeError(f"{manifest.name} must list protected glob patterns")
    return patterns


def trailer_acks(base: str, root: Path = ROOT) -> list[str]:
    fork = merge_base(base, root)
    output = git(
        ["log", f"--format=%(trailers:key={TRAILER},valueonly,separator=%x1f)", f"{fork}..HEAD"],
        root,
    )
    reasons = [part.strip() for line in output.splitlines() for part in line.split("\x1f")]
    return [reason for reason in reasons if reason]


def _new_version_dir(path: str, existing_at_base: set[str]) -> str | None:
    """Return the version directory if ``path`` sits in one absent at the base."""

    if not path.startswith("contracts/"):
        return None
    parts = path.split("/")
    for index, part in enumerate(parts[:-1]):
        if VERSION_SEGMENT.fullmatch(part):
            directory = "/".join(parts[: index + 1])
            if not any(item.startswith(directory + "/") for item in existing_at_base):
                return directory
            return None
    return None


def unacknowledged(paths: list[str], base: str, root: Path = ROOT) -> tuple[list[str], list[str]]:
    """Split protected ``paths`` into (needs ack, new contract version files)."""

    fork = merge_base(base, root)
    at_base = set(git(["ls-tree", "-r", "--name-only", fork, "--", "contracts"], root).splitlines())
    needs_ack: list[str] = []
    new_versions: list[str] = []
    for path in paths:
        if path not in at_base and _new_version_dir(path, at_base):
            new_versions.append(path)
        else:
            needs_ack.append(path)
    return needs_ack, new_versions


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--base", help="base ref or SHA (default: origin/dev, else HEAD~1; see common.py)"
    )
    args = parser.parse_args(argv)
    paths, base, note, done = changed_paths_or_skip(CHECK, args.base, root)
    if done is not None:
        return done
    try:
        patterns = protected_patterns()
    except RuntimeError as exc:
        return emit("failed", CHECK, [str(exc)])
    touched = [path for path in paths if any(path_matches(path, rule) for rule in patterns)]
    if not touched:
        return emit("passed", CHECK, [f"No protected paths changed ({note})."])
    needs_ack, new_versions = unacknowledged(touched, base, root)
    if not needs_ack:
        return emit(
            "passed",
            CHECK,
            [f"Only new contract version directories were added ({note})."],
            paths=touched,
        )
    env_reason = os.environ.get(ENV_ACK, "").strip()
    reasons = trailer_acks(base, root)
    if env_reason or reasons:
        source = f"{ENV_ACK}={env_reason!r}" if env_reason else f"{TRAILER}: {reasons[0]!r}"
        return emit(
            "passed",
            CHECK,
            [f"Protected changes acknowledged by {source} ({note})."],
            paths=touched,
        )
    return emit(
        "failed",
        CHECK,
        [f"{path}: protected path changed without acknowledgement ({note})." for path in needs_ack]
        + [
            f"Add a commit trailer '{TRAILER}: <reason>' or set {ENV_ACK}=<reason> "
            "(CI: PR label protected-change-approved) after a human approved the change."
        ],
        paths=touched,
        new_version_paths=new_versions,
    )


if __name__ == "__main__":
    raise SystemExit(main())
