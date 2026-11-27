# Redesign contracts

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
| `conversationId` | optional, `Uuid` or `null`: the chat this run belongs to, from the run's observation correlation. Not in `required`, so older producers stay valid. When set, the run page shows "Replay this chat" → `/more/replay/<conversationId>?run=<runId>`; nothing when absent or `null`. |

### Replay a chat (More › Replay a chat)

Metadata only: timing, sizes, models, outcomes and fixed error sentences. Message, prompt, answer and tool text are never kept, so the replay cannot show them. Conversation and run ids are opaque UUIDs.

| Endpoint | Shape |
| --- | --- |
| `GET /api/v1/insights/conversations?from&to&limit` (`listRecentConversations`, schema `ConversationList`) | Default is the 7 days ending now (maximum 31 days); `limit` 1–50 (default 20). `{window, items[] (max 50), partial}`; `items[]`: `ConversationSummary {conversationId, firstAt, lastAt, runCount, failedRunCount, latestRunId, models[] (max 16)}`, newest `lastAt` first. Only chats with at least one observation carrying that conversation id in the window. |
| `GET /api/v1/insights/conversations/{conversation_id}/replay?cursor&limit` (`getConversationReplay`, schema `ConversationReplay`) | `limit` = runs per page, 1–50 (default 20); `cursor` is opaque (`nextCursor` from the previous page) and only valid for the same conversation. 404 when no observation carries the id; 400 on a bad id, cursor or limit. `{conversationId, firstAt, lastAt, runCount (all pages), totals: ConversationReplayTotals {durationMs, inputTokens, outputTokens, cost, currency, errorCount, firstErrorRunId}, runs[] (max 50, this page, by start then runId), nextCursor, partial, gaps[] (max 200)}`. `ConversationReplayRun {runId, turn (1-based in the whole chat), status, startedAt, finishedAt, durationMs, model, traceId, inputTokens, outputTokens, cost, failure: RunFailure\|null, steps[] (max 200), stepCount, partial, gaps[] (max 50)}`. `ConversationReplayStep {stepId (observation id), at, offsetMs, durationMs, category: ConversationReplayStepCategory (message\|run\|model_call\|tool_call\|approval\|policy\|delivery\|other), level, componentId, operation, model, inputTokens, outputTokens, outcome, errorClass, errorSummary, spanId, parentSpanId}`. `ConversationReplayGap {kind: missing_parent\|missing_lifecycle\|missing_steps\|steps_truncated\|no_run_id\|storage_limit, runId, spanId, at}`. Cost is `null` when a model is unpriced or no tokens were seen; tokens are never invented. |

### Quality tab: `GET /api/v1/evaluation/quality?from&to&bucket` (`getQualityRollup`, schema `QualityRollup`)

Default is the last 30 days (maximum 92); `bucket` is `day` (default, UTC midnight) or `week` (ISO week, Monday 00:00 UTC). The first point can start before `from`. Read-only: it never changes suites, baselines or thresholds.

| Field | Meaning |
| --- | --- |
| `overall` | `{passRate, passed, failed, inconclusive}`. Pass rate counts pass and fail only. |
| `series[]` | per suite and model: `{suiteId, suiteVersion, modelId, passRate, latestPassRate, previousPassRate, trend ✱: better\|steady\|worse\|unknown, passed, failed, inconclusive, points[]: {bucketStart, passed, failed, inconclusive, passRate}}`, `worse` first. `trend` compares the last two buckets with a 0.05 tolerance. |
| `gotWorse[]` ✱ | regressed decisions: `{regressionId, createdAt, experimentId, baselineId, baselineVersion, variantId, modelId, regressedMetricCount, worst: {metric, metricClass, direction, baselineValue, candidateValue, difference, relativeChange}, exampleResultIds[] (max 5)}`. Before/after = `worst.baselineValue` → `worst.candidateValue`. Example cases → `GET /api/v1/evaluation/results/{result_id}` for each `exampleResultIds` entry. The full decision is at the existing `/api/v1/evaluation/regressions/{regression_id}`. |
| `scannedScores`, `partial`, `window`, `bucket` | at most 5,000 newest scores and 50 in-window regressions are used; `partial: true` means some were cut |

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

