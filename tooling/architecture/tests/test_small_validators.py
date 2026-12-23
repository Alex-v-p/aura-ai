from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from gitrepo import ROOT, load, write

ADR = load("validate-adr-index.py")
SYNC = load("validate-generated-sync.py")
TAGS = load("validate-frontend-tags.py")
HANDOVER = "docs/architecture/aura-ai-architecture-handover.md"


class AdrIndexTests(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.root = Path(self._dir.name)
        write(self.root, "docs/adr/0012-first.md")
        write(self.root, "docs/adr/0013-second.md")

    def tearDown(self):
        self._dir.cleanup()

    def indexes(self, readme: str, handover: str) -> None:
        write(self.root, "docs/adr/README.md", readme)
        write(self.root, HANDOVER, handover)

    def test_complete_indexes_pass(self):
        self.indexes(
            "[0012](0012-first.md) [0013](0013-second.md)",
            "[a](../adr/0012-first.md) [b](../adr/0013-second.md)",
        )
        self.assertEqual([], ADR.errors_for(self.root))

    def test_missing_and_dangling_links_fail(self):
        self.indexes(
            "[0012](0012-first.md) [0013](0013-second.md) [0099](0099-gone.md)",
            "[a](../adr/0012-first.md)",
        )
        errors = ADR.errors_for(self.root)
        self.assertIn(f"{HANDOVER}: does not link docs/adr/0013-second.md", errors)
        self.assertIn(
            "docs/adr/README.md: links docs/adr/0099-gone.md, which does not exist", errors
        )

    def test_missing_index_fails(self):
        write(self.root, "docs/adr/README.md", "[0012](0012-first.md) [0013](0013-second.md)")
        self.assertEqual([f"{HANDOVER}: ADR index is missing"], ADR.errors_for(self.root))


class GeneratedSyncTests(unittest.TestCase):
    def test_contract_without_client_fails(self):
        errors = SYNC.errors_for(["contracts/openapi/aura-v1.yaml"])
        self.assertEqual(1, len(errors))
        self.assertIn("aura-api.ts", errors[0])

    def test_contract_with_client_and_client_alone_pass(self):
        for contract, client in SYNC.GENERATED_CLIENTS.items():
            self.assertEqual([], SYNC.errors_for([contract, client]))
            self.assertEqual([], SYNC.errors_for([client]))

    def test_mapped_files_exist(self):
        for contract, client in SYNC.GENERATED_CLIENTS.items():
            self.assertTrue((ROOT / contract).is_file(), contract)
            self.assertTrue((ROOT / client).is_file(), client)


class FrontendTagsTests(unittest.TestCase):
    def test_every_repository_project_has_one_scope_tag(self):
        self.assertEqual([], TAGS.problems(ROOT))

    def test_missing_or_double_scope_tag_fails(self):
        import json
        import subprocess

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q"], cwd=root, check=True)
            write(
                root,
                "frontend/libs/a/project.json",
                json.dumps({"name": "a", "tags": ["scope:aura"]}),
            )
            write(
                root, "frontend/libs/b/project.json", json.dumps({"name": "b", "tags": ["type:ui"]})
            )
            write(
                root,
                "frontend/libs/c/project.json",
                json.dumps({"name": "c", "tags": ["scope:aura", "scope:shared"]}),
            )
            errors = TAGS.problems(root)
        self.assertEqual(2, len(errors))
        self.assertTrue(errors[0].startswith("frontend/libs/b/project.json"))
        self.assertTrue(errors[1].startswith("frontend/libs/c/project.json"))


if __name__ == "__main__":
    unittest.main()
