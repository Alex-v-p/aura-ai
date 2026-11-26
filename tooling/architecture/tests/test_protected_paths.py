from __future__ import annotations

import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import yaml
from gitrepo import ROOT, commit, git, init_repo, load

PROTECTED = load("validate-protected-paths.py")
RUN_V1 = "contracts/events/runs/v1/run.json"
THRESHOLDS = "evaluations/research/release-thresholds.yaml"
MANIFEST = "tooling/architecture/protected-paths.yaml"
RATCHET = "tooling/architecture/size-ratchet.yaml"
RULES = "tooling/architecture/dependency-rules.yaml"
SKIPS = "tooling/ci/allowed-skips.yaml"

RATCHET_BASE = yaml.safe_dump(
    {"module_max_lines": 1000, "ceilings": {"files": {"a.py": 1500, "b.py": 1200}}}
)
RULES_BASE = yaml.safe_dump(
    {
        "rules": [
            {
                "id": "r1",
                "source": "src/**",
                "forbidden_imports": ["x"],
                "exceptions": [{"path": "src/a.py", "import": "x", "reason": "legacy"}],
            }
        ]
    }
)
SKIPS_BASE = yaml.safe_dump(
    {
        "allowed": [
            {"reason": "valkey", "why": "no service"},
            {"reason": "nats", "why": "no service"},
        ]
    }
)


def run(root: Path, *argv: str) -> tuple[int, dict]:
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = PROTECTED.main(list(argv), root=root)
    return code, json.loads(out.getvalue())


