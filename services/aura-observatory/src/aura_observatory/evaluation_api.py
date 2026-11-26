# ruff: noqa: E501

"""Owner-only evaluation REST application boundary.

Routes in this module are deliberately thin.  They authenticate the existing
Observatory BFF session, enforce command headers, and translate the closed
observatory-v1 transport into the existing evaluation application services.
They never return artifact bytes, object locations, comments, credentials, or
provider diagnostics.

The implementation is split by responsibility across the ``evaluation_api_*``
sibling modules; this module is the stable public import path.
"""

# Stable re-exports of helpers that callers already import from this path.
# pyright: reportPrivateUsage=false

from __future__ import annotations

from aura_observatory.evaluation_api_payloads import (
    _contains_prohibited_content as _contains_prohibited_content,
)
from aura_observatory.evaluation_api_payloads import (
    _validate_artifact_upload_metadata as _validate_artifact_upload_metadata,
)
from aura_observatory.evaluation_api_payloads import (
    observatory_public_evaluation_admission as observatory_public_evaluation_admission,
)
from aura_observatory.evaluation_api_projections import (
    _project_definition_replay as _project_definition_replay,
)
from aura_observatory.evaluation_api_routes import register_evaluation_routes
from aura_observatory.evaluation_api_service import EvaluationApplicationService

__all__ = ["EvaluationApplicationService", "register_evaluation_routes"]
