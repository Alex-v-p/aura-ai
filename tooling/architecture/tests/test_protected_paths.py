from __future__ import annotations

import contextlib
import io
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from gitrepo import commit, git, init_repo, load

PROTECTED = load("validate-protected-paths.py")
RUN_V1 = "contracts/events/runs/v1/run.json"
THRESHOLDS = "evaluations/research/release-thresholds.yaml"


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
            {RUN_V1: "{}\n", THRESHOLDS: "min: 0.9\n", "docs/readme.md": "x\n"},
        )
        git(self.root, "branch", "base")
        self._env = mock.patch.dict(os.environ, {PROTECTED.ENV_ACK: ""})
        self._env.start()

    def tearDown(self):
        self._env.stop()
        self._dir.cleanup()

    def check(self) -> tuple[int, dict]:
        return run(self.root, "--base", "base")

    def test_unprotected_change_passes(self):
        commit(self.root, "docs", {"docs/readme.md": "y\n"})
        self.assertEqual((0, "passed"), (self.check()[0], self.check()[1]["status"]))

    def test_committed_contract_edit_fails_without_ack(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        code, payload = self.check()
        self.assertEqual((1, "failed"), (code, payload["status"]))
        self.assertIn(RUN_V1, payload["paths"])

    def test_threshold_edit_fails_without_ack(self):
        commit(self.root, "weaken", {THRESHOLDS: "min: 0.1\n"})
        self.assertEqual(1, self.check()[0])

    def test_uncommitted_threshold_edit_fails(self):
        (self.root / THRESHOLDS).write_text("min: 0\n", encoding="utf-8")
        self.assertEqual(1, self.check()[0])

    def test_raw_sha_base(self):
        base_sha = git(self.root, "rev-parse", "base").strip()
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, run(self.root, "--base", base_sha)[0])

    def test_trailer_acknowledges(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        commit(self.root, "ack\n\nProtected-Change-Ack: approved by owner in PR 12")
        code, payload = self.check()
        self.assertEqual((0, "passed"), (code, payload["status"]))
        self.assertIn("approved by owner", payload["messages"][0])

    def test_trailer_before_base_does_not_count(self):
        commit(self.root, "old ack\n\nProtected-Change-Ack: old")
        git(self.root, "branch", "-f", "base")
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, self.check()[0])

    def test_empty_trailer_does_not_count(self):
        commit(self.root, "edit\n\nProtected-Change-Ack:", {RUN_V1: '{"a": 1}\n'})
        self.assertEqual(1, self.check()[0])

    def test_environment_acknowledges(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        with mock.patch.dict(os.environ, {PROTECTED.ENV_ACK: "label protected-change-approved"}):
            self.assertEqual(0, self.check()[0])

    def test_new_contract_version_directory_passes_without_ack(self):
        commit(self.root, "v2", {"contracts/events/runs/v2/run.json": "{}\n"})
        code, payload = self.check()
        self.assertEqual((0, "passed"), (code, payload["status"]))
        self.assertIn("new contract version", payload["messages"][0])

    def test_new_file_in_existing_version_needs_ack(self):
        commit(self.root, "add", {"contracts/events/runs/v1/extra.json": "{}\n"})
        self.assertEqual(1, self.check()[0])

    def test_new_version_plus_edit_of_old_version_needs_ack(self):
        commit(
            self.root,
            "mixed",
            {"contracts/events/runs/v2/run.json": "{}\n", RUN_V1: '{"b": 2}\n'},
        )
        code, payload = self.check()
        self.assertEqual(1, code)
        self.assertEqual(["contracts/events/runs/v2/run.json"], payload["new_version_paths"])

    def test_deleting_a_contract_version_needs_ack(self):
        git(self.root, "rm", "-q", RUN_V1)
        commit(self.root, "delete")
        self.assertEqual(1, self.check()[0])

    def test_missing_base_falls_back_to_previous_commit(self):
        commit(self.root, "edit", {RUN_V1: '{"a": 1}\n'})
        code, payload = run(self.root, "--base", "0" * 40)
        self.assertEqual((1, "failed"), (code, payload["status"]))
        self.assertIn("fell back to HEAD~1", payload["messages"][0])

    def test_no_base_at_all_skips_visibly(self):
        with tempfile.TemporaryDirectory() as directory:
            root = init_repo(Path(directory))
            commit(root, "only", {"contracts/x/v1/a.json": "{}\n"})
            code, payload = run(root, "--base", "origin/dev")
            self.assertEqual((0, "skipped"), (code, payload["status"]))
            self.assertIn("Nothing to compare", payload["messages"][0])

    def test_manifest_keeps_every_protected_pattern(self):
        self.assertEqual(
            {
                "contracts/**",
                "evaluations/golden-results/**",
                "evaluations/**/baselines/**",
                "evaluations/**/*baseline*.yaml",
                "evaluations/**/*threshold*.yaml",
            },
            set(PROTECTED.protected_patterns()),
        )


if __name__ == "__main__":
    unittest.main()
