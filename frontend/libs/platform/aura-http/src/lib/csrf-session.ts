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
  private pending: PendingLoad | null = null;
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
   * starts a new load; calls that join an in-flight load share its outcome, except that a joiner
   * whose own signal is still live starts a fresh load when the shared one failed because the
   * caller that started it aborted.
   */
  async ensure(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (this.token) return;
      const load = this.pending ?? this.startLoad(signal);
      try {
        await load.promise;
        return;
      } catch (error: unknown) {
        const abortedByOtherCaller =
          load.signal !== signal && load.signal?.aborted === true && signal?.aborted !== true;
        if (!abortedByOtherCaller) throw error;
      }
    }
  }

  private startLoad(signal: AbortSignal | undefined): PendingLoad {
    const epoch = this.epoch;
    const promise = this.loadToken(signal).then((token) => {
      if (epoch !== this.epoch) throw this.sessionChanged();
      this.token = token;
    });
    const load: PendingLoad = { promise, signal };
    this.pending = load;
    // Attached before any caller awaits, so the slot is free when callers see the outcome.
    const release = (): void => {
      if (this.pending === load) this.pending = null;
    };
    promise.then(release, release);
    return load;
  }
}

interface PendingLoad {
  readonly promise: Promise<void>;
  readonly signal: AbortSignal | undefined;
}
