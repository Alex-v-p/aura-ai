"""AURA-0120 Garage 2.1 grant-table parsing and isolation checks.

Both run-evidence identities are provisioned by the shared Garage bootstrap
(deploy/docker/garage-bootstrap-lib.sh); these checks run its production
parser and its full flow with each service's compose parameters.
"""

from __future__ import annotations

import garage_bootstrap_harness as garage

WORKER_BOOTSTRAP = "observatory-run-evidence-garage-bootstrap"
API_BOOTSTRAP = "observatory-run-evidence-api-garage-bootstrap"
TARGET_BUCKET = "aura-observatory-run-evidence"
PARSE_ERROR = garage.PARSE_ERROR


def _parse(key_info: str, expected: str = TARGET_BUCKET) -> list[str]:
    return garage.parse_key_info(key_info, expected)


def test_both_run_evidence_identities_target_only_the_run_evidence_bucket() -> None:
    for service in (WORKER_BOOTSTRAP, API_BOOTSTRAP):
        environment = garage.service_environment(service)
        assert environment["GARAGE_BOOTSTRAP_BUCKET_VAR"] == (
            "AURA_OBSERVATORY_RUN_EVIDENCE_OBJECT_BUCKET"
        )
        assert environment["AURA_OBSERVATORY_RUN_EVIDENCE_OBJECT_BUCKET"] == TARGET_BUCKET


def test_garage_21_header_is_ignored_by_the_parser() -> None:
    assert _parse(garage.key_info_table()) == []


def test_valid_target_bucket_rows_parse() -> None:
    target_row = "RW 0123456789abcdef aura-observatory-run-evidence -"
    assert _parse(garage.key_info_table(target_row)) == [TARGET_BUCKET]


def test_malformed_grant_rows_fail_closed_alone_and_with_valid_target() -> None:
    malformed = "RW not-a-garage-id aura-documents -"
    for service in (WORKER_BOOTSTRAP, API_BOOTSTRAP):
        for rows in (malformed, f"W  {garage.FAKE_BUCKET_ID}  {TARGET_BUCKET}\n{malformed}"):
            result = garage.run_bootstrap(service, key_exists=True, extra_rows=rows)
            assert result.returncode == 78
            assert "grant table could not be parsed safely" in result.stderr
            assert not any(op.startswith("bucket allow") for op in result.operations)


def test_malformed_bucket_rows_emit_a_bounded_failure_sentinel() -> None:
    malformed = "RW not-a-garage-bucket-id aura-observatory-run-evidence -"
    assert _parse(garage.key_info_table(malformed)) == [PARSE_ERROR]
    library = garage.LIB.read_text(encoding="utf-8")
    assert "grep -Fqx -- '__AURA_GRANT_PARSE_ERROR__'" in library
    assert "grant table could not be parsed safely" in library


def test_malformed_single_field_rows_do_not_end_grant_table_silently() -> None:
    assert _parse(garage.key_info_table("unexpected-unparsed-row")) == [PARSE_ERROR]
    for service in (WORKER_BOOTSTRAP, API_BOOTSTRAP):
        result = garage.run_bootstrap(
            service, key_exists=True, extra_rows="unexpected-unparsed-row"
        )
        assert result.returncode == 78


def test_unrelated_bucket_grants_remain_fail_closed_for_worker_and_api() -> None:
    for index, bucket in enumerate(("aura-documents", "aura-observatory-evaluation")):
        row = f"RW {index + 1:016x} {bucket} -"
        assert _parse(garage.key_info_table(row)) == [bucket]
        for service in (WORKER_BOOTSTRAP, API_BOOTSTRAP):
            result = garage.run_bootstrap(service, key_exists=True, extra_rows=row)
            assert result.returncode == 78
            assert "unexpected preexisting bucket grant" in result.stderr


def test_worker_and_api_verify_only_the_dedicated_permission_modes() -> None:
    worker = garage.service_environment(WORKER_BOOTSTRAP)
    api = garage.service_environment(API_BOOTSTRAP)
    assert worker["GARAGE_BOOTSTRAP_GRANT"] == "write-only"
    assert api["GARAGE_BOOTSTRAP_GRANT"] == "read-write"
    for service, expected in ((WORKER_BOOTSTRAP, "W"), (API_BOOTSTRAP, "RW")):
        granted = garage.run_bootstrap(service)
        assert granted.returncode == 0, granted.stderr
        assert granted.final_flags == expected
        assert any(op.startswith("bucket deny --owner --key") for op in granted.operations)
        widened = garage.run_bootstrap(
            service, key_exists=True, bucket_exists=True, initial_flags="RWO", ignore_deny=True
        )
        assert widened.returncode == 78
        assert f"expected {expected}" in widened.stderr
