/**
 * Caches the CSRF token from `GET /api/v1/auth/session` for one signed-in session.
 *
 * - Concurrent `ensure()` calls share one in-flight load.
 * - `clearSession()` (sign-out, 401) bumps an epoch: a load that was in flight when the session
 *   was cleared rejects with `sessionChanged()` instead of caching a stale token.
 * - A failed load is not cached; the next `ensure()` tries again.
 */
export class CsrfSession {
  private token = '';
  private pending: Promise<void> | null = null;
  private epoch = 0;

  constructor(
    private readonly loadToken: (signal?: AbortSignal) => Promise<string>,
    private readonly sessionChanged: () => Error,
  ) {}

  clearSession(): void {
    this.epoch += 1;
    this.token = '';
    this.pending = null;
  }

  /** The cached token, or `''` before the first successful `ensure()`. */
  currentToken(): string {
    return this.token;
  }

  /**
   * Loads the token unless one is cached. The `signal` is passed to the loader when this call
   * starts a new load; calls that join an in-flight load share its outcome.
   */
  async ensure(signal?: AbortSignal): Promise<void> {
    if (this.token) return;
    if (this.pending) return this.pending;
    const epoch = this.epoch;
    const pending = this.loadToken(signal).then((token) => {
      if (epoch !== this.epoch) throw this.sessionChanged();
      this.token = token;
    });
    this.pending = pending;
    try {
      await pending;
    } finally {
      if (this.pending === pending) this.pending = null;
    }
  }
}
