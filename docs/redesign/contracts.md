# Redesign contracts

<<<<<<< HEAD
Shapes that redesign slices hand to each other. Each slice owns only its own section.

## Observatory API (owned by S8)

Decision record: [ADR-0021](../adr/0021-observatory-insights-usage-cost-and-quality.md). Machine-readable source: `contracts/openapi/observatory-v1.yaml` (operation ids below). The generated TypeScript client in `frontend/libs/platform/observatory-api-client` already contains these operations and types.

**Common rules.** Every endpoint needs the owner session cookie (401 without it, 403 for a non-owner), returns `Cache-Control: no-store`, answers 400 for bad parameters and 503 when storage is down. Times are UTC ISO-8601 with `Z`. Everything is metadata only (`capturePolicy: "metadata_only"`): no prompts, replies, tool arguments or results. `partial: true` means a bound was hit; show the data and say it may be incomplete. Token counts are estimates (`estimator: "chars_div_4_ceil"`), so cost is an estimate too.

All endpoints are new and additive. No existing endpoint changed.

**Design-driven fields** are marked ✱ in the tables below. They follow design summary §5–6 as it stands now (Health verdict wording, "Needs a look" max 3, usage shown as output words, Problems › Failed, Quality "Got worse"). The design isn't approved yet, so these may change. The other fields are plain data and should stay stable.

### Health tab: `GET /api/v1/insights/health` (`getHealthSummary`, schema `HealthLandingSummary`)

Query: `utc_offset_minutes` (−840…840, default 0) sets where "today" starts.

| Field | Meaning |
| --- | --- |
| `verdict` ✱ | `ok` → "Everything is working", `needs_look` → "Something needs a look", `cannot_check` → "Can't check right now". Server suggestion; never `ok` on stale data. |
| `reasons[]` ✱ | `stale_data`, `observatory_unavailable`, `observatory_degraded`, `part_failing`, `high_failure_rate`, `stuck_work` |
| `freshness` | `latestObservationAt`, `dataAgeMs`, `staleAfterMs` (15 min), `stale`, `observatoryState` (healthy/delayed/partial/degraded/unavailable). Use for "last good data at …". |
| `today` | `answers`, `failures`, `cancelled` (runs finished since `dayStartedAt`) |
| `speed` | `sampleCount`, `p50Ms`, `p95Ms` (whole answer), `firstReplyP50Ms`, `firstReplyP95Ms` (time to first word); null when there is no data |
| `work` | `waiting` (queued), `inProgress` (running), `stuck` (waiting or running for over 1 h), `background[]` = latest `{componentId, metric: backlog\|backlog_depth\|memory_reindex_backlog, value, observedAt}` |
| `parts[]` | `{componentId, state: ok\|degraded\|failing, observations, failures, lastSeenAt}` over the last hour, failing first. "Parts of Aura". |
| `needsLook[]` ✱ | at most 3 `{kind: failed_runs\|part_failing\|stuck_work, count, componentId, runId}` → link to Problems › Failed, the part, or the run |
| `usageLast7Days` ✱ | `{window, currency, models[], totals, partial}`, with the same item shapes as the usage report below. `models[].outputWordsEstimate` is for the "output words, by model" tile. |
| `observedAt`, `dayStartedAt`, `partial` | |

### Cost and usage

`GET /api/v1/insights/usage?from&to` (`getUsageReport`, schema `UsageReport`). Default is the last 7 days; the maximum window is 31 days.

| Field | Meaning |
| --- | --- |
| `days[]` | `{day: "YYYY-MM-DD", inputTokens, outputTokens, cost, knownCost, costComplete, models[]: {model, pricing, inputTokens, outputTokens, modelCalls, cost}}`. `cost` is `null` when any model that day is unpriced (`costComplete: false`); `knownCost` is the priced plus local share. |
| `models[]` | totals per model, largest first: `{model, pricing, inputTokens, outputTokens, outputWordsEstimate ✱, modelCalls, cost}` |
| `totals` | `{inputTokens, outputTokens, outputWordsEstimate ✱, cost, knownCost, costComplete, unpricedModels[]}`. `cost` is `null` unless every model is priced or local; show `knownCost` as "at least …" in that case. |
| `pricing` | `priced` (from the price table), `local` (unlisted model on a local provider such as Ollama, cost 0: show "local"), `unpriced` (no price and not a known local provider, cost `null`: show "no price set") |
| `currency`, `window`, `estimator`, `partial` | |

