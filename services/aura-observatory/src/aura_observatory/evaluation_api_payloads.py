# ruff: noqa: E501

"""Artifact, capture-authorization and local-judge admission payload checks."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnusedClass=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

import codecs
import json
import re
from collections.abc import Mapping
from typing import cast

from aura_observatory.evaluation_api_validation import (
    _CAPTURE_AUTH_FIELDS,
    _COMPONENT_ID,
    _DIGEST,
    _EVALUATOR_FIELDS,
    _EVALUATOR_KINDS,
    _JSON_SECRET_KEY,
    _LOCAL_JUDGE_BUDGET_FIELDS,
    _LOCAL_JUDGE_FIELDS,
    _LOCAL_JUDGE_MODEL_FIELDS,
    _LOCAL_JUDGE_PROMPT_FIELDS,
    _LOCAL_JUDGE_PROVENANCE_FIELDS,
    _MODEL_FIELDS,
    _REFERENCE_FIELDS,
    _REPRODUCIBILITY_FIELDS,
    _SECRET_KEYS,
    _SECRET_MARKERS,
    _UPLOAD_INTEGRITY_FIELDS,
    _UPLOAD_MAX_BYTES,
    _UPLOAD_METADATA_FIELDS,
    _UPLOAD_PROVENANCE_FIELDS,
    _model_identifier,
    _object,
    _timestamp,
    _uuid,
    _validate_component,
    _version,
)
from aura_observatory.evaluation_judges import MAX_ARTIFACT_BYTES
from aura_observatory.evaluation_query import EvaluationQueryError


def _validate_artifact_upload_metadata(value: Mapping[str, object]) -> dict[str, object]:
    """Validate the closed upload part before any repository or Garage call."""

    if frozenset(value) != _UPLOAD_METADATA_FIELDS:
        raise EvaluationQueryError("artifact metadata is invalid")
    result = dict(value)
    _uuid(result["artifactId"], "artifactId")
    _version(result["artifactVersion"], "artifactVersion")
    if result["purpose"] not in {"dataset_case", "input", "expected_output", "judge_prompt", "judge_rubric"}:
        raise EvaluationQueryError("artifact purpose is invalid")
    if result["mediaClassification"] not in {"evaluation_input", "evaluation_context", "evaluation_evidence"}:
        raise EvaluationQueryError("artifact media classification is invalid")
    if result["retentionMode"] != "manual_only":
        raise EvaluationQueryError("artifact retention mode is invalid")
    if result["mediaType"] not in {"application/json", "text/plain", "text/markdown"}:
        raise EvaluationQueryError("artifact media type is invalid")
    if type(result["byteCount"]) is not int or not 1 <= result["byteCount"] <= _UPLOAD_MAX_BYTES:
        raise EvaluationQueryError("artifact byte count is invalid")
    integrity = _object(result["integrity"], _UPLOAD_INTEGRITY_FIELDS)
    if integrity.get("algorithm") != "sha256" or not isinstance(integrity.get("digest"), str) or not _DIGEST.fullmatch(cast(str, integrity["digest"])):
        raise EvaluationQueryError("artifact integrity is invalid")
    authorization = _object(result["captureAuthorization"], _CAPTURE_AUTH_FIELDS)
    if authorization.get("captureClassification") not in {"redacted", "sampled_content", "full_content"}:
        raise EvaluationQueryError("artifact authorization is invalid")
    if authorization.get("authorizationPurpose") not in {"synthetic_benchmark", "owner_supplied_evaluation", "controlled_replay", "human_review"}:
        raise EvaluationQueryError("artifact authorization is invalid")
    if authorization.get("authorizationContext") != "controlled_evaluation" or authorization.get("retentionMode") != "manual_only":
        raise EvaluationQueryError("artifact authorization is invalid")
    _uuid(authorization.get("authorizationRecordId"), "authorizationRecordId")
    _timestamp(authorization.get("authorizedAt"), "authorizedAt")
    provenance_value = _object(result["provenance"], _UPLOAD_PROVENANCE_FIELDS)
    for name in ("dataset", "suite"):
        reference = _object(provenance_value.get(name), frozenset({"resourceId", "resourceVersion"}))
        _uuid(reference.get("resourceId"), f"provenance.{name}.resourceId")
        _version(reference.get("resourceVersion"), f"provenance.{name}.resourceVersion")
    evaluators = provenance_value.get("evaluators")
    if not isinstance(evaluators, list) or not 1 <= len(evaluators) <= 32:
        raise EvaluationQueryError("provenance.evaluators is invalid")
    for index, item in enumerate(evaluators):
        evaluator = _object(item, _EVALUATOR_FIELDS)
        _uuid(evaluator.get("evaluatorId"), f"provenance.evaluators[{index}].evaluatorId")
        _version(evaluator.get("evaluatorVersion"), f"provenance.evaluators[{index}].evaluatorVersion")
        if evaluator.get("kind") not in _EVALUATOR_KINDS:
            raise EvaluationQueryError("provenance evaluator kind is invalid")
    components = provenance_value.get("components")
    if not isinstance(components, list) or not 1 <= len(components) <= 32:
        raise EvaluationQueryError("provenance.components is invalid")
    for index, item in enumerate(components):
        _validate_component(item, f"provenance.components[{index}]")
    model = _object(provenance_value.get("model"), _MODEL_FIELDS)
    _model_identifier(model.get("modelId"), "provenance.model.modelId")
    _version(model.get("modelVersion"), "provenance.model.modelVersion")
    if not isinstance(model.get("modelDigest"), str) or not _DIGEST.fullmatch(cast(str, model["modelDigest"])):
        raise EvaluationQueryError("provenance model digest is invalid")
    _version(provenance_value.get("deploymentRevision"), "provenance.deploymentRevision")
    reproducibility = _object(provenance_value.get("reproducibility"), _REPRODUCIBILITY_FIELDS)
    seed = reproducibility.get("seed")
    if type(seed) is not int or not 0 <= seed <= 2_147_483_647:
        raise EvaluationQueryError("provenance reproducibility is invalid")
    if reproducibility.get("clockMode") not in {"fixed", "recorded"} or reproducibility.get("timeZone") != "UTC":
        raise EvaluationQueryError("provenance reproducibility is invalid")
    locale = reproducibility.get("locale")
    if not isinstance(locale, str) or re.fullmatch(r"[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*", locale) is None:
        raise EvaluationQueryError("provenance reproducibility is invalid")
    for name in ("fixtureRevision", "promptRevision", "policyRevision"):
        _version(reproducibility.get(name), f"provenance.reproducibility.{name}")
    result["integrity"] = integrity
    result["captureAuthorization"] = authorization
    result["provenance"] = provenance_value
    _timestamp(result["createdAt"], "createdAt")
    return result


def _validate_capture_authorization_payload(value: Mapping[str, object]) -> dict[str, object]:
    allowed = frozenset({
        "authorizationRecordId", "requestId", "dataset", "captureClassification",
        "authorizationPurpose", "authorizationContext", "retentionMode", "authorizedAt",
    })
    result = _object(value, allowed)
    if frozenset(result) != allowed:
        raise EvaluationQueryError("capture authorization is invalid")
    _uuid(result["authorizationRecordId"], "authorizationRecordId")
    _uuid(result["requestId"], "requestId")
    dataset = _object(result["dataset"], _REFERENCE_FIELDS)
    _uuid(dataset.get("id"), "dataset.id")
    _version(dataset.get("version"), "dataset.version")
    if result["captureClassification"] not in {"redacted", "sampled_content", "full_content"}:
        raise EvaluationQueryError("capture authorization is invalid")
    if result["authorizationPurpose"] not in {
        "synthetic_benchmark", "owner_supplied_evaluation", "controlled_replay", "human_review",
    } or result["authorizationContext"] != "controlled_evaluation" or result["retentionMode"] != "manual_only":
        raise EvaluationQueryError("capture authorization is invalid")
    _timestamp(result["authorizedAt"], "authorizedAt")
    result["dataset"] = dataset
    return result


def _contains_prohibited_content(value: bytes, media_type: str) -> bool:
    """Reject credentials recursively before any bytes reach Garage."""
    if len(value) > _UPLOAD_MAX_BYTES:
        return True
    try:
        text = value.decode("utf-8")
    except UnicodeDecodeError:
        return True
    if _SECRET_MARKERS.search(text):
        return True
    json_candidate = media_type == "application/json" or text.lstrip().startswith(("{", "["))
    if not json_candidate:
        return False
    try:
        parsed = json.loads(text)
    except (TypeError, ValueError, json.JSONDecodeError):
        raise EvaluationQueryError("artifact JSON is invalid") from None

    def walk(item: object) -> bool:
        if isinstance(item, Mapping):
            for key, child in item.items():
                normalized = str(key).casefold().replace("-", "_")
                if normalized in _SECRET_KEYS or any(
                    marker in normalized
                    for marker in ("credential", "private_key", "access_token", "refresh_token")
                ):
                    return True
                if walk(child):
                    return True
            return False
        if isinstance(item, list):
            return any(walk(child) for child in item)
        return isinstance(item, str) and bool(_SECRET_MARKERS.search(item))

    return walk(parsed)


class _ProhibitedContentScanner:
    """Bounded incremental equivalent of ``_contains_prohibited_content``.

    Multipart content is forwarded in chunks, so the route cannot wait for a
    complete payload.  This state machine carries only a small marker window:
    it applies the same marker and normalized JSON-key allowlist, including
    keys split across ASGI chunks, without buffering the artifact.
    """

    _TAIL_BYTES = 1024

    def __init__(self, media_type: str) -> None:
        self._media_type = media_type
        self._decoder = codecs.getincrementaldecoder("utf-8")()
        self._tail = ""
        self._prefix = ""
        self.rejected = False

    @staticmethod
    def _json_secret_key(text: str) -> bool:
        for match in _JSON_SECRET_KEY.finditer(text):
            key = match.group("key").casefold().replace("-", "_")
            if key in _SECRET_KEYS or any(
                marker in key
                for marker in ("credential", "private_key", "access_token", "refresh_token")
            ):
                return True
        return False

    def feed(self, value: bytes) -> None:
        if self.rejected:
            return
        try:
            text = self._decoder.decode(value, final=False)
        except UnicodeDecodeError:
            self.rejected = True
            return
        combined = self._tail + text
        if _SECRET_MARKERS.search(combined):
            self.rejected = True
            return
        self._prefix = (self._prefix + text).lstrip()[:128]
        json_candidate = self._media_type == "application/json" or self._prefix.startswith(("{", "["))
        if json_candidate and self._json_secret_key(combined):
            self.rejected = True
            return
        self._tail = combined[-self._TAIL_BYTES:]

    def finish(self) -> None:
        if self.rejected:
            return
        try:
            text = self._decoder.decode(b"", final=True)
        except UnicodeDecodeError:
            self.rejected = True
            return
        self.feed(text.encode("utf-8"))


def observatory_public_evaluation_admission(observation: Mapping[str, object]) -> bool:
    """Evaluate bounded owner-API probe facts without inspecting content."""

    allowed = frozenset(
        {"statusCode", "authenticated", "csrfRejected", "noStore", "storageBytes"}
    )
    if frozenset(observation) != allowed:
        raise EvaluationQueryError("public admission observation is invalid")
    status_code = observation.get("statusCode")
    storage_bytes = observation.get("storageBytes")
    if (
        isinstance(status_code, bool)
        or not isinstance(status_code, int)
        or not 100 <= status_code <= 599
        or not isinstance(observation.get("authenticated"), bool)
        or not isinstance(observation.get("csrfRejected"), bool)
        or not isinstance(observation.get("noStore"), bool)
        or isinstance(storage_bytes, bool)
        or not isinstance(storage_bytes, int)
        or not 0 <= storage_bytes <= _UPLOAD_MAX_BYTES
    ):
        raise EvaluationQueryError("public admission observation is invalid")
    accepted = (
        status_code == 201
        and bool(observation["authenticated"])
        and not bool(observation["csrfRejected"])
        and bool(observation["noStore"])
        and storage_bytes > 0
    )
    if status_code == 401:
        bounded_rejection = (
            not bool(observation["authenticated"])
            and not bool(observation["csrfRejected"])
            and bool(observation["noStore"])
            and storage_bytes == 0
        )
    elif status_code == 403:
        bounded_rejection = (
            bool(observation["authenticated"])
            and bool(observation["csrfRejected"])
            and bool(observation["noStore"])
            and storage_bytes == 0
        )
    else:
        bounded_rejection = (
            status_code in {400, 409, 413, 415, 422, 503}
            and bool(observation["authenticated"])
            and not bool(observation["csrfRejected"])
            and bool(observation["noStore"])
            and storage_bytes == 0
        )
    return accepted or bounded_rejection


def _validate_local_judge_payload(value: Mapping[str, object]) -> dict[str, object]:
    if frozenset(value) != _LOCAL_JUDGE_FIELDS:
        raise EvaluationQueryError("local judge evaluator is invalid")
    result = dict(value)
    _uuid(result["evaluatorId"], "evaluatorId")
    _version(result["evaluatorVersion"], "evaluatorVersion")
    if not isinstance(result["metric"], str) or re.fullmatch(r"[a-z][a-z0-9_.-]{0,127}", result["metric"]) is None:
        raise EvaluationQueryError("local judge metric is invalid")
    components = result["componentIds"]
    if not isinstance(components, list) or not 1 <= len(components) <= 32 or len(set(components)) != len(components):
        raise EvaluationQueryError("local judge components are invalid")
    if any(not isinstance(item, str) or _COMPONENT_ID.fullmatch(item) is None for item in components):
        raise EvaluationQueryError("local judge components are invalid")
    _uuid(result["judgeDefinitionId"], "judgeDefinitionId")
    _version(result["judgeDefinitionVersion"], "judgeDefinitionVersion")
    model = _object(result["model"], _LOCAL_JUDGE_MODEL_FIELDS)
    if model.get("provider") != "local_ollama":
        raise EvaluationQueryError("local judge provider is invalid")
    _model_identifier(model.get("modelName"), "model.modelName")
    _version(model.get("modelVersion"), "model.modelVersion")
    if not isinstance(model.get("modelDigest"), str) or not _DIGEST.fullmatch(cast(str, model["modelDigest"])):
        raise EvaluationQueryError("local judge model digest is invalid")
    for name, purpose in (("prompt", "judge_prompt"), ("rubric", "judge_rubric")):
        binding = _object(result[name], _LOCAL_JUDGE_PROMPT_FIELDS)
        _uuid(binding.get("artifactId"), f"{name}.artifactId")
        _version(binding.get("artifactVersion"), f"{name}.artifactVersion")
        if binding.get("purpose") != purpose or not isinstance(binding.get("digest"), str) or not _DIGEST.fullmatch(cast(str, binding["digest"])):
            raise EvaluationQueryError(f"{name} is invalid")
    calibration = _object(result["calibration"], frozenset({"calibrationId", "calibrationVersion"}))
    _uuid(calibration.get("calibrationId"), "calibration.calibrationId")
    _version(calibration.get("calibrationVersion"), "calibration.calibrationVersion")
    if type(result["seed"]) is not int or not 0 <= result["seed"] <= 2_147_483_647:
        raise EvaluationQueryError("local judge seed is invalid")
    budget = _object(result["budget"], _LOCAL_JUDGE_BUDGET_FIELDS)
    bounds = {
        "timeoutMs": (100, 120000), "maxInputBytes": (1, MAX_ARTIFACT_BYTES),
        "maxOutputBytes": (1, 8192), "maxOutputTokens": (1, 2048),
        "maxContextTokens": (1, 16384), "maxConcurrency": (1, 2),
    }
    for name, (lower, upper) in bounds.items():
        if type(budget.get(name)) is not int or not lower <= cast(int, budget[name]) <= upper:
            raise EvaluationQueryError(f"local judge budget {name} is invalid")
    if budget.get("temperature") != 0:
        raise EvaluationQueryError("local judge temperature is invalid")
    if result["outputContract"] != "local_judge_score_v1" or result["defaultDisposition"] != "advisory_only" or result["retentionMode"] != "manual_only":
        raise EvaluationQueryError("local judge contract is invalid")
    provenance_value = _object(result["provenance"], _LOCAL_JUDGE_PROVENANCE_FIELDS)
    if _COMPONENT_ID.fullmatch(cast(str, provenance_value.get("createdByComponent", ""))) is None:
        raise EvaluationQueryError("local judge provenance is invalid")
    _version(provenance_value.get("createdByVersion"), "provenance.createdByVersion")
    if not isinstance(provenance_value.get("sourceDigest"), str) or not _DIGEST.fullmatch(cast(str, provenance_value["sourceDigest"])):
        raise EvaluationQueryError("local judge provenance is invalid")
    _timestamp(result["createdAt"], "createdAt")
    result.update({"model": model, "prompt": dict(cast(Mapping[str, object], result["prompt"])), "rubric": dict(cast(Mapping[str, object], result["rubric"])), "calibration": calibration, "budget": budget, "provenance": provenance_value})
    return result
