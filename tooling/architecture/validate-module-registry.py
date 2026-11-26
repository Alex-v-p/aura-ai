#!/usr/bin/env python3
"""Validate the Aura module registry (modules.yaml) and dependency-rule schema.

Ownership is by root, not by file list: a Python file belongs to the registered
module whose dotted name is the longest prefix of the file's dotted name, so files
can move or be added inside a registered package without editing the registry.
Every Python file under `services/*/src` must have an owner, and every import from
one registered Python module into another must be a declared dependency.

`--write` (alias `--regenerate`) rewrites modules.yaml from the tree: it drops
Python modules whose root no longer exists, registers every new package directory,
derives `python_modules` and recomputes the Python dependencies from the real
imports. Hand-written fields (id, kind, public_api, non-Python dependencies and all
contract/frontend entries) are kept. Review the resulting diff: a new dependency
edge in modules.yaml is a new coupling. Forbidden edges are enforced separately by
validate-import-boundaries.py and validate-service-isolation.py.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import Any

import yaml
from common import ROOT, emit, read_yaml
from imports import file_imports, module_name, relative_posix, service_src_roots

MANIFEST = ROOT / "tooling" / "architecture" / "modules.yaml"
RULES = ROOT / "tooling" / "architecture" / "dependency-rules.yaml"
CHECK = "module-registry"
REQUIRED_FIELDS = ("id", "root", "kind", "public_api", "dependencies")
SUPPORTED_KINDS = {
    "service",
    "package",
    "python",
    "platform",
    "runtime",
    "domain",
    "provider",
    "bootstrap",
    "entrypoint",
    "frontend-shared",
    "frontend-feature",
    "generated-client",
    "openapi-contract",
    "event-contract",
}
RULE_RESTRICTIONS = (
    "policy",
    "forbidden_imports",
    "forbidden_import_prefixes",
    "forbidden_segments",
    "require_cross_domain_public_api",
)
METADATA = {
    "purpose": "Module roots of the repository and their dependency graph.",
    "ownership": "A Python file belongs to the module with the longest matching "
    "python_modules prefix; files may move inside a registered package freely.",
    "regenerate": "uv run python tooling/architecture/validate-module-registry.py --write",
}


# --- path helpers -------------------------------------------------------------


def _relative_path(value: Any, label: str) -> tuple[Path | None, list[str]]:
    if not isinstance(value, str) or not value.strip():
        return None, [f"{label} must be a non-empty relative path"]
    candidate = Path(value)
    if candidate.is_absolute() or ".." in candidate.parts:
        return None, [f"{label} must stay within the repository: {value!r}"]
    return candidate, []


def _resolved_path(repo_root: Path, value: Any, label: str) -> tuple[Path | None, list[str]]:
    relative, errors = _relative_path(value, label)
    if relative is None:
        return None, errors
    root = repo_root.resolve()
    resolved = (repo_root / relative).resolve()
    try:
        resolved.relative_to(root)
    except ValueError:
        return None, [f"{label} resolves outside the repository: {value!r}"]
    if not resolved.exists():
        errors.append(f"{label} does not exist: {value!r}")
    return resolved, errors


def _path_within(child: Path, parent: Path) -> bool:
    try:
        child.resolve().relative_to(parent.resolve())
    except ValueError:
        return False
    return True


def _python_files(root: Path) -> list[Path]:
    if root.is_file():
        return [root] if root.suffix == ".py" else []
    if not root.is_dir():
        return []
    return sorted(path for path in root.rglob("*.py") if "__pycache__" not in path.parts)


def _longest_owner(dotted: str, module_map: dict[str, str]) -> str | None:
    parts = dotted.split(".")
    for index in range(len(parts), 0, -1):
        owner = module_map.get(".".join(parts[:index]))
        if owner is not None:
            return owner
    return None


def _service_module_name(path: Path, repo_root: Path) -> str | None:
    """Dotted name of a path inside `services/*/src`, else None."""
    for _service, src in service_src_roots(repo_root):
        if _path_within(path, src):
            return module_name(path, src)
    return None


# --- manifest structure ---------------------------------------------------------


def _structure_errors(modules: list[Any], repo_root: Path) -> list[str]:
    errors: list[str] = []
    ids: set[str] = set()
    roots: dict[str, str] = {}
    declared: list[tuple[str, Any]] = []
    for index, module in enumerate(modules):
        location = f"modules[{index}]"
        if not isinstance(module, dict):
            errors.append(f"{location} must be a mapping")
            continue
        errors.extend(
            f"{location} missing required field {field}"
            for field in REQUIRED_FIELDS
            if field not in module
        )
        if "source_files" in module:
            errors.append(
                f"{location}.source_files is not supported: ownership follows the module root"
            )
        module_id = module.get("id")
        if not isinstance(module_id, str) or not module_id.strip():
            errors.append(f"{location}.id must be a non-empty string")
            module_id = f"<invalid-{index}>"
        elif module_id in ids:
            errors.append(f"duplicate module id: {module_id}")
        else:
            ids.add(module_id)
        kind = module.get("kind")
        if not isinstance(kind, str) or not kind.strip():
            errors.append(f"{location}.kind must be a non-empty string")
        elif kind not in SUPPORTED_KINDS:
            errors.append(f"{location}.kind is unsupported: {kind!r}")
        root_path, root_errors = _resolved_path(repo_root, module.get("root"), f"{location}.root")
        errors.extend(root_errors)
        public_path, public_errors = _resolved_path(
            repo_root, module.get("public_api"), f"{location}.public_api"
        )
        errors.extend(public_errors)
        if root_path is not None:
            normalized = relative_posix(root_path, repo_root)
            previous = roots.get(normalized)
            if previous is not None:
                errors.append(f"duplicate module root {normalized!r}: {previous} and {module_id}")
            else:
                roots[normalized] = str(module_id)
        if (
            root_path is not None
            and public_path is not None
            and not _path_within(public_path, root_path)
        ):
            errors.append(f"{location}.public_api must be within its module root")
        python_modules = module.get("python_modules", [])
        if not isinstance(python_modules, list) or any(
            not isinstance(value, str) or not value.strip() for value in python_modules
        ):
            errors.append(f"{location}.python_modules must be a list of non-empty strings")
        elif python_modules and root_path is not None and root_path.exists():
            expected = _service_module_name(root_path, repo_root)
            if expected is not None and python_modules[0] != expected:
                errors.append(
                    f"{location}.python_modules must start with {expected!r} "
                    f"(the module name of its root)"
                )
        dependencies = module.get("dependencies")
        if not isinstance(dependencies, list):
            errors.append(f"{location}.dependencies must be a list")
        else:
            declared.extend((str(module_id), dependency) for dependency in dependencies)
    for module_id, dependency in declared:
        if not isinstance(dependency, str) or dependency not in ids:
            errors.append(f"module {module_id} declares unknown dependency {dependency!r}")
        elif dependency == module_id:
            errors.append(f"module {module_id} cannot depend on itself")
    return errors


def _python_module_map(modules: list[Any]) -> tuple[dict[str, str], list[str]]:
    module_map: dict[str, str] = {}
    errors: list[str] = []
    for module in modules:
        if not isinstance(module, dict) or not isinstance(module.get("python_modules"), list):
            continue
        module_id = str(module.get("id"))
        for python_module in module["python_modules"]:
            if not isinstance(python_module, str):
                continue
            previous = module_map.get(python_module)
            if previous is not None and previous != module_id:
                errors.append(
                    f"duplicate Python module {python_module!r}: {previous} and {module_id}"
                )
            else:
                module_map[python_module] = module_id
    return module_map, errors


def _source_files(modules: list[Any], repo_root: Path) -> dict[Path, str]:
    """Map every Python file covered by a module root to its dotted module name."""
    entries: list[tuple[int, Path, str]] = []
    for module in modules:
        if not isinstance(module, dict):
            continue
        python_modules = module.get("python_modules")
        root_value = module.get("root")
        if not python_modules or not isinstance(root_value, str):
            continue
        declared = python_modules[0]
        root = (repo_root / root_value).resolve()
        if not isinstance(declared, str) or not root.exists() or not _path_within(root, repo_root):
            continue
        entries.append((len(root.parts), root, declared))
    files: dict[Path, str] = {}
    for _depth, root, declared in sorted(entries, key=lambda item: item[0]):
        for path in _python_files(root):
            if root.is_file():
                files[path] = declared
                continue
            relative = path.relative_to(root).with_suffix("")
            parts = list(relative.parts)
            if parts[-1] == "__init__":
                parts.pop()
            files[path] = ".".join([declared, *parts])
    return files


def import_graph(
    modules: list[Any], repo_root: Path
) -> tuple[dict[str, set[str]], dict[Path, str], list[str]]:
    """Return (module id -> imported module ids, file -> owner, errors)."""
    module_map, errors = _python_module_map(modules)
    tops = {name.split(".")[0] for name in module_map}
    graph: dict[str, set[str]] = {}
    owners: dict[Path, str] = {}
    for path, dotted in _source_files(modules, repo_root).items():
        owner = _longest_owner(dotted, module_map)
        if owner is None:
            continue
        owners[path] = owner
        refs, parse_errors = file_imports(path, dotted)
        display = relative_posix(path, repo_root)
        errors.extend(f"unable to resolve import in {display}: {error}" for error in parse_errors)
        edges = graph.setdefault(owner, set())
        for ref in refs:
            if ref.target.split(".")[0] not in tops:
                continue
            dependency = _longest_owner(ref.target, module_map)
            if dependency is None:
                errors.append(f"module {owner} imports unregistered Python module {ref.target}")
            elif dependency != owner:
                edges.add(dependency)
    return graph, owners, errors


def validate_manifest(document: Any, repo_root: Path = ROOT) -> list[str]:
    if not isinstance(document, dict):
        return ["manifest must be a mapping"]
    errors: list[str] = []
    if document.get("version") != 1:
        errors.append("manifest version must be 1")
    modules = document.get("modules")
    if not isinstance(modules, list) or not modules:
        return errors + ["modules must be a non-empty list"]
    errors.extend(_structure_errors(modules, repo_root))
    graph, owners, graph_errors = import_graph(modules, repo_root)
    errors.extend(graph_errors)
    declared = {
        str(module.get("id")): set(module.get("dependencies") or [])
        for module in modules
        if isinstance(module, dict) and isinstance(module.get("dependencies"), list)
    }
    for module_id, targets in graph.items():
        for dependency in sorted(targets - declared.get(module_id, set())):
            errors.append(
                f"module {module_id} imports {dependency} without declaring the dependency "
                "(run validate-module-registry.py --write and review the diff)"
            )
    python_ids = set(_python_module_map(modules)[0].values())
    for module_id in sorted(set(graph) & python_ids):
        unused = (declared.get(module_id, set()) & python_ids) - graph[module_id]
        for dependency in sorted(unused):
            errors.append(
                f"module {module_id} declares dependency {dependency} it does not import "
                "(run validate-module-registry.py --write)"
            )
    for _service, src in service_src_roots(repo_root):
        for path in _python_files(src):
            if path.resolve() not in owners and path not in owners:
                errors.append(
                    f"Python source {relative_posix(path, repo_root)} has no registry owner; "
                    "register its package (validate-module-registry.py --write)"
                )
    return sorted(set(errors))


# --- dependency rules schema ------------------------------------------------------


def validate_dependency_rules(document: Any) -> list[str]:
    if not isinstance(document, dict):
        return ["dependency rules must be a mapping"]
    rules = document.get("rules")
    if not isinstance(rules, list) or not rules:
        return ["dependency rules must contain a non-empty rules list"]
    errors: list[str] = []
    ids: set[str] = set()
    for index, rule in enumerate(rules):
        location = f"rules[{index}]"
        if not isinstance(rule, dict):
            errors.append(f"{location} must be a mapping")
            continue
        rule_id = rule.get("id")
        source = rule.get("source")
        if not isinstance(rule_id, str) or not rule_id.strip():
            errors.append(f"{location}.id must be a non-empty string")
        elif rule_id in ids:
            errors.append(f"duplicate dependency rule id: {rule_id}")
        else:
            ids.add(rule_id)
        if not isinstance(source, str) or not source.strip():
            errors.append(f"{location}.source must be a non-empty path pattern")
        elif Path(source).is_absolute() or ".." in Path(source).parts:
            errors.append(f"{location}.source must be repository-relative and nonescaping")
        if not any(key in rule for key in RULE_RESTRICTIONS):
            errors.append(f"{location} must declare a policy or restriction")
        if "policy" in rule and (not isinstance(rule["policy"], str) or not rule["policy"].strip()):
            errors.append(f"{location}.policy must be a non-empty string")
        for key in (
            "forbidden_imports",
            "forbidden_import_prefixes",
            "forbidden_segments",
            "exclude",
        ):
            if key in rule and (
                not isinstance(rule[key], list)
                or not rule[key]
                or any(not isinstance(value, str) or not value.strip() for value in rule[key])
            ):
                errors.append(f"{location}.{key} must be a non-empty list of strings")
        if "require_cross_domain_public_api" in rule and not isinstance(
            rule["require_cross_domain_public_api"], bool
        ):
            errors.append(f"{location}.require_cross_domain_public_api must be boolean")
        if "forbidden_segments" in rule and rule.get("require_cross_domain_public_api") is not True:
            errors.append(f"{location}.forbidden_segments needs require_cross_domain_public_api")
        if "domain_depth" in rule and (
            not isinstance(rule["domain_depth"], int) or rule["domain_depth"] < 1
        ):
            errors.append(f"{location}.domain_depth must be a positive integer")
        exceptions = rule.get("exceptions")
        if exceptions is not None:
            if not isinstance(exceptions, list) or not exceptions:
                errors.append(f"{location}.exceptions must be a non-empty list")
            else:
                for number, item in enumerate(exceptions):
                    if not isinstance(item, dict) or any(
                        not isinstance(item.get(field), str) or not item[field].strip()
                        for field in ("path", "import", "reason")
                    ):
                        errors.append(
                            f"{location}.exceptions[{number}] needs path, import and reason"
                        )
    return sorted(set(errors))


def check(
    manifest_path: Path = MANIFEST, rules_path: Path = RULES, repo_root: Path = ROOT
) -> list[str]:
    errors: list[str] = []
    try:
        manifest = read_yaml(manifest_path)
    except Exception as exc:
        errors.append(f"unable to read module registry: {exc}")
        manifest = None
    try:
        rules = read_yaml(rules_path)
    except Exception as exc:
        errors.append(f"unable to read dependency rules: {exc}")
        rules = None
    errors.extend(validate_manifest(manifest, repo_root))
    errors.extend(validate_dependency_rules(rules))
    return sorted(set(errors))


# --- regenerate --------------------------------------------------------------------


def _infer_kind(dotted: str) -> str:
    parts = dotted.split(".")[1:]
    if not parts:
        return "package"
    return {
        "domains": "domain",
        "providers": "provider",
        "entrypoints": "entrypoint",
        "bootstrap": "bootstrap",
        "platform": "platform",
        "runtime": "runtime",
    }.get(parts[0], "package")


def _new_package_entry(service: str, directory: Path, src: Path, repo_root: Path) -> dict[str, Any]:
    dotted = module_name(directory / "__init__.py", src)
    rest = dotted.split(".")[1:]
    identifier = f"{service}.{'.'.join(rest).replace('_', '-')}" if rest else f"{service}.package"
    public = directory / "public.py"
    return {
        "id": identifier,
        "root": relative_posix(directory, repo_root),
        "kind": _infer_kind(dotted),
        "public_api": relative_posix(
            public if public.is_file() else directory / "__init__.py", repo_root
        ),
        "python_modules": [dotted],
        "dependencies": [],
    }


def regenerate(document: Any, repo_root: Path = ROOT) -> dict[str, Any]:
    """Return a manifest rebuilt from the tree, keeping hand-written fields."""
    if not isinstance(document, dict) or not isinstance(document.get("modules"), list):
        raise ValueError("manifest must be a mapping with a modules list")
    src_roots = service_src_roots(repo_root)
    modules: list[dict[str, Any]] = []
    removed: set[str] = set()
    for module in document["modules"]:
        if not isinstance(module, dict):
            continue
        module = {key: value for key, value in module.items() if key != "source_files"}
        root = repo_root / str(module.get("root", ""))
        in_service_src = any(_path_within(root, src) for _service, src in src_roots)
        if in_service_src and root.name == "__init__.py":
            root = root.parent
            module["root"] = relative_posix(root, repo_root)
        if in_service_src and not root.exists():
            removed.add(str(module.get("id")))
            continue
        if in_service_src:
            derived = _service_module_name(root.resolve(), repo_root)
            extra = [
                name
                for name in module.get("python_modules") or []
                if name != derived and _longest_owner_exists(name, repo_root)
            ]
            module["python_modules"] = [derived, *extra]
            public = repo_root / str(module.get("public_api", ""))
            if not public.exists() or not _path_within(public, root):
                module["public_api"] = relative_posix(
                    root / "__init__.py" if root.is_dir() else root, repo_root
                )
        modules.append(module)
    known_roots = {(repo_root / str(module["root"])).resolve() for module in modules}
    ids = {str(module["id"]) for module in modules}
    for service, src in src_roots:
        for init in sorted(src.rglob("__init__.py")):
            directory = init.parent.resolve()
            if "__pycache__" in directory.parts or directory in known_roots:
                continue
            entry = _new_package_entry(service, directory, src, repo_root)
            while entry["id"] in ids:
                entry["id"] = f"{entry['id']}-package"
            ids.add(entry["id"])
            modules.append(entry)
            known_roots.add(directory)
    python_ids = {str(module["id"]) for module in modules if module.get("python_modules")}
    graph, _owners, _errors = import_graph(modules, repo_root)
    for module in modules:
        module_id = str(module["id"])
        kept = [
            dependency
            for dependency in module.get("dependencies") or []
            if dependency not in python_ids and dependency not in removed and dependency in ids
        ]
        computed = sorted(graph.get(module_id, set()) - {module_id})
        module["dependencies"] = sorted(set(kept)) + computed
    return {"version": 1, "metadata": dict(METADATA), "modules": modules}


def _longest_owner_exists(dotted: str, repo_root: Path) -> bool:
    """True when the dotted module still exists as a file or package in a service."""
    parts = dotted.split(".")
    for _service, src in service_src_roots(repo_root):
        base = src.joinpath(*parts)
        if base.with_suffix(".py").is_file() or (base / "__init__.py").is_file():
            return True
    return False


HEADER = (
    "# Module registry. Generated layout; edit ids, kinds and public_api by hand, then run\n"
    "#   uv run python tooling/architecture/validate-module-registry.py --write\n"
    "# to refresh python_modules, new packages and Python dependencies from the tree.\n"
)


def write_manifest(document: dict[str, Any], path: Path) -> None:
    text = yaml.safe_dump(document, sort_keys=False, allow_unicode=True, width=100)
    path.write_text(HEADER + text, encoding="utf-8", newline="\n")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", type=Path, default=MANIFEST)
    parser.add_argument("--rules", type=Path, default=RULES)
    parser.add_argument(
        "--write",
        "--regenerate",
        dest="write",
        action="store_true",
        help="rewrite the manifest from the tree before validating it",
    )
    args = parser.parse_args()
    try:
        manifest_display = args.manifest.resolve().relative_to(ROOT.resolve()).as_posix()
    except ValueError:
        manifest_display = str(args.manifest)
    if args.write:
        try:
            write_manifest(regenerate(read_yaml(args.manifest), ROOT), args.manifest)
        except Exception as exc:
            return emit(
                "failed",
                CHECK,
                [f"unable to regenerate module registry: {exc}"],
                module_registry=manifest_display,
            )
    errors = check(args.manifest, args.rules, ROOT)
    return emit(
        "failed" if errors else "passed",
        CHECK,
        errors or ["Module roots and dependency rules are valid."],
        module_registry=manifest_display,
    )


if __name__ == "__main__":
    raise SystemExit(main())
