# ruff: noqa: E501

"""Closed request validation and shared limits for the evaluation REST boundary."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import cast
from uuid import UUID

from fastapi import Request

from aura_observatory.evaluation_query import EvaluationQueryError, utc_now


_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_VERSION = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._+-]{0,63}$")
_IDEMPOTENCY = re.compile(r"^[A-Za-z0-9._:-]{16,128}$")
_CONFIRMATIONS = frozenset(
    {
        "cancel-job",
        "qualify-judge",
        "revoke-qualification",
        "delete-job",
        "delete-dataset",
        "delete-suite",
        "delete-before",
        "purge-all",
        "DELETE_EVALUATION_ARTIFACTS",
        "PROMOTE_IMMUTABLE_BASELINE",
    }
)
_RESOURCE_KINDS = frozenset(
    {
        "datasets",
        "cases",
        "suites",
        "evaluators",
        "jobs",
        "attempts",
        "results",
        "scores",
        "artifacts",
        "reviews",
        "calibrations",
        "qualifications",
        "deletions",
    }
)

# These sets mirror the additionalProperties:false definition commands in
# observatory-v1.  Keeping them at the transport boundary is important: a
# domain service must never become an accidental JSON pass-through.
_DATASET_FIELDS = frozenset(
    {
        "datasetId",
        "datasetVersion",
        "sourceKind",
        "scopeIds",
        "captureClassification",
        "cases",
        "retentionMode",
    }
)
_CASE_FIELDS = frozenset({"caseId", "caseVersion", "artifactIds", "captureClassification"})
_SUITE_FIELDS = frozenset(
    {
        "suiteId",
        "suiteVersion",
        "dataset",
        "evaluators",
        "components",
        "limits",
        "manualThresholds",
        "variantBindings",
        "retentionMode",
        "provenance",
        "createdAt",
    }
)
_REFERENCE_FIELDS = frozenset({"id", "version"})
_EVALUATOR_FIELDS = frozenset({"evaluatorId", "evaluatorVersion", "kind"})
_COMPONENT_FIELDS = frozenset(
    {"componentId", "componentVersion", "codeRevision", "imageDigest", "configurationRevision"}
)
_MODEL_FIELDS = frozenset({"modelId", "modelVersion", "modelDigest"})
_VARIANT_FIELDS = frozenset(
    {
        "variantId",
        "components",
        "model",
        "configurationRevision",
        "promptRevision",
        "policyRevision",
        "deploymentRevision",
    }
)
_LIMIT_FIELDS = frozenset(
    {
        "timeoutMs",
        "maxConcurrency",
        "maxAttempts",
        "maxCases",
        "maxInputBytes",
        "maxOutputBytes",
        "maxTokens",
    }
)
_PROVENANCE_FIELDS = frozenset(
    {"createdByComponent", "createdByVersion", "sourceDigest"}
)
_REVIEW_FIELDS = frozenset(
    {
        "reviewId",
        "reviewVersion",
        "calibration",
        "caseId",
        "resultId",
        "scoreId",
        "reviewScore",
        "reviewOutcome",
        "reviewLabel",
        "disagreement",
        "authorizationRecordId",
        "commentArtifact",
        "retentionMode",
        "provenance",
        "createdAt",
    }
)
_CALIBRATION_REFERENCE_FIELDS = frozenset({"calibrationId", "calibrationVersion"})
_COMMENT_ARTIFACT_FIELDS = frozenset({"artifactId", "artifactVersion", "purpose", "digest"})
_LOCAL_JUDGE_MODEL_FIELDS = frozenset({"provider", "modelName", "modelVersion", "modelDigest"})
_QUALIFICATION_FIELDS = frozenset(
    {
        "qualificationId",
        "qualificationVersion",
        "action",
        "actionMode",
        "dataset",
        "suite",
        "evaluator",
        "judgeDefinition",
        "model",
        "prompt",
        "rubric",
        "calibration",
        "calibrationResultId",
        "calibrationEligibility",
        "authorizationRecordId",
        "scoreDisposition",
        "qualifiedAt",
        "retentionMode",
        "provenance",
        "createdAt",
    }
)
_SUBMIT_FIELDS = frozenset(
    {
        "requestId", "requestVersion", "dataset", "suite", "evaluator",
        "captureClassification", "deadlineAt", "maxAttempts", "requestData", "createdAt",
    }
)
_RUNNER_DATA_FIELDS = frozenset(
    {
        "executionKind", "requestVersion", "targetComponent", "captureAuthorization",
        "provenance", "limits", "deadlineAt", "caseIds", "inputArtifactReferences",
    }
)
_CAPTURE_AUTH_FIELDS = frozenset({"captureClassification", "authorizationPurpose", "authorizationContext", "retentionMode", "authorizationRecordId", "authorizedAt"})
_RUNNER_LIMIT_FIELDS = frozenset({"execution", "maxQueueTimeMs", "maxModelCalls", "maxArtifactOperations"})
_EXECUTION_LIMIT_FIELDS = _LIMIT_FIELDS
_ARTIFACT_REF_FIELDS = frozenset({"artifactReferenceId", "mediaClassification", "mediaType", "byteCount", "integrity", "captureAuthorization"})
_INTEGRITY_FIELDS = frozenset({"algorithm", "digest"})
_REPRODUCIBILITY_FIELDS = frozenset({"seed", "clockMode", "timeZone", "locale", "fixtureRevision", "promptRevision", "policyRevision"})
_REVOKE_FIELDS = frozenset({"action", "authorizationRecordId", "revokedAt"})
_CAPTURE_CLASSES = frozenset(
    {"metadata_only", "hashed", "redacted", "sampled_content", "full_content"}
)
_SOURCE_KINDS = frozenset({"synthetic", "owner_supplied", "captured"})
_SCOPE_IDS = frozenset({"public_project", "private", "sensitive", "environment"})
_EVALUATOR_KINDS = frozenset({"deterministic", "local_judge", "human_review"})
_COMPONENT_ID = re.compile(r"^aura\.[a-z][a-z0-9_.-]{0,90}$")
_DIGEST = re.compile(r"^[0-9a-f]{64}$")
_UPLOAD_MAX_BYTES = 1_048_576
_UPLOAD_METADATA_FIELDS = frozenset(
    {
        "artifactId", "artifactVersion", "purpose", "mediaClassification", "mediaType",
        "byteCount", "integrity", "captureAuthorization", "retentionMode", "provenance",
        "createdAt",
    }
)
_UPLOAD_INTEGRITY_FIELDS = frozenset({"algorithm", "digest"})
_UPLOAD_PROVENANCE_FIELDS = frozenset({
    "dataset", "suite", "evaluators", "components", "model", "deploymentRevision",
    "reproducibility",
})
_LOCAL_JUDGE_BUDGET_FIELDS = frozenset({
    "timeoutMs", "maxInputBytes", "maxOutputBytes", "maxOutputTokens", "maxContextTokens",
    "maxConcurrency", "temperature",
})
_LOCAL_JUDGE_PROMPT_FIELDS = frozenset({"artifactId", "artifactVersion", "purpose", "digest"})
_LOCAL_JUDGE_PROVENANCE_FIELDS = frozenset({"createdByComponent", "createdByVersion", "sourceDigest"})
_LOCAL_JUDGE_FIELDS = frozenset({
    "evaluatorId", "evaluatorVersion", "metric", "componentIds", "judgeDefinitionId",
    "judgeDefinitionVersion", "model", "prompt", "rubric", "calibration", "seed", "budget",
    "outputContract", "defaultDisposition", "retentionMode", "provenance", "createdAt",
})
_SECRET_MARKERS = re.compile(
    r"(?:bearer\s+[a-z0-9._~+/=-]{8,}|-----BEGIN PRIVATE KEY-----|-----BEGIN [A-Z0-9 _-]{1,80}(?:PRIVATE KEY|PKCS8)-----|(?:authorization|cookie|set-cookie|api[_-]?key|access[_-]?token|client[_-]?secret|password|secret|private[_-]?key)\s*[:=]|AWS_(?:SECRET_ACCESS_KEY|ACCESS_KEY_ID)\s*=)",
    re.IGNORECASE,
)
_SECRET_KEYS = frozenset({
    "authorization", "cookie", "set_cookie", "apikey", "api_key", "access_token",
    "refresh_token", "client_secret", "password", "passwd", "secret", "private_key",
    "credential", "credentials", "token",
})
_JSON_SECRET_KEY = re.compile(
    r"[\"'](?P<key>[A-Za-z0-9_.-]{1,128})[\"']\s*:", re.IGNORECASE
)
_ADMISSION_OPERATION_NAMES = frozenset({
    "capture_authorization_admission", "artifact_admission", "local_judge_admission",
})
_ADMISSION_ERROR_CODES = frozenset(
    {
        "database_failure", "storage_failure", "timeout", "validation",
        "dependency_unavailable", "authorization_required", "authorization_mismatch",
        "unsupported_media", "artifact_limit", "artifact_limit_exceeded",
        "artifact_state_conflict", "artifact_deleting", "integrity_mismatch",
        "integrity_invalid", "malformed_stream", "storage_authentication",
        "storage_integrity", "storage_timeout", "idempotency_conflict", "conflict",
        "duplicate", "rejected",
    }
)


def _uuid(value: object, name: str) -> str:
    if not isinstance(value, str) or _ID.fullmatch(value) is None:
        raise EvaluationQueryError(f"{name} is invalid")
    try:
        parsed = UUID(value)
    except ValueError as exc:
        raise EvaluationQueryError(f"{name} is invalid") from exc
    if str(parsed) != value:
        raise EvaluationQueryError(f"{name} is invalid")
    return value


def _version(value: object, name: str) -> str:
    if not isinstance(value, str) or _VERSION.fullmatch(value) is None:
        raise EvaluationQueryError(f"{name} is invalid")
    return value


def _model_identifier(value: object, name: str) -> str:
    if not isinstance(value, str) or not 1 <= len(value) <= 193 or re.fullmatch(
        r"[a-z0-9][a-z0-9._+-]{0,127}(?::[a-z0-9._+-]+)?", value
    ) is None or any(
        marker in value.casefold()
        for marker in ("owner", "identity", "credential", "bearer", "token", "secret", "password", "private", "content", "hash", "digest", "endpoint")
    ):
        raise EvaluationQueryError(f"{name} is invalid")
    return value


def _object(body: object, allowed: frozenset[str]) -> dict[str, object]:
    if (
        not isinstance(body, Mapping)
        or any(not isinstance(key, str) for key in body)
        or set(body) - allowed
    ):
        raise EvaluationQueryError("request body is invalid")
    return dict(cast(Mapping[str, object], body))


def _closed_definition_object(
    value: object, allowed: frozenset[str], name: str
) -> dict[str, object]:
    try:
        result = _object(value, allowed)
    except EvaluationQueryError as exc:
        raise EvaluationQueryError(f"{name} is invalid") from exc
    return result


def _bounded_string_list(value: object, name: str, *, maximum: int) -> list[str]:
    if not isinstance(value, list) or not 1 <= len(value) <= maximum:
        raise EvaluationQueryError(f"{name} is invalid")
    if any(not isinstance(item, str) for item in value) or len(set(value)) != len(value):
        raise EvaluationQueryError(f"{name} is invalid")
    return list(cast(list[str], value))


def _validate_provenance(value: object, name: str = "provenance") -> None:
    item = _closed_definition_object(value, _PROVENANCE_FIELDS, name)
    component = item.get("createdByComponent")
    if not isinstance(component, str) or _COMPONENT_ID.fullmatch(component) is None:
        raise EvaluationQueryError(f"{name} is invalid")
    _version(item.get("createdByVersion"), f"{name}.createdByVersion")
    digest = item.get("sourceDigest")
    if not isinstance(digest, str) or _DIGEST.fullmatch(digest) is None:
        raise EvaluationQueryError(f"{name} is invalid")


def _validate_component(value: object, name: str = "component") -> dict[str, object]:
    item = _closed_definition_object(value, _COMPONENT_FIELDS, name)
    component = item.get("componentId")
    if not isinstance(component, str) or _COMPONENT_ID.fullmatch(component) is None:
        raise EvaluationQueryError(f"{name} is invalid")
    _version(item.get("componentVersion"), f"{name}.componentVersion")
    for field in ("codeRevision", "configurationRevision"):
        revision = item.get(field)
        if not isinstance(revision, str) or not 1 <= len(revision) <= 128:
            raise EvaluationQueryError(f"{name}.{field} is invalid")
    digest = item.get("imageDigest")
    if not isinstance(digest, str) or _DIGEST.fullmatch(digest) is None:
        raise EvaluationQueryError(f"{name}.imageDigest is invalid")
    return item


def _validate_definition_request(kind: str, body: Mapping[str, object]) -> None:
    """Validate the entire definition command before invoking a domain port."""

    if kind == "dataset":
        item = _closed_definition_object(body, _DATASET_FIELDS, "dataset")
        _uuid(item.get("datasetId"), "datasetId")
        _version(item.get("datasetVersion"), "datasetVersion")
        if item.get("sourceKind") not in _SOURCE_KINDS:
            raise EvaluationQueryError("sourceKind is invalid")
        scopes = _bounded_string_list(item.get("scopeIds"), "scopeIds", maximum=4)
        if any(scope not in _SCOPE_IDS for scope in scopes):
            raise EvaluationQueryError("scopeIds is invalid")
        if item.get("captureClassification") not in _CAPTURE_CLASSES:
            raise EvaluationQueryError("captureClassification is invalid")
        if item.get("retentionMode") != "manual_only":
            raise EvaluationQueryError("retentionMode is invalid")
        cases = item.get("cases")
        if not isinstance(cases, list) or not 1 <= len(cases) <= 10_000:
            raise EvaluationQueryError("cases are invalid")
        for index, raw_case in enumerate(cases):
            case = _closed_definition_object(raw_case, _CASE_FIELDS, f"cases[{index}]")
            _uuid(case.get("caseId"), f"cases[{index}].caseId")
            if "caseVersion" in case:
                _version(case["caseVersion"], f"cases[{index}].caseVersion")
            if "artifactIds" in case:
                artifact_ids = case["artifactIds"]
                if (
                    not isinstance(artifact_ids, list)
                    or len(artifact_ids) > 32
                    or any(not isinstance(item, str) for item in artifact_ids)
                    or len(set(artifact_ids)) != len(artifact_ids)
                ):
                    raise EvaluationQueryError(f"cases[{index}].artifactIds is invalid")
            if (
                "captureClassification" in case
                and case["captureClassification"] not in _CAPTURE_CLASSES
            ):
                raise EvaluationQueryError(f"cases[{index}].captureClassification is invalid")
        return
    if kind != "suite":
        raise EvaluationQueryError("definition operation is invalid")
    item = _closed_definition_object(body, _SUITE_FIELDS, "suite")
    _uuid(item.get("suiteId"), "suiteId")
    _version(item.get("suiteVersion"), "suiteVersion")
    dataset = _closed_definition_object(item.get("dataset"), _REFERENCE_FIELDS, "dataset")
    _uuid(dataset.get("id"), "dataset.id")
    _version(dataset.get("version"), "dataset.version")
    evaluators = item.get("evaluators")
    if not isinstance(evaluators, list) or not 1 <= len(evaluators) <= 32:
        raise EvaluationQueryError("evaluators are invalid")
    for index, raw_evaluator in enumerate(evaluators):
        evaluator = _closed_definition_object(
            raw_evaluator, _EVALUATOR_FIELDS, f"evaluators[{index}]"
        )
        _uuid(evaluator.get("evaluatorId"), f"evaluators[{index}].evaluatorId")
        _version(evaluator.get("evaluatorVersion"), f"evaluators[{index}].evaluatorVersion")
        if evaluator.get("kind") not in _EVALUATOR_KINDS:
            raise EvaluationQueryError(f"evaluators[{index}].kind is invalid")
    components = item.get("components")
    if not isinstance(components, list) or not 1 <= len(components) <= 32:
        raise EvaluationQueryError("components are invalid")
    for index, component in enumerate(components):
        _validate_component(component, f"components[{index}]")
    variants = item.get("variantBindings", [])
    if not isinstance(variants, list) or len(variants) > 16:
        raise EvaluationQueryError("variantBindings are invalid")
    variant_ids: set[object] = set()
    for index, raw_variant in enumerate(variants):
        variant = _closed_definition_object(raw_variant, _VARIANT_FIELDS, f"variantBindings[{index}]")
        variant_id = variant.get("variantId")
        _model_identifier(variant_id, f"variantBindings[{index}].variantId")
        if variant_id in variant_ids:
            raise EvaluationQueryError("variantBindings identifiers must be unique")
        variant_ids.add(variant_id)
        variant_components = variant.get("components")
        if not isinstance(variant_components, list) or not 1 <= len(variant_components) <= 32:
            raise EvaluationQueryError("variantBindings components are invalid")
        for component_index, component in enumerate(variant_components):
            _validate_component(component, f"variantBindings[{index}].components[{component_index}]")
        model = _closed_definition_object(
            variant.get("model"), _MODEL_FIELDS, f"variantBindings[{index}].model"
        )
        _model_identifier(model.get("modelId"), f"variantBindings[{index}].modelId")
        _version(model.get("modelVersion"), f"variantBindings[{index}].modelVersion")
        if not isinstance(model.get("modelDigest"), str) or _DIGEST.fullmatch(cast(str, model["modelDigest"])) is None:
            raise EvaluationQueryError(f"variantBindings[{index}].modelDigest is invalid")
        for field in ("configurationRevision", "promptRevision", "policyRevision", "deploymentRevision"):
            _version(variant.get(field), f"variantBindings[{index}].{field}")
    limits = _closed_definition_object(item.get("limits"), _LIMIT_FIELDS, "limits")
    for field, value in limits.items():
        if type(value) is not int or value < 0:
            raise EvaluationQueryError(f"limits.{field} is invalid")
    thresholds = item.get("manualThresholds", [])
    if not isinstance(thresholds, (Mapping, list)) or len(thresholds) > 128:
        raise EvaluationQueryError("manualThresholds is invalid")
    if isinstance(thresholds, Mapping):
        for key, value in thresholds.items():
            if (
                not isinstance(key, str)
                or not key
                or len(key) > 128
                or type(value) not in {int, float}
            ):
                raise EvaluationQueryError("manualThresholds is invalid")
    else:
        threshold_fields = frozenset(
            {
                "evaluator",
                "metric",
                "aggregation",
                "operator",
                "value",
                "unit",
                "minimumSampleSize",
                "missingEvidencePolicy",
            }
        )
        for index, threshold in enumerate(thresholds):
            value = _closed_definition_object(
                threshold, threshold_fields, f"manualThresholds[{index}]"
            )
            evaluator = _closed_definition_object(
                value.get("evaluator"), _EVALUATOR_FIELDS, f"manualThresholds[{index}].evaluator"
            )
            _uuid(evaluator.get("evaluatorId"), "manualThresholds.evaluatorId")
            _version(evaluator.get("evaluatorVersion"), "manualThresholds.evaluatorVersion")
            if evaluator.get("kind") != "deterministic":
                raise EvaluationQueryError("manualThresholds.evaluator.kind is invalid")
    if item.get("retentionMode") != "manual_only":
        raise EvaluationQueryError("retentionMode is invalid")
    _validate_provenance(item.get("provenance"))
    _timestamp(item.get("createdAt"), "createdAt")


def _validate_review_request(body: Mapping[str, object]) -> None:
    item = _closed_definition_object(body, _REVIEW_FIELDS, "review")
    for key in ("reviewId", "caseId", "resultId", "scoreId", "authorizationRecordId"):
        _uuid(item.get(key), key)
    _version(item.get("reviewVersion"), "reviewVersion")
    calibration = _closed_definition_object(
        item.get("calibration"), _CALIBRATION_REFERENCE_FIELDS, "calibration"
    )
    _uuid(calibration.get("calibrationId"), "calibration.calibrationId")
    _version(calibration.get("calibrationVersion"), "calibration.calibrationVersion")
    score = item.get("reviewScore")
    if type(score) not in {int, float} or not 0 <= float(score) <= 1:
        raise EvaluationQueryError("reviewScore is invalid")
    if item.get("reviewOutcome") not in {"pass", "fail", "inconclusive"}:
        raise EvaluationQueryError("reviewOutcome is invalid")
    if item.get("reviewLabel") not in {"accepted", "rejected", "needs_review"}:
        raise EvaluationQueryError("reviewLabel is invalid")
    if item.get("disagreement") not in {
        "none",
        "within_tolerance",
        "score_disagreement",
        "outcome_disagreement",
        "insufficient_evidence",
    }:
        raise EvaluationQueryError("disagreement is invalid")
    if item.get("retentionMode") != "manual_only":
        raise EvaluationQueryError("retentionMode is invalid")
    _validate_provenance(item.get("provenance"))
    _timestamp(item.get("createdAt"), "createdAt")
    comment = item.get("commentArtifact")
    if comment is not None:
        binding = _closed_definition_object(comment, _COMMENT_ARTIFACT_FIELDS, "commentArtifact")
        _uuid(binding.get("artifactId"), "commentArtifact.artifactId")
        _version(binding.get("artifactVersion"), "commentArtifact.artifactVersion")
        if binding.get("purpose") != "human_review_comment" or not isinstance(
            binding.get("digest"), str
        ) or _DIGEST.fullmatch(cast(str, binding["digest"])) is None:
            raise EvaluationQueryError("commentArtifact is invalid")


def _validate_qualification_request(body: Mapping[str, object]) -> None:
    item = _closed_definition_object(body, _QUALIFICATION_FIELDS, "qualification")
    for key in ("qualificationId", "calibrationResultId", "authorizationRecordId"):
        _uuid(item.get(key), key)
    _version(item.get("qualificationVersion"), "qualificationVersion")
    if item.get("action") != "qualify" or item.get("actionMode") != "manual_owner_action":
        raise EvaluationQueryError("qualification action is invalid")
    if item.get("calibrationEligibility") != "eligible" or item.get(
        "scoreDisposition"
    ) != "calibrated_enabled":
        raise EvaluationQueryError("qualification state is invalid")
    for key in ("dataset", "suite"):
        reference = _closed_definition_object(item.get(key), _REFERENCE_FIELDS, key)
        _uuid(reference.get("id"), f"{key}.id")
        _version(reference.get("version"), f"{key}.version")
    evaluator = _closed_definition_object(item.get("evaluator"), _EVALUATOR_FIELDS, "evaluator")
    _uuid(evaluator.get("evaluatorId"), "evaluator.evaluatorId")
    _version(evaluator.get("evaluatorVersion"), "evaluator.evaluatorVersion")
    if evaluator.get("kind") != "local_judge":
        raise EvaluationQueryError("evaluator.kind is invalid")
    model = _closed_definition_object(item.get("model"), _LOCAL_JUDGE_MODEL_FIELDS, "model")
    if model.get("provider") != "local_ollama":
        raise EvaluationQueryError("model.provider is invalid")
    _model_identifier(model.get("modelName"), "model.modelName")
    _version(model.get("modelVersion"), "model.modelVersion")
    digest = model.get("modelDigest")
    if not isinstance(digest, str) or _DIGEST.fullmatch(digest) is None:
        raise EvaluationQueryError("model.modelDigest is invalid")
    judge = _closed_definition_object(
        item.get("judgeDefinition"),
        frozenset({"judgeDefinitionId", "judgeDefinitionVersion"}),
        "judgeDefinition",
    )
    _uuid(judge.get("judgeDefinitionId"), "judgeDefinition.judgeDefinitionId")
    _version(judge.get("judgeDefinitionVersion"), "judgeDefinition.judgeDefinitionVersion")
    for key, purpose in (("prompt", "judge_prompt"), ("rubric", "judge_rubric")):
        binding = _closed_definition_object(
            item.get(key), _COMMENT_ARTIFACT_FIELDS, key
        )
        _uuid(binding.get("artifactId"), f"{key}.artifactId")
        _version(binding.get("artifactVersion"), f"{key}.artifactVersion")
        digest = binding.get("digest")
        if (
            binding.get("purpose") != purpose
            or not isinstance(digest, str)
            or _DIGEST.fullmatch(digest) is None
        ):
            raise EvaluationQueryError(f"{key} is invalid")
    calibration = _closed_definition_object(
        item.get("calibration"), _CALIBRATION_REFERENCE_FIELDS, "calibration"
    )
    _uuid(calibration.get("calibrationId"), "calibration.calibrationId")
    _version(calibration.get("calibrationVersion"), "calibration.calibrationVersion")
    if item.get("retentionMode") != "manual_only":
        raise EvaluationQueryError("retentionMode is invalid")
    _validate_provenance(item.get("provenance"))
    _timestamp(item.get("qualifiedAt"), "qualifiedAt")
    _timestamp(item.get("createdAt"), "createdAt")


def _validate_revoke_request(body: Mapping[str, object]) -> None:
    item = _closed_definition_object(body, _REVOKE_FIELDS, "revoke")
    if item.get("action") != "revoke":
        raise EvaluationQueryError("action is invalid")
    _uuid(item.get("authorizationRecordId"), "authorizationRecordId")
    _timestamp(item.get("revokedAt"), "revokedAt")


def _validate_cancel_request(body: Mapping[str, object]) -> None:
    item = _closed_definition_object(body, frozenset({"action", "reason"}), "cancel")
    if item.get("action") != "cancel" or item.get("reason") not in {
        "OWNER_REQUESTED",
        "SUPERSEDED",
    }:
        raise EvaluationQueryError("cancellation request is invalid")


def _validate_submit_request(body: Mapping[str, object]) -> None:
    item = _closed_definition_object(body, _SUBMIT_FIELDS, "submit")
    if set(item) != set(_SUBMIT_FIELDS):
        raise EvaluationQueryError("submit body is invalid")
    for key in ("requestId",):
        _uuid(item.get(key), key)
    _version(item.get("requestVersion"), "requestVersion")
    for key in ("dataset", "suite", "evaluator"):
        reference = _closed_definition_object(item.get(key), _REFERENCE_FIELDS, key)
        _uuid(reference.get("id"), f"{key}.id")
        _version(reference.get("version"), f"{key}.version")
    if item.get("captureClassification") not in _CAPTURE_CLASSES:
        raise EvaluationQueryError("captureClassification is invalid")
    _timestamp(item.get("deadlineAt"), "deadlineAt")
    max_attempts = item.get("maxAttempts")
    if type(max_attempts) is not int or not 1 <= max_attempts <= 10:
        raise EvaluationQueryError("maxAttempts is invalid")
    _timestamp(item.get("createdAt"), "createdAt")
    data = _closed_definition_object(item.get("requestData"), _RUNNER_DATA_FIELDS, "requestData")
    if set(data) != set(_RUNNER_DATA_FIELDS):
        raise EvaluationQueryError("requestData is invalid")
    if data.get("executionKind") not in {"module_replay", "synthetic_end_to_end"}:
        raise EvaluationQueryError("requestData.executionKind is invalid")
    _version(data.get("requestVersion"), "requestData.requestVersion")
    _validate_component(data.get("targetComponent"), "requestData.targetComponent")
    runner_provenance = _closed_definition_object(
        data.get("provenance"),
        {
            "dataset", "suite", "evaluators", "components", "model",
            "deploymentRevision", "reproducibility",
        },
        "requestData.provenance",
    )
    for key in ("dataset", "suite"):
        reference = _closed_definition_object(runner_provenance.get(key), _REFERENCE_FIELDS, key)
        _uuid(reference.get("id"), f"requestData.provenance.{key}.id")
        _version(reference.get("version"), f"requestData.provenance.{key}.version")
    components = runner_provenance.get("components")
    if not isinstance(components, list) or not 1 <= len(components) <= 32:
        raise EvaluationQueryError("requestData.provenance.components is invalid")
    for index, component in enumerate(components):
        _validate_component(component, f"requestData.provenance.components[{index}]")
    evaluators = runner_provenance.get("evaluators")
    if not isinstance(evaluators, list) or not 1 <= len(evaluators) <= 32:
        raise EvaluationQueryError("requestData.provenance.evaluators is invalid")
    for index, raw_evaluator in enumerate(evaluators):
        evaluator = _closed_definition_object(raw_evaluator, _EVALUATOR_FIELDS, f"requestData.provenance.evaluators[{index}]")
        _uuid(evaluator.get("evaluatorId"), f"requestData.provenance.evaluators[{index}].evaluatorId")
        _version(evaluator.get("evaluatorVersion"), f"requestData.provenance.evaluators[{index}].evaluatorVersion")
        if evaluator.get("kind") not in _EVALUATOR_KINDS:
            raise EvaluationQueryError("requestData.provenance evaluator kind is invalid")
    model = _closed_definition_object(runner_provenance.get("model"), _MODEL_FIELDS, "requestData.provenance.model")
    _model_identifier(model.get("modelId"), "requestData.provenance.model.modelId")
    _version(model.get("modelVersion"), "requestData.provenance.model.modelVersion")
    if not isinstance(model.get("modelDigest"), str) or _DIGEST.fullmatch(cast(str, model["modelDigest"])) is None:
        raise EvaluationQueryError("requestData.provenance.model.modelDigest is invalid")
    _version(runner_provenance.get("deploymentRevision"), "requestData.provenance.deploymentRevision")
    reproducibility = _closed_definition_object(runner_provenance.get("reproducibility"), _REPRODUCIBILITY_FIELDS, "requestData.provenance.reproducibility")
    if type(reproducibility.get("seed")) is not int or not 0 <= cast(int, reproducibility["seed"]) <= 2_147_483_647:
        raise EvaluationQueryError("requestData.provenance.reproducibility.seed is invalid")
    if reproducibility.get("clockMode") not in {"fixed", "recorded"} or reproducibility.get("timeZone") != "UTC":
        raise EvaluationQueryError("requestData.provenance.reproducibility is invalid")
    locale = reproducibility.get("locale")
    if not isinstance(locale, str) or re.fullmatch(r"[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*", locale) is None:
        raise EvaluationQueryError("requestData.provenance.reproducibility.locale is invalid")
    for key in ("fixtureRevision", "promptRevision", "policyRevision"):
        _version(reproducibility.get(key), f"requestData.provenance.reproducibility.{key}")
    capture = _closed_definition_object(data.get("captureAuthorization"), _CAPTURE_AUTH_FIELDS, "requestData.captureAuthorization")
    if capture.get("authorizationPurpose") not in {"synthetic_benchmark", "owner_supplied_evaluation", "controlled_replay", "human_review"} or capture.get("authorizationContext") != "controlled_evaluation" or capture.get("retentionMode") != "manual_only":
        raise EvaluationQueryError("requestData.captureAuthorization is invalid")
    capture_classification = capture.get("captureClassification")
    if capture_classification not in _CAPTURE_CLASSES:
        raise EvaluationQueryError("requestData.captureAuthorization.captureClassification is invalid")
    if capture_classification == "metadata_only":
        if set(capture) != {"captureClassification", "authorizationPurpose", "authorizationContext", "retentionMode"}:
            raise EvaluationQueryError("requestData.captureAuthorization is invalid")
    else:
        if set(capture) != set(_CAPTURE_AUTH_FIELDS):
            raise EvaluationQueryError("requestData.captureAuthorization is invalid")
        _uuid(capture.get("authorizationRecordId"), "requestData.captureAuthorization.authorizationRecordId")
        _timestamp(capture.get("authorizedAt"), "requestData.captureAuthorization.authorizedAt")
    limits = _closed_definition_object(data.get("limits"), _RUNNER_LIMIT_FIELDS, "requestData.limits")
    if set(limits) != set(_RUNNER_LIMIT_FIELDS):
        raise EvaluationQueryError("requestData.limits is invalid")
    execution_limits = _closed_definition_object(limits.get("execution"), _EXECUTION_LIMIT_FIELDS, "requestData.limits.execution")
    if set(execution_limits) != set(_EXECUTION_LIMIT_FIELDS):
        raise EvaluationQueryError("requestData.limits.execution is invalid")
    minimums = {
        "timeoutMs": 100,
        "maxConcurrency": 1,
        "maxAttempts": 1,
        "maxCases": 1,
        "maxInputBytes": 0,
        "maxOutputBytes": 0,
        "maxTokens": 0,
    }
    maximums = {
        "timeoutMs": 86_400_000,
        "maxConcurrency": 64,
        "maxAttempts": 10,
        "maxCases": 100_000,
        "maxInputBytes": 1_073_741_824,
        "maxOutputBytes": 1_073_741_824,
        "maxTokens": 100_000_000,
    }
    for field, value in execution_limits.items():
        if (
            type(value) is not int
            or value < minimums[field]
            or value > maximums[field]
        ):
            raise EvaluationQueryError(f"requestData.limits.execution.{field} is invalid")
    for field, maximum in (("maxQueueTimeMs", 3_600_000), ("maxModelCalls", 10_000), ("maxArtifactOperations", 10_000)):
        value = limits.get(field)
        if type(value) is not int or not 0 <= value <= maximum:
            raise EvaluationQueryError(f"requestData.limits.{field} is invalid")
    _timestamp(data.get("deadlineAt"), "requestData.deadlineAt")
    case_ids = data.get("caseIds")
    if not isinstance(case_ids, list) or not 1 <= len(case_ids) <= 1000:
        raise EvaluationQueryError("requestData.caseIds is invalid")
    for index, case_id in enumerate(case_ids):
        _uuid(case_id, f"requestData.caseIds[{index}]")
    if len(set(case_ids)) != len(case_ids):
        raise EvaluationQueryError("requestData.caseIds must be unique")
    artifact_refs = data.get("inputArtifactReferences")
    if not isinstance(artifact_refs, list) or len(artifact_refs) > 32:
        raise EvaluationQueryError("requestData.inputArtifactReferences is invalid")
    for index, raw_ref in enumerate(artifact_refs):
        ref = _closed_definition_object(raw_ref, _ARTIFACT_REF_FIELDS, f"requestData.inputArtifactReferences[{index}]")
        if set(ref) != set(_ARTIFACT_REF_FIELDS):
            raise EvaluationQueryError("input artifact reference is invalid")
        _uuid(ref.get("artifactReferenceId"), f"inputArtifactReferences[{index}].artifactReferenceId")
        if ref.get("mediaClassification") not in {"evaluation_input", "evaluation_context", "evaluation_evidence"} or ref.get("mediaType") not in {"application/json", "application/octet-stream", "text/plain", "text/markdown", "image/png", "image/jpeg", "audio/wav"}:
            raise EvaluationQueryError("input artifact reference is invalid")
        byte_count = ref.get("byteCount")
        if type(byte_count) is not int or not 0 <= byte_count <= 1_073_741_824:
            raise EvaluationQueryError("input artifact byteCount is invalid")
        integrity = _closed_definition_object(ref.get("integrity"), _INTEGRITY_FIELDS, "inputArtifactReferences.integrity")
        if set(integrity) != set(_INTEGRITY_FIELDS) or integrity.get("algorithm") != "sha256" or not isinstance(integrity.get("digest"), str) or _DIGEST.fullmatch(cast(str, integrity["digest"])) is None:
            raise EvaluationQueryError("input artifact integrity is invalid")
        nested_capture = _closed_definition_object(
            ref.get("captureAuthorization"), _CAPTURE_AUTH_FIELDS,
            f"inputArtifactReferences[{index}].captureAuthorization",
        )
        if nested_capture.get("authorizationContext") != "controlled_evaluation" or nested_capture.get("retentionMode") != "manual_only" or nested_capture.get("captureClassification") not in _CAPTURE_CLASSES:
            raise EvaluationQueryError("input artifact capture authorization is invalid")
        if nested_capture.get("captureClassification") == "metadata_only":
            if set(nested_capture) != {"captureClassification", "authorizationPurpose", "authorizationContext", "retentionMode"}:
                raise EvaluationQueryError("input artifact capture authorization is invalid")
        else:
            if set(nested_capture) != set(_CAPTURE_AUTH_FIELDS):
                raise EvaluationQueryError("input artifact capture authorization is invalid")
            _uuid(nested_capture.get("authorizationRecordId"), "inputArtifactReferences.authorizationRecordId")
            _timestamp(nested_capture.get("authorizedAt"), "inputArtifactReferences.authorizedAt")


def _validate_deletion_request(body: Mapping[str, object]) -> None:
    kind = body.get("kind")
    fields = {
        "job": {"commandId", "requestedAt", "kind", "jobId"},
        "dataset": {"commandId", "requestedAt", "kind", "datasetId"},
        "suite": {"commandId", "requestedAt", "kind", "suiteId"},
        "cutoff": {"commandId", "requestedAt", "kind", "cutoff"},
        "purge_all": {"commandId", "requestedAt", "kind"},
    }.get(kind)
    if fields is None or set(body) != fields:
        raise EvaluationQueryError("deletion request is invalid")
    _uuid(body.get("commandId"), "commandId")
    _timestamp(body.get("requestedAt"), "requestedAt")
    if kind == "cutoff":
        _timestamp(body.get("cutoff"), "cutoff")
    elif kind in {"job", "dataset", "suite"}:
        field = {"job": "jobId", "dataset": "datasetId", "suite": "suiteId"}[kind]
        _uuid(body.get(field), field)


def _json_digest(body: Mapping[str, object]) -> str:
    return hashlib.sha256(
        json.dumps(body, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def _now() -> str:
    return utc_now().isoformat().replace("+00:00", "Z")


def _timestamp(value: object, name: str) -> datetime:
    if not isinstance(value, str):
        raise EvaluationQueryError(f"{name} is invalid")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise EvaluationQueryError(f"{name} is invalid") from exc
    if parsed.tzinfo is None or parsed.utcoffset() != UTC.utcoffset(parsed):
        raise EvaluationQueryError(f"{name} is invalid")
    return parsed.astimezone(UTC)


def _validate_query_parameters(request: Request, allowed: frozenset[str]) -> None:
    """Reject unknown or repeated query keys before route business logic."""

    seen: set[str] = set()
    for key, _value in request.query_params.multi_items():
        if key not in allowed:
            raise EvaluationQueryError("query parameter is invalid")
        if key in seen:
            raise EvaluationQueryError("query parameter is repeated")
        seen.add(key)
