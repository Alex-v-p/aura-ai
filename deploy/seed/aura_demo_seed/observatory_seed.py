"""Observatory content created through its public API.

Live telemetry already arrives through the real ingestion path whenever Core
handles requests (including the API calls this seed makes), so the seed adds the
owner-authored pieces: saved queries, a dashboard and an alert rule. Existing
resources with the same name are left alone, which keeps reruns idempotent.
"""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime
from typing import Any

from .client import AuraApi, SeedHttpError

QUERIES = [
    (
        "Operation latency p95 (24 hours)",
        {
            "kind": "analytics",
            "metric": "operation_duration_ms",
            "unit": "milliseconds",
            "aggregation": "p95",
            "window": "twenty_four_hours",
            "bucket": "one_hour",
            "groupBy": "component",
            "focus": "all",
            "facets": [],
            "seriesLimit": 6,
            "pointLimit": 48,
        },
    ),
    (
        "Errors by component (24 hours)",
        {
            "kind": "analytics",
            "metric": "errors",
            "unit": "count",
            "aggregation": "sum",
            "window": "twenty_four_hours",
            "bucket": "one_hour",
            "groupBy": "component",
            "focus": "all",
            "facets": [],
            "seriesLimit": 6,
            "pointLimit": 48,
        },
    ),
    (
        "Recent runs (7 days)",
        {
            "kind": "run_search",
            "window": "seven_days",
            "statuses": [],
            "components": [],
            "deployments": [],
            "models": [],
            "pageSize": 50,
        },
    ),
]

DASHBOARD_NAME = "Aura at a glance"
ALERT_NAME = "Slow operations"


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _create(api: AuraApi, path: str, key: str, body: dict[str, Any]) -> dict[str, Any]:
    digest = hashlib.sha256(key.encode()).hexdigest()[:32]
    headers = {"Idempotency-Key": f"demo-seed-{digest}", "X-Observatory-CSRF": api.csrf}
    return api.post(path, body, headers=headers)


def _names(api: AuraApi, path: str) -> dict[str, dict[str, Any]]:
    items = api.get(f"{path}?limit=100").get("items", [])
    return {str(item.get("name")): item for item in items}


def seed_observatory(api: AuraApi) -> list[str]:
    notes: list[str] = []
    saved = _names(api, "/api/v1/saved-queries")
    refs: list[dict[str, str]] = []
    for name, definition in QUERIES:
        item = saved.get(name)
        if item is None:
            item = _create(
                api,
                "/api/v1/saved-queries",
                f"query:{name}",
                {"name": name, "definition": definition, "createdAt": _now()},
            )
        refs.append({"queryId": str(item["queryId"]), "queryVersion": str(item["queryVersion"])})
    dashboards = _names(api, "/api/v1/dashboards")
    if DASHBOARD_NAME not in dashboards:
        panels = [
            ("Latency", "line", "large"),
            ("Errors", "bar", "medium"),
            ("Recent runs", "table", "medium"),
        ]
        _create(
            api,
            "/api/v1/dashboards",
            f"dashboard:{DASHBOARD_NAME}",
            {
                "name": DASHBOARD_NAME,
                "description": "Fictional demo dashboard for the local stack.",
                "panels": [
                    {
                        "panelId": _panel_id(index),
                        "title": title,
                        "query": refs[index],
                        "visualization": visualization,
                        "size": size,
                        "position": index,
                    }
                    for index, (title, visualization, size) in enumerate(panels)
                ],
                "createdAt": _now(),
            },
        )
    alerts = _names(api, "/api/v1/alert-rules")
    if ALERT_NAME not in alerts:
        try:
            _create(
                api,
                "/api/v1/alert-rules",
                f"alert:{ALERT_NAME}",
                {
                    "name": ALERT_NAME,
                    "severity": "warning",
                    "condition": {
                        "signal": "latency",
                        "query": refs[0],
                        "operator": "greater_than",
                        "threshold": 2000,
                        "unit": "milliseconds",
                        "window": "one_hour",
                        "minimumSampleSize": 5,
                        "missingEvidencePolicy": "no_data",
                        "staleAfterSeconds": 900,
                        "groupBy": ["component"],
                    },
                    "cadence": "five_minutes",
                    "state": "enabled",
                    "createdAt": _now(),
                },
            )
        except SeedHttpError as error:
            notes.append(f"alert rule skipped: HTTP {error.status}")
    return notes


def _panel_id(index: int) -> str:
    from .ids import demo_uuid

    return demo_uuid("observatory-panel", index)
