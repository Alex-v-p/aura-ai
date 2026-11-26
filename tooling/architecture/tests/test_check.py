from __future__ import annotations

import io
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from gitrepo import ARCHITECTURE, load

CHECK = load("check.py")
REAL_DISCOVER = CHECK.discover

PASS = 'import json; print(json.dumps({"status": "passed", "check": "x", "messages": ["ok"]}))\n'
SKIP = 'import json; print(json.dumps({"status": "skipped", "check": "x", "messages": ["n/a"]}))\n'
FAIL = (
    "import json, sys\n"
    'print(json.dumps({"status": "failed", "check": "x", "messages": ["bad"]}))\n'
    "sys.exit(1)\n"
)
ECHO_ARGS = (
    "import json, sys\n"
    'print(json.dumps({"status": "passed", "check": "x", "messages": sys.argv[1:]}))\n'
)


class CheckTests(unittest.TestCase):
    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.directory = Path(self._dir.name)

    def tearDown(self):
        self._dir.cleanup()

    def validators(self, **scripts: str) -> None:
        for name, body in scripts.items():
            path = self.directory / f"validate-{name.replace('_', '-')}.py"
            path.write_text(body, encoding="utf-8")

    def run_main(self, *argv: str) -> tuple[int, str]:
        out = io.StringIO()
        with (
            mock.patch.object(CHECK, "discover", lambda: REAL_DISCOVER(self.directory)),
            mock.patch("sys.stdout", out),
            mock.patch("sys.stderr", io.StringIO()),
        ):
            code = CHECK.main(list(argv))
        return code, out.getvalue()

    def test_discovers_every_real_validator(self):
        names = set(REAL_DISCOVER())
        expected = {
            path.stem.removeprefix("validate-") for path in ARCHITECTURE.glob("validate-*.py")
        }
        self.assertEqual(expected, names)
        self.assertTrue({"protected-paths", "repository-shape", "observability"} <= names)
        self.assertLessEqual(CHECK.BASE_REF_CHECKS, names)

    def test_all_passed_or_skipped_exits_zero_with_json(self):
        self.validators(a=PASS, b=SKIP)
        code, out = self.run_main("--json")
        payload = json.loads(out)
        self.assertEqual((0, "passed"), (code, payload["status"]))
        self.assertEqual(
            [
                {"check": "a", "status": "passed", "messages": ["ok"]},
                {"check": "b", "status": "skipped", "messages": ["n/a"]},
            ],
            payload["checks"],
        )

    def test_failure_exits_one(self):
        self.validators(a=PASS, b=FAIL)
        code, out = self.run_main("--json")
        self.assertEqual((1, "failed"), (code, json.loads(out)["status"]))

    def test_non_json_output_is_failure(self):
        self.validators(a="print('hello')\n")
        code, out = self.run_main("--json")
        self.assertEqual(1, code)
        self.assertIn("did not print a JSON result", json.loads(out)["checks"][0]["messages"][0])

    def test_passed_with_nonzero_exit_is_failure(self):
        self.validators(a=PASS + "import sys; sys.exit(3)\n")
        self.assertEqual(1, self.run_main()[0])

    def test_only_and_unknown_only(self):
        self.validators(a=PASS, b=FAIL)
        self.assertEqual(0, self.run_main("--only", "a")[0])
        self.assertEqual(2, self.run_main("--only", "a,missing")[0])

    def test_base_goes_only_to_base_ref_checks(self):
        self.validators(protected_paths=ECHO_ARGS, plain=ECHO_ARGS)
        code, out = self.run_main("--json", "--base", "abc123")
        checks = {item["check"]: item["messages"] for item in json.loads(out)["checks"]}
        self.assertEqual(0, code)
        self.assertEqual(["--base", "abc123"], checks["protected-paths"])
        self.assertEqual([], checks["plain"])

    def test_strict_base_goes_only_to_base_ref_checks(self):
        self.validators(protected_paths=ECHO_ARGS, plain=ECHO_ARGS)
        code, out = self.run_main("--json", "--base", "abc123", "--strict-base")
        checks = {item["check"]: item["messages"] for item in json.loads(out)["checks"]}
        self.assertEqual(0, code)
        self.assertEqual(["--base", "abc123", "--strict-base"], checks["protected-paths"])
        self.assertEqual([], checks["plain"])

    def test_list_prints_names(self):
        self.validators(a=PASS, protected_paths=PASS)
        code, out = self.run_main("--list")
        self.assertEqual(0, code)
        self.assertEqual(["a", "protected-paths  (uses --base)"], out.splitlines())

    def test_cli_usage_error_exits_two(self):
        result = subprocess.run(
            [sys.executable, str(ARCHITECTURE / "check.py"), "--bogus"],
            check=False,
            capture_output=True,
            text=True,
        )
        self.assertEqual(2, result.returncode)


if __name__ == "__main__":
    unittest.main()
