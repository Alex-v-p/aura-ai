"""Offline tests for the demo seed: guard, determinism and generated SQL."""

import os
import re
import sys
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from aura_demo_seed import api_seed, identity, sql_history  # noqa: E402
from aura_demo_seed.ids import demo_uuid  # noqa: E402
from aura_demo_seed.sqlutil import in_list, insert, lit  # noqa: E402
from aura_demo_seed.stack import (  # noqa: E402
    SeedRefused,
    check_docker_target,
    guard_local_http_stack,
)

GOOD_OVERLAY = "\n".join(
    (
        "AURA_PUBLIC_ORIGIN=http://aura.localhost:4200",
        "AURA_OIDC_ISSUER=http://authentik.localhost:9000/application/o/aura-web/",
        "AURA_SECURE_COOKIES=false",
        "AURA_OWNER_SUBJECT=abc123",
    )
)

OWNER = sql_history.Owner("http://issuer.example/", "subject-1", demo_uuid("principal"))
NOW = datetime(2026, 11, 26, 12, 0, tzinfo=UTC)


def agents() -> dict[str, tuple[str, str]]:
    return {
        name: (demo_uuid("agent", name), demo_uuid("agent-revision", name, 1))
        for name, *_ in api_seed.AGENTS
    }


class GuardTests(unittest.TestCase):
    def check(self, overlay: str | None) -> Path:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        if overlay is not None:
            (root / ".env.local-http").write_text(overlay, encoding="utf-8")
        return root

    def test_accepts_the_generated_local_http_overlay(self) -> None:
        stack = guard_local_http_stack(self.check(GOOD_OVERLAY), context_show=lambda: "default")
        self.assertEqual("abc123", stack.owner_subject)
        self.assertEqual("test-user-password", stack.test_password_file.name)

    def test_refuses_without_the_overlay(self) -> None:
        with self.assertRaises(SeedRefused):
            guard_local_http_stack(self.check(None), context_show=lambda: "default")

    def test_refuses_a_non_local_origin(self) -> None:
        remote = GOOD_OVERLAY.replace("aura.localhost:4200", "aura.example.com")
        with self.assertRaises(SeedRefused):
            guard_local_http_stack(self.check(remote), context_show=lambda: "default")

    def test_refuses_secure_cookie_deployments(self) -> None:
        secure = GOOD_OVERLAY.replace("AURA_SECURE_COOKIES=false", "AURA_SECURE_COOKIES=true")
        with self.assertRaises(SeedRefused):
            guard_local_http_stack(self.check(secure), context_show=lambda: "default")

    def test_refuses_before_the_owner_is_bootstrapped(self) -> None:
        pending = GOOD_OVERLAY.replace("abc123", "bootstrap-pending")
        with self.assertRaises(SeedRefused):
            guard_local_http_stack(self.check(pending), context_show=lambda: "default")


class DockerTargetTests(unittest.TestCase):
    def test_accepts_local_pipe_and_default_context(self) -> None:
        check_docker_target({"DOCKER_HOST": "npipe:////./pipe/docker_engine"}, lambda: "default")
        check_docker_target({}, lambda: "desktop-linux")

    def test_refuses_remote_docker_host(self) -> None:
        for host in ("tcp://10.0.0.5:2375", "ssh://deploy@example.org"):
            with self.assertRaises(SeedRefused):
                check_docker_target({"DOCKER_HOST": host}, lambda: "default")

    def test_refuses_a_non_default_context(self) -> None:
        with self.assertRaises(SeedRefused):
            check_docker_target({}, lambda: "production")
        with self.assertRaises(SeedRefused):
            check_docker_target({"DOCKER_CONTEXT": "staging"}, lambda: "default")

    def test_containers_must_come_from_the_local_http_compose_file(self) -> None:
        source = (Path(__file__).parent / "aura_demo_seed" / "stack.py").read_text(encoding="utf-8")
        self.assertIn("com.docker.compose.project.config_files", source)
        self.assertIn("deploy/compose/local-http.yaml", source)


