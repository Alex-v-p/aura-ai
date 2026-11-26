# ruff: noqa: E501

"""Evaluation application service composed from its command groups."""

# FastAPI request JSON is narrowed by the closed helpers in this module.
# pyright: reportUnknownVariableType=false, reportUnknownArgumentType=false, reportUnknownMemberType=false, reportGeneralTypeIssues=false, reportArgumentType=false, reportPrivateUsage=false, reportUnusedFunction=false, reportUnnecessaryIsInstance=false

from __future__ import annotations

from aura_observatory.evaluation_api_service_admission import EvaluationAdmissionCommands
from aura_observatory.evaluation_api_service_calibration import EvaluationCalibrationCommands
from aura_observatory.evaluation_api_service_definitions import EvaluationDefinitionCommands
from aura_observatory.evaluation_api_service_experiments import EvaluationExperimentCommands
from aura_observatory.evaluation_api_service_jobs import EvaluationJobCommands


class EvaluationApplicationService(
    EvaluationAdmissionCommands,
    EvaluationDefinitionCommands,
    EvaluationJobCommands,
    EvaluationCalibrationCommands,
    EvaluationExperimentCommands,
):
    """Command façade over existing domain services plus a bounded read model."""
