"""Owner-configured model price table for Observatory insights (ADR-0021)."""

from __future__ import annotations

import json
import math
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import cast

from aura_observatory.insights_vocabulary import (
    _CURRENCY_RE,
    _MODEL_RE,
    CAPTURE_POLICY,
    LOCAL_PROVIDERS,
    PRICE_MAX_PER_MILLION,
    PRICE_TABLE_MAX_MODELS,
    TOKEN_ESTIMATOR,
)

# ---------------------------------------------------------------------------
# Price table
# ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class ModelPrice:
    input_per_million: float
    output_per_million: float


@dataclass(frozen=True, slots=True)
class ModelPriceTable:
    """Owner-configured prices per model per one million estimated tokens."""

    currency: str = "USD"
    models: Mapping[str, ModelPrice] | None = None
    source: str = "default"

    def classify(self, model: str, provider: str) -> tuple[str, ModelPrice | None]:
        """Return ``priced``, ``local`` (zero cost) or ``unpriced`` for a model."""

        entry = (self.models or {}).get(model)
        if entry is not None:
            return "priced", entry
        # An unknown provider is never assumed free: only an explicit local
        # provider label earns the zero-cost "local" default.
        if provider in LOCAL_PROVIDERS:
            return "local", ModelPrice(0.0, 0.0)
        return "unpriced", None

    def to_payload(self) -> dict[str, object]:
        return {
            "currency": self.currency,
            "unit": "per_million_estimated_tokens",
            "source": self.source,
            "localDefault": {
                "pricing": "local",
                "inputPerMillion": 0.0,
                "outputPerMillion": 0.0,
                "providers": sorted(LOCAL_PROVIDERS),
            },
            "models": [
                {
                    "model": model,
                    "inputPerMillion": price.input_per_million,
                    "outputPerMillion": price.output_per_million,
                }
                for model, price in sorted((self.models or {}).items())
            ],
            "estimator": TOKEN_ESTIMATOR,
            "capturePolicy": CAPTURE_POLICY,
        }


def _price_value(value: object, field: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"price table {field} must be a number")
    number = float(value)
    if not math.isfinite(number) or number < 0 or number > PRICE_MAX_PER_MILLION:
        raise ValueError(f"price table {field} is out of range")
    return number


def parse_price_table(document: object, *, source: str = "configured") -> ModelPriceTable:
    """Validate one closed price-table document; reject anything else."""

    if not isinstance(document, Mapping):
        raise ValueError("price table must be an object")
    mapping = cast(Mapping[str, object], document)
    if set(mapping) - {"currency", "models"}:
        raise ValueError("price table has unsupported fields")
    currency = mapping.get("currency", "USD")
    if not isinstance(currency, str) or _CURRENCY_RE.fullmatch(currency) is None:
        raise ValueError("price table currency must be a three-letter code")
    raw_models = mapping.get("models", {})
    if not isinstance(raw_models, Mapping):
        raise ValueError("price table models must be an object")
    models_mapping = cast(Mapping[str, object], raw_models)
    if len(models_mapping) > PRICE_TABLE_MAX_MODELS:
        raise ValueError("price table has too many models")
    models: dict[str, ModelPrice] = {}
    for model, entry in models_mapping.items():
        if not isinstance(model, str) or _MODEL_RE.fullmatch(model) is None:
            raise ValueError("price table model identifier is invalid")
        if not isinstance(entry, Mapping):
            raise ValueError("price table entry must be an object")
        entry_mapping = cast(Mapping[str, object], entry)
        if set(entry_mapping) != {"inputPerMillion", "outputPerMillion"}:
            raise ValueError("price table entry must set inputPerMillion and outputPerMillion")
        models[model] = ModelPrice(
            _price_value(entry_mapping["inputPerMillion"], "inputPerMillion"),
            _price_value(entry_mapping["outputPerMillion"], "outputPerMillion"),
        )
    return ModelPriceTable(currency=currency, models=models, source=source)


def load_price_table(path: Path | None, inline: str = "") -> ModelPriceTable:
    """Load the configured table from a JSON file or inline JSON setting."""

    if path is not None:
        return parse_price_table(json.loads(path.read_text(encoding="utf-8")))
    if inline.strip():
        return parse_price_table(json.loads(inline))
    return ModelPriceTable(models={}, source="default")