## Shared UI (owned by UI1)

Everything below is exported from **`@aura/shared/ui`** (`frontend/libs/shared/ui/src/index.ts`). All components are standalone and OnPush: import the class into your component's `imports`. Use these pieces; don't build local variants. If a page needs something missing, ask the orchestrator to route it to UI1 (or add a one-line icon name to `AURA_ICONS`, see Icons).

### Path ownership for the UI wave

| Owner | Paths |
| --- | --- |
| UI1 (foundation) | `frontend/apps/aura-web/src/styles.css`, `apps/aura-web/src/app/shell/**` (shell, nav map, `/settings` page), `app.routes.ts` (only the `/settings` entries), `app.component.ts` (shell wiring), `apps/aura-web/src/assets/fonts/**`, `frontend/libs/shared/**`, `frontend/apps/storybook/src/shared-*.stories.ts`, `apps/observatory-web/src/styles/observatory-tokens.css` (values only) |
| Area slices | their own `frontend/libs/aura/<area>/**` and one stories file per area in `apps/storybook/src/`. Don't edit the UI1 files; send changes to UI1 through the orchestrator. |
| UI7 Observatory | `apps/observatory-web/**` except the tokens file, `libs/observatory/**`. Observatory may use `@aura/shared/ui` (scope:shared), styled through its own `--obs-` tokens. |

### Tokens (CSS custom properties, `apps/aura-web/src/styles.css`)

Names and values are design-summary section 1. Light is the default. Dark applies under `prefers-color-scheme: dark` unless `<html data-theme="light">`, and always under `data-theme="dark"` (`AuraThemeService` sets it). Use tokens, never hex values.

- Color: `--canvas --surface --surface-subtle --surface-raised --surface-sunken --text --text-muted --border --control-border --accent --accent-hover --accent-subtle` (alias `--accent-soft`) `--accent-text --on-accent --focus --disabled`, `--{success,warning,danger,info}` with `-surface` and `-text`, `--on-danger`, `--scrim`, `--shadow-sm --shadow-md`.
- Type: `--font-sans` (Figtree), `--font-mono` (JetBrains Mono). `font:` shorthands: `--text-page-title` (28/700), `--text-section` (20/650), `--text-card-title` (16/650), `--text-body` (15/400, body default), `--text-label` (14/600), `--text-meta` (13/400), `--text-nav-section` (12/600).
- Space: `--space-1 2 3 4 6 8 12 16` (4…64px). Radius: `--r-sm` 8, `--r-md` 12, `--r-lg` 16, `--r-xl` 24.
- Layout: `--sidebar-width` 248, `--topbar-height` 56, `--content-max` 1120, `--content-max-wide` 1280, `--gutter` (40; 16 at ≤760px), `--control-height` (40; 44 on touch), `--control-height-sm` (32; 44 on touch). Page breakpoint: **760px**.
- Global CSS (`libs/shared/ui/src/styles/aura-ui.css`, imported by styles.css): `.aura-input` (via `auraInput`), `.aura-table`, `.aura-card` (+ `.sm .flat .interactive`), `.aura-truncate`, `.aura-clamp-2`, `.aura-stack`, `.aura-row`, `.aura-muted`, `.aura-meta`, `.sr-only`, `.num` (tabular numbers). `:focus-visible` gets the 2px `--focus` ring globally.
- Observatory: the same values under its existing `--obs-*` names in `observatory-tokens.css`, plus `--obs-surface-sunken --obs-accent-text --obs-radius-{control,card,panel,dialog} --obs-font-sans --obs-font-mono`. Observatory web doesn't serve the font files yet (UI7 decides).

### Icons

