"""AURA-0090 deployment and least-privilege object-storage checks."""

from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import Any, cast

import garage_bootstrap_harness as garage
import yaml

ROOT = Path(__file__).parents[2]


def _document(path: Path) -> dict[str, Any]:
    value = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert isinstance(value, dict)
    return cast(dict[str, Any], value)


def _services(document: dict[str, Any]) -> dict[str, dict[str, Any]]:
    services = document.get("services")
    assert isinstance(services, dict)
    return {
        str(name): cast(dict[str, Any], definition)
        for name, definition in cast(dict[Any, Any], services).items()
        if isinstance(definition, dict)
    }


def test_evaluation_bucket_and_key_are_separate_from_core_and_worker_only() -> None:
    document = _document(ROOT / "compose.yaml")
    services = _services(document)
    worker = services["observatory-worker"]
    api = services["observatory-api"]
    web = services["observatory-web"]
    collector = services["observatory-collector"]
    core_api = services["aura-core-api"]
    core_worker = services["aura-core-worker"]

    worker_body = repr(worker)
    assert "observatory-object-storage" in worker_body
    assert "observatory-garage-access-key" in worker_body
    assert "observatory-garage-secret-key" in worker_body
    assert "AURA_OBSERVATORY_EVALUATION_OBJECT_BUCKET" in worker_body
    for service in (api, web, collector, core_api, core_worker):
        body = repr(service)
        assert "observatory-garage-access-key" not in body
        assert "observatory-garage-secret-key" not in body

    assert "observatory-garage-bootstrap" in repr(worker.get("depends_on", {}))


def test_object_storage_network_is_private_and_has_no_host_ports() -> None:
    document = _document(ROOT / "compose.yaml")
    networks = cast(dict[Any, Any], document["networks"])
    object_network = cast(dict[str, Any], networks["observatory-object-storage"])
    assert object_network["internal"] is True
    services = _services(document)
    garage = services["aura-garage"]
    bootstrap = services["observatory-garage-bootstrap"]
    assert "observatory-object-storage" in (garage.get("networks") or [])
    assert "observatory-object-storage" in (bootstrap.get("networks") or [])
    assert "ports" not in garage
    assert "ports" not in bootstrap


def test_evaluation_secrets_are_file_backed_and_state_mounts_use_encrypted_root() -> None:
    document = _document(ROOT / "compose.yaml")
    secrets = cast(dict[Any, Any], document["secrets"])
    for name in ("observatory-garage-access-key", "observatory-garage-secret-key"):
        assert name in secrets
        definition = cast(dict[str, Any], secrets[name])
        assert "file" in definition
        assert "value" not in definition

    services = _services(document)
    for name in ("aura-garage", "observatory-garage-bootstrap"):
        body = repr(services[name])
        assert "AURA_STATE_ROOT" in body
    worker_body = repr(services["observatory-worker"])
    assert "/run/secrets/observatory-garage-access-key" in worker_body
    assert "/run/secrets/observatory-garage-secret-key" in worker_body


def test_observatory_garage_grant_is_write_only_scoped_and_fails_closed() -> None:
    document = _document(ROOT / "compose.yaml")
    services = _services(document)
    bootstrap = services["observatory-garage-bootstrap"]
    environment = cast(dict[str, Any], bootstrap["environment"])
    bootstrap_text = repr(bootstrap)

    # The shared script runs with this service's parameters.
    assert environment["GARAGE_BOOTSTRAP_GRANT"] == "write-only"
    assert environment["GARAGE_BOOTSTRAP_BUCKET_VAR"] == "AURA_OBSERVATORY_GARAGE_BUCKET"
    assert environment["GARAGE_BOOTSTRAP_DISTINCT_BUCKET_VARS"] == "AURA_GARAGE_BUCKET"
    run = garage.run_bootstrap("observatory-garage-bootstrap")
    assert run.returncode == 0, run.stderr
    assert run.final_flags == "W"
    allows = [line for line in run.operations if line.startswith("bucket allow ")]
    assert len(allows) == 1 and allows[0].startswith("bucket allow --write --key")
    assert not any("--read" in line for line in allows)
    assert any(line.startswith("bucket deny --read --key") for line in run.operations)
    assert any(line.startswith("bucket deny --owner --key") for line in run.operations)

    library = garage.LIB.read_text(encoding="utf-8")
    assert "unexpected preexisting bucket grant" in library
    assert "grant verification failed closed" in library
    assert "target_bucket_count" in library
    assert "permission verification failed closed" in library
    # Compact flags are authoritative; the legacy word probes stay unused.
    for legacy in ("has_read_disabled", "has_owner_disabled", "has_write_grant"):
        assert legacy not in library
    unrelated = garage.run_bootstrap(
        "observatory-garage-bootstrap",
        key_exists=True,
        extra_rows="RW  fedcba9876543210  aura-documents",
    )
    assert unrelated.returncode == 78
    assert "unexpected preexisting bucket grant" in unrelated.stderr
    assert "AURA_GARAGE_BUCKET" in environment
    assert "AURA_OBSERVATORY_GARAGE_BUCKET" in environment
    assert "observatory-garage-access-key" in bootstrap_text
    assert "aura-garage-access-key" not in bootstrap_text
    core_bootstrap_text = repr(services["aura-garage-bootstrap"])
    assert "AURA_GARAGE_BUCKET:-aura-documents" in core_bootstrap_text
    assert "AURA_OBSERVATORY_GARAGE_BUCKET:-aura-observatory-evaluation" in bootstrap_text


