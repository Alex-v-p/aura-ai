from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tooling" / "architecture"))

import imports  # noqa: E402


def targets(source: str, module: str = "aura_core.domains.x.y", *, package: bool = False):
    refs, errors = imports.parse_imports(source, module, is_package=package)
    return {ref.target for ref in refs}, errors


def test_relative_import_resolves_against_module():
    found, errors = targets("from ..providers.foo import Bar\n")
    assert errors == []
    assert {"aura_core.domains.providers.foo", "aura_core.domains.providers.foo.Bar"} <= found


def test_relative_import_from_package_init_uses_package_itself():
    found, _ = targets("from . import public\n", "aura_core.domains.x", package=True)
    assert found == {"aura_core.domains.x", "aura_core.domains.x.public"}


def test_three_level_relative_import_reaches_core_providers():
    found, _ = targets("from ...providers import models\n", "aura_core.domains.x.y")
    assert "aura_core.providers.models" in found


def test_package_import_reports_submodule_name():
    found, _ = targets("from aura_core import providers\n")
    assert {"aura_core", "aura_core.providers"} <= found


def test_import_alias_reports_full_module():
    found, _ = targets("import aura_core.providers.models as m\n")
    assert found == {"aura_core.providers.models"}


def test_type_checking_imports_count_and_are_marked():
    source = (
        "from typing import TYPE_CHECKING\n"
        "if TYPE_CHECKING:\n"
        "    from aura_core.bootstrap import app\n"
        "else:\n"
        "    import json\n"
    )
    refs, _ = imports.parse_imports(source, "aura_core.domains.x.y")
    flagged = {ref.target: ref.type_checking for ref in refs}
    assert flagged["aura_core.bootstrap.app"] is True
    assert flagged["json"] is False


def test_typing_dot_type_checking_is_recognised():
    refs, _ = imports.parse_imports(
        "import typing\nif typing.TYPE_CHECKING:\n    import aura_core.providers\n", "m"
    )
    assert any(ref.target == "aura_core.providers" and ref.type_checking for ref in refs)


def test_literal_importlib_call_counts():
    found, _ = targets("import importlib\nimportlib.import_module('aura_core.providers.x')\n")
    assert "aura_core.providers.x" in found


def test_escaping_relative_import_is_an_error():
    _, errors = targets("from .... import x\n", "aura_core.a.b")
    assert any("escapes module package" in error for error in errors)


def test_relative_import_without_module_name_is_an_error():
    refs, errors = imports.parse_imports("from . import x\n", None)
    assert refs == [] and errors


def test_syntax_error_is_reported():
    _, errors = imports.parse_imports("def (:\n", "m")
    assert errors and "syntax error" in errors[0]


def test_dotted_patterns():
    match = imports.dotted_pattern_matches
    assert match("aura_core.providers.x.Y", "aura_core.providers")
    assert not match("aura_core.providersx", "aura_core.providers")
    assert match("aura_core.domains.a.b.adapters.Store", "aura_core.domains.**.adapters")
    assert match("aura_core.domains.a.adapters", "aura_core.domains.**.adapters")
    assert not match("aura_core.domains.a.b.source_adapter", "aura_core.domains.**.adapters")
    assert match("aura_core.domains.a.b.persistence", "aura_core.domains.*.*.persistence")
    assert not match("aura_core.domains.a.persistence", "aura_core.domains.*.*.persistence")


def ref(target: str, line: int = 1) -> imports.ImportRef:
    return imports.ImportRef(target, line)


def test_rule_with_exclude_and_exception():
    rule = {
        "id": "r",
        "source": "src/**",
        "exclude": ["src/skip/**"],
        "forbidden_imports": ["pkg.bad"],
        "exceptions": [{"path": "src/known.py", "import": "pkg.bad", "reason": "x"}],
    }
    files = [
        ("src/a.py", "pkg.a", [ref("pkg.bad"), ref("pkg.bad.Thing")]),
        ("src/skip/b.py", "pkg.skip.b", [ref("pkg.bad")]),
        ("src/known.py", "pkg.known", [ref("pkg.bad.x")]),
    ]
    messages = imports.evaluate_rules([rule], files)
    assert len(messages) == 1, messages
    assert "src/a.py" in messages[0] and "pkg.bad at line 1" in messages[0]


def test_stale_exception_fails():
    rule = {
        "id": "r",
        "source": "src/**",
        "forbidden_imports": ["pkg.bad"],
        "exceptions": [{"path": "src/a.py", "import": "pkg.bad", "reason": "x"}],
    }
    messages = imports.evaluate_rules([rule], [("src/a.py", "pkg.a", [ref("pkg.ok")])])
    assert any("stale exception" in message for message in messages)


def test_cross_domain_segments_use_domain_depth():
    rule = {
        "id": "x",
        "source": "src/**",
        "domain_package": "aura_core.domains",
        "domain_depth": 2,
        "forbidden_segments": ["adapters", "persistence"],
        "require_cross_domain_public_api": True,
    }
    files = [
        (
            "src/a.py",
            "aura_core.domains.gov.approvals.public",
            [
                ref("aura_core.domains.gov.identity.adapters.Store", 1),
                ref("aura_core.domains.gov.approvals.persistence", 2),
                ref("aura_core.domains.exec.tasks.contracts", 3),
            ],
        )
    ]
    messages = imports.evaluate_rules([rule], files)
    assert len(messages) == 1
    assert "gov.identity" in messages[0]
