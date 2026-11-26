#!/usr/bin/env python3
"""Fail when protected paths changed since the base ref without an acknowledgement.

What is protected: the union of ``BUILTIN_PROTECTED`` (below), the patterns in
``protected-paths.yaml`` at the merge base, and the patterns in it at HEAD. A
branch therefore cannot drop a pattern and change the file it guarded in the
same change: the base's patterns still apply.

What needs no acknowledgement:

* a contract file *added* under a new version directory of a real contract
  family (``contracts/<family>/.../vN/`` with ``<family>`` in
  ``CONTRACT_FAMILIES``) that does not exist at the merge base. A new version
  is the prescribed non-breaking route. ``contracts/openapi``,
  ``contracts/tests``, editing or deleting an existing version always need one;
* a change to a ratchet file that only tightens it (``TIGHTEN_ONLY``): lower
  size ceilings or removed entries in ``size-ratchet.yaml``, removed exceptions
  or added rules in ``dependency-rules.yaml``, removed entries in
  ``tooling/ci/allowed-skips.yaml``. Loosening any of them needs one.

How a change is acknowledged:

* In CI (``CI=true``) only ``AURA_PROTECTED_CHANGE_ACK``, which the workflow sets
  from the ``protected-change-approved`` PR label. The label is backed by the
  code-owner review that ``.github/CODEOWNERS`` requires on these paths.
  Commit trailers are ignored in CI: anyone, including a fork, can write one.
* Locally, also a commit trailer in ``<merge-base>..HEAD`` naming the paths it
  covers: ``Protected-Change-Ack: <glob>[, <glob>...] -- <reason>``. A trailer
  covers only the paths its globs match.
"""

from __future__ import annotations

import argparse
import os
import re
from pathlib import Path
from typing import Any

import yaml
from common import (
    ROOT,
    changed_paths_or_skip,
    emit,
    git,
    merge_base,
    path_matches,
    show_at,
)

CHECK = "protected-paths"
MANIFEST_PATH = "tooling/architecture/protected-paths.yaml"
MANIFEST = ROOT / MANIFEST_PATH
TRAILER = "Protected-Change-Ack"
ENV_ACK = "AURA_PROTECTED_CHANGE_ACK"
VERSION_SEGMENT = re.compile(r"v\d+")
CONTRACT_FAMILIES = ("evaluation", "events", "providers", "telemetry")
# The floor: protected even if protected-paths.yaml is emptied at the base and at HEAD.
BUILTIN_PROTECTED = (
    "contracts/**",
    "evaluations/golden-results/**",
    "evaluations/**/baselines/**",
    "evaluations/**/*baseline*.yaml",
    "evaluations/**/*threshold*.yaml",
    "tooling/architecture/**",
    "tooling/ci/**",
    ".github/**",
    ".claude/**",
    "CLAUDE.md",
    "**/CLAUDE.md",
    "docs/adr/**",
)


def _patterns_from(text: str | None, source: str) -> list[str]:
    if text is None:
        return []
    document = yaml.safe_load(text) or {}
    patterns = document.get("protected", []) if isinstance(document, dict) else []
    if not isinstance(patterns, list) or not all(
        isinstance(item, str) and item for item in patterns
    ):
        raise RuntimeError(f"{source} must list protected glob patterns")
    return patterns


def protected_patterns(base: str | None = None, root: Path = ROOT) -> list[str]:
    """Builtin floor + manifest at the merge base + manifest at HEAD (working tree)."""

    patterns = list(BUILTIN_PROTECTED)
    if base is not None:
        fork = merge_base(base, root)
        patterns += _patterns_from(
            show_at(fork, MANIFEST_PATH, root), f"{MANIFEST_PATH} at {fork[:9]}"
        )
    current = root / MANIFEST_PATH
    patterns += _patterns_from(
        current.read_text(encoding="utf-8") if current.is_file() else None, MANIFEST_PATH
    )
    return list(dict.fromkeys(patterns))


# --- Acknowledgements -------------------------------------------------------------------------