def test_local_http_and_full_stack_fixtures_keep_observatory_secrets_scoped() -> None:
    local_text = (ROOT / "deploy/compose/local-http.yaml").read_text(encoding="utf-8")
    assert "local_http_core_garage_data" in local_text
    assert "local_http_core_garage_config" in local_text
    assert "observatory-garage-bootstrap:" in local_text

    runner = (ROOT / "deploy/compose/run-observatory-full-stack-e2e.sh").read_text(encoding="utf-8")
    assert "write_fixture_secret observatory-garage-access-key" in runner
    assert "write_fixture_secret observatory-garage-secret-key" in runner
    assert "AURA_OBSERVATORY_EVALUATION_OBJECT_BUCKET" in runner
    assert "AURA_OBSERVATORY_EVALUATION_OBJECT_ACCESS_KEY_FILE" in runner
    assert "AURA_OBSERVATORY_EVALUATION_OBJECT_SECRET_KEY_FILE" in runner
    assert "observatory-garage-access-key" in runner
    assert "observatory-garage-secret-key" in runner


def test_full_stack_fixture_uses_distinct_valid_garage_keys_without_printing_secrets() -> None:
    runner = (ROOT / "deploy/compose/run-observatory-full-stack-e2e.sh").read_text(
        encoding="utf-8"
    )

    # Every Garage access key is generated per run by one function, never a committed literal.
    for secret_name in ("aura-garage-access-key", "observatory-garage-access-key"):
        assert re.findall(
            rf"^write_fixture_secret {re.escape(secret_name)} (.+)$", runner, flags=re.MULTILINE
        ) == ['"$(random_access_key)"']
    generator = re.findall(r"^random_access_key\(\) \{.*\}$", runner, flags=re.MULTILINE)
    assert len(generator) == 1
    core_key, observatory_key = subprocess.run(
        ["bash", "-c", f"{generator[0]}\nrandom_access_key; echo; random_access_key"],
        capture_output=True,
        check=True,
        text=True,
        timeout=10,
    ).stdout.split()
    assert re.fullmatch(r"GK[0-9a-f]{24}", core_key)
    assert re.fullmatch(r"GK[0-9a-f]{24}", observatory_key)
    assert core_key != observatory_key
    assert 'printf \'%s\\n\' "$value" > "$secret_root/$name"' in runner
    assert 'printf \'%s\\n\' "$value"\n' not in runner