`<aura-icon name="inbox" [size]="18" />` renders Lucide (`lucide@1.69.0`, ISC) at stroke 1.8. It is decorative (`aria-hidden`) unless you pass `label` (then `role="img"`). Sizes: 18 nav, 16 buttons (automatic inside `auraButton`), 20 top bar. Names (`AuraIconName`, map `AURA_ICONS`): archive arrow-left bell book-open bot brain calendar check chevron-down chevron-left chevron-right chevron-up circle-alert circle-check circle-help circle-x clock copy download ellipsis external-link eye eye-off file-text filter folder history inbox info list-checks loader lock log-out menu message-circle monitor moon panel-left paperclip pause pencil pin play plus refresh search send settings shield-check sliders sparkles star stop sun trash triangle-alert undo upload user users workflow x. Other Lucide icons: `import { Rocket } from 'lucide'`, then `<aura-icon [icon]="Rocket" />`. No text glyphs (☰ ✦ ＋ •••) except ✦ in the brand mark.

### Page framing

| Selector | Inputs / outputs | Notes |
| --- | --- | --- |
| `aura-page` | `width: 'default'\|'wide'\|'narrow'\|'full'` | Wrap every routed page. 1120 / 1280 (tables) / 880 (settings-like). Padding 32/40/48 desktop, 20/16/32 phone; 24px gap. |
| `aura-page-header` | `title`, `description`, `eyebrow`, `tabs: AuraTab[]`, `tabsLabel`, `activeTab`, `panelId`, `headingId`; `(tabChange)` | The page's only `h1`. Project actions as content (at most one primary). |
| `aura-tabs` | `tabs`, `label`, `activeId`, `panelId`; `(activeChange)` | `AuraTab = { id, label, count?, disabled?, route?, exact?, hint? }`. When every tab has `route`, it renders a `<nav>` of links and the router sets `aria-current`. Otherwise it is an ARIA tablist (arrow keys, Home/End); give the panel `id="{panelId}-{tab.id}" role="tabpanel" aria-labelledby="{panelId}-tab-{tab.id}"`. Scrolls sideways on phones. |

**Hub tab strips** (route tabs, labels exact). Each area page renders them in its own `aura-page-header`; the title is the hub name.
- Library: Files `/documents` · Research `/research` · Made by Aura `/artifacts`
- Automations: Reminders `/reminders` · Briefings `/briefings` · Workflows `/workflows`
- Assistants: All assistants `/agents` · Personalities `/personas` · Memory `/memory`
- Inbox: Needs you `/approvals` (count = pending approvals) · Updates `/notifications` (count = unread) · Tasks `/tasks` (hint "Work Aura is doing in the background")
- Settings: Appearance `/settings` (exact) · Connections `/integrations` · Advanced `/settings/advanced`. `SETTINGS_TABS` lives in the app; the Connections slice uses the same three tabs in its `/integrations` header.

Sub-pages keep their tab current, because route tabs match by prefix unless `exact` is set.

### Controls

