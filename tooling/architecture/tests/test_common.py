from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from gitrepo import ROOT, commit, git, init_repo, load, write

common = load("common.py")


class PathMatchTests(unittest.TestCase):
    def test_double_star_spans_zero_or_more_directories(self):
        rule = "evaluations/**/*threshold*.yaml"
        self.assertTrue(common.path_matches("evaluations/research/release-thresholds.yaml", rule))
        self.assertTrue(common.path_matches("evaluations/a/b/thresholds.yaml", rule))
        self.assertTrue(common.path_matches("evaluations/thresholds.yaml", rule))
        self.assertFalse(common.path_matches("evaluations/research/suite.yaml", rule))

    def test_trailing_double_star_covers_root_and_children(self):
        self.assertTrue(common.path_matches("contracts/openapi/aura-v1.yaml", "contracts/**"))
        self.assertTrue(common.path_matches("contracts", "contracts/**"))
        self.assertFalse(common.path_matches("contracts-old/x", "contracts/**"))
        self.assertTrue(
            common.path_matches(
                "evaluations/research/baselines/a.json", "evaluations/**/baselines/**"
            )
        )

    def test_single_star_stays_in_one_segment(self):
        self.assertFalse(common.path_matches("docs/a/b.md", "docs/*.md"))
        self.assertTrue(common.path_matches(ROOT / "docs" / "README.md", "docs/*.md"))


class BaseRefTests(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.root = init_repo(Path(self._dir.name))

    def tearDown(self):
        self._dir.cleanup()

    def test_single_commit_repo_has_no_base(self):
        commit(self.root, "init", {"a.txt": "a\n"})
        self.assertIsNone(common.resolve_base(None, self.root)[0])
        self.assertIsNone(common.resolve_base("origin/dev", self.root)[0])

    def test_default_falls_back_to_previous_commit(self):
        commit(self.root, "init", {"a.txt": "a\n"})
        commit(self.root, "second", {"b.txt": "b\n"})
        self.assertEqual("HEAD~1", common.resolve_base(None, self.root)[0])

    def test_explicit_sha_and_missing_ref(self):
        first = commit(self.root, "init", {"a.txt": "a\n"})
        commit(self.root, "second", {"b.txt": "b\n"})
        self.assertEqual(first, common.resolve_base(first, self.root)[0])
        base, note = common.resolve_base("0" * 40, self.root)
        self.assertEqual("HEAD~1", base)
        self.assertIn("not found", note)

    def test_changed_paths_cover_commits_worktree_and_untracked(self):
        first = commit(self.root, "init", {"a.txt": "a\n", "b.txt": "b\n"})
        git(self.root, "branch", "base")
        commit(self.root, "feature", {"c.txt": "c\n"})
        write(self.root, "a.txt", "changed\n")
        write(self.root, "new.txt")
        expected = ["a.txt", "c.txt", "new.txt"]
        self.assertEqual(expected, common.changed_paths("base", self.root))
        self.assertEqual(expected, common.changed_paths(first, self.root))


if __name__ == "__main__":
    unittest.main()
