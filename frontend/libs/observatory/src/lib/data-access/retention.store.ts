import { signal } from '@angular/core';
import type { RetentionAction } from '@aura/observatory-api-client';
import { blankInput, ObservatorySessionRequiredError } from '../observatory-gateway';
import type { RetentionRequest, RetentionState } from '../observatory-models';
import { SESSION_REQUIRED_MESSAGE, type ObservatoryStoreContext } from './store-context';

export const RETENTION_POLL_INTERVAL_MS = 1200;

/** A queued or running action is still in progress and must be polled. */
export function isRetentionRunning(action: Pick<RetentionAction, 'status'>): boolean {
  return action.status === 'queued' || action.status === 'running';
}

/** Body of createRetentionAction for the owner's confirmed request. */
export function retentionBodyFor(request: RetentionRequest) {
  return request.action === 'delete_before' ? { action: 'delete_before' as const, cutoff: request.cutoff } : { action: 'purge_all' as const };
}

/** Owner-confirmed retention actions and their bounded status polling. */
export class RetentionStore {
  readonly retention = signal<RetentionState>({ action: null, running: false, error: null });
  private pollTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: ObservatoryStoreContext,
    /** Called once an action finished; the facade discards deleted state and reloads. */
    private readonly afterCompletion: () => Promise<void>,
  ) {}

  async createRetention(request: RetentionRequest): Promise<void> {
    const { gateway, session } = this.ctx;
    const generation = session.generation;
    this.retention.set({ action: null, running: true, error: null });
    try {
      await gateway.ensureSession();
      if (generation !== session.generation || session.sessionRequired()) return;
      const action = await gateway.execute('createRetentionAction', { ...blankInput('createRetentionAction'), body: retentionBodyFor(request), headers: { 'X-Observatory-CSRF': '', 'Idempotency-Key': crypto.randomUUID(), 'X-Observatory-Confirmation': request.confirmation } });
      if (generation !== session.generation || session.sessionRequired()) return;
      this.retention.set({ action, running: isRetentionRunning(action), error: null });
      if (isRetentionRunning(action)) this.poll(action.actionId, generation);
      else await this.afterCompletion();
    } catch (error) {
      if (error instanceof ObservatorySessionRequiredError) this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
      if (generation === session.generation && !session.sessionRequired()) this.retention.set({ action: null, running: false, error: error instanceof Error ? error.message : 'Retention request failed.' });
    }
  }

  private poll(actionId: string, generation: number): void {
    const { gateway, session } = this.ctx;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(async () => {
      if (generation !== session.generation || session.sessionRequired()) return;
      try {
        const action = await gateway.execute('getRetentionAction', { ...blankInput('getRetentionAction'), path: { action_id: actionId }, query: {} });
        if (generation !== session.generation || session.sessionRequired()) return;
        this.retention.set({ action, running: isRetentionRunning(action), error: action.failureCode });
        if (isRetentionRunning(action)) this.poll(actionId, generation); else await this.afterCompletion();
      } catch (error) {
        if (error instanceof ObservatorySessionRequiredError) this.ctx.signOut(SESSION_REQUIRED_MESSAGE);
        if (generation === session.generation && !session.sessionRequired()) this.retention.set({ action: null, running: false, error: error instanceof Error ? error.message : 'Retention status is unavailable.' });
      }
    }, RETENTION_POLL_INTERVAL_MS);
  }

  cancelForSignOut(): void {
    if (this.pollTimer) { clearTimeout(this.pollTimer); this.pollTimer = null; }
  }

  clearForSignOut(): void { this.retention.set({ action: null, running: false, error: null }); }
}
