"""ARCH-6, Observatory side: a recorded Core OTLP export decodes to schema-valid v2.

This file imports Aura Observatory only (never Core). The fixture
``fixtures/core-otlp-v2.json`` is a recording of Core's real OTLP exporter output
(including the ``input_tokens`` measurement). Regenerate it after an intended
emitter change from the repository root::

    uv run python contracts/tests/test_core_emitter_schema.py --regenerate
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).parents[2]
# Services are not installed packages; mirror Observatory's own conftest path set-up.
sys.path.insert(0, str(ROOT / "services" / "aura-observatory" / "src"))

from aura_observatory.otlp import (  # noqa: E402
    metrics_to_observations,
    traces_to_observations,
)
from jsonschema import Draft202012Validator  # noqa: E402

TELEMETRY_V2 = ROOT / "contracts/telemetry/v2/metadata-observation.schema.json"
FIXTURE = ROOT / "contracts/tests/fixtures/core-otlp-v2.json"


def _validator() -> Draft202012Validator:
    schema = json.loads(TELEMETRY_V2.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema, format_checker=Draft202012Validator.FORMAT_CHECKER)


def _observations() -> list[dict[str, object]]:
    payloads = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return [
        *metrics_to_observations(payloads["metrics"]),
        *traces_to_observations(payloads["traces"]),
    ]


def test_recorded_core_otlp_decodes_to_schema_valid_v2_observations() -> None:
    validator = _validator()
    observations = _observations()
    assert len(observations) == 3
    for observation in observations:
        assert observation["schemaVersion"] == 2
        errors = [error.message for error in validator.iter_errors(observation)]
        assert errors == [], errors


def test_recorded_input_tokens_observation_is_accepted() -> None:
    validator = _validator()
    (observation,) = [
        item
        for item in _observations()
        if isinstance(item["measurement"], dict) and item["measurement"]["name"] == "input_tokens"
    ]
    assert observation["kind"] == "metric"
    assert observation["dimensions"] == {
        "provider": "ollama",
        "tokenEstimator": "chars_div_4_ceil",
    }
    assert list(validator.iter_errors(observation)) == []


def test_decoded_observations_still_reject_content_bearing_additions() -> None:
    validator = _validator()
    valid = _observations()[0]
    for mutate in (
        lambda value: value.update(prompt="hello"),
        lambda value: value["dimensions"].update(prompt="hello"),  # type: ignore[union-attr]
    ):
        candidate = json.loads(json.dumps(valid))
        mutate(candidate)
        assert list(validator.iter_errors(candidate))
