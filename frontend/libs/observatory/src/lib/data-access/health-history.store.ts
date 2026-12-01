import { signal } from '@angular/core';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import { healthHistoryAfterDisconnect, LiveRefreshCoordinator, type ObservatoryHealthHistory } from '../observatory-models';
import { HEALTH_HISTORY_REFRESH_CADENCE_MS, SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

/** The bounded, content-free operational health history page. */
export class HealthHistoryStore {
  readonly healthHistory = signal<ObservatoryHealthHistory>({ page: null, state: 'loading', error: null });
  private sequence = 0;
  private readonly refresh = new LiveRefreshCoordinator(HEALTH_HISTORY_REFRESH_CADENCE_MS);

  constructor(private readonly ctx: ObservatoryStoreContext) {}

  /** Load only the bounded, content-free operational history page. */
  async load(): Promise<void> {
    const { gateway, session } = this.ctx;
    const sequence = ++this.sequence;
    const generation = session.generation;
    const previous = this.healthHistory();
    this.healthHistory.update((value) => ({ ...value, state: value.page ? 'stale' : 'loading', error: null }));
    try {
      await gateway.ensureSession();
      const page = await gateway.execute('listHealthHistory', { ...blankInput('listHealthHistory'), query: { page_size: 50 } });
      if (sequence !== this.sequence || generation !== session.generation || session.sessionRequired()) return;
      this.healthHistory.set({ page, state: page.items.length ? 'ready' : 'empty', error: null });
    } catch (error) {
      if (error instanceof ObservatorySessionRequiredError) {
        this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
        return;
      }
      if (sequence !== this.sequence || generation !== session.generation || session.sessionRequired()) return;
      this.healthHistory.set({ page: previous.page, state: previous.page ? 'stale' : 'error', error: previous.page ? 'Health history could not be refreshed.' : 'Health history is unavailable.' });
    }
  }

  /** Coalesced refresh: calls while one is in flight cause at most one more request. */
  queueRefresh(): void {
    this.refresh.request(() => this.load(), () => this.ctx.session.isActive());
  }

  handleLiveError(): void { this.healthHistory.update(healthHistoryAfterDisconnect); }

  cancelForSignOut(): void {
    this.refresh.cancel();
    this.sequence += 1;
  }

  clearForSignOut(): void { this.healthHistory.set({ page: null, state: 'error', error: null }); }
}