| Selector | Inputs / outputs |
| --- | --- |
| `button[auraButton]`, `a[auraButton]` | `variant: 'primary'\|'secondary'\|'ghost'\|'danger'` (default secondary), `size: 'md'\|'sm'`, `icon`, `iconEnd` (AuraIconName), `busy` (spinner + aria-busy). The text content is the button's name. |
| `button[auraIconButton]`, `a[auraIconButton]` | `icon` (required), `size: 'md'\|'sm'`, `badge: number\|string\|null`. **`aria-label` is required** (static or `[attr.aria-label]`, including the badge count). Add `title` for a tooltip. |
| `aura-field` + `input[auraInput]`, `textarea[auraInput]`, `select[auraInput]` | Field: `label` (required), `for` (control id, required), `help`, `error`, `optional`, `hideLabel`. It wires `aria-describedby` (`{for}-help`, `{for}-error`) and `aria-invalid` on the control. Keep the user's input when there is an error. |
| `aura-switch` | `checked`, `disabled`, `label` or `labelledBy`; `(checkedChange: boolean)` |
| `aura-segmented` | `options: {value,label,icon?}[]`, `value`, `label` (required), `name`; `(valueChange: string)` |
| `[auraMenuTriggerFor]` + `aura-menu` + `button/a[auraMenuItem]` + `aura-menu-separator` + `aura-menu-label` | CDK menu. Trigger: `auraMenuTriggerFor` (an ng-template), `auraMenuPosition`, `auraMenuTriggerData`, `(auraMenuOpened)`, `(auraMenuClosed)`. Item: `icon`, `tone: 'default'\|'danger'`, `disabled`, `(triggered)`. Use it for every "•••" row menu, with `auraIconButton icon="ellipsis"` as the trigger. |
| `aura-dialog` | `open`, `title` (required), `description`, `size: 'sm'\|'md'\|'lg'`, `dismissible` (default true), `role: 'dialog'\|'alertdialog'`; `(closed)`. Slot `[dialogActions]`. Native `<dialog>`; focus returns to the opener on close. For confirmations only, never success messages. |
| `aura-drawer` | `open`, `title`, `description`, `width` (default 420px), `headingId`; `(closed)`. Slot `[drawerFooter]`. Full-width sheet at ≤760px, focus trapped, Escape closes. |
| `aura-table-box` | `label` (required, region name), `maxHeight`. Put a `<table class="aura-table">` inside: sticky header, scrolls inside its box, `.num` and `.r` cells right-aligned. |
| `aura-pill` | `tone: 'neutral'\|'info'\|'success'\|'warning'\|'danger'\|'accent'`, `dot` (default true). Status words: Done/Healthy = success, Needs you = warning, Failed = danger, Running = info. |
| `aura-badge` | `count`, `max` (99), `kind: 'count'\|'new'` ("NEW" tag), `label` (screen-reader text; aria-hidden without it) |
| `button[auraChip]` | `selected` (aria-pressed), `icon`. For filter chips. |
| `aura-card` | `variant: 'default'\|'flat'\|'interactive'`, `padding: 'md'\|'sm'\|'none'` |
| `aura-theme-select` | `value: ThemePreference` (required), `variant: 'segmented'\|'cards'`, `label`, `name`; `(preferenceChange)` |

Services:
- `AuraThemeService`: `preference()`, `resolved()`, `label()`, `setPreference('system'|'light'|'dark')`. The choice is stored per device under `aura-theme`.
- `AuraPreferencesService`: `showTechnicalDetails()`, `setShowTechnicalDetails(bool)`. Show ids, versions and run status only when this is on.

### State patterns (design-summary section 4)

| Pattern | Use | API |
| --- | --- | --- |
| Empty | Say what belongs here and offer one button. Never use an error tone. | `aura-empty-state`: `icon`, `title`, `message`, `filtered` (defaults to "Nothing matches these filters" + Clear filters), `headingLevel: 2\|3`; `(clearFilters)`. Project the one action. |
| Loading | A skeleton in the content's shape. Keep the title and actions rendered. | `aura-loading-state`: `label`, `skeleton: 'none'\|'line'\|'text'\|'row'\|'card'`, `count`, `slowAfterMs` (8000, then "Still loading…"), `progress: {done,total,label?}` ("Reading 4 of 12 sources"), `stoppable`; `(stop)`. Raw shapes: `aura-skeleton` with `variant: 'line'\|'text'\|'row'\|'card'\|'circle'\|'block'`, `count`, `width`, `height`. |
| Error | Show it next to the failed thing. Say what happened, what's safe and what to do. Keep the user's input. | `aura-error-state`: `title` ("Something went wrong"), `message`, `details` (a sanitized reference only, shown under "Details" with Copy; never a stack trace), `retryLabel`, `retryable`, `compact` (inline), `headingLevel`; `(retry)`. Banner form: `aura-status-message tone="danger"`. |
| Success | A 5s toast with Undo or a next step for routine actions; an inline banner for big results. No modals. | `inject(AuraToastService)`: `.show({ message, tone?: 'neutral'\|'success'\|'danger', actionLabel?, action?, durationMs? })`, `.undo(message, onUndo)`, `.dismiss(id)`, `.clear()`. Each returns `AuraToastRef { id, dismiss(), dismissed: Promise<'timeout'\|'action'\|'dismiss'> }`. The shell already renders the single `<aura-toast-outlet />`; never add another. Big results: `aura-status-message tone="success" title="Research finished"`. |
| Long content | Titles truncate with a tooltip, summaries clamp to 2 lines, lists page by 50, tables scroll inside their box. | `aura-truncate`: `text` (required), `lines` (1 = ellipsis + title, more = clamp). `aura-load-more`: `shown`, `total`, `loading`, `hasMore`, `itemLabel`; `(loadMore)`. Also `aura-table-box` and the classes `.aura-truncate`, `.aura-clamp-2`. |
| No permission | Name the action, not the policy. No retry. Hide actions the user can never take. | `aura-no-permission`: `action` (required; "connect a calendar" becomes "You can't connect a calendar"), `message`, `needsApproval` (a "Needs approval" pill + "Aura will ask the owner before doing this."), `compact`, `headingLevel`. Non-owner full page: `aura-not-owner-page` with `title`, `brand`, `message`, `accountName`, `busy`; `(signOut)`. The shell uses it. |