class PasswordFileTests(unittest.TestCase):
    def test_creates_once_and_reuses_a_regular_file(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stack = guard_local_http_stack_for(root)
            first = identity.ensure_test_password(stack)
            self.assertEqual(first, identity.ensure_test_password(stack))

    def test_rejects_a_symlink(self) -> None:
        if os.name == "nt":
            self.skipTest("symlinks need privileges on Windows")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stack = guard_local_http_stack_for(root)
            stack.secrets_dir.mkdir()
            target = root / "elsewhere"
            target.write_text("x\n", encoding="utf-8")
            stack.test_password_file.symlink_to(target)
            with self.assertRaises(SystemExit):
                identity.ensure_test_password(stack)


def guard_local_http_stack_for(root: Path):
    (root / ".env.local-http").write_text(GOOD_OVERLAY, encoding="utf-8")
    return guard_local_http_stack(root, context_show=lambda: "default")


class SqlHelperTests(unittest.TestCase):
    def test_literals_are_quoted_and_typed(self) -> None:
        self.assertEqual("'it''s'", lit("it's"))
        self.assertEqual("NULL", lit(None))
        self.assertEqual("TRUE", lit(True))
        self.assertEqual("""'{"a": ["x'']"]}'::jsonb""", lit({"a": ["x']"]}))
        self.assertEqual("(NULL)", in_list([]))

    def test_insert_can_skip_existing_rows(self) -> None:
        self.assertTrue(insert("t", _skip_existing=True, a=1).endswith("on conflict do nothing;"))
        self.assertNotIn("on conflict", insert("t", a=1))


class DeterminismTests(unittest.TestCase):
    def test_demo_ids_are_stable_and_distinct(self) -> None:
        self.assertEqual(demo_uuid("conversation", 1), demo_uuid("conversation", 1))
        self.assertNotEqual(demo_uuid("conversation", 1), demo_uuid("conversation", 2))

    def test_history_statements_are_identical_across_builds(self) -> None:
        policy = {"model": demo_uuid("m"), "prompt": demo_uuid("p"), "tool": demo_uuid("t")}
        personas = {name: demo_uuid("persona", name) for name, *_ in api_seed.AGENTS}
        first = sql_history.build_conversations(OWNER, agents(), personas, policy, NOW, [])
        second = sql_history.build_conversations(OWNER, agents(), personas, policy, NOW, [])
        self.assertEqual(first, second)
        self.assertTrue(any("insert into messages" in line for line in first))
        self.assertTrue(any("insert into runs" in line for line in first))

    def test_memory_candidates_use_one_job_per_run(self) -> None:
        statements = sql_history.build_memory_candidates(OWNER, agents(), NOW)
        runs = re.findall(
            r"insert into memory_processing_jobs .*?'([0-9a-f-]{36})', 'http", "\n".join(statements)
        )
        del runs
        jobs = [s for s in statements if s.startswith("insert into memory_processing_jobs")]
        run_ids = [re.search(r"run_id", s) for s in jobs]
        self.assertEqual(len(sql_history.CANDIDATES), len(jobs))
        self.assertTrue(all(run_ids))
        distinct = {
            (candidate[6], sum(1 for e in sql_history.CANDIDATES[:i] if e[6] == candidate[6]))
            for i, candidate in enumerate(sql_history.CANDIDATES)
        }
        self.assertEqual(len(sql_history.CANDIDATES), len(distinct))

    def test_purge_runs_before_children_are_reinserted(self) -> None:
        purge = sql_history.purge_statements(OWNER, [demo_uuid("document", 1)])
        text = "\n".join(purge)
        self.assertLess(text.index("delete from runs"), text.index("delete from messages"))
        self.assertLess(text.index("delete from messages"), text.index("delete from conversations"))
        self.assertLess(
            text.index("delete from briefing_results"), text.index("delete from briefing_schedules")
        )

    def test_owner_scope_matches_the_tasks_api_namespace(self) -> None:
        self.assertEqual(
            "8edc7ad7-8f83-4f13-b34b-1fa37d4c6bf4", str(sql_history.OWNER_SCOPE_NAMESPACE)
        )


class ContentTests(unittest.TestCase):
    def test_every_agent_uses_a_defined_persona(self) -> None:
        personas = {name for name, _, _ in api_seed.PERSONAS}
        for _, _, _, persona in api_seed.AGENTS:
            self.assertIn(persona, personas)

    def test_conversations_alternate_user_and_assistant(self) -> None:
        for _, _, _, script in sql_history.CONVERSATIONS:
            self.assertEqual(0, len(script) % 2)
            self.assertEqual(
                ["user", "assistant"] * (len(script) // 2), [role for role, _ in script]
            )

    def test_seed_urls_are_reserved_example_domains(self) -> None:
        for _, _, url in sql_history.RESEARCH_SOURCES:
            self.assertRegex(url, r"^https://example\.org/")

    def test_identity_script_never_prints_the_password(self) -> None:
        printed = re.findall(r"print\((.*)\)", identity._USER_SCRIPT)
        self.assertEqual(['"AURA_TEST_USER_SUBJECT=" + str(user.uid)'], printed)
        self.assertIn("must not belong to any Authentik group", identity._USER_SCRIPT)

    def test_password_travels_on_stdin_not_argv(self) -> None:
        stack_source = (Path(__file__).parent / "aura_demo_seed" / "stack.py").read_text(
            encoding="utf-8"
        )
        self.assertIn("stdin=script", stack_source)


if __name__ == "__main__":
    unittest.main()
