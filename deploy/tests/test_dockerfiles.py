"""Static Dockerfile hygiene: pinned bases, cache-friendly layer order, non-root users.

These checks read the Dockerfiles as text; they never build an image.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
DOCKER = ROOT / "deploy/docker"

ALL_DOCKERFILES = sorted(path.name for path in DOCKER.glob("*.Dockerfile"))
# garage-bootstrap.Dockerfile has its own owner and checks; it only joins the FROM pinning rule.
OWNED_DOCKERFILES = [name for name in ALL_DOCKERFILES if name != "garage-bootstrap.Dockerfile"]
CORE_DOCKERFILES = [
    "aura-api.Dockerfile",
    "aura-worker.Dockerfile",
    "aura-scheduler.Dockerfile",
    "aura-evaluation-runner.Dockerfile",
]
UV_DOCKERFILES = [*CORE_DOCKERFILES, "aura-observatory.Dockerfile"]
PNPM_DOCKERFILES = ["aura-web.Dockerfile", "observatory-web.Dockerfile"]
PIP_DOCKERFILES = [
    "research-static-fetcher.Dockerfile",
    "research-browser-fetcher.Dockerfile",
    "research-searxng.Dockerfile",
]

PINNED_REF = re.compile(r"^[a-z0-9][a-z0-9._/:-]*:[\w.-]+@sha256:[0-9a-f]{64}$")
SYNTAX_LINE = re.compile(r"^# syntax=docker/dockerfile:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$")

# The user each image target runs as. Build-tool stages (dependencies, build,
# frontend-checks, frontend-e2e) are not runtime images and are not listed.
EXPECTED_USERS: dict[str, dict[str, str]] = {
    "aura-api.Dockerfile": {"runtime": "aura", "e2e-provider": "aura"},
    "aura-worker.Dockerfile": {"runtime": "aura", "document-parser": "aura"},
    "aura-scheduler.Dockerfile": {"runtime": "aura"},
    "aura-evaluation-runner.Dockerfile": {"runtime": "aura"},
    "aura-observatory.Dockerfile": {
        target: "observatory"
        for target in (
            "runtime",
            "api",
            "worker",
            "evaluation-worker",
            "evaluation-scheduler",
            "migrate",
        )
    },
    "aura-web.Dockerfile": {"runtime": "nginx"},
    "observatory-web.Dockerfile": {"runtime": "nginx"},
    "research-static-fetcher.Dockerfile": {"runtime": "10001:10001"},
    "research-browser-fetcher.Dockerfile": {"runtime": "10002:10002"},
    "research-searxng.Dockerfile": {"": "977:977"},
}


@dataclass
class Stage:
    base: str
    name: str
    instructions: list[tuple[str, str]] = field(default_factory=list)


@dataclass
class Dockerfile:
    lines: list[str]
    global_args: dict[str, str]
    stages: list[Stage]

    @property
    def instructions(self) -> list[tuple[str, str]]:
        return [item for stage in self.stages for item in stage.instructions]


def _parse(name: str) -> Dockerfile:
    text = (DOCKER / name).read_text(encoding="utf-8")
    assert "\r" not in text, f"{name} must use LF line endings"
    lines = text.splitlines()
    logical: list[str] = []
    buffer = ""
    for raw in lines:
        stripped = raw.strip()
        if not buffer and (not stripped or stripped.startswith("#")):
            continue
        if buffer and stripped.startswith("#"):
            continue
        if stripped.endswith("\\"):
            buffer += stripped[:-1] + " "
            continue
        logical.append(buffer + stripped)
        buffer = ""
    assert not buffer, f"{name} ends inside a line continuation"

    global_args: dict[str, str] = {}
    stages: list[Stage] = []
    for line in logical:
        keyword, _, rest = line.partition(" ")
        keyword = keyword.upper()
        rest = rest.strip()
        if keyword == "FROM":
            parts = [part for part in rest.split() if not part.startswith("--platform")]
            stage_name = parts[2] if len(parts) == 3 and parts[1].upper() == "AS" else ""
            stages.append(Stage(base=parts[0], name=stage_name))
        elif not stages:
            assert keyword == "ARG", f"{name}: only ARG may precede the first FROM"
            arg, _, default = rest.partition("=")
            global_args[arg] = default
        else:
            stages[-1].instructions.append((keyword, rest))
    return Dockerfile(lines=lines, global_args=global_args, stages=stages)


def _index(instructions: list[tuple[str, str]], keyword: str, needle: str) -> int:
    for position, (key, rest) in enumerate(instructions):
        if key == keyword and needle in rest:
            return position
    raise AssertionError(f"no {keyword} containing {needle!r}")


@pytest.mark.parametrize("name", OWNED_DOCKERFILES)
def test_syntax_directive_is_pinned_by_version_and_digest(name: str) -> None:
    first_line = (DOCKER / name).read_text(encoding="utf-8").splitlines()[0]
    assert SYNTAX_LINE.match(first_line), first_line


@pytest.mark.parametrize("name", ALL_DOCKERFILES)
def test_every_external_base_is_an_arg_pinned_by_digest(name: str) -> None:
    dockerfile = _parse(name)
    stage_names: set[str] = set()
    for stage in dockerfile.stages:
        if stage.base not in stage_names:
            match = re.fullmatch(r"\$\{([A-Z0-9_]+_IMAGE)\}", stage.base)
            assert match, f"{name}: FROM {stage.base} must be FROM ${{<NAME>_IMAGE}}"
            default = dockerfile.global_args.get(match.group(1), "")
            assert PINNED_REF.match(default), f"{name}: ARG {match.group(1)}={default!r}"
            assert ":latest@" not in default, f"{name}: {default} must name the real release"
        if stage.name:
            stage_names.add(stage.name)
    for keyword, rest in dockerfile.instructions:
        if keyword == "COPY" and "--from=" in rest:
            source = re.search(r"--from=(\S+)", rest)
            assert source and source.group(1) in stage_names, f"{name}: COPY {rest}"


@pytest.mark.parametrize("name", UV_DOCKERFILES)
def test_python_images_sync_the_lock_before_copying_sources_with_a_uv_cache_mount(
    name: str,
) -> None:
    instructions = _parse(name).instructions
    manifests = _index(instructions, "COPY", "pyproject.toml uv.lock ./")
    sync = _index(instructions, "RUN", "uv sync --frozen --no-dev")
    sources = _index(instructions, "COPY", "services/")
    assert manifests < sync < sources

    run = instructions[sync][1]
    mount = re.search(r"--mount=type=cache,(?:id=[\w-]+,)?target=(\S+)", run)
    assert mount, run
    assert f"UV_CACHE_DIR={mount.group(1)}" in run
    assert "UV_LINK_MODE=copy" in run
    # The venv is re-owned inside its install layer, never by a second recursive chown of /app.
    assert "chown -R" in run and run.rstrip().endswith("/app/.venv")
    for keyword, rest in instructions:
        if keyword == "RUN":
            assert not re.search(r"chown -R \S+ /app(\s|$)", rest), rest


@pytest.mark.parametrize("name", PNPM_DOCKERFILES)
def test_frontend_images_install_from_manifests_before_sources_with_a_pnpm_cache_mount(
    name: str,
) -> None:
    instructions = _parse(name).instructions
    manifests = _index(
        instructions,
        "COPY",
        "frontend/package.json frontend/pnpm-lock.yaml frontend/pnpm-workspace.yaml ./frontend/",
    )
    install = _index(instructions, "RUN", "pnpm --dir frontend install --frozen-lockfile")
    sources = _index(instructions, "COPY", "frontend/ ./frontend/")
    assert manifests < install < sources
    assert instructions[sources][1] == "frontend/ ./frontend/"

    run = instructions[install][1]
    mount = re.search(r"--mount=type=cache,(?:id=[\w-]+,)?target=(\S+)", run)
    assert mount, run
    assert f"--store-dir {mount.group(1)}" in run


def test_frontend_workspace_has_only_the_root_importer() -> None:
    # The manifest-only install above is complete only while the lock has one importer.
    lock = (ROOT / "frontend/pnpm-lock.yaml").read_text(encoding="utf-8")
    sections = re.findall(r"^importers:\n(.*?)(?=^\S|\Z)", lock, flags=re.MULTILINE | re.DOTALL)
    assert sections
    for section in sections:
        names = re.findall(r"^  (\S[^:]*):$", section, flags=re.MULTILINE)
        assert names == ["."], names


@pytest.mark.parametrize("name", PIP_DOCKERFILES)
def test_provider_images_install_requirements_before_sources(name: str) -> None:
    instructions = _parse(name).instructions
    requirements = _index(instructions, "COPY", "requirements.txt")
    install = _index(instructions, "RUN", "--require-hashes")
    sources = next(
        position
        for position, (keyword, rest) in enumerate(instructions)
        if keyword == "COPY" and "requirements.txt" not in rest
    )
    assert requirements < install < sources


@pytest.mark.parametrize("name", sorted(EXPECTED_USERS))
def test_runtime_targets_keep_their_non_root_user(name: str) -> None:
    dockerfile = _parse(name)
    users: dict[str, str] = {}
    for stage in dockerfile.stages:
        user = users.get(stage.base, "")
        for keyword, rest in stage.instructions:
            if keyword == "USER":
                user = rest
        users[stage.name] = user
    for target, expected in EXPECTED_USERS[name].items():
        assert users[target] == expected, (name, target, users[target])
        assert users[target] not in {"", "root", "0", "0:0"}


def test_core_images_share_one_identical_base_block() -> None:
    def block(name: str) -> str:
        text = (DOCKER / name).read_text(encoding="utf-8")
        start = text.index("# --- shared Aura Core base (begin) ---")
        end = text.index("# --- shared Aura Core base (end) ---")
        return text[:end] if start > 0 else ""

    reference = block(CORE_DOCKERFILES[0])
    assert reference
    for name in CORE_DOCKERFILES[1:]:
        assert block(name) == reference, f"{name} drifted from {CORE_DOCKERFILES[0]}"
