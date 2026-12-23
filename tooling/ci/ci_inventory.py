"""The check inventory shared by verify_all.py (CI) and check_changed.py (local blast radius).

Everything a check command runs is declared here once: the Python test trees, the Compose stacks,
the shell and Node test files, and the lint scope. Both entry points build `Step`s from it and run
them with `run_steps`.

The Python test trees run one pytest process each. They cannot share a process: there are no
`__init__.py` files, conftest files insert their own `src` on sys.path, and basenames repeat across
trees (test_aura0104_acceptance_capabilities.py is in both Observatory and deploy tests).
"""

from __future__ import annotations

import fnmatch
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "frontend"
ALLOWED_SKIPS = ROOT / "tooling" / "ci" / "allowed-skips.yaml"

GROUPS = ("architecture", "python", "frontend", "deploy", "node", "lint", "typecheck")
# The groups `verify_all.py` runs without --group. lint and typecheck have a known baseline of
# findings (BACK-8, CI-5), so CI runs them as their own non-blocking jobs until they are clean.
DEFAULT_GROUPS = ("architecture", "python", "frontend", "deploy", "node")


@dataclass(frozen=True)
class TestTree:
    """One pytest process: a directory and the group that runs it."""

    name: str
    path: str  # repo-relative, posix
    group: str
    # Extra import roots (repo-relative) for trees without a conftest that sets them up.
    pythonpath: tuple[str, ...] = ()
    # pytest -m expression, for trees with tests that the PR jobs must not run.
    markers: str | None = None


PYTEST_TREES: tuple[TestTree, ...] = (
    TestTree("aura-core", "services/aura-core/tests", "python"),
    TestTree("aura-observatory", "services/aura-observatory/tests", "python"),
    TestTree("research-static-fetcher", "services/aura-research-static-fetcher/tests", "python"),
    TestTree("research-browser-fetcher", "services/aura-research-browser-fetcher/tests", "python"),
    TestTree("contracts", "contracts/tests", "python"),
    TestTree("tooling-architecture", "tooling/architecture/tests", "python"),
    TestTree("tooling-ci", "tooling/ci/tests", "python"),
    # deploy/tests imports aura_core (calendar OAuth readiness) and has no conftest of its own.
    # Its `docker` tests start real Compose stacks, which PR jobs do not do (ADR-0020).
    TestTree(
        "deploy",
        "deploy/tests",
        "deploy",
        pythonpath=("services/aura-core/src",),
        markers="not docker",
    ),
    # test_topology.py and e2e/test_fake_provider.py (the e2e runners are shell, not pytest).
    TestTree("deploy-compose", "deploy/compose", "deploy"),
    TestTree("deploy-seed", "deploy/seed", "deploy"),
)

# Each stack is rendered with `docker compose config -q`; no container starts. The combinations
# are the ones the deploy/compose run scripts use. observatory-collector.yaml is an OTel
# collector config, not a Compose file.
COMPOSE_STACKS: tuple[tuple[str, ...], ...] = (
    ("compose.yaml",),
    ("compose.yaml", "deploy/compose/google-calendar.yaml"),
    ("compose.yaml", "deploy/compose/local-identity.yaml"),
    ("compose.yaml", "deploy/compose/local-identity.yaml", "deploy/compose/local-http.yaml"),
    ("compose.yaml", "deploy/compose/research-providers.yaml"),
    (
        "compose.yaml",
        "deploy/compose/research-providers.yaml",
        "deploy/compose/e2e/research-providers.yaml",
    ),
    ("compose.yaml", "deploy/compose/e2e/external-aura.yaml"),
    ("compose.yaml", "deploy/compose/local-identity.yaml", "deploy/compose/e2e/local-aura.yaml"),
    ("deploy/compose/e2e/provider.yaml",),
    ("deploy/compose/e2e/governed-research/compose.yaml",),
)
COMPOSE_ENV_EXAMPLE = ".env.example"

LINT_PATHS = ("services", "contracts", "deploy", "tooling", "evaluations")
HOOK_TESTS = (".claude/hooks/guard.test.mjs",)
FRONTEND_ENV = {"NX_DAEMON": "false"}
# Full frontend verify; e2e (Playwright) is not part of it (CI-6).
FRONTEND_TARGETS = ("lint", "test", "check-generated", "validate-contract", "build")


def rel(path: Path) -> str:
    return path.resolve().relative_to(ROOT).as_posix()


def script_tests() -> list[str]:
    return sorted(rel(p) for p in (ROOT / "scripts").glob("*.test.mjs"))


