from __future__ import annotations

import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

ROOT = Path(__file__).resolve().parents[3]
ARCH = ROOT / "tooling" / "architecture"
sys.path.insert(0, str(ARCH))


def load(name: str) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), ARCH / f"{name}.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


BOUNDARIES = load("validate-import-boundaries")
ISOLATION = load("validate-service-isolation")
SIZE = load("validate-module-size")

CORE_RULES = """\
rules:
  - id: core.domain-no-provider-implementations
    source: services/aura-core/src/aura_core/domains/**
    forbidden_imports: [aura_core.providers]
  - id: core.domain-no-composition
    source: services/aura-core/src/aura_core/domains/**
    forbidden_imports: [aura_core.bootstrap]
  - id: core.domain-no-cross-internals
    source: services/aura-core/src/aura_core/domains/**
    domain_depth: 2
    forbidden_segments: [adapters, persistence]
    require_cross_domain_public_api: true
  - id: core.entrypoints-are-leaves
    source: services/aura-core/src/aura_core/**
    exclude: [services/aura-core/src/aura_core/entrypoints/**]
    forbidden_imports: [aura_core.entrypoints]
"""

SERVICE_RULES = """\
rules:
  - id: service.core-isolated
    source: services/aura-core/**
    forbidden_imports: [aura_research_static_fetcher]
  - id: service.static-fetcher-isolated
    source: services/aura-research-static-fetcher/**
    forbidden_imports: [aura_core]
"""


def write(root: Path, relative: str, text: str = "") -> None:
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")


def core_tree(root: Path) -> None:
    base = "services/aura-core/src/aura_core"
    for package in ("", "/domains", "/domains/area", "/domains/area/ctx", "/providers"):
        write(root, f"{base}{package}/__init__.py")
    write(root, f"{base}/providers/foo.py", "class Bar: ...\n")


def rules_file(root: Path, text: str) -> Path:
    path = root / "rules.yaml"
    path.write_text(text, encoding="utf-8")
    return path


@pytest.mark.parametrize(
    ("source", "rule"),
    [
        ("from ....providers.foo import Bar\n", "core.domain-no-provider-implementations"),
        ("from aura_core import providers\n", "core.domain-no-provider-implementations"),
        ("import aura_core.providers.foo as foo\n", "core.domain-no-provider-implementations"),
        (
            "from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n"
            "    from aura_core.providers.foo import Bar\n",
            "core.domain-no-provider-implementations",
        ),
        ("from aura_core.bootstrap import app\n", "core.domain-no-composition"),
        ("from aura_core.domains.other.ctx.adapters import X\n", "core.domain-no-cross-internals"),
        ("from aura_core.entrypoints.api import app\n", "core.entrypoints-are-leaves"),
    ],
)
def test_import_boundaries_reject_forbidden_imports(tmp_path, source, rule):
    core_tree(tmp_path)
    write(tmp_path, "services/aura-core/src/aura_core/domains/area/ctx/service.py", source)
    errors = BOUNDARIES.check(rules_file(tmp_path, CORE_RULES), tmp_path)
    assert any(f"[{rule}]" in error for error in errors), errors


def test_import_boundaries_allow_public_and_own_internals(tmp_path):
    core_tree(tmp_path)
    write(
        tmp_path,
        "services/aura-core/src/aura_core/domains/area/ctx/service.py",
        "from .adapters import Store\nfrom aura_core.domains.other.ctx.public import Api\n",
    )
    assert BOUNDARIES.check(rules_file(tmp_path, CORE_RULES), tmp_path) == []


def test_service_isolation_rejects_fetcher_importing_core(tmp_path):
    write(tmp_path, "services/aura-core/src/aura_core/__init__.py")
    write(
        tmp_path,
        "services/aura-research-static-fetcher/src/aura_research_static_fetcher/__init__.py",
    )
    write(
        tmp_path,
        "services/aura-research-static-fetcher/src/aura_research_static_fetcher/app.py",
        "import aura_core\n",
    )
    errors = ISOLATION.check(rules_file(tmp_path, SERVICE_RULES), tmp_path)
    assert any("[service.static-fetcher-isolated]" in error for error in errors), errors


