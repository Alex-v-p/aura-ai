from __future__ import annotations

import importlib.util
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SPEC = importlib.util.spec_from_file_location(
    "aura_common", ROOT / "tooling" / "architecture" / "common.py"
)
COMMON = importlib.util.module_from_spec(SPEC)
assert SPEC.loader
SPEC.loader.exec_module(COMMON)


class CommonTests(unittest.TestCase):
    def test_templates_validate(self):
        pairs = {
            "work-item.yaml": "work-item.schema.json",
            "implementation-handoff.yaml": "implementation-handoff.schema.json",
            "review-verdict.yaml": "review-verdict.schema.json",
            "integration-report.yaml": "integration-report.schema.json",
        }
        for template, schema in pairs.items():
            with self.subTest(template=template):
                document, errors = COMMON.validate_document(
                    ROOT / "docs" / "history" / "work-items" / "templates" / template, schema
                )
                self.assertIsNotNone(document)
                self.assertEqual([], errors)

    def test_active_bootstrap_work_item_validates(self):
        item, errors = COMMON.validate_document(
            ROOT / "docs" / "history" / "work-items" / "archived" / "AURA-0001.yaml", "work-item.schema.json"
        )
        errors.extend(COMMON.semantic_work_item_errors(item))
        self.assertEqual([], errors)

    def test_repository_references_require_existing_nonescaping_paths(self):
        item = {"sources_of_truth": {"architecture": ["docs/architecture/module-boundaries.md"]}}
        self.assertEqual([], COMMON.repository_reference_errors(item))
        item["sources_of_truth"]["architecture"] = ["docs/../CLAUDE.md"]
        self.assertTrue(
            any("must not escape" in error for error in COMMON.repository_reference_errors(item))
        )
        item["sources_of_truth"]["architecture"] = ["docs/architecture/missing.md"]
        self.assertTrue(
            any("does not exist" in error for error in COMMON.repository_reference_errors(item))
        )

    def test_repository_references_accept_existing_globs_and_provenance_text(self):
        item = {
            "sources_of_truth": {
                "contracts": ["contracts/events/runs/v1/*.json"],
                "decisions": ["Owner-approved repository hygiene plan"],
            }
        }
        self.assertEqual([], COMMON.repository_reference_errors(item))

    def test_path_matching(self):
        self.assertTrue(COMMON.path_matches(".claude/hooks/guard.mjs", ".claude/**"))
        self.assertTrue(COMMON.path_matches("services/aura-core/CLAUDE.md", "**/CLAUDE.md"))
        self.assertTrue(COMMON.path_matches(ROOT / "docs" / "development" / "x.md", "docs/**"))
        self.assertFalse(COMMON.path_matches("services/aura-core/a.py", "docs/**"))

    def test_allowed_forbidden_overlap_rejected(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        item["allowed_paths"] = ["services/aura-core/**"]
        item["forbidden_paths"] = ["services/aura-core/migrations/**"]
        self.assertTrue(
            any("overlaps" in error for error in COMMON.semantic_work_item_errors(item))
        )

    def test_critical_path_requires_authorization(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        item["allowed_paths"] = [".claude/**"]
        item["forbidden_paths"] = ["services/**"]
        errors = COMMON.scope_errors([".claude/settings.json"], item)
        self.assertTrue(any("human_approval_required" in error for error in errors))
        item["human_approval_required"] = True
        item["change_class"] = "repository_governance"
        self.assertEqual([], COMMON.scope_errors([".claude/settings.json"], item))

    def test_baseline_permission_required(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        item.update(change_class="evaluation", human_approval_required=True)
        item["allowed_paths"] = ["evaluations/golden-results/**"]
        item["forbidden_paths"] = ["services/**"]
        errors = COMMON.scope_errors(["evaluations/golden-results/result.yaml"], item)
        self.assertTrue(any("baseline" in error for error in errors))
        item["baseline_changes_allowed"] = True
        self.assertEqual([], COMMON.scope_errors(["evaluations/golden-results/result.yaml"], item))

    def test_unowned_path_is_rejected(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        item["allowed_paths"] = ["unknown/**"]
        item["forbidden_paths"] = ["services/**"]
        errors = COMMON.scope_errors(["unknown/file.txt"], item)
        self.assertTrue(any("no architectural owner" in error for error in errors))

    def test_platform_worker_owns_root_compose(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        item["allowed_paths"] = ["compose.yaml"]
        item["forbidden_paths"] = ["services/**"]

        self.assertEqual([], COMMON.scope_errors(["compose.yaml"], item, "platform_worker"))

    def test_non_owner_cannot_change_root_compose(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        item["allowed_paths"] = ["compose.yaml"]
        item["forbidden_paths"] = ["services/**"]

        errors = COMMON.scope_errors(["compose.yaml"], item, "frontend_worker")

        self.assertTrue(any("role frontend_worker is not an owner" in error for error in errors))

    def test_platform_worker_owns_root_workspace_and_environment_files(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        paths = ["pyproject.toml", "uv.lock", ".python-version", ".env.example"]
        item["allowed_paths"] = paths
        item["forbidden_paths"] = ["services/**"]

        self.assertEqual([], COMMON.scope_errors(paths, item, "platform_worker"))

    def test_generated_api_client_is_contract_owned_with_frontend_fallback(self):
        item = COMMON.read_yaml(ROOT / "docs" / "history" / "work-items" / "templates" / "work-item.yaml")
        client_path = "frontend/libs/platform/aura-api-client/generated.ts"
        sibling_path = "frontend/libs/platform/conversation/data-access.ts"
        item["allowed_paths"] = ["frontend/**"]
        item["forbidden_paths"] = ["services/**"]

        self.assertEqual([], COMMON.scope_errors([client_path], item, "contract_steward"))
        client_errors = COMMON.scope_errors([client_path], item, "frontend_worker")
        self.assertTrue(
            any("role frontend_worker is not an owner" in error for error in client_errors)
        )
        self.assertTrue(
            any("expected one of ['contract_steward']" in error for error in client_errors)
        )
        errors = COMMON.scope_errors([sibling_path], item, "contract_steward")
        self.assertTrue(any("role contract_steward is not an owner" in error for error in errors))


if __name__ == "__main__":
    unittest.main()
