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


def _bucket_start(when: datetime, lower: datetime, size: timedelta) -> datetime:
    return lower + size * int((when - lower) / size)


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
    size = QUALITY_BUCKETS[bucket]
    cells: dict[tuple[str, str | None, str], dict[datetime, list[int]]] = defaultdict(
        lambda: defaultdict(lambda: [0, 0, 0])
    )
    versions: dict[tuple[str, str | None, str], str | None] = {}
    for score in scores:
        when = _time(score.get("createdAt"))
        if when is None or not lower <= when < upper:
            continue
        provenance = _mapping(score.get("provenance"))
        suite = _mapping(provenance.get("suite"))
        suite_id = _identifier(suite.get("resourceId"))
        if suite_id is None:
            continue
        model_id = _identifier(_mapping(provenance.get("model")).get("modelId")) or "unknown"
        key = (suite_id, _identifier(suite.get("resourceVersion")), model_id)
        versions[key] = key[1]
        counts = cells[key][_bucket_start(when, lower, size)]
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
    regressions_page = await evaluation.experiment_service.list_resources(
        "regressions",
        cursor=None,
        limit=QUALITY_MAX_REGRESSIONS,
        filters={"experiment": None, "baseline": None, "decision": "regressed"},
    )
    regressions = [
        _mapping(item)
        for item in cast(Sequence[object], regressions_page.get("items") or [])
        if (when := _time(_mapping(item).get("createdAt"))) is not None and lower <= when < upper
    ]
    return build_quality_rollup(
        scores, regressions, lower=lower, upper=upper, bucket=bucket, truncated=truncated
    )


__all__ = ["QUALITY_BUCKETS", "build_quality_rollup", "collect_quality_rollup", "quality_window"]