def test_service_isolation_scans_service_tests(tmp_path):
    write(tmp_path, "services/aura-core/src/aura_core/__init__.py")
    write(
        tmp_path,
        "services/aura-research-static-fetcher/src/aura_research_static_fetcher/__init__.py",
    )
    write(
        tmp_path,
        "services/aura-core/tests/test_x.py",
        "from aura_research_static_fetcher import app\n",
    )
    errors = ISOLATION.check(rules_file(tmp_path, SERVICE_RULES), tmp_path)
    assert any("services/aura-core/tests/test_x.py" in error for error in errors), errors


def test_service_isolation_requires_rule_per_service(tmp_path):
    write(tmp_path, "services/aura-core/src/aura_core/__init__.py")
    write(tmp_path, "services/aura-new/src/aura_new/__init__.py")
    errors = ISOLATION.check(rules_file(tmp_path, SERVICE_RULES), tmp_path)
    assert any("service aura-new has no service.* rule" in error for error in errors)
    assert any("aura-core is not forbidden from importing aura_new" in error for error in errors)


def test_real_repository_passes_boundaries_and_isolation():
    assert BOUNDARIES.check() == []
    assert ISOLATION.check() == []


def test_entrypoint_rules_cover_thin_entrypoint_and_arch8_cases():
    import yaml

    rules = {
        rule["id"]: rule
        for rule in yaml.safe_load((ARCH / "dependency-rules.yaml").read_text())["rules"]
    }
    assert "aura_core.bootstrap" in rules["core.domain-no-composition"]["forbidden_imports"]
    assert "aura_core.providers" in rules["core.thin-entrypoints"]["forbidden_imports"]
    assert rules["core.entrypoints-are-leaves"]["exclude"]


# --- size ratchet -------------------------------------------------------------------

BUDGETS = {"module_max_lines": 10, "entrypoint_max_lines": 5, "entrypoint_function_max_lines": 3}


def ratchet(files=None, functions=None):
    return {**BUDGETS, "ceilings": {"files": files or {}, "functions": functions or {}}}


def test_new_file_over_budget_fails():
    errors, _ = SIZE.evaluate(ratchet(), {"a.py": 11}, {})
    assert any("over the budget of 10" in error for error in errors)


def test_entrypoint_file_uses_smaller_budget():
    errors, _ = SIZE.evaluate(ratchet(), {"x/entrypoints/app.py": 6}, {})
    assert any("over the budget of 5" in error for error in errors)


def test_ceiling_allows_shrinking_but_not_growth():
    errors, notes = SIZE.evaluate(ratchet({"a.py": 20}), {"a.py": 15}, {})
    assert errors == [] and "lowered from 20 to 15" in notes[0]
    errors, _ = SIZE.evaluate(ratchet({"a.py": 20}), {"a.py": 21}, {})
    assert any("ceilings never go up" in error for error in errors)


def test_stale_and_under_budget_ceilings_fail():
    errors, _ = SIZE.evaluate(ratchet({"gone.py": 20, "a.py": 20}), {"a.py": 5}, {})
    assert any("gone.py matches nothing" in error for error in errors)
    assert any("a.py is back under budget" in error for error in errors)


def test_entrypoint_function_budget():
    key = "x/entrypoints/app.py::run"
    errors, _ = SIZE.evaluate(ratchet(), {}, {key: 4})
    assert any("function" in error and "over the budget of 3" in error for error in errors)
    errors, _ = SIZE.evaluate(ratchet(functions={key: 9}), {}, {key: 9})
    assert errors == []


def test_tighten_only_lowers_and_drops():
    document = ratchet({"a.py": 20, "b.py": 20, "gone.py": 30}, {"f::g": 9})
    SIZE.tighten(document, {"a.py": 15, "b.py": 25, "c.py": 50}, {"f::g": 4})
    assert document["ceilings"] == {"files": {"a.py": 15, "b.py": 20}, "functions": {"f::g": 4}}


def test_function_sizes_include_nested_qualnames():
    sizes = SIZE.function_sizes("def outer():\n    def inner():\n        pass\n    return inner\n")
    assert sizes == {"outer": 4, "outer.inner": 2}


def test_validators_emit_json_and_pass_on_real_tree():
    for name in (
        "validate-import-boundaries",
        "validate-service-isolation",
        "validate-module-size",
    ):
        result = subprocess.run(
            [sys.executable, str(ARCH / f"{name}.py")],
            cwd=ROOT,
            text=True,
            capture_output=True,
            check=False,
        )
        payload = json.loads(result.stdout)
        assert result.returncode == 0, payload
        assert payload["status"] == "passed"