def test_full_stack_artifact_seed_matches_authorization_schema_and_contract() -> None:
    runner = (ROOT / "deploy/compose/run-observatory-full-stack-e2e.sh").read_text(
        encoding="utf-8"
    )
    seed = re.search(
        r"INSERT INTO observatory_evaluation_authorizations\((.*?)\)\s+"
        r"VALUES \((.*?)\)\"\"\"",
        runner,
        flags=re.DOTALL,
    )
    assert seed is not None
    columns = {item.strip() for item in seed.group(1).split(",")}
    assert {
        "authorization_record_id",
        "request_id",
        "dataset_id",
        "capture_classification",
        "authorization_purpose",
        "authorization_context",
        "retention_mode",
        "authorized_at",
    } <= columns
    values = seed.group(2)
    assert values.count("%s") == 4
    assert "owner_supplied_evaluation" in values
    assert "e2e_storage" not in values

    # The acceptance runner now seeds several isolated fixtures through one
    # typed helper.  Validate the helper's parameter tuple rather than
    # coupling this deployment regression to one fixture's old constant names.
    assert 'fixture["authorization_id"]' in runner
    assert 'fixture["request_id"]' in runner
    assert 'fixture["dataset_id"]' in runner
    assert "fixture[\"authorization_id\"]," in runner
    assert "fixture[\"request_id\"]," in runner
    assert "fixture[\"dataset_id\"]," in runner
    labels = set(re.findall(r'"label": "([a-z-]+)"', runner))
    expected_labels = {"job-missing-object", "dataset", "suite", "cutoff-old", "cutoff-new"}
    assert expected_labels | {"purge-all"} <= labels
    fixture_ids = re.findall(
        r'"(?:authorization_id|artifact_id|reference_id|request_id|result_id|'
        r'idempotency_key|job_id|dataset_id|suite_id|score_id)": "([0-9a-f-]{36})"',
        runner,
    )
    assert fixture_ids
    assert len(fixture_ids) == len(set(fixture_ids))


def test_full_stack_runner_hands_off_through_distinct_provider_subnet() -> None:
    runner = (ROOT / "deploy/compose/run-observatory-full-stack-e2e.sh").read_text(
        encoding="utf-8"
    )
    for variable in (
        "AURA_OBJECT_STORAGE_SUBNET",
        "AURA_DOCUMENT_PARSER_SUBNET",
        "AURA_OBSERVATORY_OBJECT_STORAGE_SUBNET",
    ):
        assert variable in runner
    assert "AURA_OBSERVATORY_OBJECT_STORAGE_SUBNET=$observatory_object_storage_subnet" in runner
    assert "aura-e2e-provider:" in runner
    assert "external: true" in runner
    assert "name: aura-e2e-provider" in runner
    override = runner.split("cat > \"$override\" <<'EOF'\n", 1)[1].split("\nEOF\n", 1)[0]
    services = override.removeprefix("services:\n").split("\nsecrets:\n", 1)[0]
    blocks = re.split(r"^  ([a-z0-9-]+):\n", "\n" + services, flags=re.MULTILINE)
    provider_members = {
        name
        for name, body in zip(blocks[1::2], blocks[2::2], strict=True)
        if "\n      - aura-e2e-provider\n" in f"\n{body}\n"
    }
    # Only the services that call the fixture OIDC, model or judge provider join it.
    assert provider_members == {
        "aura-core-api",
        "aura-core-worker",
        "observatory-api",
        "observatory-evaluation-worker",
        "aura-evaluation-runner",
        "frontend-e2e",
    }


def test_full_stack_runner_serializes_compose_resource_lifecycle() -> None:
    runner = (ROOT / "deploy/compose/run-observatory-full-stack-e2e.sh").read_text(
        encoding="utf-8"
    )
    assert "export COMPOSE_PARALLEL_LIMIT=1" in runner


def test_artifact_manifest_declares_metadata_only_capture_and_bounded_labels() -> None:
    root = ROOT / "services/aura-observatory/resources/component-manifests"
    artifact = _document(root / "evaluation-artifact-storage.yaml")
    deletion = _document(root / "evaluation-deletion.yaml")
    assert artifact["capture_policy"] == "metadata_only"
    assert artifact["retention"] == "manual_owner_delete_only"
    assert deletion["capture_policy"] == "metadata_only"
    assert deletion["retention"] == "manual_owner_delete_only"
    assert set(artifact["cardinality"]["metric_attributes"]) <= {"operation", "outcome"}
    assert set(deletion["cardinality"]["metric_attributes"]) <= {
        "selector",
        "phase",
        "outcome",
        "failure_code",
    }
    for manifest in (artifact, deletion):
        prohibited = set(manifest["cardinality"]["prohibited"])
        assert prohibited == {
            "prompt",
            "response",
            "content",
            "filename",
            "arguments",
            "result",
            "endpoint",
            "token",
            "bearer",
            "credential",
            "password",
            "private",
            "hash",
            "digest",
            "access_token",
            "refresh_token",
            "id_token",
            "authorization",
            "nonce",
            "code",
            "state",
            "issuer",
            "subject",
            "object_key",
            "owner_identity",
        }
