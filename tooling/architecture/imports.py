"""AST import resolver shared by the Python boundary validators.

The resolver turns every import statement of a Python source file into absolute
dotted targets:

- ``import a.b as c`` yields ``a.b``;
- ``from a import b`` yields ``a`` and ``a.b`` (``b`` may be a submodule, so both
  are reported and rules match either);
- relative imports (``from ..x import y``) are resolved against the module's own
  dotted name, which is derived from its path under ``services/*/src``;
- ``importlib.import_module("a.b")`` and ``__import__("a.b")`` with a literal
  string are reported too.

Imports inside ``if TYPE_CHECKING:`` blocks are still counted: a type-only
dependency still couples the two modules and would become a runtime import as
soon as someone moves it. They carry ``type_checking=True`` so messages can say so.
"""

from __future__ import annotations

import ast
import fnmatch
import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = Path("services")


@dataclass(frozen=True)
class ImportRef:
    """One resolved import target of a source file."""

    target: str
    lineno: int
    type_checking: bool = False

    def describe(self) -> str:
        suffix = " (TYPE_CHECKING)" if self.type_checking else ""
        return f"{self.target} at line {self.lineno}{suffix}"


@dataclass(frozen=True)
class PythonSource:
    """A Python file inside a service ``src`` tree with its dotted module name."""

    path: Path
    module: str
    service: str
    package_root: Path

    @property
    def is_package(self) -> bool:
        return self.path.name == "__init__.py"


def module_name(path: Path, src_root: Path) -> str:
    """Return the dotted module name of ``path`` relative to ``src_root``."""
    relative = path.resolve().relative_to(src_root.resolve()).with_suffix("")
    parts = list(relative.parts)
    if parts and parts[-1] == "__init__":
        parts.pop()
    return ".".join(parts)


def service_src_roots(repo_root: Path = ROOT) -> list[tuple[str, Path]]:
    """Return ``(service_name, src_dir)`` for every service with a ``src`` tree."""
    services = repo_root / SERVICES_DIR
    if not services.is_dir():
        return []
    return [
        (service.name, service / "src")
        for service in sorted(services.iterdir())
        if (service / "src").is_dir()
    ]


def iter_service_sources(repo_root: Path = ROOT) -> Iterator[PythonSource]:
    """Yield every Python file under ``services/*/src`` in a stable order."""
    for service, src in service_src_roots(repo_root):
        for package_root in sorted(child for child in src.iterdir() if child.is_dir()):
            if not (package_root / "__init__.py").is_file():
                continue
            for path in sorted(package_root.rglob("*.py")):
                if "__pycache__" in path.parts:
                    continue
                yield PythonSource(path, module_name(path, src), service, package_root)


def _is_type_checking_test(node: ast.expr) -> bool:
    if isinstance(node, ast.Name):
        return node.id == "TYPE_CHECKING"
    if isinstance(node, ast.Attribute):
        return node.attr == "TYPE_CHECKING"
    return False


def _resolve_relative(
    module: str, is_package: bool, level: int, name: str | None
) -> tuple[str | None, str | None]:
    package_parts = module.split(".") if module else []
    if not is_package:
        package_parts = package_parts[:-1]
    ascend = level - 1
    if ascend >= len(package_parts):
        return None, f"relative import level {level} escapes module package of {module or '<root>'}"
    base = ".".join(package_parts[: len(package_parts) - ascend])
    return (f"{base}.{name}" if name else base), None


def _dynamic_import_target(node: ast.Call) -> str | None:
    func = node.func
    is_import_module = (isinstance(func, ast.Attribute) and func.attr == "import_module") or (
        isinstance(func, ast.Name) and func.id in {"import_module", "__import__"}
    )
    if not is_import_module or not node.args:
        return None
    first = node.args[0]
    if isinstance(first, ast.Constant) and isinstance(first.value, str) and first.value:
        if first.value.startswith("."):
            return None
        return first.value
    return None


