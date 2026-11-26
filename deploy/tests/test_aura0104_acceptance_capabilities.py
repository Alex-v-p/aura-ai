"""AURA-0104 Observatory API Garage identity deployment guards."""

from __future__ import annotations

from pathlib import Path
from typing import Any, cast

import garage_bootstrap_harness as garage
import yaml

ROOT = Path(__file__).parents[2]


def _document(path: Path) -> dict[str, Any]:
    value = yaml.safe_load(path.read_text(encoding="utf-8"))
    assert isinstance(value, dict)
    return cast(dict[str, Any], value)


def _services() -> dict[str, dict[str, Any]]:
    value = _document(ROOT / "compose.yaml").get("services")
    assert isinstance(value, dict)
    return {
        str(name): cast(dict[str, Any], definition)
        for name, definition in cast(dict[Any, Any], value).items()
    }


def test_observatory_api_has_only_its_write_only_garage_identity() -> None:
    services = _services()
    api = services["observatory-api"]
    environment = cast(dict[str, Any], api["environment"])

    assert api["networks"][-1] == "observatory-object-storage"
    assert "aura-object-storage" not in api["networks"]
    assert api["secrets"][-4:] == [
        "observatory-api-garage-access-key",
        "observatory-api-garage-secret-key",
        "observatory-run-evidence-api-access-key",
        "observatory-run-evidence-api-secret-key",
    ]
    assert environment["AURA_OBSERVATORY_EVALUATION_OBJECT_ACCESS_KEY_FILE"] == (
        "/run/secrets/observatory-api-garage-access-key"
    )
    assert environment["AURA_OBSERVATORY_EVALUATION_OBJECT_SECRET_KEY_FILE"] == (
        "/run/secrets/observatory-api-garage-secret-key"
    )
    assert services["observatory-api-garage-bootstrap"]["secrets"] == [
        "observatory-api-garage-access-key",
        "observatory-api-garage-secret-key",
    ]
    for forbidden in (
        "observatory-garage-access-key",
        "observatory-judge-garage-access-key",
        "aura-evaluation-runner-garage-access-key",
        "aura-garage-access-key",
    ):
        assert forbidden not in api["secrets"]


def test_api_bootstrap_is_private_fail_closed_write_only_and_precedes_api() -> None:
    bootstrap = _services()["observatory-api-garage-bootstrap"]
    environment = cast(dict[str, Any], bootstrap["environment"])
    assert bootstrap["profiles"] == ["observatory"]
    assert bootstrap["networks"] == ["observatory-object-storage"]
    assert bootstrap["depends_on"] == {
        "observatory-garage-bootstrap": {"condition": "service_completed_successfully"}
    }
    assert environment["GARAGE_BOOTSTRAP_GRANT"] == "write-only"
    assert environment["GARAGE_BOOTSTRAP_BUCKET_MODE"] == "existing"
    run = garage.run_bootstrap("observatory-api-garage-bootstrap")
    assert run.returncode == 0, run.stderr
    assert run.final_flags == "W"
    assert any(line.startswith("bucket allow --write --key") for line in run.operations)
    assert any(line.startswith("bucket deny --read --key") for line in run.operations)
    assert any(line.startswith("bucket deny --owner --key") for line in run.operations)
    assert not any(line.startswith("bucket create") for line in run.operations)
    unrelated = garage.run_bootstrap(
        "observatory-api-garage-bootstrap",
        key_exists=True,
        extra_rows="W  fedcba9876543210  aura-documents",
    )
    assert unrelated.returncode == 78
    assert "unexpected preexisting bucket grant" in unrelated.stderr
    readable = garage.run_bootstrap(
        "observatory-api-garage-bootstrap",
        key_exists=True,
        initial_flags="RW",
        ignore_deny=True,
    )
    assert readable.returncode == 78
    assert "expected W" in readable.stderr
    library = garage.LIB.read_text(encoding="utf-8")
    assert "grant verification failed closed" in library
    assert 'echo "${access_key}"' not in library

    api_depends = _services()["observatory-api"]["depends_on"]
    assert api_depends["observatory-api-garage-bootstrap"] == {
        "condition": "service_completed_successfully"
    }


def test_api_bootstrap_suppresses_credential_output_on_provider_failures() -> None:
    access_value = "GKabcdef0123456789abcdef01"  # gitleaks:allow
    secret_value = "0123456789abcdef" * 4  # gitleaks:allow
    for stage, diagnostic in (
        ("key import", "Observatory API Garage key import failed closed\n"),
        ("bucket allow", "Observatory API Garage write grant failed closed\n"),
    ):
        run = garage.run_bootstrap(
            "observatory-api-garage-bootstrap",
            access_key=access_value,
            secret_key=secret_value,
            fail=stage,
        )
        assert run.returncode == 78
        assert run.stdout == ""
        assert run.stderr == diagnostic
        assert access_value not in run.stdout + run.stderr
        assert secret_value not in run.stdout + run.stderr


def test_api_garage_secrets_are_file_backed_and_local_http_is_safe() -> None:
    document = _document(ROOT / "compose.yaml")
    secrets = cast(dict[str, dict[str, Any]], document["secrets"])
    for name in (
        "observatory-api-garage-access-key",
        "observatory-api-garage-secret-key",
    ):
        assert "file" in secrets[name]
        assert "value" not in secrets[name]

    local_script = (ROOT / "deploy/compose/local-http.sh").read_text(encoding="utf-8")
    for variable in (
        "AURA_OBSERVATORY_API_GARAGE_ACCESS_KEY_FILE",
        "AURA_OBSERVATORY_API_GARAGE_SECRET_KEY_FILE",
    ):
        assert variable in local_script
        assert f"ensure_local_secret {variable}" in local_script
    assert "observatory-api-garage-access-key" in local_script
    assert "observatory-api-garage-secret-key" in local_script

    local_http = (ROOT / "deploy/compose/local-http.yaml").read_text(encoding="utf-8")
    block = local_http.split("  observatory-api-garage-bootstrap:\n", 1)[1].split(
        "\n  authentik-postgres:\n", 1
    )[0]
    assert "local_http_core_garage_data:/var/lib/garage:ro" in block
    assert "local_http_core_garage_config:/run/garage-config:ro" in block
    assert "observatory-object-storage" in local_http