`GET /api/v1/insights/model-prices` (`getModelPriceTable`): `{currency, unit: "per_million_estimated_tokens", source: default|configured, localDefault, models[]: {model, inputPerMillion, outputPerMillion}}`. Read-only. Prices are set by the operator through `AURA_OBSERVATORY_MODEL_PRICE_TABLE_FILE` or `AURA_OBSERVATORY_MODEL_PRICE_TABLE_JSON`.

### Problems tab

`GET /api/v1/insights/failures?from&to&limit` (`listFailedRuns`, schema `FailedRunList`) ✱ for Problems › Failed. Default is the last 24 h (maximum 7 days); `limit` is 1–50 (default 20).

`items[]`: `{runId, failedAt, startedAt, durationMs, model, traceId, errorClass, errorSummary, componentId, operation}`, newest first, plus `totalFailed` and `partial`. `errorSummary` is a fixed plain sentence picked from `errorClass` (safe to show next to the class); `traceId` links to the existing `/api/v1/traces/{trace_id}`.

`GET /api/v1/runs/{run_id}/log?limit` (`getRunLog`, schema `RunLog`) for run page › Details › logs. `limit` is 1–500 (default 200); 404 if the run is unknown.

| Field | Meaning |
| --- | --- |
| `status`, `traceId` | run header |
| `failure` | `{errorClass, errorSummary, componentId, operation, at}` for the first error, or `null`. Use for "What happened". `status`, `traceId` and `failure` come from the whole run, even when `events` is cut by `limit`. |
| `events[]` | in time order: `{observationId, at, level: info\|warning\|error, kind: metric\|span, componentId, operation, measurement: {name, value, unit}, outcome, errorClass, errorSummary, dependency, spanId, parentSpanId}` |
| `eventCount`, `limit`, `partial` | `partial: true` means more events exist than `limit` |

### Quality tab: `GET /api/v1/evaluation/quality?from&to&bucket` (`getQualityRollup`, schema `QualityRollup`)

Default is the last 30 days (maximum 92); `bucket` is `day` (default, UTC midnight) or `week` (ISO week, Monday 00:00 UTC). The first point can start before `from`. Read-only: it never changes suites, baselines or thresholds.

| Field | Meaning |
| --- | --- |
| `overall` | `{passRate, passed, failed, inconclusive}`. Pass rate counts pass and fail only. |
| `series[]` | per suite and model: `{suiteId, suiteVersion, modelId, passRate, latestPassRate, previousPassRate, trend ✱: better\|steady\|worse\|unknown, passed, failed, inconclusive, points[]: {bucketStart, passed, failed, inconclusive, passRate}}`, `worse` first. `trend` compares the last two buckets with a 0.05 tolerance. |
| `gotWorse[]` ✱ | regressed decisions: `{regressionId, createdAt, experimentId, baselineId, baselineVersion, variantId, modelId, regressedMetricCount, worst: {metric, metricClass, direction, baselineValue, candidateValue, difference, relativeChange}, exampleResultIds[] (max 5)}`. Before/after = `worst.baselineValue` → `worst.candidateValue`. Example cases → `GET /api/v1/evaluation/results/{result_id}` for each `exampleResultIds` entry. The full decision is at the existing `/api/v1/evaluation/regressions/{regression_id}`. |
| `scannedScores`, `partial`, `window`, `bucket` | at most 5,000 newest scores and 50 in-window regressions are used; `partial: true` means some were cut |
=======
Shared interfaces between the overnight redesign slices. Each section has one owning slice; edit
only your own section.

## Frontend API layer (owned by S-FE)

All Aura feature libraries talk to Core through one hand-written transport in
`frontend/libs/platform/aura-http` (Nx project `aura-http`, tags `scope:aura`, `type:data-access`).
It sits next to the generated `@aura/aura-api-client` (types and operation descriptors only, never
hand-edited) and is not used by Observatory, which keeps its own client.

