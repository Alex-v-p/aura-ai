# Redesign contracts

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