def in_ci() -> bool:
    return os.environ.get("CI", "").strip().lower() in {"1", "true", "yes"}


def trailer_acks(base: str, root: Path = ROOT) -> list[tuple[list[str], str]]:
    """``(globs, reason)`` for each well-formed trailer in ``<merge-base>..HEAD``."""

    fork = merge_base(base, root)
    output = git(
        ["log", f"--format=%(trailers:key={TRAILER},valueonly,separator=%x1f)", f"{fork}..HEAD"],
        root,
    )
    acks = []
    for line in output.splitlines():
        for part in line.split("\x1f"):
            scope, separator, reason = part.strip().partition(" -- ")
            globs = [item.strip() for item in re.split(r"[,\s]+", scope) if item.strip()]
            globs = [glob for glob in globs if not too_broad(glob)]
            if separator and globs and reason.strip():
                acks.append((globs, reason.strip()))
    return acks


WILDCARD = re.compile(r"[*?\[]")


def too_broad(glob: str) -> bool:
    """A scope that could cover any path: it must start with a literal directory or end in a
    literal file name. ``**``, ``*/**``, ``**/*`` and ``*`` are ignored; ``tooling/ci/**`` and
    ``**/CLAUDE.md`` are fine."""

    parts = glob.strip("/").split("/")
    return bool(WILDCARD.search(parts[0])) and bool(WILDCARD.search(parts[-1]))


# --- Exemptions -------------------------------------------------------------------------------


def _new_version_dir(path: str, existing_at_base: set[str]) -> str | None:
    """The new version directory ``path`` is added under, if it is a real contract family's."""

    parts = path.split("/")
    if len(parts) < 4 or parts[0] != "contracts" or parts[1] not in CONTRACT_FAMILIES:
        return None
    for index in range(2, len(parts) - 1):
        if VERSION_SEGMENT.fullmatch(parts[index]):
            directory = "/".join(parts[: index + 1])
            if any(item.startswith(directory + "/") for item in existing_at_base):
                return None
            return directory
    return None


def _load(text: str | None) -> Any:
    return None if text is None else (yaml.safe_load(text) or {})


def _ratchet_tightens(base: Any, head: Any) -> bool:
    if not isinstance(base, dict) or not isinstance(head, dict):
        return False
    for key in ("module_max_lines", "entrypoint_max_lines", "entrypoint_function_max_lines"):
        if key in base and not (isinstance(head.get(key), int) and head[key] <= base[key]):
            return False
    if set(head) - set(base):
        return False
    base_ceilings, head_ceilings = base.get("ceilings") or {}, head.get("ceilings") or {}
    for group in set(base_ceilings) | set(head_ceilings):
        old, new = base_ceilings.get(group) or {}, head_ceilings.get(group) or {}
        if any(
            name not in old or not isinstance(size, int) or size > old[name]
            for name, size in new.items()
        ):
            return False
    return True


def _rules_tighten(base: Any, head: Any) -> bool:
    if not isinstance(base, dict) or not isinstance(head, dict):
        return False
    if {k: v for k, v in base.items() if k != "rules"} != {
        k: v for k, v in head.items() if k != "rules"
    }:
        return False

    def by_id(document: dict[str, Any]) -> dict[str, dict[str, Any]] | None:
        rules = document.get("rules") or []
        if not isinstance(rules, list) or not all(
            isinstance(rule, dict) and "id" in rule for rule in rules
        ):
            return None
        return {rule["id"]: rule for rule in rules}

    old, new = by_id(base), by_id(head)
    if old is None or new is None or set(old) - set(new):
        return False
    for rule_id, rule in new.items():
        exceptions = rule.get("exceptions") or []
        if rule_id not in old:
            if exceptions:
                return False
            continue
        before = old[rule_id]
        strip = lambda item: {k: v for k, v in item.items() if k != "exceptions"}  # noqa: E731
        if strip(before) != strip(rule):
            return False
        if any(exception not in (before.get("exceptions") or []) for exception in exceptions):
            return False
    return True