```ts
import {
  ApiError, // the single typed error
  AuraHttpTransport, // fetch transport, implements AuraTransport
  CsrfSession, // CSRF token cache for one signed-in session
  createIdempotencyKey,
  readProblemBody,
  problemMessage,
  splitSseBlocks,
  parseSseBlock,
  readSseStream,
  sseHeaders,
  backoffDelay,
  abortableDelay,
} from '@aura/aura-http';
```

### `ApiError`

```ts
class ApiError extends Error {
  constructor(status: number | null, message: string, options?: { code?: string; retryable?: boolean });
  readonly status: number | null; // HTTP status; 0 = client-side cancel; null = no response
  readonly code?: string; // problem-details code when the API sent one
  readonly retryable: boolean; // default false
}
```

`message` is always safe to show. Feature libraries keep their historical subclasses
(`TasksApiError`, `DocumentApiError`, `MemoryApiError`, `ResearchApiError`, `ArtifactApiError`,
`BriefingApiError`, `WorkflowApiError`, `ReminderApiError`, `AgentApiError`, `PersonaApiError`,
`ToolPolicyApiError`) with unchanged names and constructors; new code should test
`error instanceof ApiError`. Exceptions: error classes declared in `*-models.ts` files
(`NotificationApiError`, `ApprovalApiError`, `CalendarClientError`, `WorkflowStreamError`) and
`ConversationRequestError` (its public `ConversationApiError` interface has `status?: number`) do
not extend `ApiError` yet; their owners can switch them over.

`readProblemBody(response): Promise<ProblemBody | null>` never throws.
`problemMessage(body)` returns `message ?? detail ?? ''`; use `problemMessage(body) || fallback`.

### `AuraHttpTransport`

```ts
new AuraHttpTransport({
  toError?: (response: Response) => Error | Promise<Error>, // default: ApiError with generic text
  cache?: RequestCache, // e.g. 'no-store'; omitted when unset
  omitQueryValues?: 'undefined' | 'empty', // default 'empty' (drops undefined, null, '')
});

transport.json<T>(descriptor, input?): Promise<T>; // undefined for 204
transport.send(descriptor, input?): Promise<unknown>; // AuraBinaryResponse when responseMode is 'binary'
transport.request(descriptor, input?, accept = 'application/json'): Promise<Response>; // unread, ok only
transport.execute(descriptor, input); // AuraTransport, so `new AuraApiClient(transport)` works
transport.abortAll(); // cancel everything in flight
```

`descriptor` is an `AURA_API_OPERATIONS` entry (or any `{ method, pathTemplate, responseMode? }`).
`input` is `{ path?, query?, headers?, body?, signal? }`. Requests always use
`credentials: 'include'`, send `Content-Type: application/json` only when there is a body, and link
the caller's `signal` (an already-aborted signal cancels immediately; the abort reason is kept).
Headers are passed to `fetch` as a plain object.

### `CsrfSession`

```ts
const session = new CsrfSession(
  (signal) => transport.json<Session>(AURA_API_OPERATIONS.getSession, { signal }).then((s) => s.csrfToken),
  () => new FeatureApiError(401, 'Session changed.'),
);
await session.ensure(signal?); // loads once; concurrent callers share the load
session.currentToken(); // pass as 'X-CSRF-Token'
session.clearSession(); // on sign-out/401; an in-flight load then rejects with sessionChanged()
```

A failed load is not cached. The per-lib `NotificationSessionHydrator`, `ReminderSessionHydrator`,
`ApprovalSessionHydrator` and `CalendarSessionHydrator` are now plain subclasses of `CsrfSession`.

### SSE helpers

Wire format only; validation, cursors and reconnect policy stay in each feature library.

- `sseHeaders(lastEventId?)` gives `Accept: text/event-stream`, plus `Last-Event-ID` when one is given.
- `readSseStream(body, onBlock, signal?)` resolves to `{ ended, rest }`. `ended` is false when aborted, and `rest` holds a truncated final block.
- `splitSseBlocks(buffer)` and `parseSseBlock(block)` give `{ id?, event?, data: string | null }`, following the SSE spec.
- `backoffDelay(attempt, base = 250, max = 8000)` and `abortableDelay(ms, signal?)`.
>>>>>>> slice/frontend-tooling-api
