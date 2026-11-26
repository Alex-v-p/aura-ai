# ruff: noqa: E501

"""Closed transport projections for evaluation commands and replays."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

import re
from collections.abc import Mapping
from datetime import UTC
from typing import Any, cast

from aura_observatory.evaluation_api_validation import (
    _DIGEST,
    _EVALUATOR_FIELDS,
    _EVALUATOR_KINDS,
    _MODEL_FIELDS,
    _REFERENCE_FIELDS,
    _REPRODUCIBILITY_FIELDS,
    _closed_definition_object,
    _model_identifier,
    _uuid,
    _validate_component,
    _version,
)
from aura_observatory.evaluation_calibration import HumanReview, Qualification
from aura_observatory.evaluation_query import (
    EvaluationQueryError,
    EvaluationUnavailable,
    project_definition,
    provenance,
    resource_ref,
)
from aura_observatory.evaluation_storage import CaptureAuthorizationRecord


def _project_definition_replay(
    kind: str,
    replay: Mapping[str, object],
    resource_id: str,
    resource_version: str,
) -> dict[str, object]:
    """Reconstruct a durable replay through the closed response projector."""

    dataset_fields = frozenset(
        {
                "schemaVersion", "resourceType", "datasetId", "datasetVersion",
                "sourceKind", "scopeIds", "captureClassification", "caseCount",
                "retentionMode", "provenance", "state", "createdAt",
        }
    )
    suite_fields = frozenset(
        {
                "schemaVersion", "resourceType", "suiteId", "suiteVersion", "dataset",
                "evaluators", "componentIds", "caseBudget", "timeoutMs", "retentionMode",
                "provenance", "state", "createdAt",
        }
    )
    suite_optional_fields = frozenset({"components", "variantBindings", "limits"})
    if kind == "dataset":
        expected_fields = dataset_fields
    elif kind == "suite":
        expected_fields = suite_fields | suite_optional_fields
    else:
        raise EvaluationUnavailable("stored definition replay is unavailable")
    replay_keys = set(replay.keys())
    if kind == "suite":
        if not set(suite_fields) <= replay_keys <= set(expected_fields):
            raise EvaluationUnavailable("stored definition replay is unavailable")
    elif replay_keys != set(expected_fields):
        raise EvaluationUnavailable("stored definition replay is unavailable")
    if replay.get("schemaVersion") != 1 or replay.get("resourceType") != kind:
        raise EvaluationUnavailable("stored definition replay is unavailable")
    identifier_key = "datasetId" if kind == "dataset" else "suiteId"
    version_key = "datasetVersion" if kind == "dataset" else "suiteVersion"
    try:
        if _uuid(replay.get(identifier_key), identifier_key) != resource_id:
            raise EvaluationUnavailable("stored definition replay binding is unavailable")
        if _version(replay.get(version_key), version_key) != resource_version:
            raise EvaluationUnavailable("stored definition replay binding is unavailable")
        state = replay.get("state")
        if state not in {"active", "superseded", "deleted"}:
            raise EvaluationUnavailable("stored definition replay state is unavailable")
        internal = dict(replay)
        if kind == "dataset":
            internal["scopes"] = replay.get("scopeIds")
        projected = project_definition(internal, state=cast(str, state))
    except (EvaluationQueryError, TypeError, ValueError) as exc:
        raise EvaluationUnavailable("stored definition replay is unavailable") from exc
    if projected != dict(replay):
        raise EvaluationUnavailable("stored definition replay is unavailable")
    return projected


def _project_runner_provenance(value: object) -> dict[str, object]:
    """Reconstruct the closed runner provenance response shape."""

    item = _closed_definition_object(
        value,
        frozenset(
            {"dataset", "suite", "evaluators", "components", "model", "deploymentRevision", "reproducibility"}
        ),
        "provenance",
    )
    result: dict[str, object] = {}
    for key in ("dataset", "suite"):
        reference = _closed_definition_object(item.get(key), _REFERENCE_FIELDS, key)
        result[key] = {
            "id": _uuid(reference.get("id"), f"provenance.{key}.id"),
            "version": _version(reference.get("version"), f"provenance.{key}.version"),
        }
    evaluators_value = item.get("evaluators")
    if not isinstance(evaluators_value, list) or not 1 <= len(evaluators_value) <= 32:
        raise EvaluationQueryError("provenance.evaluators is unavailable")
    evaluators: list[dict[str, object]] = []
    for index, value_item in enumerate(evaluators_value):
        evaluator = _closed_definition_object(value_item, _EVALUATOR_FIELDS, f"provenance.evaluators[{index}]")
        evaluators.append(
            {
                "evaluatorId": _uuid(evaluator.get("evaluatorId"), "provenance.evaluatorId"),
                "evaluatorVersion": _version(evaluator.get("evaluatorVersion"), "provenance.evaluatorVersion"),
                "kind": evaluator.get("kind"),
            }
        )
        if evaluators[-1]["kind"] not in _EVALUATOR_KINDS:
            raise EvaluationQueryError("provenance.evaluator.kind is unavailable")
    result["evaluators"] = evaluators
    components_value = item.get("components")
    if not isinstance(components_value, list) or not 1 <= len(components_value) <= 32:
        raise EvaluationQueryError("provenance.components is unavailable")
    result["components"] = [
        _validate_component(component, f"provenance.components[{index}]")
        for index, component in enumerate(components_value)
    ]
    model = _closed_definition_object(item.get("model"), _MODEL_FIELDS, "provenance.model")
    result["model"] = {
        "modelId": _model_identifier(model.get("modelId"), "provenance.model.modelId"),
        "modelVersion": _version(model.get("modelVersion"), "provenance.model.modelVersion"),
        "modelDigest": cast(str, model.get("modelDigest")),
    }
    if not _DIGEST.fullmatch(cast(str, model.get("modelDigest"))) :
        raise EvaluationQueryError("provenance.model.modelDigest is unavailable")
    result["deploymentRevision"] = _version(item.get("deploymentRevision"), "provenance.deploymentRevision")
    reproducibility = _closed_definition_object(
        item.get("reproducibility"), _REPRODUCIBILITY_FIELDS, "provenance.reproducibility"
    )
    if type(reproducibility.get("seed")) is not int or not 0 <= cast(int, reproducibility["seed"]) <= 2_147_483_647:
        raise EvaluationQueryError("provenance.reproducibility.seed is unavailable")
    if reproducibility.get("clockMode") not in {"fixed", "recorded"} or reproducibility.get("timeZone") != "UTC":
        raise EvaluationQueryError("provenance.reproducibility is unavailable")
    locale = reproducibility.get("locale")
    if not isinstance(locale, str) or re.fullmatch(r"[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*", locale) is None:
        raise EvaluationQueryError("provenance.reproducibility.locale is unavailable")
    result["reproducibility"] = {
        "seed": reproducibility["seed"],
        "clockMode": reproducibility["clockMode"],
        "timeZone": "UTC",
        "locale": locale,
        "fixtureRevision": _version(reproducibility.get("fixtureRevision"), "provenance.fixtureRevision"),
        "promptRevision": _version(reproducibility.get("promptRevision"), "provenance.promptRevision"),
        "policyRevision": _version(reproducibility.get("policyRevision"), "provenance.policyRevision"),
    }
    return result


def _job_projection(job: Any) -> dict[str, object]:
    admission = job.admission
    data = admission.envelope.get("data")
    if not isinstance(data, Mapping):
        # Admission currently persists the runner envelope under ``data``;
        # that execution provenance is intentionally a different contract
        # from the job summary provenance.  Do not hash or otherwise derive a
        # summary value here.  The durable adapter must expose an explicitly
        # persisted job projection provenance before this response is valid.
        raise EvaluationUnavailable("stored job provenance is unavailable")
    try:
        job_provenance = _project_runner_provenance(data.get("provenance"))
    except EvaluationQueryError as exc:
        raise EvaluationUnavailable("stored job provenance is unavailable") from exc
    result_count = getattr(job, "result_count", None)
    artifact_count = getattr(job, "artifact_count", None)
    if type(result_count) is not int or type(artifact_count) is not int:
        raise EvaluationUnavailable("stored job counts are unavailable")
    return {
        "schemaVersion": 1,
        "resourceType": "job",
        "jobId": str(job.job_id),
        "suite": resource_ref(admission.suite_id, admission.suite_version),
        "status": str(job.state.value if hasattr(job.state, "value") else job.state),
        "captureClassification": admission.capture_classification,
        "attemptCount": int(job.attempt_count),
        "resultCount": result_count,
        "artifactCount": artifact_count,
        "deadlineAt": admission.deadline_at.isoformat().replace("+00:00", "Z"),
        "failureCode": None,
        "provenance": job_provenance,
        "createdAt": job.created_at.isoformat().replace("+00:00", "Z"),
        "updatedAt": job.updated_at.isoformat().replace("+00:00", "Z"),
    }


def _review_projection(review: HumanReview) -> dict[str, object]:
    """Project the closed observatory-v1 review response explicitly."""

    review.validate(strict=True)
    if review.provenance_component is not None and review.provenance_version is not None and review.provenance_digest is not None:
        review_provenance = {
            "createdByComponent": review.provenance_component,
            "createdByVersion": review.provenance_version,
            "sourceDigest": review.provenance_digest,
        }
    else:
        raise EvaluationUnavailable("stored review provenance is unavailable")
    return {
        "schemaVersion": 1,
        "resourceType": "human_review",
        "reviewId": review.review_id,
        "reviewVersion": review.review_version,
        "calibration": {
            "resourceId": review.calibration_id,
            "resourceVersion": review.calibration_version,
        },
        "caseId": review.case_id,
        "resultId": review.result_id,
        "scoreId": review.score_id,
        "reviewScore": review.score,
        "reviewOutcome": review.outcome.value if review.outcome else None,
        "reviewLabel": review.review_label,
        "disagreement": review.disagreement.value,
        "authorizationRecordId": review.authorization_record_id,
        "commentArtifactId": review.comment_artifact_reference_id,
        "provenance": review_provenance,
        "createdAt": review.created_at.isoformat().replace("+00:00", "Z"),
    }


def _qualification_projection(qualification: Qualification) -> dict[str, object]:
    """Project only the public qualification fields; never pass domain mappings through."""

    qualification.validate(strict=True)
    return {
        "schemaVersion": 1,
        "resourceType": "judge_qualification",
        "qualificationId": qualification.qualification_id,
        "qualificationVersion": qualification.qualification_version,
        "state": qualification.state,
        "dataset": {
            "resourceId": qualification.dataset_id,
            "resourceVersion": qualification.dataset_version,
        },
        "suite": {
            "resourceId": qualification.suite_id,
            "resourceVersion": qualification.suite_version,
        },
        "evaluator": {
            "evaluatorId": qualification.evaluator_id,
            "evaluatorVersion": qualification.evaluator_version,
            "kind": "local_judge",
        },
        "judgeDefinition": {
            "resourceId": qualification.judge_id,
            "resourceVersion": qualification.judge_version,
        },
        "calibration": {
            "resourceId": qualification.calibration_id,
            "resourceVersion": qualification.calibration_version,
        },
        "calibrationResultId": qualification.calibration_result_id,
        "authorizationRecordId": qualification.authorization_record_id,
        "scoreDisposition": qualification.score_disposition,
        "provenance": provenance(
            source={
                "qualificationId": qualification.qualification_id,
                "qualificationVersion": qualification.qualification_version,
            },
            component="aura.observatory.calibration",
            version=qualification.qualification_version,
        ),
        "createdAt": qualification.created_at.isoformat().replace("+00:00", "Z"),
    }


def _capture_authorization_projection(record: CaptureAuthorizationRecord) -> dict[str, object]:
    return {
        "schemaVersion": 1,
        "resourceType": "capture_authorization",
        "authorizationRecordId": record.authorization_record_id,
        "requestId": record.request_id,
        "dataset": {"id": record.dataset_id, "version": record.dataset_version},
        "captureClassification": record.capture_classification,
        "authorizationPurpose": record.authorization_purpose,
        "authorizationContext": record.authorization_context,
        "retentionMode": record.retention_mode,
        "authorizedAt": record.authorized_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
        "status": record.status,
    }
