import type {
  AuraTransport,
  AuraApiOperations,
  AuraBinaryResponse,
  AuraOperationDescriptor,
  AuraOperationId,
} from '@aura/aura-api-client';
import { ApiError } from './api-error';

/** The descriptor fields the transport needs; generated `AURA_API_OPERATIONS` entries satisfy it. */
export type AuraRequestDescriptor = Pick<AuraOperationDescriptor, 'method' | 'pathTemplate'> &
  Partial<Pick<AuraOperationDescriptor, 'responseMode'>>;

/** One request. All parts are optional so hand-built inputs stay short. */
export interface AuraRequestInput {
  readonly path?: Readonly<Record<string, string | number>>;
  readonly query?: Readonly<Record<string, unknown>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: unknown;
  readonly signal?: AbortSignal;
}

/**
 * Which query values are left out of the URL. `'undefined'` drops only `undefined`;
 * `'empty'` also drops `null` and `''`.
 */
export type QueryOmission = 'undefined' | 'empty';

export interface AuraHttpTransportOptions {
  /** Maps a non-2xx response to the error the caller throws. Default: {@link defaultHttpError}. */
  readonly toError?: (response: Response) => Error | Promise<Error>;
  /** `fetch` cache mode. Omitted from the request when not set. */
  readonly cache?: RequestCache;
  /** Default `'empty'`. */
  readonly omitQueryValues?: QueryOmission;
}

/** Default mapping for a failed response: an {@link ApiError} with generic public text. */
export function defaultHttpError(response: Response): ApiError {
  const retryable = response.status >= 500 || response.status === 409 || response.status === 429;
  return new ApiError(response.status, 'Aura could not complete that request.', { retryable });
}

/** Fills `{name}` placeholders with URL-encoded values and appends the query string. */
export function buildOperationUrl(
  pathTemplate: string,
  path: Readonly<Record<string, string | number>> = {},
  query: Readonly<Record<string, unknown>> = {},
  omit: QueryOmission = 'empty',
): string {
  let url = pathTemplate;
  for (const [name, value] of Object.entries(path)) {
    const encoded = encodeURIComponent(String(value));
    // A replacer function keeps `$&`, `$\`` and similar patterns in the value literal.
    url = url.replace(`{${name}}`, () => encoded);
  }
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value === undefined) continue;
    if (omit === 'empty' && (value === null || value === '')) continue;
    search.set(name, String(value));
  }
  return search.size ? `${url}?${search.toString()}` : url;
}

/**
 * The shared Aura HTTP transport: cookie credentials, JSON bodies, abort linking, error mapping,
 * `204` handling and binary downloads. It implements {@link AuraTransport}, so it can back an
 * `AuraApiClient`. CSRF tokens come from {@link CsrfSession} and are passed in `headers`.
 */
export class AuraHttpTransport implements AuraTransport {
  private readonly controllers = new Set<AbortController>();

  constructor(private readonly options: AuraHttpTransportOptions = {}) {}

  /** `AuraTransport` entry point used by `AuraApiClient`. */
  execute<K extends AuraOperationId>(
    operation: AuraOperationDescriptor,
    input: unknown,
  ): Promise<AuraApiOperations[K]['response']> {
    return this.send(operation, input as AuraRequestInput) as Promise<
      AuraApiOperations[K]['response']
    >;
  }

  /**
   * Sends the request and decodes the body: `undefined` for `204`, an {@link AuraBinaryResponse}
   * for `responseMode: 'binary'`, otherwise parsed JSON.
   */
  async send(descriptor: AuraRequestDescriptor, input: AuraRequestInput = {}): Promise<unknown> {
    const binary = descriptor.responseMode === 'binary';
    const response = await this.request(descriptor, input, binary ? '*/*' : 'application/json');
    if (binary) return binaryResponse(response);
    return response.status === 204 ? undefined : response.json();
  }

  /** Typed shorthand for {@link send}. */
  json<T>(descriptor: AuraRequestDescriptor, input: AuraRequestInput = {}): Promise<T> {
    return this.send(descriptor, input) as Promise<T>;
  }

  /**
   * Sends the request and returns the successful `Response` unread. Non-2xx responses throw the
   * mapped error. The caller's `signal` is linked to an internal controller, so {@link abortAll}
   * also cancels this request.
   */
  async request(
    descriptor: AuraRequestDescriptor,
    input: AuraRequestInput = {},
    accept = 'application/json',
  ): Promise<Response> {
    const url = buildOperationUrl(
      descriptor.pathTemplate,
      input.path,
      input.query,
      this.options.omitQueryValues ?? 'empty',
    );
    const controller = new AbortController();
    const signal = input.signal;
    const abort = (): void => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    this.controllers.add(controller);
    try {
      const init: RequestInit = {
        method: descriptor.method,
        credentials: 'include',
        headers: {
          Accept: accept,
          ...(input.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...input.headers,
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        signal: controller.signal,
      };
      if (this.options.cache) init.cache = this.options.cache;
      const response = await fetch(url, init);
      if (!response.ok) throw await (this.options.toError ?? defaultHttpError)(response);
      return response;
    } finally {
      signal?.removeEventListener('abort', abort);
      this.controllers.delete(controller);
    }
  }

  /** Cancels every request this transport has in flight (for example on sign-out). */
  abortAll(): void {
    for (const controller of this.controllers) controller.abort();
    this.controllers.clear();
  }
}

function binaryResponse(response: Response): AuraBinaryResponse {
  return {
    body: response.body ?? new ReadableStream<Uint8Array>(),
    contentType: response.headers.get('Content-Type') ?? 'application/octet-stream',
    contentLength: Number(response.headers.get('Content-Length') ?? 0),
    contentDisposition: response.headers.get('Content-Disposition') ?? '',
  };
}

/** A UUID for the `Idempotency-Key` header, with a fallback for runtimes without `randomUUID`. */
export function createIdempotencyKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `aura-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
