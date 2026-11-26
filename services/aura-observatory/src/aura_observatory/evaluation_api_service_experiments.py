# ruff: noqa: E501

"""Experiment, baseline and regression commands of the evaluation application service."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from collections.abc import Mapping

from aura_observatory.evaluation_api_service_core import EvaluationServiceCore


class EvaluationExperimentCommands(EvaluationServiceCore):
    """Experiment, baseline and regression commands."""

    async def create_experiment(
        self, body: Mapping[str, object], *, idempotency_key: str | None
    ) -> dict[str, object]:
        result = await self.experiment_service.create_experiment(
            body, idempotency_key=idempotency_key
        )
        await self._publish(
            "evaluation_experiment",
            result["experimentId"],
            "created",
            str(result["state"]),
            str(result["experimentVersion"]),
        )
        return result

    async def create_baseline(
        self, body: Mapping[str, object], *, idempotency_key: str | None
    ) -> dict[str, object]:
        result = await self.experiment_service.create_baseline(
            body, idempotency_key=idempotency_key
        )
        await self._publish(
            "evaluation_baseline",
            result["baselineId"],
            "candidate_created",
            str(result["state"]),
            str(result["baselineVersion"]),
        )
        return result

    async def promote_baseline(
        self, baseline_id: str, body: Mapping[str, object], *, idempotency_key: str | None
    ) -> dict[str, object]:
        result = await self.experiment_service.promote_baseline(
            baseline_id, body, idempotency_key=idempotency_key
        )
        await self._publish(
            "evaluation_baseline",
            baseline_id,
            "promoted",
            str(result["state"]),
            str(result["baselineVersion"]),
        )
        return result

    async def create_regression(
        self, body: Mapping[str, object], *, idempotency_key: str | None
    ) -> dict[str, object]:
        result = await self.experiment_service.create_regression(
            body, idempotency_key=idempotency_key
        )
        await self._publish(
            "evaluation_regression",
            result["regressionId"],
            "comparison_completed",
            str(result["decision"]),
            str(result["regressionVersion"]),
        )
        attribution = result.get("attribution")
        if isinstance(attribution, Mapping):
            await self._publish(
                "evaluation_attribution", attribution["attributionId"],
                "attribution_completed", str(attribution["availability"]),
                str(attribution["attributionVersion"]),
            )
        return result
