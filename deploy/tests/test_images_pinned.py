"""Every third-party image is digest-pinned and matches deploy/images.env.

deploy/images.env is the single list of third-party image references. The
Compose files and Dockerfiles repeat those values as defaults (Compose
interpolation defaults, build args, Dockerfile ``ARG <NAME>_IMAGE`` defaults),
and this test keeps every copy equal to the list and digest-qualified.

Scope: the deployable stack (compose.yaml, the overlays in deploy/compose/ and
deploy/docker/*.Dockerfile). Locally built first-party images (``aura/...``)
are exempt as tags, but must be built from base-image build args that are
pinned and match images.env. The disposable E2E fixtures under deploy/compose/e2e/
are out of scope.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import pytest
import yaml

ROOT = Path(__file__).parents[2]
IMAGES_ENV = ROOT / "deploy/images.env"
PINNED = re.compile(r"^[a-z0-9][a-z0-9._/-]*(:[A-Za-z0-9._-]+)?@sha256:[0-9a-f]{64}$")
INTERPOLATED = re.compile(r"^\$\{([A-Z0-9_]+)(?::?([-?])(.*))?\}$")
FIRST_PARTY = ("aura/",)
COMPOSE_FILES = [
    ROOT / "compose.yaml",
    *(
        path
        for path in sorted((ROOT / "deploy/compose").glob("*.yaml"))
        if "\nservices:" in "\n" + path.read_text(encoding="utf-8")
    ),
]
DOCKERFILES = sorted((ROOT / "deploy/docker").glob("*.Dockerfile"))


class _ComposeLoader(yaml.SafeLoader):
    """SafeLoader that accepts Compose merge tags (!override, !reset)."""


def _compose_tag(loader: yaml.SafeLoader, _suffix: str, node: yaml.Node) -> object:
    if isinstance(node, yaml.MappingNode):
        return loader.construct_mapping(node)
    if isinstance(node, yaml.SequenceNode):
        return loader.construct_sequence(node)
    return loader.construct_scalar(node)  # type: ignore[arg-type]


_ComposeLoader.add_multi_constructor("!", _compose_tag)


def _load(path: Path) -> dict[str, Any]:
    return yaml.load(path.read_text(encoding="utf-8"), Loader=_ComposeLoader)  # noqa: S506


def images() -> dict[str, str]:
    entries: dict[str, str] = {}
    for number, line in enumerate(IMAGES_ENV.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        key, separator, value = line.partition("=")
        assert separator, f"images.env:{number} is not KEY=VALUE"
        assert re.fullmatch(r"[A-Z][A-Z0-9_]*_IMAGE", key), f"images.env:{number} key {key}"
        assert key not in entries, f"images.env:{number} duplicates {key}"
        entries[key] = value
    return entries


def test_images_env_entries_are_digest_pinned() -> None:
    entries = images()
    assert entries
    for key, value in entries.items():
        assert PINNED.match(value), f"{key}={value} is not <repo>[:tag]@sha256:<digest>"
        assert ":latest@" not in value, f"{key} pins the floating 'latest' tag"


def _check_reference(where: str, value: str, entries: dict[str, str], name: str | None) -> None:
    """``value`` is an image ref, possibly ``${VAR:-default}``; ``name`` is its images.env key."""
    match = INTERPOLATED.match(value)
    if match:
        variable, operator, default = match.groups()
        assert variable in entries, f"{where}: {variable} is not listed in deploy/images.env"
        if operator == "?":
            return
        assert default is not None, f"{where}: {value} has no pinned default"
        assert default == entries[variable], (
            f"{where}: default {default} differs from images.env {variable}={entries[variable]}"
        )
        value = default
    elif value.startswith(FIRST_PARTY):
        return
    else:
        assert value in entries.values(), f"{where}: {value} is not listed in deploy/images.env"
    assert PINNED.match(value), f"{where}: {value} is not digest-pinned"
    if name is not None and name in entries:
        assert value == entries[name], f"{where}: {value} differs from images.env {name}"


def _image_values(service: dict[str, Any]) -> list[tuple[str, str, str | None]]:
    found: list[tuple[str, str, str | None]] = []
    if "image" in service:
        found.append(("image", str(service["image"]), None))
    build = service.get("build")
    if isinstance(build, dict):
        for key, value in (build.get("args") or {}).items():
            if str(key).endswith("_IMAGE"):
                found.append((f"build.args.{key}", str(value), f"AURA_{key}"))
    environment = service.get("environment")
    if isinstance(environment, dict):
        for key, value in environment.items():
            if str(key).endswith("_IMAGE"):
                found.append((f"environment.{key}", str(value), str(key)))
    return found


@pytest.mark.parametrize("path", COMPOSE_FILES, ids=lambda path: path.name)
def test_compose_image_references_match_images_env(path: Path) -> None:
    entries = images()
    document = _load(path)
    for name, service in (document.get("services") or {}).items():
        if not isinstance(service, dict):
            continue
        for field, value, key in _image_values(service):
            _check_reference(f"{path.name} {name}.{field}", value, entries, key)


@pytest.mark.parametrize("path", DOCKERFILES, ids=lambda path: path.name)
def test_dockerfile_bases_are_pinned_build_args_matching_images_env(path: Path) -> None:
    entries = images()
    lines = path.read_text(encoding="utf-8").splitlines()
    syntax = [line for line in lines if line.lower().startswith("# syntax=")]
    for line in syntax:
        _check_reference(
            f"{path.name} syntax",
            line.split("=", 1)[1].strip(),
            entries,
            "AURA_DOCKERFILE_SYNTAX_IMAGE",
        )
    args: dict[str, str] = {}
    stages: set[str] = set()
    for number, line in enumerate(lines, 1):
        where = f"{path.name}:{number}"
        arg = re.match(r"^ARG\s+([A-Z0-9_]+_IMAGE)(?:=(\S+))?\s*$", line)
        if arg:
            name, default = arg.groups()
            assert default, f"{where}: ARG {name} needs the pinned default from images.env"
            assert f"AURA_{name}" in entries, f"{where}: images.env lacks AURA_{name}"
            _check_reference(where, default, entries, f"AURA_{name}")
            args[name] = default
            continue
        base = re.match(r"^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*$", line, re.I)
        if not base:
            continue
        reference, stage = base.groups()
        build_arg = re.fullmatch(r"\$\{([A-Z0-9_]+)\}", reference)
        if build_arg:
            assert build_arg.group(1) in args, f"{where}: FROM uses undeclared ARG {reference}"
        elif reference not in stages and reference != "scratch":
            _check_reference(where, reference, entries, None)
        if stage:
            stages.add(stage)


def test_compose_build_args_feed_the_dockerfile_args() -> None:
    """A build arg Compose passes must be an ARG the Dockerfile declares."""
    for path in COMPOSE_FILES:
        document = _load(path)
        for name, service in (document.get("services") or {}).items():
            build = service.get("build") if isinstance(service, dict) else None
            if not isinstance(build, dict) or not build.get("args"):
                continue
            dockerfile = (ROOT / build["dockerfile"]).read_text(encoding="utf-8")
            for key in build["args"]:
                if str(key).endswith("_IMAGE"):
                    assert re.search(rf"^ARG {key}=", dockerfile, re.M), (
                        f"{path.name} {name} passes {key} but "
                        f"{build['dockerfile']} has no ARG {key}"
                    )


@pytest.mark.parametrize("path", COMPOSE_FILES, ids=lambda path: path.name)
def test_locally_built_images_take_pinned_base_build_args(path: Path) -> None:
    """``aura/*`` tags are built here; their integrity pin is the base build arg."""
    entries = images()
    document = _load(path)
    for name, service in (document.get("services") or {}).items():
        if not isinstance(service, dict):
            continue
        if not str(service.get("image", "")).startswith(FIRST_PARTY):
            continue
        build = service.get("build")
        assert isinstance(build, dict), f"{path.name} {name}: aura/* image without a build"
        base_args = {
            key: value for key, value in (build.get("args") or {}).items() if key.endswith("_IMAGE")
        }
        assert base_args, f"{path.name} {name}: no digest-pinned base image build arg"
        for key, value in base_args.items():
            _check_reference(
                f"{path.name} {name}.build.args.{key}", str(value), entries, f"AURA_{key}"
            )


def test_env_example_image_values_match_images_env() -> None:
    """A `.env` copied from `.env.example` overrides the compose defaults, so its image
    values must be the same pinned refs, never tag-only ones."""

    entries = images()
    seen = []
    for line in (ROOT / ".env.example").read_text(encoding="utf-8").splitlines():
        match = re.fullmatch(r"([A-Z0-9_]+_IMAGE)=(\S*)", line.strip())
        if not match or not match.group(2):
            continue
        name, value = match.groups()
        assert name in entries, f".env.example sets {name}, which deploy/images.env does not define"
        assert value == entries[name], f".env.example {name}={value} differs from deploy/images.env"
        seen.append(name)
    assert seen, ".env.example lists no image values"