class _Collector(ast.NodeVisitor):
    def __init__(self, module: str | None, is_package: bool) -> None:
        self.module = module
        self.is_package = is_package
        self.refs: list[ImportRef] = []
        self.errors: list[str] = []
        self._type_checking_depth = 0

    def _add(self, target: str, node: ast.AST) -> None:
        self.refs.append(
            ImportRef(target, getattr(node, "lineno", 0), self._type_checking_depth > 0)
        )

    def visit_If(self, node: ast.If) -> None:
        if _is_type_checking_test(node.test):
            self._type_checking_depth += 1
            for child in node.body:
                self.visit(child)
            self._type_checking_depth -= 1
            for child in node.orelse:
                self.visit(child)
            return
        self.generic_visit(node)

    def visit_Import(self, node: ast.Import) -> None:
        for alias in node.names:
            self._add(alias.name, node)

    def visit_ImportFrom(self, node: ast.ImportFrom) -> None:
        if node.level == 0:
            base = node.module or ""
        else:
            if self.module is None:
                self.errors.append(
                    f"line {node.lineno}: relative import without a known module name"
                )
                return
            resolved, error = _resolve_relative(
                self.module, self.is_package, node.level, node.module
            )
            if resolved is None:
                self.errors.append(f"line {node.lineno}: {error}")
                return
            base = resolved
        if not base:
            return
        self._add(base, node)
        for alias in node.names:
            if alias.name != "*":
                self._add(f"{base}.{alias.name}", node)

    def visit_Call(self, node: ast.Call) -> None:
        target = _dynamic_import_target(node)
        if target is not None:
            self._add(target, node)
        self.generic_visit(node)


def parse_imports(
    source: str, module: str | None = None, *, is_package: bool = False
) -> tuple[list[ImportRef], list[str]]:
    """Resolve the imports of ``source``; ``module`` is its dotted name."""
    try:
        tree = ast.parse(source)
    except SyntaxError as exc:
        return [], [f"syntax error: {exc.msg} (line {exc.lineno})"]
    collector = _Collector(module, is_package)
    collector.visit(tree)
    return collector.refs, collector.errors


def file_imports(
    path: Path, module: str | None = None, *, is_package: bool | None = None
) -> tuple[list[ImportRef], list[str]]:
    """Resolve the imports of the file at ``path``."""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        return [], [f"unable to read {path}: {exc}"]
    package = path.name == "__init__.py" if is_package is None else is_package
    return parse_imports(text, module, is_package=package)


def matches_prefix(target: str, prefix: str) -> bool:
    """True when dotted ``target`` is ``prefix`` or inside it."""
    return target == prefix or target.startswith(prefix + ".")


def path_glob_matches(path: str, pattern: str) -> bool:
    """Match a repo-relative POSIX path against a ``dir/**`` or fnmatch pattern."""
    candidate = path.replace("\\", "/").strip("/")
    rule = pattern.replace("\\", "/").strip("/")
    if rule.endswith("/**"):
        root = rule[:-3].rstrip("/")
        return candidate == root or candidate.startswith(root + "/")
    if not any(char in rule for char in "*?["):
        return candidate == rule
    return fnmatch.fnmatchcase(candidate, rule)


def relative_posix(path: Path, repo_root: Path = ROOT) -> str:
    try:
        return path.resolve().relative_to(repo_root.resolve()).as_posix()
    except ValueError:
        return path.as_posix()


def count_code_lines(text: str) -> int:
    """Count physical lines of a file (the size ratchet unit)."""
    return len(text.splitlines())


# --- Dependency-rule engine (dependency-rules.yaml) -------------------------

PYTHON_RULE_KEYS = ("forbidden_imports", "forbidden_segments")


def dotted_pattern_matches(target: str, pattern: str) -> bool:
    """True when ``target`` or one of its parent modules matches ``pattern``.

    ``*`` matches one dotted segment and ``**`` matches one or more segments.
    A pattern without wildcards is a plain prefix (``a.b`` matches ``a.b.c``).
    """
    if "*" not in pattern:
        return matches_prefix(target, pattern)
    expression = _dotted_regex(pattern)
    parts = target.split(".")
    return any(expression.fullmatch(".".join(parts[:end])) for end in range(1, len(parts) + 1))


def _dotted_regex(pattern: str) -> re.Pattern[str]:
    pieces = []
    for segment in pattern.split("."):
        if segment == "**":
            pieces.append(r"[^.]+(?:\.[^.]+)*")
        else:
            pieces.append(re.escape(segment).replace(r"\*", r"[^.]*"))
    return re.compile(r"\.".join(pieces))


@dataclass(frozen=True)
class Violation:
    rule: str
    path: str
    ref: ImportRef
    detail: str

    def message(self) -> str:
        return f"[{self.rule}] {self.path} {self.detail}: {self.ref.describe()}"


