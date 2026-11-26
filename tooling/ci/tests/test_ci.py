"""Tests for the check inventory, verify_all.py and check_changed.py planning."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

CI_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(CI_DIR))

import check_changed  # noqa: E402
import ci_inventory as inv  # noqa: E402
import verify_all  # noqa: E402


def _tracked_test_dirs() -> set[str]:
    out = subprocess.run(
        ["git", "ls-files", "*test_*.py", "*_test.py"],
        cwd=inv.ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return {str(Path(p).parent.as_posix()) for p in out.split()}


def test_every_tracked_python_test_file_is_in_one_inventory_tree() -> None:
    """TEST-1: a new test directory must be added to PYTEST_TREES, or it never runs."""
    uncovered = sorted(d for d in _tracked_test_dirs() if inv.tree_of(f"{d}/x.py") is None)
    assert uncovered == [], f"add these to ci_inventory.PYTEST_TREES: {uncovered}"


def test_inventory_trees_exist_and_do_not_nest() -> None:
    paths = [t.path for t in inv.PYTEST_TREES]
    assert len(set(paths)) == len(paths)
    for path in paths:
        assert (inv.ROOT / path).is_dir(), path
        assert not any(o != path and path.startswith(f"{o}/") for o in paths), path


def test_python_group_runs_one_process_per_tree_with_junit(tmp_path: Path) -> None:
    steps = verify_all.plan(["python"], tmp_path, None, "env")
    trees = [t for t in inv.PYTEST_TREES if t.group == "python"]
    assert [s.label for s in steps] == [f"pytest {t.name}" for t in trees]
    for step, tree in zip(steps, trees, strict=True):
        assert step.argv[1:4] == ["-m", "pytest", tree.path]
        assert step.junit == tmp_path / f"pytest-{tree.name}.xml"


def test_frontend_group_runs_nx_targets_without_installing() -> None:
    steps = verify_all.plan(["frontend"], None, None, "env")
    assert all(s.cwd == inv.FRONTEND and s.env == {"NX_DAEMON": "false"} for s in steps)
    assert all("--parallel=2" in s.argv and "install" not in s.argv for s in steps)
    assert [s.argv[s.argv.index("-t") + 1] for s in steps] == list(inv.FRONTEND_TARGETS)


def test_compose_placeholder_env_fills_every_required_variable() -> None:
    text = inv.compose_placeholder_env()
    values = dict(line.split("=", 1) for line in text.splitlines())
    for stack in inv.COMPOSE_STACKS:
        for f in stack:
            for name in inv._REQUIRED_VAR.findall((inv.ROOT / f).read_text(encoding="utf-8")):
                assert values.get(name), name


def test_junit_skips_and_allowlist(tmp_path: Path) -> None:
    report = tmp_path / "r.xml"
    report.write_text(
        '<testsuites><testsuite name="pytest">'
        '<testcase classname="a.tests.test_x" name="test_valkey">'
        '<skipped type="pytest.skip" message="set AURA_TEST_VALKEY_URL"/></testcase>'
        '<testcase classname="a.tests.test_x" name="test_db">'
        '<skipped type="pytest.skip" message="AURA_0068_DATABASE_URL is required"/></testcase>'
        '<testcase classname="a.tests.test_x" name="test_xfail">'
        '<skipped type="pytest.xfail" message="known"/></testcase>'
        '<testcase classname="a.tests.test_x" name="test_ok"/>'
        "</testsuite></testsuites>",
        encoding="utf-8",
    )
    skips = inv.junit_skips(report)
    assert [s.test for s in skips] == ["a.tests.test_x::test_valkey", "a.tests.test_x::test_db"]
    bad = inv.unexpected_skips(skips, inv.load_allowed_skips())
    assert [s.test for s in bad] == ["a.tests.test_x::test_db"]


def test_allowlist_entries_need_a_reason(tmp_path: Path) -> None:
    bad = tmp_path / "skips.yaml"
    bad.write_text("allowed:\n  - reason: x\n", encoding="utf-8")
    with pytest.raises(ValueError, match="needs `why`"):
        inv.load_allowed_skips(bad)


def _labels(changed: list[str]) -> list[str]:
    existing = [p for p in changed if (inv.ROOT / p).is_file()]
    return [s.label for s in check_changed.build_plan(existing, changed, "origin/dev", "env").steps]


def test_changed_test_file_runs_only_in_its_tree() -> None:
    labels = _labels(["services/aura-research-static-fetcher/tests/test_policy_and_fetcher.py"])
    assert labels == [
        "ruff check",
        "ruff format --check",
        "pytest research-static-fetcher (changed)",
    ]


def test_tooling_architecture_change_runs_checks_and_its_tests() -> None:
    labels = _labels(["tooling/architecture/modules.yaml"])
    assert labels == ["architecture checks", "pytest tooling-architecture"]


def test_deploy_change_runs_the_deploy_group() -> None:
    labels = _labels(["compose.yaml"])
    assert sum(label.startswith("compose config") for label in labels) == len(inv.COMPOSE_STACKS)
    assert "pytest deploy" in labels and "pytest deploy-compose" in labels


def test_scripts_change_runs_node_tests_and_docs_run_nothing() -> None:
    assert _labels(["scripts/wt.mjs"]) == ["node tests"]
    assert _labels(["docs/development/checks.md"]) == []


def test_imports_module_matches_the_three_import_forms() -> None:
    assert check_changed.imports_module("from a.b import c\n", "a.b")
    assert check_changed.imports_module("import a.b\n", "a.b")
    assert check_changed.imports_module("from a import x, b\n", "a.b")
    assert not check_changed.imports_module("from a.bc import d\n", "a.b")


def test_workflow_change_runs_architecture_and_a_workflow_check() -> None:
    labels = _labels([".github/workflows/ci.yml"])
    assert labels[0] == "architecture checks"
    assert labels[1] in {"actionlint", "workflow YAML parse"}


def test_claude_md_change_runs_the_protected_paths_check() -> None:
    assert _labels(["CLAUDE.md"]) == ["architecture checks"]
