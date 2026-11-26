"""Read-only answer-quality rollup over existing evaluation resources (ADR-0021).

The rollup answers "how good are the answers?" from the evaluation scores and
regression decisions Observatory already owns.  It reads them only through the
public evaluation application ports, never writes, and never touches suites,
baselines, thresholds or golden results.  Pass rate counts deterministic
``pass``/``fail`` score outcomes; ``inconclusive`` and unscored rows are
reported separately and never counted as passes.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, timedelta
from typing import Any, cast

CAPTURE_POLICY = "metadata_only"
QUALITY_BUCKETS = {"day": timedelta(days=1), "week": timedelta(days=7)}
QUALITY_DEFAULT_WINDOW = timedelta(days=30)
QUALITY_MAX_WINDOW = timedelta(days=92)
QUALITY_PAGE_SIZE = 200
QUALITY_MAX_SCORE_PAGES = 25
QUALITY_MAX_SERIES = 50
QUALITY_MAX_REGRESSIONS = 50
QUALITY_MAX_REGRESSION_PAGES = 5
QUALITY_EXAMPLE_RESULTS = 5
TREND_TOLERANCE = 0.05

_IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:+-]{0,192}$")


def _utc(value: datetime) -> datetime:
    return value.astimezone(UTC) if value.tzinfo else value.replace(tzinfo=UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    return _utc(value).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _time(value: object) -> datetime | None:
    if isinstance(value, datetime):
        return _utc(value)
    if isinstance(value, str) and value:
        try:
            return _utc(datetime.fromisoformat(value.replace("Z", "+00:00")))
        except ValueError:
            return None
    return None


def _mapping(value: object) -> Mapping[str, object]:
    return cast(Mapping[str, object], value) if isinstance(value, Mapping) else {}


def _identifier(value: object) -> str | None:
    return value if isinstance(value, str) and _IDENTIFIER_RE.fullmatch(value) else None


def quality_window(
    from_time: datetime | None, to_time: datetime | None, *, now: datetime | None = None
) -> tuple[datetime, datetime]:
    upper = _utc(to_time) if to_time else _utc(now or datetime.now(UTC))
    lower = _utc(from_time) if from_time else upper - QUALITY_DEFAULT_WINDOW
    if lower >= upper:
        raise ValueError("window start must precede its end")
    if upper - lower > QUALITY_MAX_WINDOW:
        raise ValueError("window is too wide")
    return lower, upper


def _bucket_start(when: datetime, bucket: str) -> datetime:
    """Align to the UTC calendar: midnight for days, Monday midnight for weeks."""

    day = datetime(when.year, when.month, when.day, tzinfo=UTC)
    if bucket == "week":
        return day - timedelta(days=day.weekday())
    return day


def _suite_reference(provenance: Mapping[str, object]) -> tuple[str | None, str | None]:
    """Read the suite reference in either stored spelling.

    The public evaluation transport uses ``{resourceId, resourceVersion}``;
    the production ClickHouse score projection returns the runner spelling
    ``{id, version}`` (see ``_stored_runner_execution_provenance``).
    """

    suite = _mapping(provenance.get("suite"))
    identifier = suite.get("resourceId", suite.get("id"))
    version = suite.get("resourceVersion", suite.get("version"))
    return _identifier(identifier), _identifier(version)


def _pass_rate(passed: int, failed: int) -> float | None:
    decided = passed + failed
    return round(passed / decided, 6) if decided else None


def _trend(points: Sequence[Mapping[str, object]]) -> str:
    rated = [
        cast(float, point["passRate"]) for point in points if point.get("passRate") is not None
    ]
    if len(rated) < 2:
        return "unknown"
    delta = rated[-1] - rated[-2]
    if delta < -TREND_TOLERANCE:
        return "worse"
    if delta > TREND_TOLERANCE:
        return "better"
    return "steady"


def build_quality_rollup(
    scores: Sequence[Mapping[str, object]],
    regressions: Sequence[Mapping[str, object]],
    *,
    lower: datetime,
    upper: datetime,
    bucket: str,
    truncated: bool = False,
) -> dict[str, object]:
    if bucket not in QUALITY_BUCKETS:
        raise ValueError("bucket is invalid")
    cells: dict[tuple[str, str | None, str], dict[datetime, list[int]]] = defaultdict(
        lambda: defaultdict(lambda: [0, 0, 0])
    )
    versions: dict[tuple[str, str | None, str], str | None] = {}
    for score in scores:
        when = _time(score.get("createdAt"))
        if when is None or not lower <= when < upper:
            continue
        provenance = _mapping(score.get("provenance"))
        suite_id, suite_version = _suite_reference(provenance)
        if suite_id is None:
            continue
        model_id = _identifier(_mapping(provenance.get("model")).get("modelId")) or "unknown"
        key = (suite_id, suite_version, model_id)
        versions[key] = key[1]
        counts = cells[key][_bucket_start(when, bucket)]
        outcome = score.get("outcome")
        if outcome == "pass":
            counts[0] += 1
        elif outcome == "fail":
            counts[1] += 1
        else:
            counts[2] += 1

    series: list[dict[str, object]] = []
    for (suite_id, suite_version, model_id), buckets in cells.items():
        points = [
            {
                "bucketStart": _iso(start),
                "passed": counts[0],
                "failed": counts[1],
                "inconclusive": counts[2],
                "passRate": _pass_rate(counts[0], counts[1]),
            }
            for start, counts in sorted(buckets.items())
        ]
        passed = sum(cast(int, point["passed"]) for point in points)
        failed = sum(cast(int, point["failed"]) for point in points)
        rated = [point for point in points if point["passRate"] is not None]
        series.append(
            {
                "suiteId": suite_id,
                "suiteVersion": suite_version,
                "modelId": model_id,
                "passRate": _pass_rate(passed, failed),
                "latestPassRate": rated[-1]["passRate"] if rated else None,
                "previousPassRate": rated[-2]["passRate"] if len(rated) > 1 else None,
                "trend": _trend(points),
                "passed": passed,
                "failed": failed,
                "inconclusive": sum(cast(int, point["inconclusive"]) for point in points),
                "points": points,
            }
        )
    series.sort(
        key=lambda item: (
            {"worse": 0, "unknown": 1, "steady": 2, "better": 3}[cast(str, item["trend"])],
            cast(str, item["suiteId"]),
            cast(str, item["modelId"]),
        )
    )

    got_worse: list[dict[str, object]] = []
    for regression in regressions[:QUALITY_MAX_REGRESSIONS]:
        if regression.get("decision") != "regressed":
            continue
        comparisons = [
            _mapping(item) for item in cast(Sequence[object], regression.get("comparisons") or [])
        ]
        regressed = [item for item in comparisons if item.get("outcome") == "regressed"]
        worst = regressed[0] if regressed else (comparisons[0] if comparisons else {})
        variant = _mapping(regression.get("variant"))
        got_worse.append(
            {
                "regressionId": regression.get("regressionId"),
                "createdAt": regression.get("createdAt"),
                "experimentId": _mapping(regression.get("experiment")).get("resourceId"),
                "baselineId": _mapping(regression.get("baseline")).get("resourceId"),
                "baselineVersion": _mapping(regression.get("baseline")).get("resourceVersion"),
                "variantId": variant.get("variantId"),
                "modelId": _identifier(_mapping(variant.get("model")).get("modelId")),
                "regressedMetricCount": len(regressed),
                "worst": {
                    "metric": worst.get("metric"),
                    "metricClass": worst.get("metricClass"),
                    "direction": worst.get("direction"),
                    "baselineValue": worst.get("baselineValue"),
                    "candidateValue": worst.get("candidateValue"),
                    "difference": worst.get("difference"),
                    "relativeChange": worst.get("relativeChange"),
                }
                if worst
                else None,
                "exampleResultIds": list(
                    cast(Sequence[object], regression.get("candidateResultIds") or [])
                )[:QUALITY_EXAMPLE_RESULTS],
            }
        )

    passed_total = sum(cast(int, item["passed"]) for item in series)
    failed_total = sum(cast(int, item["failed"]) for item in series)
    return {
        "window": {"from": _iso(lower), "to": _iso(upper)},
        "bucket": bucket,
        "overall": {
            "passRate": _pass_rate(passed_total, failed_total),
            "passed": passed_total,
            "failed": failed_total,
            "inconclusive": sum(cast(int, item["inconclusive"]) for item in series),
        },
        "series": series[:QUALITY_MAX_SERIES],
        "gotWorse": got_worse,
        "scannedScores": len(scores),
        "partial": truncated or len(series) > QUALITY_MAX_SERIES,
        "capturePolicy": CAPTURE_POLICY,
    }


async def collect_quality_rollup(
    evaluation: Any,
    *,
    from_time: datetime | None,
    to_time: datetime | None,
    bucket: str = "day",
) -> dict[str, object]:
    """Page newest-first scores and regressed decisions through public ports."""

    if bucket not in QUALITY_BUCKETS:
        raise ValueError("bucket is invalid")
    lower, upper = quality_window(from_time, to_time)
    scores: list[Mapping[str, object]] = []
    cursor: str | None = None
    truncated = False
    for page_index in range(QUALITY_MAX_SCORE_PAGES):
        page = await evaluation.list_collection(
            "scores", cursor=cursor, limit=QUALITY_PAGE_SIZE, filters=None
        )
        items = [_mapping(item) for item in cast(Sequence[object], page.get("items") or [])]
        scores.extend(items)
        cursor = cast(str | None, page.get("nextCursor"))
        oldest = min(
            (when for when in (_time(item.get("createdAt")) for item in items) if when),
            default=None,
        )
        if cursor is None or (oldest is not None and oldest < lower):
            break
        if page_index == QUALITY_MAX_SCORE_PAGES - 1:
            truncated = True
    # Filter by window first, then keep up to the bound: older regressions
    # must not crowd out the ones inside the requested window.
    regressions: list[Mapping[str, object]] = []
    regression_cursor: str | None = None
    for page_index in range(QUALITY_MAX_REGRESSION_PAGES):
        regressions_page = await evaluation.experiment_service.list_resources(
            "regressions",
            cursor=regression_cursor,
            limit=QUALITY_PAGE_SIZE,
            filters={"experiment": None, "baseline": None, "decision": "regressed"},
        )
        for item in cast(Sequence[object], regressions_page.get("items") or []):
            entry = _mapping(item)
            when = _time(entry.get("createdAt"))
            if when is not None and lower <= when < upper:
                regressions.append(entry)
        regression_cursor = cast(str | None, regressions_page.get("nextCursor"))
        if regression_cursor is None or len(regressions) >= QUALITY_MAX_REGRESSIONS:
            break
        if page_index == QUALITY_MAX_REGRESSION_PAGES - 1:
            truncated = True
    regressions.sort(key=lambda item: str(item.get("createdAt") or ""), reverse=True)
    if len(regressions) > QUALITY_MAX_REGRESSIONS:
        truncated = True
    regressions = regressions[:QUALITY_MAX_REGRESSIONS]
    return build_quality_rollup(
        scores, regressions, lower=lower, upper=upper, bucket=bucket, truncated=truncated
    )


__all__ = ["QUALITY_BUCKETS", "build_quality_rollup", "collect_quality_rollup", "quality_window"]