def node_tests() -> list[str]:
    return [t for t in HOOK_TESTS if (ROOT / t).exists()] + script_tests()


def shell_tests() -> list[str]:
    return sorted(rel(p) for p in (ROOT / "deploy" / "compose" / "e2e").glob("test_*.sh"))


def tree_of(path: str) -> TestTree | None:
    """The test tree a repo-relative path belongs to (the longest matching tree path)."""
    matches = [t for t in PYTEST_TREES if path == t.path or path.startswith(f"{t.path}/")]
    return max(matches, key=lambda t: len(t.path), default=None)


# --- Steps ------------------------------------------------------------------------------------


@dataclass
class Step:
    label: str
    argv: list[str]
    cwd: Path = ROOT
    env: Mapping[str, str] = field(default_factory=dict[str, str])
    # pytest steps: where the JUnit report goes, for --fail-on-skip.
    junit: Path | None = None

    def display(self) -> str:
        env = "".join(f"{k}={v} " for k, v in self.env.items())
        argv = ["python" if a == sys.executable else a for a in self.argv]
        if Path(argv[0]).is_absolute():  # a tool resolved by `tool()`: show its plain name
            argv[0] = Path(argv[0]).stem.lower()
        where = "" if self.cwd == ROOT else f"   (in {rel(self.cwd)}/)"
        return f"{env}{subprocess.list2cmdline(argv)}{where}"


def tool(name: str) -> str:
    """Resolve pnpm/docker/node to a full path (pnpm is a .cmd shim on Windows)."""
    return shutil.which(name) or name


def python_module(*args: str) -> list[str]:
    """`python -m ...` in the current interpreter: the entry points already run under `uv run`."""
    return [sys.executable, "-m", *args]


def pytest_step(tree: TestTree, targets: Sequence[str] = (), junit_dir: Path | None = None) -> Step:
    junit = junit_dir / f"pytest-{tree.name}.xml" if junit_dir else None
    argv = python_module("pytest", *(targets or [tree.path]))
    if tree.markers:
        argv += ["-m", tree.markers]
    if junit:
        argv += [f"--junitxml={junit}", "-o", "junit_family=xunit2"]
    label = f"pytest {tree.name}" if not targets else f"pytest {tree.name} (changed)"
    env: dict[str, str] = {}
    if tree.pythonpath:
        roots = [str(ROOT / p) for p in tree.pythonpath]
        env["PYTHONPATH"] = os.pathsep.join([*roots, os.environ.get("PYTHONPATH", "")]).rstrip(
            os.pathsep
        )
    return Step(label, argv, env=env, junit=junit)


def architecture_step(base: str | None = None) -> Step:
    argv = [sys.executable, "tooling/architecture/check.py"]
    if base:
        argv += ["--base", base]
    return Step("architecture checks", argv)


def ruff_steps(paths: Sequence[str], fmt: bool = True) -> list[Step]:
    steps: list[Step] = []
    for part in chunks(paths):
        steps.append(Step("ruff check", python_module("ruff", "check", *part)))
        if fmt:
            steps.append(
                Step("ruff format --check", python_module("ruff", "format", "--check", *part))
            )
    return steps


def nx_step(target: str, projects: Sequence[str] = ()) -> Step:
    argv = [tool("pnpm"), "nx", "run-many", "-t", target, "--parallel=2"]
    if projects:
        argv += ["-p", ",".join(projects)]
    return Step(f"nx {target}", argv, cwd=FRONTEND, env=FRONTEND_ENV)


def compose_steps(env_file: str) -> list[Step]:
    steps: list[Step] = []
    for stack in COMPOSE_STACKS:
        files = [a for f in stack for a in ("-f", f)]
        argv = [tool("docker"), "compose", "--env-file", env_file, *files, "config", "-q"]
        steps.append(
            Step(
                f"compose config {' + '.join(f.removeprefix('deploy/compose/') for f in stack)}",
                argv,
            )
        )
    return steps


def shell_test_steps() -> list[Step]:
    return [Step(f"shell {Path(t).name}", [tool("bash"), t]) for t in shell_tests()]


def node_step(files: Sequence[str]) -> Step:
    return Step("node tests", [tool("node"), "--test", *files])


def chunks(items: Sequence[str], size: int = 40) -> list[Sequence[str]]:
    """Keep each command under the Windows command-line limit."""
    return [items[i : i + size] for i in range(0, len(items), size)]


# --- Compose env -----------------------------------------------------------------------------

_REQUIRED_VAR = re.compile(r"\$\{([A-Z0-9_]+):\?")


