from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from gitrepo import ROOT, init_repo, load, write

SHAPE = load("validate-repository-shape.py")


class ShapeTests(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.root = init_repo(Path(self._dir.name))

    def tearDown(self):
        self._dir.cleanup()

    def test_current_repository_shape(self):
        self.assertEqual([], SHAPE.errors_for(ROOT))

    def test_allowed_paths_pass(self):
        for name in ("services/a.py", "docs/x.md", "README.md", ".gitattributes"):
            write(self.root, name)
        self.assertEqual([], SHAPE.errors_for(self.root))

    def test_standard_repository_files_pass(self):
        for name in (".editorconfig", "CONTRIBUTING.md", "SECURITY.md"):
            write(self.root, name)
        self.assertEqual([], SHAPE.errors_for(self.root))

    def test_ignored_local_state_is_not_counted(self):
        write(self.root, ".gitignore", ".venv/\n.env\nnode_modules/\n")
        write(self.root, ".venv/lib/x.py")
        write(self.root, ".env", "KEY=1\n")
        write(self.root, "node_modules/a.js")
        self.assertEqual([], SHAPE.errors_for(self.root))

    def test_unknown_top_level_directory_and_file_rejected(self):
        write(self.root, "mystery/a.txt")
        write(self.root, "mystery.txt")
        self.assertEqual(
            [
                "Unauthorized top-level path: mystery",
                "Unauthorized top-level path: mystery.txt",
            ],
            SHAPE.errors_for(self.root),
        )

    def test_global_dumping_ground_rejected(self):
        write(self.root, "utils/a.py")
        self.assertEqual(
            [
                "Unauthorized top-level path: utils",
                "Global dumping-ground directory is prohibited: utils",
            ],
            SHAPE.errors_for(self.root),
        )

    def test_retired_codex_paths_are_not_allowed(self):
        for name in (".aura-work-item", "AGENTS.md", "work-items", "packages", "satellites"):
            self.assertNotIn(name, SHAPE.ALLOWED_TOP_LEVEL)


if __name__ == "__main__":
    unittest.main()