Lower level:
- `aura-state-panel`: `title`, `message`, `icon` (an AuraIconName; old glyphs fall back to the tone icon), `tone`, `mode: 'static'\|'status'\|'alert'`, `layout: 'inline'\|'centered'`, `border`, `compact`, `headingLevel`, `details`, `headingId`. Slots: actions and `[stateBadge]`.
- `aura-status-message` (inline banner): `tone: 'info'\|'success'\|'warning'\|'danger'`, `title`, `icon`, `dismissible`, `live: 'polite'\|'assertive'\|'off'`; `(dismissed)`.

### Shell (app, for reference)

- Sidebar order: New chat · Today · Chats · Library · Automations · Assistants · Inbox · Settings · Account.
  - Chats lists the 5 most recent non-archived chats, then "All chats" (→ `/conversation?view=all`).
  - The Inbox badge is the pending approvals count.
  - The Account menu has the name, the theme (Auto/Light/Dark), Settings and Sign out.
  - Library, Automations and Assistants reopen their last visited tab (kept in session storage).
- At ≤760px: a top bar with menu, Aura, Inbox and New chat. The menu opens the same sidebar as a focus-trapped drawer.
- Pages render inside `<main id="main-content">`; wrap them in `aura-page`. There's no desktop top bar, as in the design boards.

### Notes for area slices (decisions and gaps)

- **Chats slice:** the old sidebar conversation library (search, filters, rename, archive, "Inspect runs") is no longer in the shell. Build it in the "All chats" view on `/conversation?view=all`. UI1 chose that query parameter; change it only through UI1. Use `ConversationStore` directly (`setLibraryFilters`, `renameConversation`, `archiveConversation`, `restoreConversation`, `openRunInspector`); the old `AppComponent` handlers are removed.
- **Shell ↔ ConversationStore (UI2 contract):** the shell's recent chats use `recentConversations(6)` when the store has it (cut to 5 after drafts are dropped), else `conversations()`. `[accessDenied]` is `authState() === 'forbidden'`; the account name is `accountName()` with a fallback to `session().principal.displayName`. Both are read null-safely until UI2 lands.
- **Settings › Advanced:** ships with "Show technical details" and the Memory options link. Not built:
  - The "Default model for new chats" select, because there is no endpoint for it.
  - The Observatory link: **ADR_REQUIRED**. ADR-0017 and `docs/architecture/module-boundaries.md` forbid any Observatory link or label in Aura Web, so the design's "Open Observatory" needs an ADR amendment or Alex's explicit decision first. The same applies to "Open in Observatory" in chat details (CHAT-20/21).
- **Dependency added:** `lucide@1.69.0` (exact, ISC, no peer dependencies) in `frontend/package.json`.

## Reminders API additions (owned by UI4)

Library `@aura/aura/automation/reminders` (`frontend/libs/aura/automation/reminders/src/index.ts` exports `RemindersApi`, `AuraRemindersApi`, `ReminderStore`). Transport is the generated `updateReminder` operation; CSRF comes from the existing session hydrator.