def _rule_applies(rule: dict[str, Any], path: str) -> bool:
    if not path_glob_matches(path, str(rule.get("source", ""))):
        return False
    return not any(path_glob_matches(path, str(pattern)) for pattern in rule.get("exclude", []))


def _domain_of(module: str, package: str, depth: int) -> tuple[str, ...] | None:
    if not matches_prefix(module, package) or module == package:
        return None
    rest = module[len(package) + 1 :].split(".")
    if len(rest) < depth:
        return None
    return tuple(rest[:depth])


def rule_violations(
    rule: dict[str, Any], path: str, module: str | None, refs: Iterable[ImportRef]
) -> list[Violation]:
    """Return the violations of one rule for one file, before exceptions."""
    if not _rule_applies(rule, path):
        return []
    rule_id = str(rule.get("id"))
    found: list[Violation] = []
    for pattern in rule.get("forbidden_imports", []) or []:
        for ref in refs:
            if dotted_pattern_matches(ref.target, str(pattern)):
                found.append(Violation(rule_id, path, ref, f"imports forbidden {pattern}"))
    segments = {str(value).strip("/") for value in rule.get("forbidden_segments", []) or []}
    if segments and module is not None:
        package = str(rule.get("domain_package", "aura_core.domains"))
        depth = int(rule.get("domain_depth", 1))
        own = _domain_of(module, package, depth)
        for ref in refs:
            other = _domain_of(ref.target, package, depth)
            if other is None or other == own:
                continue
            tail = ref.target[len(package) + 1 :].split(".")[depth:]
            if segments.intersection(tail):
                found.append(
                    Violation(
                        rule_id,
                        path,
                        ref,
                        f"imports private internals of domain {'.'.join(other)}",
                    )
                )
    unique: dict[tuple[str, str, int], Violation] = {}
    for violation in found:
        unique.setdefault((violation.detail, violation.ref.target, violation.ref.lineno), violation)
    return list(unique.values())


def _collapse(violations: list[Violation]) -> list[Violation]:
    """Drop ``from a import b`` duplicates: per rule, file and line keep the outermost target."""
    groups: dict[tuple[str, str, int], list[Violation]] = {}
    for violation in sorted(violations, key=lambda item: len(item.ref.target)):
        kept = groups.setdefault((violation.rule, violation.path, violation.ref.lineno), [])
        if not any(matches_prefix(violation.ref.target, item.ref.target) for item in kept):
            kept.append(violation)
    return [violation for kept in groups.values() for violation in kept]


def evaluate_rules(
    rules: list[dict[str, Any]],
    files: Iterable[tuple[str, str | None, list[ImportRef]]],
) -> list[str]:
    """Evaluate rules over ``(repo_path, module, refs)`` and apply rule exceptions.

    Returns sorted messages: violations not covered by an exception, and exceptions
    that no longer match any import (stale exceptions must be deleted).
    """
    messages: list[str] = []
    used: set[tuple[int, int]] = set()
    entries = list(files)
    for rule_index, rule in enumerate(rules):
        exceptions = [item for item in rule.get("exceptions", []) or [] if isinstance(item, dict)]
        for path, module, refs in entries:
            for violation in _collapse(rule_violations(rule, path, module, refs)):
                covered = False
                for exception_index, exception in enumerate(exceptions):
                    if path_glob_matches(path, str(exception.get("path", ""))) and (
                        dotted_pattern_matches(violation.ref.target, str(exception.get("import")))
                    ):
                        used.add((rule_index, exception_index))
                        covered = True
                if not covered:
                    messages.append(violation.message())
        for exception_index, exception in enumerate(exceptions):
            if (rule_index, exception_index) not in used:
                messages.append(
                    f"[{rule.get('id')}] stale exception {exception.get('path')} -> "
                    f"{exception.get('import')}: it matches no import any more; delete it"
                )
    return sorted(set(messages))


def python_rules(document: Any, *, service_rules: bool) -> list[dict[str, Any]]:
    """Select Python import rules: ``service.*`` ids or every other enforced rule."""
    if not isinstance(document, dict) or not isinstance(document.get("rules"), list):
        raise ValueError("dependency rules must be a mapping with a rules list")
    selected = []
    for rule in document["rules"]:
        if not isinstance(rule, dict) or not any(key in rule for key in PYTHON_RULE_KEYS):
            continue
        is_service = str(rule.get("id", "")).startswith("service.")
        if is_service == service_rules:
            selected.append(rule)
    return selected
