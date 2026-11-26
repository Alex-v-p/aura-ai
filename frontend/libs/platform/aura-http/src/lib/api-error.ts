/** Options carried by every {@link ApiError}. */
export interface ApiErrorOptions {
  /** Stable machine-readable code from the problem-details body, when the API sent one. */
  readonly code?: string;
  /** True when retrying the same request later can succeed (5xx, 409, 429 and similar). */
  readonly retryable?: boolean;
}

/**
 * The single typed error for Aura API calls.
 *
 * `status` is the HTTP status, `0` for a client-side cancel and `null` when no response arrived
 * (network failure, closed stream). `message` is always safe to show to the user.
 * Feature libraries may subclass it to keep their historical error names; callers should test
 * with `instanceof ApiError`.
 */
export class ApiError extends Error {
  readonly code?: string;
  readonly retryable: boolean;

  constructor(
    readonly status: number | null,
    message: string,
    options: ApiErrorOptions = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = options.code;
    this.retryable = options.retryable ?? false;
  }
}

/** The fields Aura and RFC 9457 problem-details bodies use for a public explanation. */
export interface ProblemBody {
  readonly message?: string;
  readonly detail?: string;
  readonly title?: string;
  readonly code?: string;
}

/**
 * Reads a JSON problem body from a failed response. Returns `null` when the body is missing or is
 * not a JSON object; never throws.
 */
export async function readProblemBody(response: Response): Promise<ProblemBody | null> {
  try {
    const body: unknown = await response.json();
    return body !== null && typeof body === 'object' ? (body as ProblemBody) : null;
  } catch {
    return null;
  }
}

/**
 * `message ?? detail ?? ''` from a problem body (string fields only). Callers fall back to their
 * own public text with `problemMessage(body) || fallback`.
 */
export function problemMessage(body: ProblemBody | null): string {
  if (typeof body?.message === 'string') return body.message;
  if (typeof body?.detail === 'string') return body.detail;
  return '';
}
