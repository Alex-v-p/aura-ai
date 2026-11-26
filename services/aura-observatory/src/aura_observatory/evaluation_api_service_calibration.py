# ruff: noqa: E501

"""Human review and qualification commands of the evaluation application service."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Mapping
from typing import cast
from uuid import uuid4

from aura_observatory.evaluation_api_projections import (
    _qualification_projection,
    _review_projection,
)
from aura_observatory.evaluation_api_service_core import EvaluationServiceCore
from aura_observatory.evaluation_api_validation import (
    _now,
    _timestamp,
    _uuid,
    _validate_qualification_request,
    _validate_review_request,
    _validate_revoke_request,
    _version,
)
from aura_observatory.evaluation_calibration import (
    CalibrationError,
    DisagreementClass,
    HumanReview,
    JudgeOutcome,
    Qualification,
)
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationNotFound,
    EvaluationQueryError,
    EvaluationUnavailable,
    provenance,
    resource_ref,
)


class EvaluationCalibrationCommands(EvaluationServiceCore):
    """Human review and qualification commands."""

    async def create_review(
        self, body: Mapping[str, object], *, idempotency_key: str | None = None
    ) -> dict[str, object]:
        _validate_review_request(body)
        if self.query.backend is not None:
            if self.calibration_service is None:
                raise EvaluationUnavailable("calibration service unavailable")
            calibration = body.get("calibration")
            provenance_value = body.get("provenance")
            if not isinstance(calibration, Mapping) or not isinstance(provenance_value, Mapping):
                raise EvaluationQueryError("review provenance is invalid")
            try:
                report = await self.calibration_service.get_calibration_result(
                    _uuid(calibration.get("calibrationId"), "calibrationId")
                )
            except CalibrationError as exc:
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation calibration is unavailable") from exc
                raise EvaluationQueryError("calibration result is invalid") from exc
            if report is None or report.calibration_version != calibration.get(
                "calibrationVersion"
            ):
                raise EvaluationNotFound("calibration result not found")
            try:
                authorized = await self.calibration_service.is_authorized(
                    _uuid(body.get("authorizationRecordId"), "authorizationRecordId"),
                    "human_review",
                    resource_id=_uuid(body.get("reviewId"), "reviewId"),
                    scope_fingerprint=str(provenance_value.get("sourceDigest")),
                )
            except CalibrationError as exc:
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation authorization is unavailable") from exc
                raise EvaluationQueryError("review authorization is invalid") from exc
            if not authorized:
                raise EvaluationQueryError("review authorization denied")
            comment = body.get("commentArtifact")
            review_provenance = cast(Mapping[str, object], body["provenance"])
            review = HumanReview(
                review_id=_uuid(body.get("reviewId"), "reviewId"),
                case_id=_uuid(body.get("caseId"), "caseId"),
                result_id=_uuid(body.get("resultId"), "resultId"),
                judge_id=report.judge_id,
                judge_version=report.judge_version,
                prompt_version=report.prompt_version,
                rubric_version=report.rubric_version,
                calibration_version=report.calibration_version,
                label=str(body.get("reviewLabel")),
                score=float(body.get("reviewScore")),
                disagreement=DisagreementClass(str(body.get("disagreement"))),
                comment_artifact_reference_id=(
                    _uuid(comment.get("artifactId"), "commentArtifact.artifactId")
                    if isinstance(comment, Mapping)
                    else None
                ),
                created_at=_timestamp(body.get("createdAt"), "createdAt"),
                review_version=_version(body.get("reviewVersion"), "reviewVersion"),
                idempotency_key=idempotency_key,
                authorization_record_id=_uuid(
                    body.get("authorizationRecordId"), "authorizationRecordId"
                ),
                outcome=JudgeOutcome(str(body.get("reviewOutcome"))),
                calibration_id=str(report.calibration_id),
                score_id=_uuid(body.get("scoreId"), "scoreId"),
                review_label=str(body.get("reviewLabel")),
                comment_artifact_version=(
                    _version(comment.get("artifactVersion"), "commentArtifact.artifactVersion")
                    if isinstance(comment, Mapping)
                    else None
                ),
                comment_artifact_digest=(
                    str(comment.get("digest")) if isinstance(comment, Mapping) else None
                ),
                provenance_component=str(review_provenance["createdByComponent"]),
                provenance_version=str(review_provenance["createdByVersion"]),
                provenance_digest=str(review_provenance["sourceDigest"]),
            )
            try:
                stored = await self.calibration_service.review(review)
            except CalibrationError as exc:
                if exc.code == "idempotency_conflict":
                    raise EvaluationConflict(
                        "idempotency key conflicts with existing state"
                    ) from exc
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation review is unavailable") from exc
                raise EvaluationQueryError("review rejected") from exc
            return _review_projection(stored)
        allowed = frozenset(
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
                "provenance",
                "createdAt",
            }
        )
        if set(body) - allowed:
            raise EvaluationQueryError("review body is invalid")
        review_id = _uuid(body.get("reviewId"), "reviewId")
        version = _version(body.get("reviewVersion"), "reviewVersion")
        for key in ("caseId", "resultId", "scoreId", "authorizationRecordId"):
            _uuid(body.get(key), key)
        calibration = body.get("calibration")
        if not isinstance(calibration, Mapping):
            raise EvaluationQueryError("calibration is invalid")
        _uuid(calibration.get("calibrationId"), "calibration.calibrationId")
        _version(calibration.get("calibrationVersion"), "calibration.calibrationVersion")
        now = _now()
        item = {
            "schemaVersion": 1,
            "resourceType": "human_review",
            "reviewId": review_id,
            "reviewVersion": version,
            "calibration": resource_ref(
                str(calibration["calibrationId"]), str(calibration["calibrationVersion"])
            ),
            "caseId": body["caseId"],
            "resultId": body["resultId"],
            "scoreId": body["scoreId"],
            "reviewScore": body.get("reviewScore"),
            "reviewOutcome": body.get("reviewOutcome"),
            "reviewLabel": body.get("reviewLabel"),
            "disagreement": body.get("disagreement"),
            "authorizationRecordId": body["authorizationRecordId"],
            "commentArtifactId": (
                cast(Mapping[str, object], body["commentArtifact"]).get("artifactId")
                if isinstance(body.get("commentArtifact"), Mapping)
                else None
            ),
            "provenance": provenance(
                source={k: v for k, v in body.items() if k != "commentArtifact"},
                component="aura.observatory.calibration",
            ),
            "createdAt": now,
        }
        stored = self.query.store.put("reviews", item)
        self.record_api_metric("success", operation="write")
        await self._publish("evaluation_review", review_id, "created", "completed")
        return stored

    async def create_qualification(
        self, body: Mapping[str, object], *, idempotency_key: str | None = None
    ) -> dict[str, object]:
        _validate_qualification_request(body)
        if self.query.backend is not None:
            if self.calibration_service is None:
                raise EvaluationUnavailable("calibration service unavailable")
            try:
                report = await self.calibration_service.get_calibration_result(
                    _uuid(body.get("calibrationResultId"), "calibrationResultId")
                )
            except CalibrationError as exc:
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation calibration is unavailable") from exc
                raise EvaluationQueryError("calibration result is invalid") from exc
            if report is None or not report.eligible:
                raise EvaluationQueryError("calibration is not eligible")
            provenance_value = body.get("provenance")
            if not isinstance(provenance_value, Mapping):
                raise EvaluationQueryError("qualification provenance is invalid")
            qualification_id = _uuid(body.get("qualificationId"), "qualificationId")
            authorization_id = _uuid(body.get("authorizationRecordId"), "authorizationRecordId")
            try:
                authorized = await self.calibration_service.is_authorized(
                    authorization_id,
                    "qualification",
                    resource_id=qualification_id,
                    scope_fingerprint=str(provenance_value.get("sourceDigest")),
                )
            except CalibrationError as exc:
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation authorization is unavailable") from exc
                raise EvaluationQueryError("qualification authorization is invalid") from exc
            if not authorized:
                raise EvaluationQueryError("qualification authorization denied")
            dataset = cast(Mapping[str, object], body.get("dataset", {}))
            suite = cast(Mapping[str, object], body.get("suite", {}))
            evaluator = cast(Mapping[str, object], body.get("evaluator", {}))
            judge = cast(Mapping[str, object], body.get("judgeDefinition", {}))
            model = cast(Mapping[str, object], body.get("model", {}))
            prompt = cast(Mapping[str, object], body.get("prompt", {}))
            rubric = cast(Mapping[str, object], body.get("rubric", {}))
            calibration = cast(Mapping[str, object], body.get("calibration", {}))
            qualification = Qualification(
                qualification_id,
                _uuid(dataset.get("id"), "dataset.id"),
                _version(dataset.get("version"), "dataset.version"),
                _uuid(suite.get("id"), "suite.id"),
                _version(suite.get("version"), "suite.version"),
                _uuid(evaluator.get("evaluatorId"), "evaluatorId"),
                _version(evaluator.get("evaluatorVersion"), "evaluatorVersion"),
                _uuid(judge.get("judgeDefinitionId"), "judgeDefinitionId"),
                _version(judge.get("judgeDefinitionVersion"), "judgeDefinitionVersion"),
                _version(str(body.get("promptVersion", report.prompt_version)), "promptVersion"),
                _version(str(body.get("rubricVersion", report.rubric_version)), "rubricVersion"),
                _version(calibration.get("calibrationVersion"), "calibrationVersion"),
                created_at=_timestamp(body.get("createdAt"), "createdAt"),
                qualification_version=_version(
                    body.get("qualificationVersion"), "qualificationVersion"
                ),
                idempotency_key=idempotency_key,
                authorization_record_id=authorization_id,
                calibration_result_id=_uuid(body.get("calibrationResultId"), "calibrationResultId"),
                model_name=str(model.get("modelName")),
                model_version=_version(model.get("modelVersion"), "modelVersion"),
                model_digest=str(model.get("modelDigest")),
                prompt_artifact_reference_id=_uuid(prompt.get("artifactId"), "prompt.artifactId"),
                prompt_artifact_version=_version(
                    prompt.get("artifactVersion"), "prompt.artifactVersion"
                ),
                prompt_artifact_digest=str(prompt.get("digest")),
                rubric_artifact_reference_id=_uuid(rubric.get("artifactId"), "rubric.artifactId"),
                rubric_artifact_version=_version(
                    rubric.get("artifactVersion"), "rubric.artifactVersion"
                ),
                rubric_artifact_digest=str(rubric.get("digest")),
                calibration_eligibility="eligible",
                qualified_at=_timestamp(body.get("qualifiedAt"), "qualifiedAt"),
                seed=report.seed,
                budget=report.budget,
                provenance_component=str(provenance_value.get("createdByComponent")),
                provenance_version=_version(
                    provenance_value.get("createdByVersion"), "createdByVersion"
                ),
                provenance_digest=str(provenance_value.get("sourceDigest")),
                calibration_id=_uuid(calibration.get("calibrationId"), "calibrationId"),
            )
            try:
                stored = await self.calibration_service.qualify(
                    qualification,
                    report,
                    owner_authorized=True,
                    idempotency_key=idempotency_key,
                )
            except CalibrationError as exc:
                if exc.code == "idempotency_conflict":
                    raise EvaluationConflict(
                        "idempotency key conflicts with existing state"
                    ) from exc
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation qualification is unavailable") from exc
                raise EvaluationQueryError("qualification rejected") from exc
            return _qualification_projection(stored)
        for key in ("qualificationId", "calibrationResultId", "authorizationRecordId"):
            _uuid(body.get(key), key)
        for key in ("qualificationVersion",):
            _version(body.get(key), key)
        now = _now()
        item = {
            "schemaVersion": 1,
            "resourceType": "judge_qualification",
            "qualificationId": body["qualificationId"],
            "qualificationVersion": body["qualificationVersion"],
            "state": "qualified",
            "dataset": dict(cast(Mapping[str, object], body.get("dataset", {}))),
            "suite": dict(cast(Mapping[str, object], body.get("suite", {}))),
            "evaluator": dict(cast(Mapping[str, object], body.get("evaluator", {}))),
            "judgeDefinition": dict(cast(Mapping[str, object], body.get("judgeDefinition", {}))),
            "calibration": dict(cast(Mapping[str, object], body.get("calibration", {}))),
            "calibrationResultId": body["calibrationResultId"],
            "authorizationRecordId": body["authorizationRecordId"],
            "scoreDisposition": "calibrated_enabled",
            "provenance": provenance(source=body, component="aura.observatory.calibration"),
            "createdAt": now,
        }
        stored = self.query.store.put("qualifications", item)
        await self._publish(
            "evaluation_qualification", body["qualificationId"], "qualified", "qualified"
        )
        self.record_api_metric("success", operation="write")
        return stored

    async def revoke_qualification(
        self,
        qualification_id: str,
        *,
        idempotency_key: str,
        authorization_record_id: str | None = None,
        revoked_at: object | None = None,
    ) -> dict[str, object]:
        _validate_revoke_request(
            {
                "action": "revoke",
                "authorizationRecordId": authorization_record_id,
                "revokedAt": revoked_at,
            }
        )
        if self.query.backend is not None:
            if self.calibration_service is None:
                raise EvaluationUnavailable("calibration service unavailable")
            try:
                stored = await self.calibration_service.revoke(
                    qualification_id,
                    at=_timestamp(revoked_at, "revokedAt"),
                    authorization_record_id=_uuid(
                        authorization_record_id, "authorizationRecordId"
                    ),
                    idempotency_key=idempotency_key,
                )
            except CalibrationError as exc:
                if exc.code == "idempotency_conflict":
                    raise EvaluationConflict(
                        "idempotency key conflicts with existing state"
                    ) from exc
                if exc.code in {"database_failure", "storage_failure"}:
                    raise EvaluationUnavailable("evaluation calibration is unavailable") from exc
                raise EvaluationQueryError("qualification revocation rejected") from exc
            if stored is None:
                raise EvaluationNotFound("qualification not found")
            return _qualification_projection(stored)
        if self.query.backend is not None:
            raise EvaluationQueryError("calibration repository unavailable")
        item = self.query.get("qualifications", qualification_id)
        updated = dict(item)
        updated["state"] = "revoked"
        updated["scoreDisposition"] = "advisory_only"
        items = self.query.store._items("qualifications")
        items[:] = [
            updated if row.get("qualificationId") == qualification_id else row for row in items
        ]
        self.query.store.history.insert(
            0,
            {
                "historyId": str(uuid4()),
                "resourceType": "qualification",
                "resourceId": qualification_id,
                "resourceVersion": updated.get("qualificationVersion"),
                "change": "revoked",
                "state": "revoked",
                "occurredAt": _now(),
            },
        )
        await self._publish("evaluation_qualification", qualification_id, "revoked", "revoked")
        return updated