def compose_placeholder_env() -> str:
    """Env-file text for `docker compose config`: .env.example plus placeholders.

    Every `${VAR:?}` the Compose files require gets a placeholder when .env.example leaves it
    empty. Values are fixtures only (no secrets): paths for *_ROOT/*_FILE, a word otherwise.
    """
    values: dict[str, str] = {}
    example = ROOT / COMPOSE_ENV_EXAMPLE
    if example.exists():
        for line in example.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    required: set[str] = set()
    for stack in COMPOSE_STACKS:
        for f in stack:
            required |= set(_REQUIRED_VAR.findall((ROOT / f).read_text(encoding="utf-8")))
    state = Path(tempfile.gettempdir(), "aura-ci-compose-state").as_posix()
    for name in sorted(required):
        if values.get(name):
            continue
        if name.endswith("_ROOT"):
            values[name] = state
        elif name.endswith("_FILE"):
            values[name] = f"{state}/{name.lower()}"
        else:
            values[name] = "ci-placeholder"
    return "".join(f"{k}={v}\n" for k, v in values.items())


# --- Skips -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Skip:
    test: str  # junit classname::name, e.g. services.aura-core.tests.test_x::test_y
    reason: str


def junit_skips(report: Path) -> list[Skip]:
    if not report.exists():
        return []
    skips: list[Skip] = []
    for case in ET.parse(report).getroot().iter("testcase"):
        skipped = case.find("skipped")
        if skipped is None or skipped.get("type") == "pytest.xfail":
            continue
        reason = skipped.get("message") or (skipped.text or "")
        skips.append(Skip(f"{case.get('classname', '')}::{case.get('name', '')}", reason))
    return skips


@dataclass(frozen=True)
class AllowedSkip:
    why: str
    test: str | None = None  # fnmatch pattern on Skip.test
    reason: str | None = None  # regex searched in Skip.reason

    def matches(self, skip: Skip) -> bool:
        if self.test and not fnmatch.fnmatchcase(skip.test, self.test):
            return False
        if self.reason and not re.search(self.reason, skip.reason):
            return False
        return bool(self.test or self.reason)


def load_allowed_skips(path: Path = ALLOWED_SKIPS) -> list[AllowedSkip]:
    import yaml  # dev dependency; only needed for --fail-on-skip

    data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    entries: list[AllowedSkip] = []
    for i, raw in enumerate(data.get("allowed") or []):
        if (
            not isinstance(raw, dict)
            or not raw.get("why")
            or not (raw.get("test") or raw.get("reason"))
        ):
            raise ValueError(f"{path.name} entry {i + 1}: needs `why` and `test` or `reason`")
        entries.append(AllowedSkip(why=raw["why"], test=raw.get("test"), reason=raw.get("reason")))
    return entries


def unexpected_skips(skips: Iterable[Skip], allowed: Sequence[AllowedSkip]) -> list[Skip]:
    return [s for s in skips if not any(a.matches(s) for a in allowed)]


# --- Running ---------------------------------------------------------------------------------


def run_steps(steps: Sequence[Step], dry_run: bool = False, fail_on_skip: bool = False) -> int:
    if not steps:
        print("No checks apply.")
        return 0
    if dry_run:
        print(f"Would run ({len(steps)}):")
        for step in steps:
            print(f"  [{step.label}] {step.display()}")
        return 0
    allowed = load_allowed_skips() if fail_on_skip else []
    failed: list[str] = []
    for step in steps:
        print(f"\n> [{step.label}] {step.display()}", flush=True)
        if step.junit:
            step.junit.parent.mkdir(parents=True, exist_ok=True)
        try:
            code = subprocess.run(
                step.argv, cwd=step.cwd, env={**os.environ, **step.env}
            ).returncode
        except OSError as exc:
            print(f"could not start {step.argv[0]}: {exc}", file=sys.stderr)
            code = 127
        if code != 0:
            failed.append(step.label)
        if fail_on_skip and step.junit:
            bad = unexpected_skips(junit_skips(step.junit), allowed)
            for skip in bad:
                print(f"UNEXPECTED SKIP {skip.test}: {skip.reason}", file=sys.stderr)
            if bad:
                print(
                    f"{len(bad)} skip(s) not in {rel(ALLOWED_SKIPS)} (--fail-on-skip).",
                    file=sys.stderr,
                )
                failed.append(f"{step.label} (skips)")
    if failed:
        print(f"\n{len(failed)} check(s) failed: {', '.join(failed)}", file=sys.stderr)
        return 1
    print("\nAll checks passed.")
    return 0
