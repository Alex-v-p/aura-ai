# ruff: noqa: E501

"""Capture-authorization, artifact and local-judge admission commands of the evaluation application service."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import AsyncIterator, Mapping, Sequence
from datetime import UTC
from time import monotonic
from typing import cast

from aura_observatory.evaluation_api_payloads import (
    _validate_artifact_upload_metadata,
    _validate_capture_authorization_payload,
    _validate_local_judge_payload,
)
from aura_observatory.evaluation_api_projections import _capture_authorization_projection
from aura_observatory.evaluation_api_service_core import EvaluationServiceCore
from aura_observatory.evaluation_api_validation import _json_digest, _timestamp
from aura_observatory.evaluation_definitions import (
    DefinitionCommandPendingError,
    DefinitionConflictError,
    DefinitionStorageError,
    DefinitionValidationError,
)
from aura_observatory.evaluation_judges import (
    JudgeArtifactReference,
    JudgeError,
    LocalJudgeDefinition,
)
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationQueryError,
    EvaluationUnavailable,
)
from aura_observatory.evaluation_storage import (
    ArtifactStorageError,
    ArtifactUpload,
    CaptureAuthorizationCommand,
)


class EvaluationAdmissionCommands(EvaluationServiceCore):
    """Capture-authorization, artifact and local-judge admission commands."""

    async def create_capture_authorization(
        self, body: Mapping[str, object], *, idempotency_key: str
    ) -> dict[str, object]:
        """Durably admit one content-free owner capture authorization."""

        started = monotonic()
        if self.artifact_metadata is None:
            raise EvaluationUnavailable("artifact storage is unavailable")
        normalized = _validate_capture_authorization_payload(body)
        command = CaptureAuthorizationCommand(
            authorization_record_id=cast(str, normalized["authorizationRecordId"]),
            request_id=cast(str, normalized["requestId"]),
            dataset_id=cast(str, cast(Mapping[str, object], normalized["dataset"])["id"]),
            dataset_version=cast(str, cast(Mapping[str, object], normalized["dataset"])["version"]),
            capture_classification=cast(str, normalized["captureClassification"]),
            authorization_purpose=cast(str, normalized["authorizationPurpose"]),
            authorization_context=cast(str, normalized["authorizationContext"]),
            retention_mode=cast(str, normalized["retentionMode"]),
            authorized_at=_timestamp(normalized["authorizedAt"], "authorizedAt"),
            idempotency_key=idempotency_key,
            request_fingerprint=_json_digest(normalized),
        )
        try:
            record = await self.artifact_metadata.create_capture_authorization(command)
        except ArtifactStorageError as exc:
            if exc.failure_code == "idempotency_conflict":
                raise EvaluationConflict("idempotency key conflicts with existing state") from exc
            raise EvaluationUnavailable("capture authorization is unavailable") from exc
        except Exception as exc:
            raise EvaluationUnavailable("capture authorization is unavailable") from exc
        response = _capture_authorization_projection(record)
        self._record_admission_span(
            operation="capture_authorization_admission", started=started, outcome="success",
            dependency="postgresql",
        )
        self.record_api_metric("success", operation="write")
        return response

    async def create_artifact(
        self,
        metadata: Mapping[str, object],
        stream: AsyncIterator[bytes],
        *,
        idempotency_key: str,
    ) -> dict[str, object]:
        """Admit one bounded multipart artifact through the Garage port."""

        started = monotonic()
        if self.artifact_storage is None:
            raise EvaluationUnavailable("artifact storage is unavailable")
        normalized = _validate_artifact_upload_metadata(metadata)
        provenance_value = cast(Mapping[str, object], normalized["provenance"])
        dataset = cast(Mapping[str, object], provenance_value["dataset"])
        suite = cast(Mapping[str, object], provenance_value["suite"])
        artifact_id = cast(str, normalized["artifactId"])
        authorization = cast(Mapping[str, object], normalized["captureAuthorization"])
        authorization_metadata = None
        if self.artifact_metadata is None:
            raise EvaluationUnavailable("artifact metadata is unavailable")
        authorization_metadata = await self.artifact_metadata.lookup_authorization_metadata(
            cast(str, authorization["authorizationRecordId"]),
            cast(str, dataset["resourceId"]),
        )
        if (
            authorization_metadata is None
            or authorization_metadata.revoked
            or authorization_metadata.status != "authorized"
            or authorization_metadata.dataset_version != str(dataset["resourceVersion"])
            or authorization_metadata.capture_classification != authorization["captureClassification"]
            or authorization_metadata.authorization_purpose != authorization["authorizationPurpose"]
            or authorization_metadata.authorization_context != authorization["authorizationContext"]
            or authorization_metadata.retention_mode != normalized["retentionMode"]
            or authorization_metadata.authorized_at != _timestamp(authorization["authorizedAt"], "authorizedAt")
        ):
            raise ArtifactStorageError("authorization_required")
        request_id = authorization_metadata.request_id or cast(str, authorization["authorizationRecordId"])
        request = ArtifactUpload(
            artifact_id=artifact_id,
            artifact_reference_id=artifact_id,
            request_id=request_id,
            result_id=artifact_id,
            idempotency_key=idempotency_key,
            authorization_record_id=cast(str, authorization["authorizationRecordId"]),
            capture_classification=cast(str, authorization["captureClassification"]),
            media_classification=cast(str, normalized["mediaClassification"]),
            media_type=cast(str, normalized["mediaType"]),
            expected_sha256=cast(str, cast(Mapping[str, object], normalized["integrity"])["digest"]),
            max_bytes=int(normalized["byteCount"]),
            job_id=artifact_id,
            dataset_id=cast(str, dataset["resourceId"]),
            suite_id=cast(str, suite["resourceId"]),
            created_at=_timestamp(normalized["createdAt"], "createdAt"),
            authorization_purpose=cast(str, authorization["authorizationPurpose"]),
            authorization_context=cast(str, authorization["authorizationContext"]),
            intended_use={
                "dataset_case": "input",
                "input": "input",
                "expected_output": "input",
                "judge_prompt": "prompt",
                "judge_rubric": "rubric",
            }[cast(str, normalized["purpose"])],
            artifact_version=cast(str, normalized["artifactVersion"]),
        )
        try:
            record = await self.artifact_storage.store(request, stream)
        except ArtifactStorageError:
            raise
        except Exception as exc:
            raise EvaluationUnavailable("artifact storage is unavailable") from exc
        if (
            record.artifact_id != artifact_id
            or record.artifact_reference_id != artifact_id
            or record.artifact_version != cast(str, normalized["artifactVersion"])
            or record.sha256 != cast(str, cast(Mapping[str, object], normalized["integrity"])["digest"])
            or record.byte_count != int(normalized["byteCount"])
            or record.media_type != cast(str, normalized["mediaType"])
            or record.media_classification != cast(str, normalized["mediaClassification"])
            or record.authorization_record_id != cast(str, authorization["authorizationRecordId"])
            or record.capture_classification != cast(str, authorization["captureClassification"])
            or record.authorization_context != cast(str, authorization["authorizationContext"])
            or record.authorization_purpose != cast(str, authorization["authorizationPurpose"])
            or record.intended_use != {
                "dataset_case": "input", "input": "input", "expected_output": "input",
                "judge_prompt": "prompt", "judge_rubric": "rubric",
            }[cast(str, normalized["purpose"])]
            or not record.created_at
        ):
            raise ArtifactStorageError("artifact_state_conflict")
        response = {
            "schemaVersion": 1,
            "resourceType": "artifact",
            "artifactId": record.artifact_id,
            "artifactVersion": record.artifact_version,
            "jobId": record.job_id,
            "resultId": record.result_id,
            "purpose": normalized["purpose"],
            "mediaClassification": record.media_classification,
            "mediaType": record.media_type,
            "digest": record.sha256,
            "byteCount": record.byte_count,
            "captureClassification": record.capture_classification,
            "authorizationRecordId": record.authorization_record_id,
            "retentionMode": normalized["retentionMode"],
            "deletionStatus": "retained",
            "provenance": normalized["provenance"],
            "createdAt": record.created_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
        }
        self.record_api_metric("success", operation="write")
        self._record_admission_span(
            operation="artifact_admission", started=started, outcome="success",
            dependency="garage",
        )
        return response

    async def create_local_judge_evaluator(
        self, body: Mapping[str, object], *, idempotency_key: str
    ) -> dict[str, object]:
        """Admit a local-only judge and durable evaluator identity."""

        started = monotonic()
        if self.judge_definitions is None:
            raise EvaluationUnavailable("local judge definitions are unavailable")
        payload = _validate_local_judge_payload(body)
        fingerprint = _json_digest(payload)
        prior = self._command_replays.get(idempotency_key)
        if prior is not None:
            if prior[0] != fingerprint:
                raise EvaluationConflict("idempotency key conflicts with existing state")
            return dict(prior[1])
        durable_claim = None
        if self.definition_commands is not None:
            try:
                durable_claim = await self.definition_commands.begin_definition_command(
                    "create_local_judge_evaluator",
                    idempotency_key,
                    fingerprint,
                    cast(str, payload["evaluatorId"]),
                    cast(str, payload["evaluatorVersion"]),
                )
            except DefinitionConflictError as exc:
                raise EvaluationConflict("idempotency key conflicts with existing state") from exc
            except (DefinitionCommandPendingError, DefinitionStorageError) as exc:
                raise EvaluationUnavailable("local judge command is unavailable") from exc
            if durable_claim.replay is not None:
                return dict(durable_claim.replay)
            if not durable_claim.claimed or not durable_claim.claim_token:
                raise EvaluationUnavailable("local judge command is unavailable")

        prompt = await self._judge_artifact_reference(payload["prompt"], "prompt")
        rubric = await self._judge_artifact_reference(payload["rubric"], "rubric")
        model = cast(Mapping[str, object], payload["model"])
        budget = cast(Mapping[str, object], payload["budget"])
        provenance_value = cast(Mapping[str, object], payload["provenance"])
        definition = LocalJudgeDefinition(
            judge_id=cast(str, payload["judgeDefinitionId"]),
            judge_version=cast(str, payload["judgeDefinitionVersion"]),
            model_name=cast(str, model["modelName"]),
            model_version=cast(str, model["modelVersion"]),
            model_digest=cast(str, model["modelDigest"]),
            prompt_version=cast(str, cast(Mapping[str, object], payload["prompt"])["artifactVersion"]),
            rubric_version=cast(str, cast(Mapping[str, object], payload["rubric"])["artifactVersion"]),
            calibration_version=cast(str, cast(Mapping[str, object], payload["calibration"])["calibrationVersion"]),
            prompt_artifact=prompt,
            rubric_artifact=rubric,
            seed=cast(int, payload["seed"]),
            timeout_seconds=cast(int, budget["timeoutMs"]) / 1000.0,
            max_output_bytes=cast(int, budget["maxOutputBytes"]),
            max_output_tokens=cast(int, budget["maxOutputTokens"]),
            max_input_bytes=cast(int, budget["maxInputBytes"]),
            context_tokens=cast(int, budget["maxContextTokens"]),
            max_concurrency=cast(int, budget["maxConcurrency"]),
            metric=cast(str, payload["metric"]),
            calibration_id=cast(str, cast(Mapping[str, object], payload["calibration"])["calibrationId"]),
            created_at=_timestamp(payload["createdAt"], "createdAt"),
            provenance_component=cast(str, provenance_value["createdByComponent"]),
            provenance_version=cast(str, provenance_value["createdByVersion"]),
            provenance_digest=cast(str, provenance_value["sourceDigest"]),
            evaluator_id=cast(str, payload["evaluatorId"]),
            evaluator_version=cast(str, payload["evaluatorVersion"]),
        )
        try:
            created = await self.judge_definitions.create(definition)
        except JudgeError as exc:
            if str(exc) in {"validation", "artifact_unauthorized"}:
                raise EvaluationQueryError("invalid request") from exc
            raise EvaluationUnavailable("local judge definitions are unavailable") from exc
        generic_payload: dict[str, object] = {
            "schemaVersion": 1,
            "resourceType": "evaluator",
            "evaluatorId": created.evaluator_id,
            "evaluatorVersion": created.evaluator_version,
            "kind": "local_judge",
            "metric": created.metric,
            "componentIds": list(cast(Sequence[str], payload["componentIds"])),
            "rubricVersion": created.rubric_version,
            "calibrationVersion": created.calibration_version,
            "retentionMode": "manual_only",
            "provenance": payload["provenance"],
            "createdAt": payload["createdAt"],
        }
        if self.definition_commands is None:
            admitted_evaluator = definition
        else:
            try:
                admitted_evaluator = await self.definition_commands.admit_evaluator(generic_payload)
            except (DefinitionValidationError, DefinitionConflictError) as exc:
                raise EvaluationConflict("evaluator definition conflicts with existing state") from exc
            except Exception as exc:
                raise EvaluationUnavailable("evaluator definitions are unavailable") from exc
        response = {
            "schemaVersion": 1,
            "resourceType": "evaluator",
            "evaluatorId": admitted_evaluator.evaluator_id,
            "evaluatorVersion": admitted_evaluator.evaluator_version,
            "kind": "local_judge",
            "metric": admitted_evaluator.metric,
            "componentIds": list(cast(Sequence[str], payload["componentIds"])),
            "rubricVersion": created.rubric_version,
            "calibrationVersion": created.calibration_version,
            "retentionMode": "manual_only",
            "provenance": payload["provenance"],
            "createdAt": created.created_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
        }
        if durable_claim is not None and self.definition_commands is not None:
            try:
                response = await self.definition_commands.complete_definition_command(
                    "create_local_judge_evaluator",
                    idempotency_key,
                    fingerprint,
                    response,
                    durable_claim.claim_token,
                )
            except (DefinitionCommandPendingError, DefinitionStorageError) as exc:
                raise EvaluationUnavailable("local judge command is unavailable") from exc
        self._command_replays[idempotency_key] = (fingerprint, response)
        self.record_api_metric("success", operation="write")
        self._record_admission_span(
            operation="local_judge_admission", started=started, outcome="success",
            dependency="postgresql",
        )
        return response

    async def _judge_artifact_reference(
        self, value: object, intended_use: str
    ) -> JudgeArtifactReference:
        data = cast(Mapping[str, object], value)
        if self.artifact_metadata is None:
            raise EvaluationUnavailable("artifact metadata is unavailable")
        metadata = await self.artifact_metadata.lookup_artifact_metadata(
            cast(str, data["artifactId"])
        )
        if metadata is None:
            raise EvaluationQueryError("artifact reference is unavailable")
        if (
            metadata.artifact_reference_id != str(data["artifactId"])
            or metadata.artifact_version != str(data["artifactVersion"])
            or metadata.sha256 != str(data["digest"])
            or metadata.intended_use != intended_use
            or metadata.status != "available"
            or metadata.revoked
            or metadata.retention_mode != "manual_only"
            or metadata.media_classification != "evaluation_input"
            or metadata.media_type not in {"application/json", "text/plain", "text/markdown"}
        ):
            raise EvaluationQueryError("artifact reference is unavailable")
        return JudgeArtifactReference(
            artifact_reference_id=str(metadata.artifact_reference_id),
            dataset_id=str(metadata.dataset_id),
            authorization_record_id=str(metadata.authorization_record_id),
            sha256=str(metadata.sha256),
            byte_count=int(metadata.byte_count),
            media_type=str(metadata.media_type),
            capture_classification=str(metadata.capture_classification),
            authorization_purpose=str(metadata.authorization_purpose),
            revoked=bool(metadata.revoked),
            artifact_version=str(metadata.artifact_version),
            authorization_context=str(metadata.authorization_context),
            retention_mode=str(metadata.retention_mode),
            media_classification=str(metadata.media_classification),
            intended_use=intended_use,
        )