### Endpoint: `POST /api/v1/reminders/{reminder_id}/update` (`updateReminder`)

Headers `X-CSRF-Token` and `Idempotency-Key`. Body `ReminderUpdateRequest = { expectedVersion: number; content?: string; dueAt?: string }` (`dueAt` is RFC 3339 with an offset). Used by Edit reminder and Snooze.

| Status | Meaning |
| --- | --- |
| 200 | the updated `Reminder` |
| 404 | no such reminder for this owner |
| 409 | version changed; already done or deleted; a different body for the same idempotency key; moving the time of a repeating series' pending reminder |
| 422 | empty text, more than 2,000 characters, `dueAt` without an offset, `dueAt` not in the future |

### Client

```ts
// RemindersApi (AuraRemindersApi)
update(id: string, body: { expectedVersion: number; content?: string; dueAt?: string }, idempotencyKey?: string): Promise<Reminder>;
snooze(reminderId: string, until: string /* ISO-8601 UTC */): Promise<Reminder>;
// Standalone (no loaded store, e.g. a Today card): GETs the reminder for its version, then calls
// update with { expectedVersion, dueAt: until } and a fresh key. Errors are ReminderApiError
// (an ApiError); 409 when the reminder changed in between, and always 409 for the pending
// reminder of a repeating series (its time belongs to the series: snooze or edit the series instead).

// ReminderStore
updateReminder(reminder: Reminder, change: { content?: string; dueAt?: string }, requestId?: string): Promise<Reminder | null>;
snooze(reminder: Reminder, dueAt: string): Promise<Reminder | null>; // = updateReminder with dueAt
// Replace the item in Upcoming/History/selected and re-sort; on 404/409/422 set notice + errorStatus
// (404 also drops the item) and return null; 401/403 reset the session like other store calls.
// Pass the same requestId to retry one edit safely (default: a fresh key per call).
markDone(reminder: Reminder): Promise<Reminder | null>;   // complete from a list row; moves it to History
discard(reminder: Reminder): Promise<Reminder | null>;    // cancel ("delete") from a list row, e.g. Undo of a create
pauseSeriesItem / resumeSeriesItem / cancelSeriesItem(series: ReminderSeries): Promise<boolean>; // any listed series, not only the selected one
busyIds: Signal<ReadonlySet<string>>; isBusy(id: string): boolean; rowBusy: Signal<boolean>; // row changes in flight; they never set `saving`
loadMoreOccurrences(): Promise<boolean>; // "Show older" on the repeating reminder page
```

Also exported:

- `ReminderActions` (root service; row actions with their toasts):
  - `markDone(reminder: Reminder): Promise<Reminder | null>`: shows "Marked done. Moved to History. Undo" and sends nothing for `MARK_DONE_UNDO_MS` (5000). Resolves with the completed reminder, or `null` when undone, failed or the session changed.
  - `snooze(reminder, at: Date, option?)`: toast "Snoozed until 17:00. Undo".
  - `pauseSeries(series)`, `resumeSeries(series)`.
  - `isPendingDone(id)`, `isSnoozing(id)`.
  - No answer from the server: toast "We're not sure it went through" with Refresh, never a blind retry.
- `<aura-reminder-snooze-button [reminder]="r" variant="button|menu-items" />`: In 1 hour / Tonight 20:00 (hidden after 20:00) / Tomorrow morning 09:00 / Pick a date and time…
- `<aura-reminder-snooze-dialog [open] (picked) (closed) />`: the date + time picker.
- `snoozeOptions(now)`: pure; returns the snooze choices.

### Briefings: get one now

`POST /api/v1/briefing-schedules/{schedule_id}/manual-occurrences` (`requestBriefingNow`), same headers, body `{ expectedVersion }` → 202 `BriefingOccurrence` (queued); 409 when deleted, version changed, or one is already queued or running. Store: `BriefingStore.requestNow(scheduleId: string): Promise<BriefingOccurrence | null>`.
