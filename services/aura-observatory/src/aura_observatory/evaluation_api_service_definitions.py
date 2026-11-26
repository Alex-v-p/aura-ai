# ruff: noqa: E501

"""Bounded resource reads and definition commands of the evaluation application service."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Mapping
from time import monotonic
from typing import cast

from aura_observatory.evaluation_api_projections import _project_definition_replay
from aura_observatory.evaluation_api_service_core import EvaluationServiceCore
from aura_observatory.evaluation_api_validation import (
    _json_digest,
    _now,
    _uuid,
    _validate_definition_request,
    _version,
)
from aura_observatory.evaluation_definitions import (
    DefinitionCommandPendingError,
    DefinitionConflictError,
    DefinitionStorageError,
)
from aura_observatory.evaluation_query import (
    EvaluationConflict,
    EvaluationQueryError,
    EvaluationUnavailable,
    project_definition,
    provenance,
    resource_ref,
)


class EvaluationDefinitionCommands(EvaluationServiceCore):
    """Bounded resource reads and definition commands."""

    async def list_collection(
        self,
        kind: str,
        *,
        cursor: str | None = None,
        limit: int = 50,
        filters: Mapping[str, object] | None = None,
    ) -> dict[str, object]:
        """Read one bounded collection through the public application port."""

        started = monotonic()
        try:
            result = await self.query.collection_async(
                kind,
                cursor=cursor,
                limit=limit,
                filters=filters,
            )
        except EvaluationUnavailable:
            self._record_span(
                operation="collection", started=started, outcome="unavailable",
                dependency="postgresql", error_code="provider_unavailable"
            )
            raise
        except Exception:
            self._record_span(
                operation="collection", started=started, outcome="failure",
                dependency="postgresql", error_code="database_failure"
            )
            raise
        self._record_span(
            operation="collection", started=started, outcome="success", dependency="postgresql"
        )
        return result

    async def list_history(
        self,
        *,
        cursor: str | None = None,
        limit: int = 50,
        resource_type: str | None = None,
        resource_id: str | None = None,
    ) -> dict[str, object]:
        """Read content-free evaluation history through the public port."""

        started = monotonic()
        try:
            result = await self.query.history_page_async(
                cursor=cursor,
                limit=limit,
                resource_type=resource_type,
                resource_id=resource_id,
            )
        except EvaluationUnavailable:
            self.record_api_metric("unavailable")
            self._record_span(
                operation="history", started=started, outcome="unavailable",
                dependency="postgresql", error_code="provider_unavailable"
            )
            raise
        except Exception:
            self.record_api_metric("failure")
            self._record_span(
                operation="history", started=started, outcome="failure",
                dependency="postgresql", error_code="database_failure"
            )
            raise
        self._record_span(
            operation="history", started=started, outcome="success", dependency="postgresql"
        )
        self.record_api_metric("success")
        return result

    async def get_resource(
        self, kind: str, identifier: str, version: str | None = None
    ) -> dict[str, object] | None:
        """Read one resource through the instrumented application boundary."""

        started = monotonic()
        try:
            result = await self.query.get_async(kind, identifier, version)
        except EvaluationUnavailable:
            self.record_api_metric("unavailable")
            self._record_span(
                operation="query", started=started, outcome="unavailable",
                dependency="postgresql", error_code="provider_unavailable"
            )
            raise
        except Exception:
            self.record_api_metric("failure")
            self._record_span(
                operation="query", started=started, outcome="failure",
                dependency="postgresql", error_code="database_failure"
            )
            raise
        self._record_span(
            operation="query", started=started, outcome="success", dependency="postgresql"
        )
        self.record_api_metric("success")
        return result

    async def _renew_definition_claim_if_needed(
        self,
        operation: str,
        idempotency_key: str | None,
        request_fingerprint: str,
        claim_token: str | None,
    ) -> None:
        if (
            self.query.backend is None
            or idempotency_key is None
            or claim_token is None
            or self.definition_service is None
        ):
            return
        started = monotonic()
        try:
            await self.definition_service.renew_definition_command(
                operation, idempotency_key, request_fingerprint, claim_token
            )
        except DefinitionCommandPendingError as exc:
            self.record_definition_command_ledger(
                started,
                "unavailable",
                phase="definition_renewal",
                error_code="lease_lost",
            )
            raise EvaluationUnavailable("definition command lease is unavailable") from exc
        except DefinitionStorageError as exc:
            self.record_definition_command_ledger(
                started,
                "unavailable",
                phase="definition_renewal",
                error_code="database_failure",
            )
            raise EvaluationUnavailable("definition command lease is unavailable") from exc
        self.record_definition_command_ledger(
            started,
            "success",
            phase="definition_renewal",
        )

    async def create_definition(
        self, kind: str, body: Mapping[str, object], *, idempotency_key: str | None = None
    ) -> dict[str, object]:
        if kind not in {"dataset", "suite"}:
            raise EvaluationQueryError("definition operation is invalid")
        request_digest = _json_digest(body)
        if idempotency_key is not None and self.query.backend is None:
            prior = self.query.store.idempotency.get(idempotency_key)
            if prior is not None:
                if prior[1] != request_digest:
                    raise EvaluationConflict("idempotency key conflicts with existing state")
                return dict(prior[2])
        # Reject the complete request tree before domain admission.  This is
        # deliberately after replay lookup so an established idempotency key
        # retains its conflict/replay semantics even if a retried payload has
        # an invalid value; no domain service is reached in either case.
        _validate_definition_request(kind, body)
        durable_definition_command = False
        definition_claim_token: str | None = None
        if self.query.backend is not None and idempotency_key is not None:
            if self.definition_service is None:
                raise EvaluationUnavailable("definition service unavailable")
            command_resource_id = _uuid(
                body.get("datasetId" if kind == "dataset" else "suiteId"),
                "datasetId" if kind == "dataset" else "suiteId",
            )
            command_resource_version = _version(
                body.get("datasetVersion" if kind == "dataset" else "suiteVersion"),
                "datasetVersion" if kind == "dataset" else "suiteVersion",
            )
            ledger_started = monotonic()
            try:
                replay = await self.definition_service.begin_definition_command(
                    f"create_{kind}",
                    idempotency_key,
                    request_digest,
                    command_resource_id,
                    command_resource_version,
                )
            except DefinitionConflictError as exc:
                self.record_definition_command_ledger(
                    ledger_started,
                    "failure",
                    phase="definition_claim",
                    error_code="conflict",
                )
                raise EvaluationConflict(
                    "idempotency key conflicts with existing state"
                ) from exc
            except DefinitionCommandPendingError as exc:
                self.record_definition_command_ledger(
                    ledger_started,
                    "unavailable",
                    phase="definition_claim",
                    error_code="conflict",
                )
                raise EvaluationUnavailable("definition command is in progress") from exc
            except DefinitionStorageError as exc:
                self.record_definition_command_ledger(
                    ledger_started,
                    "unavailable",
                    phase="definition_claim",
                    error_code="database_failure",
                )
                raise EvaluationUnavailable("definition command storage is unavailable") from exc
            if replay.replay is not None:
                projected_replay = _project_definition_replay(
                    kind,
                    replay.replay,
                    command_resource_id,
                    command_resource_version,
                )
                self.record_definition_command_ledger(
                    ledger_started,
                    "duplicate",
                    phase="definition_replay",
                )
                return projected_replay
            if not replay.claimed:
                self.record_definition_command_ledger(
                    ledger_started,
                    "unavailable",
                    phase="definition_claim",
                    error_code="conflict",
                )
                raise EvaluationUnavailable("definition command is in progress")
            definition_claim_token = replay.claim_token
            if definition_claim_token is None:
                raise EvaluationUnavailable("definition command claim is unavailable")
            self.record_definition_command_ledger(
                ledger_started,
                "success",
                phase=replay.claim_phase,
            )
            durable_definition_command = True
        self.record_api_metric("accepted", operation="write")
        now = _now()
        if kind == "dataset":
            dataset_id = _uuid(body.get("datasetId"), "datasetId")
            version = _version(body.get("datasetVersion"), "datasetVersion")
            cases = body.get("cases")
            if not isinstance(cases, list) or not 1 <= len(cases) <= 10_000:
                raise EvaluationQueryError("cases are invalid")
            case_ids: list[str] = []
            for item in cases:
                if not isinstance(item, Mapping):
                    raise EvaluationQueryError("case is invalid")
                case_ids.append(_uuid(item.get("caseId"), "caseId"))
            payload: dict[str, object] = {
                "schemaVersion": 1,
                "resourceType": "dataset",
                "datasetId": dataset_id,
                "datasetVersion": version,
                "sourceKind": body.get("sourceKind"),
                "scopes": body.get("scopeIds"),
                "caseIds": case_ids,
                "caseCount": len(case_ids),
                "captureAuthorization": {
                    "captureClassification": body.get("captureClassification"),
                    "authorizationPurpose": "owner_supplied_evaluation",
                    "authorizationContext": "controlled_evaluation",
                    "retentionMode": "manual_only",
                },
                "retentionMode": "manual_only",
                "provenance": provenance(source=body),
                "createdAt": now,
            }
            if self.definition_service is not None:
                admitted = await self.definition_service.admit_dataset(payload)
                payload = cast(dict[str, object], admitted.to_payload())
            if self.query.backend is not None:
                # Production writes go through the durable definition port;
                # never mirror them into the reference read model.
                if self.definition_service is None:
                    raise EvaluationQueryError("definition service unavailable")
                for item in cases:
                    await self._renew_definition_claim_if_needed(
                        "create_dataset",
                        idempotency_key,
                        request_digest,
                        definition_claim_token,
                    )
                    case_body = dict(cast(Mapping[str, object], item))
                    case_payload = {
                        "schemaVersion": 1,
                        "resourceType": "case",
                        "caseId": _uuid(case_body["caseId"], "caseId"),
                        "caseVersion": _version(
                            case_body.get("caseVersion", version), "caseVersion"
                        ),
                        "dataset": resource_ref(dataset_id, version),
                        "sourceKind": body.get("sourceKind"),
                        "scopes": body.get("scopeIds"),
                        "inputArtifactIds": list(case_body.get("artifactIds", [])),
                        "captureAuthorization": payload["captureAuthorization"],
                        "retentionMode": "manual_only",
                        "provenance": provenance(source=case_body),
                        "createdAt": now,
                    }
                    admitted_case = await self.definition_service.admit_case(case_payload)
                    await self._publish(
                        "evaluation_case", admitted_case.resource_id, "created", "active"
                    )
                await self._renew_definition_claim_if_needed(
                    "create_dataset", idempotency_key, request_digest, definition_claim_token
                )
                result = project_definition(payload)
                if durable_definition_command and idempotency_key is not None:
                    if definition_claim_token is None:
                        raise EvaluationUnavailable("definition command claim is unavailable")
                    completion_started = monotonic()
                    try:
                        result = await self.definition_service.complete_definition_command(
                            "create_dataset", idempotency_key, request_digest, result,
                            definition_claim_token,
                        )
                    except DefinitionConflictError as exc:
                        self.record_definition_command_ledger(
                            completion_started,
                            "failure",
                            phase="definition_completion",
                            error_code="conflict",
                        )
                        raise EvaluationConflict(
                            "idempotency key conflicts with existing state"
                        ) from exc
                    except DefinitionCommandPendingError as exc:
                        self.record_definition_command_ledger(
                            completion_started,
                            "unavailable",
                            phase="definition_completion",
                            error_code="lease_lost",
                        )
                        raise EvaluationUnavailable("definition command is in progress") from exc
                    except DefinitionStorageError as exc:
                        self.record_definition_command_ledger(
                            completion_started,
                            "unavailable",
                            phase="definition_completion",
                            error_code="database_failure",
                        )
                        raise EvaluationUnavailable(
                            "definition command storage is unavailable"
                        ) from exc
                    self.record_definition_command_ledger(
                        completion_started,
                        "success",
                        phase="definition_completion",
                    )
                await self._publish("evaluation_dataset", dataset_id, "created", "active")
                return result
            result = project_definition(payload)
            stored = self.query.store.put("datasets", result)
            if idempotency_key is not None and self.query.backend is None:
                self.query.store.idempotency[idempotency_key] = (
                    dataset_id,
                    request_digest,
                    stored,
                )
            await self._publish("evaluation_dataset", dataset_id, "created", "active")
            for item in cases:
                case_body = dict(cast(Mapping[str, object], item))
                case_id = _uuid(case_body["caseId"], "caseId")
                case_version = _version(case_body.get("caseVersion", version), "caseVersion")
                case_payload = {
                    "schemaVersion": 1,
                    "resourceType": "case",
                    "caseId": case_id,
                    "caseVersion": case_version,
                    "dataset": resource_ref(dataset_id, version),
                    "sourceKind": body.get("sourceKind"),
                    "scopes": body.get("scopeIds"),
                    "inputArtifactIds": list(case_body.get("artifactIds", [])),
                    "captureClassification": body.get("captureClassification"),
                    "retentionMode": "manual_only",
                    "provenance": provenance(source=case_body),
                    "createdAt": now,
                }
                case_stored = self.query.store.put("cases", project_definition(case_payload))
                await self._publish(
                    "evaluation_case", case_stored.get("caseId", case_id), "created", "active"
                )
            return stored
        suite_id = _uuid(body.get("suiteId"), "suiteId")
        version = _version(body.get("suiteVersion"), "suiteVersion")
        dataset = body.get("dataset")
        if not isinstance(dataset, Mapping):
            raise EvaluationQueryError("dataset is invalid")
        dataset_id = _uuid(dataset.get("id"), "dataset.id")
        dataset_version = _version(dataset.get("version"), "dataset.version")
        evaluators = body.get("evaluators")
        components = body.get("components")
        if (
            not isinstance(evaluators, list)
            or not 1 <= len(evaluators) <= 32
            or not isinstance(components, list)
            or not 1 <= len(components) <= 32
        ):
            raise EvaluationQueryError("suite bindings are invalid")
        evaluator_projection = [
            {
                "evaluatorId": _uuid(item.get("evaluatorId"), "evaluatorId"),
                "evaluatorVersion": _version(item.get("evaluatorVersion"), "evaluatorVersion"),
                "kind": item.get("kind"),
            }
            for item in (cast(Mapping[str, object], value) for value in evaluators)
        ]
        thresholds_payload = body.get("manualThresholds", [])
        if isinstance(thresholds_payload, Mapping):
            # The transport shorthand is a closed metric-to-value map.  The
            # domain port receives its richer immutable threshold shape with
            # deterministic semantics and the first bound evaluator.
            default_evaluator = evaluator_projection[0]
            thresholds_payload = [
                {
                    "evaluator": default_evaluator,
                    "metric": metric,
                    "aggregation": "mean",
                    "operator": "greater_than_or_equal",
                    "value": value,
                    "unit": "ratio",
                    "minimumSampleSize": 1,
                    "missingEvidencePolicy": "inconclusive",
                }
                for metric, value in thresholds_payload.items()
            ]
        payload = {
            "schemaVersion": 1,
            "resourceType": "suite",
            "suiteId": suite_id,
            "suiteVersion": version,
            "dataset": resource_ref(dataset_id, dataset_version),
            "evaluators": evaluator_projection,
            "components": [dict(cast(Mapping[str, object], item)) for item in components],
            "variantBindings": [dict(cast(Mapping[str, object], item)) for item in body.get("variantBindings", [])],
            "limits": dict(cast(Mapping[str, object], body.get("limits", {}))),
            "manualThresholds": thresholds_payload,
            "captureAuthorization": {
                "captureClassification": "metadata_only",
                "authorizationPurpose": "synthetic_benchmark",
                "authorizationContext": "controlled_evaluation",
                "retentionMode": "manual_only",
            },
            "retentionMode": "manual_only",
            "provenance": body.get("provenance", provenance(source=body)),
            "createdAt": body.get("createdAt", now),
        }
        if self.query.backend is not None:
            if self.definition_service is None:
                raise EvaluationQueryError("definition service unavailable")
            admitted = await self.definition_service.admit_suite(payload)
            payload = cast(dict[str, object], admitted.to_payload())
        result = project_definition(payload)
        if self.query.backend is not None:
            # Durable definition admission is authoritative in production;
            # never mirror a suite into the in-memory reference store.
            assert self.definition_service is not None
            await self._renew_definition_claim_if_needed(
                "create_suite",
                idempotency_key,
                request_digest,
                definition_claim_token,
            )
            if durable_definition_command and idempotency_key is not None:
                if definition_claim_token is None:
                    raise EvaluationUnavailable("definition command claim is unavailable")
                completion_started = monotonic()
                try:
                    result = await self.definition_service.complete_definition_command(
                        "create_suite", idempotency_key, request_digest, result,
                        definition_claim_token,
                    )
                except DefinitionConflictError as exc:
                    self.record_definition_command_ledger(
                        completion_started,
                        "failure",
                        phase="definition_completion",
                        error_code="conflict",
                    )
                    raise EvaluationConflict(
                        "idempotency key conflicts with existing state"
                    ) from exc
                except DefinitionCommandPendingError as exc:
                    self.record_definition_command_ledger(
                        completion_started,
                        "unavailable",
                        phase="definition_completion",
                        error_code="lease_lost",
                    )
                    raise EvaluationUnavailable("definition command is in progress") from exc
                except DefinitionStorageError as exc:
                    self.record_definition_command_ledger(
                        completion_started,
                        "unavailable",
                        phase="definition_completion",
                        error_code="database_failure",
                    )
                    raise EvaluationUnavailable(
                        "definition command storage is unavailable"
                    ) from exc
                self.record_definition_command_ledger(
                    completion_started,
                    "success",
                    phase="definition_completion",
                )
            await self._publish("evaluation_suite", suite_id, "created", "active")
            return result
        stored = self.query.store.put("suites", result)
        if idempotency_key is not None:
            self.query.store.idempotency[idempotency_key] = (suite_id, request_digest, stored)
        await self._publish("evaluation_suite", suite_id, "created", "active")
        return stored
