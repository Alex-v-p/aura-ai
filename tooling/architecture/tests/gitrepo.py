"""Temporary Git repositories and validator loading for the architecture tests."""

from __future__ import annotations

import importlib.util
import subprocess
import sys
from pathlib import Path
from types import ModuleType

ARCHITECTURE = Path(__file__).resolve().parents[1]
ROOT = ARCHITECTURE.parents[1]
if str(ARCHITECTURE) not in sys.path:
    sys.path.insert(0, str(ARCHITECTURE))


def load(script: str) -> ModuleType:
    """Import ``tooling/architecture/<script>`` (file names contain dashes)."""

    name = "arch_" + script.removesuffix(".py").replace("-", "_")
    spec = importlib.util.spec_from_file_location(name, ARCHITECTURE / script)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def git(root: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=root, check=True, text=True, capture_output=True
    ).stdout


def init_repo(root: Path) -> Path:
    git(root, "init", "-q", "-b", "dev")
    git(root, "config", "user.email", "test@example.invalid")
    git(root, "config", "user.name", "Test")
    git(root, "config", "commit.gpgsign", "false")
    git(root, "config", "core.autocrlf", "false")
    return root


def write(root: Path, relative: str, text: str = "x\n") -> None:
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def commit(root: Path, message: str, files: dict[str, str] | None = None) -> str:
    for relative, text in (files or {}).items():
        write(root, relative, text)
    git(root, "add", "-A")
    git(root, "commit", "-q", "--allow-empty", "-m", message)
    return git(root, "rev-parse", "HEAD").strip()
