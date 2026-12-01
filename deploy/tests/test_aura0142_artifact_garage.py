"""AURA-0142 generated-artifact Garage isolation and bootstrap checks."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import garage_bootstrap_harness as garage
import yaml

ROOT = Path(__file__).parents[2]
ARTIFACT_SECRETS = {"aura-artifact-access-key", "aura-artifact-secret-key"}


def _compose() -> dict[str, Any]:
    value = yaml.safe_load((ROOT / "compose.yaml").read_text(encoding="utf-8"))
    assert isinstance(value, dict)
    return cast(dict[str, Any], value)


def _services() -> dict[str, dict[str, Any]]:
    services = _compose()["services"]
    assert isinstance(services, dict)
    return {
        str(name): cast(dict[str, Any], definition)
        for name, definition in cast(dict[object, object], services).items()
    }


def test_artifact_bucket_bootstrap_is_private_idempotent_and_fail_closed() -> None:
    services = _services()
    bootstrap = services["aura-artifacts-garage-bootstrap"]
    environment = cast(dict[str, Any], bootstrap["environment"])

    assert "profiles" not in bootstrap
    assert bootstrap["networks"] == ["aura-object-storage"]
    assert "ports" not in bootstrap
    assert "aura-garage" in repr(bootstrap["depends_on"])
    assert "aura-garage-config" in repr(bootstrap["depends_on"])
    assert "aura-garage-bootstrap" in repr(bootstrap["depends_on"])
    assert bootstrap["secrets"] == sorted(ARTIFACT_SECRETS)
    assert environment["GARAGE_BOOTSTRAP_GRANT"] == "read-write"
    assert environment["GARAGE_BOOTSTRAP_BUCKET_MODE"] == "create"

    first = garage.run_bootstrap("aura-artifacts-garage-bootstrap")
    assert first.returncode == 0, first.stderr
    assert first.final_flags == "RW"
    for prefix in (
        "key info",
        "key import --yes",
        "bucket info",
        "bucket create",
        "bucket allow --read --write --key",
        "bucket deny --owner --key",
    ):
        assert any(op.startswith(prefix) for op in first.operations), prefix
    again = garage.run_bootstrap(
        "aura-artifacts-garage-bootstrap", key_exists=True, bucket_exists=True, initial_flags="RW"
    )
    assert again.returncode == 0, again.stderr
    assert not any(op.startswith(("key import", "bucket create")) for op in again.operations)
    unrelated = garage.run_bootstrap(
        "aura-artifacts-garage-bootstrap",
        key_exists=True,
        extra_rows="RW  fedcba9876543210  aura-documents",
    )
    assert unrelated.returncode == 78
    assert "unexpected preexisting bucket grant" in unrelated.stderr
    owner = garage.run_bootstrap(
        "aura-artifacts-garage-bootstrap",
        key_exists=True,
        bucket_exists=True,
        initial_flags="RWO",
        ignore_deny=True,
    )
    assert owner.returncode == 78
    assert "permission verification failed closed (expected RW)" in owner.stderr
    library = garage.LIB.read_text(encoding="utf-8")
    assert "grant verification failed closed" in library
    assert "target_bucket_count" in library
    assert "unset access_key secret_key" in library
    assert ">/dev/null 2>&1" in library


def test_artifact_identity_is_exactly_scoped_away_from_all_other_buckets() -> None:
    services = _services()
    bootstrap = services["aura-artifacts-garage-bootstrap"]
    environment = cast(dict[str, Any], bootstrap["environment"])

    assert environment["AURA_ARTIFACT_STORAGE_BUCKET"] == (
        "${AURA_ARTIFACT_STORAGE_BUCKET:-aura-artifacts}"
    )
    assert environment["AURA_GARAGE_BUCKET"] == "${AURA_GARAGE_BUCKET:-aura-documents}"
    assert environment["AURA_OBSERVATORY_GARAGE_BUCKET"] == (
        "${AURA_OBSERVATORY_GARAGE_BUCKET:-aura-observatory-evaluation}"
    )
    assert environment["AURA_OBSERVATORY_RUN_EVIDENCE_OBJECT_BUCKET"] == (
        "${AURA_OBSERVATORY_RUN_EVIDENCE_OBJECT_BUCKET:-aura-observatory-run-evidence}"
    )
    assert environment["GARAGE_BOOTSTRAP_BUCKET_VAR"] == "AURA_ARTIFACT_STORAGE_BUCKET"
    assert environment["GARAGE_BOOTSTRAP_REQUIRED_BUCKET"] == "aura-artifacts"
    assert environment["GARAGE_BOOTSTRAP_DISTINCT_BUCKET_VARS"].split() == [
        "AURA_GARAGE_BUCKET",
        "AURA_OBSERVATORY_GARAGE_BUCKET",
        "AURA_OBSERVATORY_RUN_EVIDENCE_OBJECT_BUCKET",
    ]
    for override in (
        {"AURA_ARTIFACT_STORAGE_BUCKET": "aura-documents"},
        {"AURA_GARAGE_BUCKET": "aura-artifacts"},
        {"AURA_OBSERVATORY_GARAGE_BUCKET": "aura-artifacts"},
        {"AURA_OBSERVATORY_RUN_EVIDENCE_OBJECT_BUCKET": "aura-artifacts"},
    ):
        refused = garage.run_bootstrap("aura-artifacts-garage-bootstrap", env=override)
        assert refused.returncode == 78, override
        assert refused.operations == [], override
    run = garage.run_bootstrap("aura-artifacts-garage-bootstrap")
    assert run.returncode == 0, run.stderr
    assert any(op.startswith("bucket allow --read --write --key") for op in run.operations)
    assert any(op.startswith("bucket deny --owner --key") for op in run.operations)

    # The bootstrap identity receives no other product's secret, and the
    # production services that do not own generated artifacts receive neither
    # half of this credential pair.
    assert not ARTIFACT_SECRETS & set(map(str, bootstrap["secrets"])) ^ ARTIFACT_SECRETS
    for name, service in services.items():
        if name not in {"aura-core-api", "aura-core-worker", "aura-artifacts-garage-bootstrap"}:
            assert not ARTIFACT_SECRETS & set(map(str, service.get("secrets", [])))


def test_core_artifact_credentials_are_file_backed_and_not_browser_or_provider_visible() -> None:
    document = _compose()
    services = _services()
    secrets = cast(dict[Any, Any], document["secrets"])
    for secret_name in ARTIFACT_SECRETS:
        definition = cast(dict[str, Any], secrets[secret_name])
        assert "file" in definition
        assert "value" not in definition

    for service_name in ("aura-core-api", "aura-core-worker"):
        service = services[service_name]
        body = repr(service)
        assert "aura-artifact-access-key" in body
        assert "aura-artifact-secret-key" in body
        environment = cast(dict[str, Any], service["environment"])
        assert environment["AURA_ARTIFACT_STORAGE_ENDPOINT"] == "http://aura-garage:3900"
        assert environment["AURA_ARTIFACT_STORAGE_ACCESS_KEY_FILE"] == (
            "/run/secrets/aura-artifact-access-key"
        )
        assert environment["AURA_ARTIFACT_STORAGE_SECRET_KEY_FILE"] == (
            "/run/secrets/aura-artifact-secret-key"
        )
        assert "aura-artifacts-garage-bootstrap" in repr(service["depends_on"])

    # Browsers, the scheduler, provider services, and Observatory must not
    # inherit the artifact credentials or the private artifact bucket value.
    for service_name in (
        "aura-web",
        "aura-core-scheduler",
        "aura-document-parser",
        "observatory-worker",
        "observatory-api",
        "observatory-evaluation-worker",
        "observatory-evaluation-scheduler",
    ):
        body = repr(services[service_name])
        assert "aura-artifact-access-key" not in body
        assert "aura-artifact-secret-key" not in body
        assert "AURA_ARTIFACT_STORAGE_BUCKET" not in body


def test_artifact_environment_examples_are_non_secret_and_separate() -> None:
    env = (ROOT / ".env.example").read_text(encoding="utf-8")
    for name in (
        "AURA_ARTIFACT_STORAGE_BUCKET",
        "AURA_ARTIFACT_STORAGE_ACCESS_KEY_FILE",
        "AURA_ARTIFACT_STORAGE_SECRET_KEY_FILE",
    ):
        assert name in env
    assert "AURA_ARTIFACT_STORAGE_BUCKET=aura-artifacts" in env
    assert "aura-documents" not in env.split("AURA_ARTIFACT_STORAGE_BUCKET=", 1)[1].splitlines()[0]
    assert "GK" not in env
    assert "secret-key=" not in env


def test_artifact_bootstrap_does_not_print_secret_material() -> None:
    library = garage.LIB.read_text(encoding="utf-8")
    for forbidden in (
        'echo "${access_key}"',
        'echo "${secret_key}"',
        "printf '%s\\n' \"${secret_key}\"",
        "set -x",
    ):
        assert forbidden not in library
    assert "unset access_key secret_key" in library
    access_value = "GKabcdef0123456789abcdef01"  # gitleaks:allow
    secret_value = "0123456789abcdef" * 4  # gitleaks:allow
    for stage in ("key import", "bucket create", "bucket allow", "bucket deny --owner"):
        run = garage.run_bootstrap(
            "aura-artifacts-garage-bootstrap",
            access_key=access_value,
            secret_key=secret_value,
            fail=stage,
        )
        assert run.returncode == 78
        assert run.stdout == ""
        assert access_value not in run.stderr
        assert secret_value not in run.stderr
