# ruff: noqa: E501

"""Job submission, cancellation and deletion commands of the evaluation application service."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import datetime
from time import monotonic
from typing import cast
from uuid import NAMESPACE_URL, uuid4, uuid5

from aura_observatory.evaluation_api_projections import _job_projection
from aura_observatory.evaluation_api_service_core import EvaluationServiceCore
from aura_observatory.evaluation_api_validation import (
    _json_digest,
    _now,
    _timestamp,
    _uuid,
    _validate_deletion_request,
    _version,
)
from aura_observatory.evaluation_definitions import (
    DefinitionNotFoundError,
    DefinitionStorageError,
    DefinitionValidationError,
)
from aura_observatory.evaluation_orchestration import EvaluationAdmission, OrchestrationError
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationNotFound,
    EvaluationQueryError,
    EvaluationUnavailable,
)
from aura_observatory.evaluation_storage import (
    ArtifactStorageError,
    DeletionCommand,
    DeletionKind,
    DeletionSelector,
)


class EvaluationJobCommands(EvaluationServiceCore):
    """Job submission, cancellation and deletion commands."""

    async def submit_job(
        self, body: Mapping[str, object], idempotency_key: str
    ) -> dict[str, object]:
        if self.orchestration is None:
            raise EvaluationQueryError("orchestration service unavailable")
        request_id = _uuid(body.get("requestId"), "requestId")
        request_version = _version(body.get("requestVersion"), "requestVersion")
        dataset = body.get("dataset")
        suite = body.get("suite")
        evaluator = body.get("evaluator")
        if (
            not isinstance(dataset, Mapping)
            or not isinstance(suite, Mapping)
            or not isinstance(evaluator, Mapping)
        ):
            raise EvaluationQueryError("definition reference is invalid")
        dataset_id = _uuid(dataset.get("id"), "dataset.id")
        dataset_version = _version(dataset.get("version"), "dataset.version")
        suite_id = _uuid(suite.get("id"), "suite.id")
        suite_version = _version(suite.get("version"), "suite.version")
        evaluator_id = _uuid(evaluator.get("id"), "evaluator.id")
        evaluator_version = _version(evaluator.get("version"), "evaluator.version")
        capture = body.get("captureClassification")
        if capture not in {
            "metadata_only",
            "hashed",
            "redacted",
            "sampled_content",
            "full_content",
        }:
            raise EvaluationQueryError("captureClassification is invalid")
        request_data = body.get("requestData")
        if not isinstance(request_data, Mapping):
            raise EvaluationQueryError("requestData is invalid")
        binding_started = monotonic()
        if self.query.backend is not None:
            if self.definition_service is None:
                self.record_binding_validation(
                    "unavailable",
                    started=binding_started,
                    error_code="provider_unavailable",
                )
                raise EvaluationUnavailable("definition service unavailable")
            runner_provenance = request_data.get("provenance")
            target_component = request_data.get("targetComponent")
            case_ids = request_data.get("caseIds")
            limits = request_data.get("limits")
            execution_limits = limits.get("execution") if isinstance(limits, Mapping) else None
            raw_max_attempts = body.get("maxAttempts")
            if (
                not isinstance(runner_provenance, Mapping)
                or not isinstance(target_component, Mapping)
                or not isinstance(case_ids, list)
                or not all(isinstance(case_id, str) for case_id in case_ids)
                or not isinstance(execution_limits, Mapping)
                or not isinstance(raw_max_attempts, int)
                or isinstance(raw_max_attempts, bool)
            ):
                self.record_binding_validation(
                    "invalid",
                    started=binding_started,
                    error_code="validation",
                )
                raise EvaluationQueryError("runner bindings are invalid")
            try:
                await self.definition_service.validate_execution_bindings(
                    dataset_id=dataset_id,
                    dataset_version=dataset_version,
                    suite_id=suite_id,
                    suite_version=suite_version,
                    evaluator_id=evaluator_id,
                    evaluator_version=evaluator_version,
                    provenance=runner_provenance,
                    target_component=target_component,
                    case_ids=cast(Sequence[str], case_ids),
                    execution_limits=cast(Mapping[str, object], execution_limits),
                    max_attempts=raw_max_attempts,
                )
            except DefinitionStorageError as exc:
                self.record_binding_validation(
                    "unavailable",
                    started=binding_started,
                    error_code="database_failure",
                )
                raise EvaluationUnavailable("definition storage is unavailable") from exc
            except DefinitionNotFoundError as exc:
                self.record_binding_validation(
                    "not_found",
                    started=binding_started,
                    error_code="not_found",
                )
                raise EvaluationQueryError("evaluation bindings are invalid") from exc
            except DefinitionValidationError as exc:
                self.record_binding_validation(
                    "invalid",
                    started=binding_started,
                    error_code="validation",
                )
                raise EvaluationQueryError("evaluation bindings are invalid") from exc
            self.record_binding_validation("accepted", started=binding_started)
        admission = EvaluationAdmission(
            request_id=request_id,
            idempotency_key=idempotency_key,
            request_version=request_version,
            dataset_id=dataset_id,
            dataset_version=dataset_version,
            suite_id=suite_id,
            suite_version=suite_version,
            evaluator_id=evaluator_id,
            evaluator_version=evaluator_version,
            capture_classification=str(capture),
            deadline_at=_timestamp(body.get("deadlineAt"), "deadlineAt"),
            max_attempts=int(body.get("maxAttempts", 0)),
            envelope={"data": dict(request_data)},
            created_at=_timestamp(body.get("createdAt"), "createdAt"),
        )
        try:
            job = await self.orchestration.admit(admission)
        except OrchestrationError as exc:
            if exc.code == "idempotency_conflict":
                raise EvaluationConflict("idempotency key conflicts with existing state") from exc
            if exc.code in {"database_failure", "storage_failure", "transport_unavailable"}:
                raise EvaluationUnavailable("evaluation orchestration is unavailable") from exc
            raise EvaluationQueryError("evaluation admission rejected") from exc
        self.record_api_metric("success", operation="write")
        if self.query.backend is not None:
            # The admission response is read back through the authoritative
            # projection so counts, timestamps, and runner provenance come
            # from the committed PostgreSQL row rather than the in-process
            # admission object.
            projected = await self.query.get_async("jobs", job.job_id)
            if cast(object, projected) is None:
                raise EvaluationUnavailable("admitted job projection is unavailable")
            result = projected
        else:
            result = _job_projection(job)
        # Durable orchestration publishes the committed transition through the
        # shared PostgreSQL live-event boundary.  The API must not duplicate it.
        return result

    async def cancel_job(
        self, job_id: str, *, idempotency_key: str, reason: str = "OWNER_REQUESTED"
    ) -> dict[str, object]:
        if self.orchestration is not None and self.query.backend is not None:
            try:
                accepted = await self.orchestration.cancel(
                    job_id, reason=reason, idempotency_key=idempotency_key
                )
            except OrchestrationError as exc:
                if exc.code == "idempotency_conflict":
                    raise EvaluationConflict(
                        "idempotency key conflicts with existing state"
                    ) from exc
                if exc.code in {"database_failure", "storage_failure", "transport_unavailable"}:
                    raise EvaluationUnavailable("evaluation orchestration is unavailable") from exc
                raise EvaluationQueryError("cancellation rejected") from exc
            if not accepted:
                raise EvaluationNotFound("evaluation job not found")
            self.record_api_metric("success", operation="write")
            return await self.query.get_async("jobs", job_id)
        if self.query.backend is not None:
            raise EvaluationQueryError("orchestration service unavailable")
        job = self.query.get("jobs", job_id)
        if job.get("status") not in {"queued", "running"}:
            return job
        updated = dict(job)
        updated["status"] = "cancelled"
        updated["updatedAt"] = _now()
        items = self.query.store._items("jobs")
        items[:] = [updated if item.get("jobId") == job_id else item for item in items]
        self.query.store.history.insert(
            0,
            {
                "historyId": str(uuid4()),
                "resourceType": "job",
                "resourceId": job_id,
                "resourceVersion": None,
                "change": "cancel_requested",
                "state": "cancelled",
                "occurredAt": _now(),
            },
        )
        await self._publish("evaluation_job", job_id, "cancel_requested", "cancelled")
        self.record_api_metric("success", operation="write")
        if self.orchestration is not None:
            try:
                await self.orchestration.cancel(job_id, idempotency_key=idempotency_key)
            except Exception:
                # The persisted command projection remains authoritative; provider
                # unavailability is surfaced by the next REST snapshot.
                pass
        return updated

    async def create_deletion(
        self, body: Mapping[str, object], idempotency_key: str
    ) -> dict[str, object]:
        _validate_deletion_request(body)
        if self.query.backend is not None:
            if self.deletion_service is None:
                raise EvaluationQueryError("deletion service unavailable")
            command_id = _uuid(body.get("commandId"), "commandId")
            requested_at = _timestamp(body.get("requestedAt"), "requestedAt")
            kind_value = str(body.get("kind"))
            try:
                kind = DeletionKind(kind_value)
            except ValueError as exc:
                raise EvaluationQueryError("deletion selector is invalid") from exc
            value: str | datetime | None
            if kind is DeletionKind.CUTOFF:
                value = _timestamp(body.get("cutoff"), "cutoff")
            elif kind is DeletionKind.PURGE_ALL:
                value = None
            else:
                field = {
                    DeletionKind.JOB: "jobId",
                    DeletionKind.DATASET: "datasetId",
                    DeletionKind.SUITE: "suiteId",
                }[kind]
                value = _uuid(body.get(field), field)
            command = DeletionCommand(
                command_id=command_id,
                idempotency_key=_uuid(idempotency_key, "idempotencyKey"),
                selector=DeletionSelector(kind, value),
                confirmation="DELETE_EVALUATION_ARTIFACTS",
                requested_at=requested_at,
            )
            try:
                await self.deletion_service.create_command(command)
            except ArtifactStorageError as exc:
                if exc.failure_code == "idempotency_conflict":
                    raise EvaluationConflict(
                        "idempotency key conflicts with existing state"
                    ) from exc
                if exc.failure_code in {
                    "database_failure",
                    "provider_unavailable",
                }:
                    raise EvaluationUnavailable("evaluation deletion is unavailable") from exc
                raise EvaluationQueryError("deletion command rejected") from exc
            except Exception as exc:
                raise EvaluationUnavailable("evaluation deletion is unavailable") from exc
            action = {
                "actionId": command.command_id,
                "scope": kind.value,
                "resourceId": value if isinstance(value, str) else None,
                "resourceVersion": None,
                "cutoff": value.isoformat().replace("+00:00", "Z")
                if isinstance(value, datetime)
                else None,
                "status": "queued",
                "deletedArtifactCount": 0,
                "deletedMetadataCount": 0,
                "failureCode": None,
                "createdAt": command.requested_at.isoformat().replace("+00:00", "Z"),
                "startedAt": None,
                "finishedAt": None,
            }
            return cast(dict[str, object], action)
        digest = _json_digest(body)
        prior = self.query.store.idempotency.get(idempotency_key)
        if prior is not None:
            if prior[1] != digest:
                raise EvaluationConflict("idempotency key conflicts with existing state")
            return dict(prior[2])
        action_id = str(
            uuid5(NAMESPACE_URL, "aura-observatory:evaluation-deletion:" + idempotency_key)
        )
        scope = str(body.get("kind"))
        resource_id: str | None = None
        resource_version: str | None = None
        if scope == "job":
            resource_id = _uuid(body.get("jobId"), "jobId")
        elif scope in {"dataset", "suite"}:
            resource_id = _uuid(body.get(f"{scope}Id"), f"{scope}Id")
        cutoff = _timestamp(body.get("cutoff"), "cutoff") if scope == "cutoff" else None
        item = {
            "actionId": action_id,
            "scope": scope,
            "resourceId": resource_id,
            "resourceVersion": resource_version,
            "cutoff": cutoff.isoformat().replace("+00:00", "Z") if cutoff else None,
            "status": "queued",
            "deletedArtifactCount": 0,
            "deletedMetadataCount": 0,
            "failureCode": None,
            "createdAt": _now(),
            "startedAt": None,
            "finishedAt": None,
        }
        stored = self.query.store.put("deletions", item, change="deletion_requested")
        self.query.store.idempotency[idempotency_key] = (action_id, digest, stored)
        await self._publish("evaluation_deletion", action_id, "deletion_requested", "queued")
        self.record_api_metric("success", operation="write")
        return stored
