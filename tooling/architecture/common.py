"""Shared helpers for the architecture validators.

Every validator prints one JSON object (``status``, ``check``, ``messages``)
and exits 0 for ``passed``/``skipped`` and 1 for ``failed``.
"""

from __future__ import annotations

import functools
import json
import os
import re
import subprocess
from collections.abc import Iterable
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError as exc:  # pragma: no cover - environment failure
    raise SystemExit(
        "PyYAML is required for Aura architecture checks; run them with `uv run python`."
    ) from exc

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_BASE_REFS = ("origin/dev", "HEAD~1")


def read_yaml(path: Path) -> Any:
    with path.open(encoding="utf-8") as handle:
        value = yaml.safe_load(handle)
    return {} if value is None else value


def emit(status: str, check: str, messages: Iterable[str] = (), **details: Any) -> int:
    payload = {"status": status, "check": check, "messages": list(messages), **details}
    print(json.dumps(payload, indent=2, sort_keys=True))
    return 0 if status in {"passed", "skipped"} else 1


def norm_path(value: str | Path) -> str:
    text = str(value).replace("\\", "/")
    while text.startswith("./"):
        text = text[2:]
    candidate = Path(text)
    if candidate.is_absolute():
        try:
            text = candidate.resolve().relative_to(ROOT.resolve()).as_posix()
        except ValueError:
            pass
    return text.rstrip("/")


@functools.cache
def _glob_regex(pattern: str) -> re.Pattern[str]:
    """Translate a repository glob: ``**/`` is zero or more directories, ``/**``
    is everything below, ``*`` and ``?`` stay inside one path segment."""

    parts: list[str] = []
    index = 0
    while index < len(pattern):
        if pattern.startswith("**/", index):
            parts.append("(?:[^/]+/)*")
            index += 3
        elif pattern.startswith("/**", index) and index + 3 == len(pattern):
            parts.append("(?:/.*)?")
            index += 3
        elif pattern.startswith("**", index):
            parts.append(".*")
            index += 2
        elif pattern[index] == "*":
            parts.append("[^/]*")
            index += 1
        elif pattern[index] == "?":
            parts.append("[^/]")
            index += 1
        else:
            parts.append(re.escape(pattern[index]))
            index += 1
    return re.compile("".join(parts) + r"\Z")


def path_matches(path: str | Path, pattern: str) -> bool:
    """Match a repository path against a glob (see ``_glob_regex``)."""

    return _glob_regex(norm_path(pattern)).match(norm_path(path)) is not None


def git(args: list[str], root: Path = ROOT) -> str:
    result = subprocess.run(["git", *args], cwd=root, check=False, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or f"git {' '.join(args)} failed")
    return result.stdout


def ref_exists(ref: str, root: Path = ROOT) -> bool:
    try:
        git(["rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}"], root)
    except RuntimeError:
        return False
    return True


def resolve_base(
    explicit: str | None, root: Path = ROOT, *, strict: bool = False
) -> tuple[str | None, str]:
    """Return ``(base, note)``; ``base`` is a ref or SHA, ``note`` says which.

    Without ``explicit`` the ``CHECK_BASE`` environment variable is used (set it
    to the feature branch when a slice was cut from one), then the first
    resolvable of ``origin/dev`` and ``HEAD~1``.

    Non-strict (local runs): an ``explicit`` base that does not resolve falls
    back to ``HEAD~1`` and the note says so. Strict (CI, ``--strict-base``): an
    unresolvable base returns ``None`` with the reason, and the caller fails.
    ``None`` without strict means nothing resolves (a single-commit clone):
    base-ref checks then report ``skipped``, never ``passed``.
    """

    explicit = explicit or os.environ.get("CHECK_BASE", "").strip() or None
    if explicit:
        if ref_exists(explicit, root):
            return explicit, f"base {explicit}"
        if strict:
            return None, f"base {explicit!r} not found (strict: no fallback)"
        if ref_exists("HEAD~1", root):
            return "HEAD~1", f"base {explicit!r} not found, fell back to HEAD~1"
        return None, f"base {explicit!r} not found and HEAD~1 does not exist"
    if strict:
        return None, "strict base requested but no --base or CHECK_BASE given"
    for candidate in DEFAULT_BASE_REFS:
        if ref_exists(candidate, root):
            return candidate, f"default base {candidate}"
    return None, "no base ref (tried " + ", ".join(DEFAULT_BASE_REFS) + ")"


def show_at(ref: str, path: str, root: Path = ROOT) -> str | None:
    """Content of ``path`` at ``ref``, or ``None`` when it did not exist there."""

    result = subprocess.run(
        ["git", "show", f"{ref}:{path}"],
        cwd=root,
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    return result.stdout if result.returncode == 0 else None


def merge_base(base: str, root: Path = ROOT) -> str:
    return git(["merge-base", base, "HEAD"], root).strip()


def changed_paths(base: str, root: Path = ROOT) -> list[str]:
    """Paths changed since the merge base of ``base`` and HEAD.

    Covers commits on the branch, uncommitted tracked edits and untracked files,
    so the same check works on a clean CI checkout and in a dirty worktree.
    """

    fork = merge_base(base, root)
    paths: set[str] = set()
    for args in (
        ["diff", "--name-only", "--no-renames", fork],
        ["ls-files", "--others", "--exclude-standard"],
    ):
        paths.update(norm_path(line) for line in git(args, root).splitlines() if line.strip())
    return sorted(paths)


def changed_paths_or_skip(
    check: str, base: str | None, root: Path = ROOT, *, strict: bool = False
) -> tuple[list[str], str, str, int | None]:
    """Return ``(paths, resolved_base, note, exit_code)``.

    ``exit_code`` is set (and the JSON already printed) when the check is done:
    ``skipped`` without a base (``failed`` when ``strict``), ``failed`` when git fails.
    """

    try:
        resolved, note = resolve_base(base, root, strict=strict)
        if resolved is None:
            if strict:
                return [], "", note, emit("failed", check, [f"No usable base: {note}."])
            return [], "", note, emit("skipped", check, [f"Nothing to compare: {note}."])
        return changed_paths(resolved, root), resolved, note, None
    except RuntimeError as exc:
        return [], "", "", emit("failed", check, [str(exc)])