def _skips_tighten(base: Any, head: Any) -> bool:
    if not isinstance(base, dict) or not isinstance(head, dict):
        return False
    if {k: v for k, v in base.items() if k != "allowed"} != {
        k: v for k, v in head.items() if k != "allowed"
    }:
        return False
    old = base.get("allowed") or []
    return all(entry in old for entry in head.get("allowed") or [])


TIGHTEN_ONLY = {
    "tooling/architecture/size-ratchet.yaml": _ratchet_tightens,
    "tooling/architecture/dependency-rules.yaml": _rules_tighten,
    "tooling/ci/allowed-skips.yaml": _skips_tighten,
}


def classify(paths: list[str], base: str, root: Path = ROOT) -> tuple[list[str], list[str]]:
    """Split protected ``paths`` into (needs ack, exempt with the reason)."""

    fork = merge_base(base, root)
    at_base = set(git(["ls-tree", "-r", "--name-only", fork, "--", "contracts"], root).splitlines())
    needs_ack: list[str] = []
    exempt: list[str] = []
    for path in paths:
        if path not in at_base and (directory := _new_version_dir(path, at_base)):
            exempt.append(f"{path} (new contract version {directory})")
            continue
        tighten = TIGHTEN_ONLY.get(path)
        current = root / path
        if tighten is not None and current.is_file():
            try:
                tightens = tighten(
                    _load(show_at(fork, path, root)), _load(current.read_text(encoding="utf-8"))
                )
            except yaml.YAMLError:
                tightens = False
            if tightens:
                exempt.append(f"{path} (only tightens)")
                continue
        needs_ack.append(path)
    return needs_ack, exempt


def main(argv: list[str] | None = None, root: Path = ROOT) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument(
        "--base", help="base ref or SHA (default: CHECK_BASE, origin/dev, else HEAD~1)"
    )
    parser.add_argument(
        "--strict-base",
        action="store_true",
        help="fail instead of falling back when the base does not resolve",
    )
    args = parser.parse_args(argv)
    paths, base, note, done = changed_paths_or_skip(CHECK, args.base, root, strict=args.strict_base)
    if done is not None:
        return done
    try:
        patterns = protected_patterns(base, root)
    except (RuntimeError, yaml.YAMLError) as exc:
        return emit("failed", CHECK, [str(exc)])
    touched = [path for path in paths if any(path_matches(path, rule) for rule in patterns)]
    if not touched:
        return emit("passed", CHECK, [f"No protected paths changed ({note})."])
    needs_ack, exempt = classify(touched, base, root)
    if not needs_ack:
        return emit(
            "passed",
            CHECK,
            [f"Protected changes need no acknowledgement ({note}):", *exempt],
            paths=touched,
        )

    env_reason = os.environ.get(ENV_ACK, "").strip()
    if env_reason:
        return emit(
            "passed",
            CHECK,
            [f"Protected changes acknowledged by {ENV_ACK}={env_reason!r} ({note})."],
            paths=touched,
        )
    ci = in_ci()
    acks = [] if ci else trailer_acks(base, root)
    uncovered = [
        path
        for path in needs_ack
        if not any(path_matches(path, g) for globs, _ in acks for g in globs)
    ]
    if not uncovered:
        reasons = sorted({reason for _, reason in acks})
        return emit(
            "passed",
            CHECK,
            [
                f"Protected changes acknowledged by {TRAILER} trailer(s) ({note}): "
                + "; ".join(reasons)
            ],
            paths=touched,
        )
    how = (
        "In CI only the PR label protected-change-approved acknowledges a protected change "
        "(after code-owner review); commit trailers are ignored here."
        if ci
        else "After a human approved it, add a commit trailer "
        f"'{TRAILER}: <glob>[, <glob>] -- <reason>' "
        f"covering these paths, or set {ENV_ACK}=<reason>. CI accepts only the PR label."
    )
    return emit(
        "failed",
        CHECK,
        [f"{path}: protected path changed without acknowledgement ({note})." for path in uncovered]
        + [how],
        paths=touched,
        exempt=exempt,
    )


if __name__ == "__main__":
    raise SystemExit(main())
