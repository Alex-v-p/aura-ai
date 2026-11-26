# ADR-0021: Observatory insights for health, usage and cost, failures, run logs and quality

- **Status:** Accepted
- **Date:** 2026-11-26
- **Scope:** Aura Observatory API (`observatory-v1`), one Core telemetry measurement, Observatory settings
- **Decision owner:** Repository owner (overnight redesign run, slice S8)

## Context

The redesigned Observatory (design summary §5–6) opens on four questions: is Aura healthy right now, what is it using and what does it cost, what went wrong, and how good are the answers. The existing API could only partly answer them:

- Core emitted `output_tokens` but no input-side usage, and Observatory had no price table, so cost was "Not tracked yet".
- Run detail exposed observations but no log-style stream with levels, and failures carried only a closed `errorClass` label with no readable explanation.
- Evaluation scores and regression decisions existed, but nothing rolled pass rate up over time per suite and model.
- The landing page had no single summary of freshness, part status, today's answers and failures, speed, waiting work and recent usage.

All of these must keep Core/Observatory isolation (Observatory owns its data; Core only emits), the metadata-only rule for OTLP, SSE and ClickHouse, and the protected status of evaluation baselines, thresholds and golden results.

## Decision

1. **Core emits one more measurement.** `aura.runtime.model_inference` / `input_tokens` is a count-only estimate (`ceil(characters / 4)`, dimension `tokenEstimator=chars_div_4_ceil`) of the compiled provider messages, emitted once per provider invocation through the existing metadata metrics path, with the same provider and `modelId` execution marker as `output_tokens`. No content, prompt hash or new dimension leaves Core. The telemetry contract (`metadata-observation` v2) is unchanged; a measurement name is already open, bounded data.
2. **Price table is Observatory configuration.** `AURA_OBSERVATORY_MODEL_PRICE_TABLE_FILE` (JSON file) or `AURA_OBSERVATORY_MODEL_PRICE_TABLE_JSON` holds a closed document `{currency, models: {modelId: {inputPerMillion, outputPerMillion}}}`, validated strictly at startup. Models that are not listed and run on a local provider (`ollama`, `local`, `fake`) cost 0 and are labelled `local`. Anything else, including a missing provider, is `unpriced` with a null cost. A day or total that includes an unpriced model reports `cost: null` and `costComplete: false`, plus `knownCost` for the priced and local share; an unknown cost is never shown as a number. Costs are estimates over estimated tokens, never billing.
3. **New additive `observatory-v1` operations** (owner session, `Cache-Control: no-store`, metadata-only):
   - `GET /api/v1/insights/health` (`getHealthSummary`): verdict suggestion (`ok` / `needs_look` / `cannot_check`), reasons, freshness and stale detection (never green on stale data), part status, today's answers/failures/cancelled, speed p50/p95, waiting and background work, usage for the last 7 days.
   - `GET /api/v1/insights/usage` (`getUsageReport`): usage and cost per UTC day and model (default 7 days, max 31).
   - `GET /api/v1/insights/model-prices` (`getModelPriceTable`): the configured price table, read-only.
   - `GET /api/v1/insights/failures` (`listFailedRuns`): newest failed runs with error class and summary (default 24 h, max 7 days, max 50).
   - `GET /api/v1/runs/{run_id}/log` (`getRunLog`): bounded (max 500), ordered, metadata-only event stream with levels for one run.
   - `GET /api/v1/evaluation/quality` (`getQualityRollup`): pass rate over time per suite and model, trend, and regressed ("got worse") decisions against baselines (default 30 days, max 92).
4. **Error summaries come from a fixed catalogue.** Each `errorClass` in Core's closed vocabulary maps to one fixed, human-readable sentence in Observatory (`insights.ERROR_SUMMARIES`); unknown classes get a generic sentence. No producer, exception or content text can reach the summary.
5. **Quality rollup is read-only.** It pages scores and regression decisions only through the existing evaluation application ports. It never writes and never touches suites, baselines, thresholds or golden results. Pass rate counts `pass` / `fail` outcomes; `inconclusive` is reported separately. Buckets follow the UTC calendar (midnight, or ISO-week Monday). Production scores spell the suite reference `{id, version}` and the public transport spells it `{resourceId, resourceVersion}`; both are accepted. Regressions are filtered to the window before the 50-item bound is applied.
6. **Storage reads are bounded.** The ClickHouse adapter gets narrow, parameterised statements (`insight_*` methods): aggregate GROUP BY for usage, parts and background gauges, and row reads capped at 20,000 rows (run lifecycle and failures, newest kept) or 501 rows (run log), with `partial` flags. Every statement sets `max_execution_time`, `max_rows_to_read` and `read_overflow_mode = 'break'`; hitting a limit is reported as `partial`. The run-log header (status, trace, first failure) comes from a separate lifecycle and first-error read, so a long run is not shown as still running. Freshness ignores Observatory's own `aura.observatory.*` telemetry. The in-memory reference store goes through the same pure builders. Query metrics reuse `observatory_query_duration_ms` / `observatory_query_outcome` with new `resource` label values `usage`, `failures`, `run_log`, `health_summary`, `model_prices` and `quality`.

## Compatibility

All changes are additive. No existing operation, schema or field is removed or reshaped, the OpenAPI `info.version` stays `1.0.0`, and the generated Observatory TypeScript client is regenerated from the contract. No database migration is needed: the price table is configuration, and every projection reads existing ClickHouse columns. Older observations without `input_tokens` show zero input tokens; model calls fall back to the count of `output_tokens` rows.

## Consequences

- The redesigned Health, Problems and Quality tabs can replace their "Not tracked yet" states with real data. The API shapes are listed in `docs/redesign/contracts.md` ("Observatory API (owned by S8)"), which marks the design-driven fields that may change while the design is finalised.
- Token counts are estimates, so cost is an estimate. A provider that reports exact usage can later add a separate measurement without changing these shapes.
- Thresholds that drive the verdict (stale after 15 minutes, stuck after 1 hour, part failing at 3 or more failures and at least 25% of observations in the last hour, high failure rate at 20% or more) are code constants for now. Changing them is a code change, not configuration.