class ProtectedPathsTests(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.root = init_repo(Path(self._dir.name))
        commit(
            self.root,
            "init",
            {
                RUN_V1: "{}\n",
                THRESHOLDS: "min: 0.9\n",
                "docs/readme.md": "x\n",
                RATCHET: RATCHET_BASE,
                RULES: RULES_BASE,
                SKIPS: SKIPS_BASE,
                "contracts/tests/test_x.py": "x = 1\n",
            },
        )
        git(self.root, "branch", "base")
        self._env = mock.patch.dict(os.environ, {PROTECTED.ENV_ACK: "", "CI": "", "CHECK_BASE": ""})
        self._env.start()

    def tearDown(self):
        self._env.stop()
        self._dir.cleanup()

    def check(self, *extra: str) -> tuple[int, dict]:
        return run(self.root, "--base", "base", *extra)

    def failed_paths(self, payload: dict) -> list[str]:
        return [m.split(":", 1)[0] for m in payload["messages"] if "without acknowledgement" in m]

    # --- what is protected ---------------------------------------------------------------

    def test_unprotected_change_passes(self):
        commit(self.root, "docs", {"docs/readme.md": "y\n"})
        code, payload = self.check()
        self.assertEqual((0, "passed"), (code, payload["status"]))

    def test_contract_and_threshold_edits_need_ack(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n', THRESHOLDS: "min: 0.1\n"})
        code, payload = self.check()
        self.assertEqual(1, code)
        self.assertEqual({RUN_V1, THRESHOLDS}, set(self.failed_paths(payload)))

    def test_rule_files_and_guardrails_are_protected(self):
        files = {
            "tooling/architecture/check.py": "x\n",
            "tooling/ci/verify_all.py": "x\n",
            ".github/workflows/ci.yml": "on: push\n",
            ".github/CODEOWNERS": "* @owner\n",
            ".claude/hooks/guard.mjs": "x\n",
            "CLAUDE.md": "x\n",
            "services/aura-core/CLAUDE.md": "x\n",
            "docs/adr/0099-x.md": "x\n",
        }
        commit(self.root, "rules", files)
        code, payload = self.check()
        self.assertEqual(1, code)
        self.assertEqual(set(files), set(self.failed_paths(payload)))

    def test_uncommitted_threshold_edit_needs_ack(self):
        (self.root / THRESHOLDS).write_text("min: 0\n", encoding="utf-8")
        self.assertEqual(1, self.check()[0])

    def test_patterns_are_read_at_the_merge_base(self):
        # At the base the manifest protects extra/**; the branch drops that pattern and edits
        # extra/rule.txt in the same change. The base's pattern still applies.
        commit(
            self.root,
            "manifest",
            {MANIFEST: yaml.safe_dump({"protected": ["extra/**"]}), "extra/rule.txt": "a\n"},
        )
        git(self.root, "branch", "-f", "base")
        commit(
            self.root,
            "drop pattern\n\nProtected-Change-Ack: tooling/** -- manifest edit approved",
            {MANIFEST: yaml.safe_dump({"protected": ["docs/never/**"]}), "extra/rule.txt": "b\n"},
        )
        code, payload = self.check()
        self.assertEqual(1, code)
        self.assertEqual(["extra/rule.txt"], self.failed_paths(payload))

    def test_builtin_floor_applies_without_a_manifest(self):
        self.assertTrue(
            set(PROTECTED.BUILTIN_PROTECTED) <= set(PROTECTED.protected_patterns(None, self.root))
        )

    def test_repository_manifest_matches_builtin_floor(self):
        manifest = yaml.safe_load((ROOT / MANIFEST).read_text(encoding="utf-8"))["protected"]
        self.assertTrue(set(PROTECTED.BUILTIN_PROTECTED) <= set(manifest))

    # --- acknowledgements ----------------------------------------------------------------

    def test_trailer_acknowledges_only_the_paths_it_names(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n', THRESHOLDS: "min: 0.1\n"})
        commit(self.root, "ack\n\nProtected-Change-Ack: contracts/** -- run contract approved")
        code, payload = self.check()
        self.assertEqual(1, code)
        self.assertEqual([THRESHOLDS], self.failed_paths(payload))
        commit(
            self.root, "ack2\n\nProtected-Change-Ack: evaluations/**/*threshold*.yaml -- approved"
        )
        code, payload = self.check()
        self.assertEqual((0, "passed"), (code, payload["status"]))
        self.assertIn("run contract approved", payload["messages"][0])

    def test_catch_all_scopes_are_ignored(self):
        for scope in ("**", "*/**", "**/*", "*", "/**/", "?*/**"):
            self.assertTrue(PROTECTED.too_broad(scope), scope)
        for scope in (
            "contracts/**",
            "tooling/ci/**",
            "**/CLAUDE.md",
            "CLAUDE.md",
            "evaluations/**/*threshold*.yaml",
        ):
            self.assertFalse(PROTECTED.too_broad(scope), scope)
        commit(
            self.root,
            "edit\n\nProtected-Change-Ack: ** -- everything approved",
            {RUN_V1: '{"a": 1}\n'},
        )
        self.assertEqual(1, self.check()[0])
        commit(self.root, "again\n\nProtected-Change-Ack: */**, **/* -- everything approved")
        self.assertEqual(1, self.check()[0])
        commit(
            self.root, "scoped\n\nProtected-Change-Ack: **, contracts/** -- run contract approved"
        )
        self.assertEqual(0, self.check()[0])

    def test_trailer_without_scope_does_not_count(self):
        commit(self.root, "edit\n\nProtected-Change-Ack: approved by owner", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, self.check()[0])

    def test_empty_trailer_does_not_count(self):
        commit(self.root, "edit\n\nProtected-Change-Ack:", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, self.check()[0])

    def test_trailer_before_base_does_not_count(self):
        commit(self.root, "old ack\n\nProtected-Change-Ack: contracts/** -- old")
        git(self.root, "branch", "-f", "base")
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, self.check()[0])

    def test_ci_ignores_trailers(self):
        commit(
            self.root,
            "edit\n\nProtected-Change-Ack: contracts/** -- self-approved",
            {RUN_V1: '{"a": 1}\n'},
        )
        with mock.patch.dict(os.environ, {"CI": "true"}):
            code, payload = self.check()
        self.assertEqual(1, code)
        self.assertIn("trailers are ignored", payload["messages"][-1])

    def test_ci_accepts_the_label_environment(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        with mock.patch.dict(os.environ, {"CI": "true", PROTECTED.ENV_ACK: "PR #3 labelled"}):
            self.assertEqual(0, self.check()[0])

    # --- exemptions ----------------------------------------------------------------------

    def test_new_contract_version_directory_passes_without_ack(self):
        commit(self.root, "v2", {"contracts/events/runs/v2/run.json": "{}\n"})
        code, payload = self.check()
        self.assertEqual((0, "passed"), (code, payload["status"]))
        self.assertIn("new contract version", payload["messages"][1])

    def test_new_version_dir_outside_a_contract_family_needs_ack(self):
        commit(
            self.root,
            "sneaky",
            {
                "contracts/tests/v2/test_y.py": "x\n",
                "contracts/openapi/v9/spec.yaml": "x\n",
                "contracts/newfam/v1/a.json": "{}\n",
            },
        )
        code, payload = self.check()
        self.assertEqual(1, code)
        self.assertEqual(3, len(self.failed_paths(payload)))

    def test_new_file_in_existing_version_needs_ack(self):
        commit(self.root, "add", {"contracts/events/runs/v1/extra.json": "{}\n"})
        self.assertEqual(1, self.check()[0])

    def test_deleting_a_contract_version_needs_ack(self):
        git(self.root, "rm", "-q", RUN_V1)
        commit(self.root, "delete")
        self.assertEqual(1, self.check()[0])

    def test_ratchet_may_tighten_without_ack(self):
        commit(
            self.root,
            "tighten",
            {
                RATCHET: yaml.safe_dump(
                    {"module_max_lines": 900, "ceilings": {"files": {"a.py": 1400}}}
                )
            },
        )
        code, payload = self.check()
        self.assertEqual((0, "passed"), (code, payload["status"]))

    def test_ratchet_raise_or_new_entry_needs_ack(self):
        for document in (
            {"module_max_lines": 1000, "ceilings": {"files": {"a.py": 1600, "b.py": 1200}}},
            {
                "module_max_lines": 1000,
                "ceilings": {"files": {"a.py": 1500, "b.py": 1200, "c.py": 1100}},
            },
            {"module_max_lines": 1200, "ceilings": {"files": {"a.py": 1500, "b.py": 1200}}},
        ):
            (self.root / RATCHET).write_text(yaml.safe_dump(document), encoding="utf-8")
            self.assertEqual(1, self.check()[0], document)

    def test_dependency_rules_may_only_drop_exceptions_or_add_rules(self):
        tightened = yaml.safe_load(RULES_BASE)
        tightened["rules"][0]["exceptions"] = []
        tightened["rules"].append({"id": "r2", "source": "src/**", "forbidden_imports": ["y"]})
        (self.root / RULES).write_text(yaml.safe_dump(tightened), encoding="utf-8")
        self.assertEqual(0, self.check()[0])
        loosened = yaml.safe_load(RULES_BASE)
        loosened["rules"][0]["exceptions"].append(
            {"path": "src/b.py", "import": "x", "reason": "new"}
        )
        (self.root / RULES).write_text(yaml.safe_dump(loosened), encoding="utf-8")
        self.assertEqual(1, self.check()[0])
        loosened = yaml.safe_load(RULES_BASE)
        loosened["rules"][0]["forbidden_imports"] = []
        (self.root / RULES).write_text(yaml.safe_dump(loosened), encoding="utf-8")
        self.assertEqual(1, self.check()[0])
        (self.root / RULES).write_text(yaml.safe_dump({"rules": []}), encoding="utf-8")
        self.assertEqual(1, self.check()[0])

    def test_allowed_skips_may_only_shrink(self):
        shrunk = yaml.safe_load(SKIPS_BASE)
        shrunk["allowed"].pop()
        (self.root / SKIPS).write_text(yaml.safe_dump(shrunk), encoding="utf-8")
        self.assertEqual(0, self.check()[0])
        grown = yaml.safe_load(SKIPS_BASE)
        grown["allowed"].append({"reason": "postgres", "why": "sneaky"})
        (self.root / SKIPS).write_text(yaml.safe_dump(grown), encoding="utf-8")
        self.assertEqual(1, self.check()[0])

    # --- base resolution -----------------------------------------------------------------

    def test_raw_sha_base(self):
        base_sha = git(self.root, "rev-parse", "base").strip()
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, run(self.root, "--base", base_sha)[0])

    def test_missing_base_falls_back_visibly_locally(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        code, payload = run(self.root, "--base", "0" * 40)
        self.assertEqual((1, "failed"), (code, payload["status"]))
        self.assertIn("fell back to HEAD~1", payload["messages"][0])

    def test_strict_base_fails_instead_of_falling_back(self):
        commit(self.root, "docs", {"docs/readme.md": "y\n"})
        code, payload = run(self.root, "--base", "0" * 40, "--strict-base")
        self.assertEqual((1, "failed"), (code, payload["status"]))
        self.assertIn("strict", payload["messages"][0])

    def test_check_base_environment_is_the_default(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        with mock.patch.dict(os.environ, {"CHECK_BASE": "base"}):
            code, payload = run(self.root)
        self.assertEqual(1, code)
        self.assertIn("base base", payload["messages"][0])

    def test_no_base_at_all_skips_visibly(self):
        with tempfile.TemporaryDirectory() as directory:
            root = init_repo(Path(directory))
            commit(root, "only", {"contracts/x/v1/a.json": "{}\n"})
            code, payload = run(root, "--base", "origin/dev")
            self.assertEqual((0, "skipped"), (code, payload["status"]))
            self.assertIn("Nothing to compare", payload["messages"][0])


if __name__ == "__main__":
    unittest.main()
