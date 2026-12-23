import { signal } from '@angular/core';
import type { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';

/** "Try again" for one list: retries just that list when it was rejected, otherwise reloads all. */
export function retryList(store: Pick<EvaluationWorkspaceStore, 'rejectedScopes' | 'retryScope' | 'load'>, scope: string): void {
  if (store.rejectedScopes().includes(scope)) void store.retryScope(scope);
  else void store.load();
}

/**
 * State of one OBS-Q-15 confirm dialog: which record it is about, Working…, and the error that
 * keeps it open with "Try again". `run` resolves true when the action finished and the dialog closed.
 */
export class ConfirmFlow<T> {
  readonly target = signal<T | null>(null);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  open(target: T): void {
    if (this.busy()) return;
    this.error.set(null);
    this.target.set(target);
  }

  close(): void {
    if (this.busy()) return;
    this.target.set(null);
    this.error.set(null);
  }

  async run(action: (target: T) => Promise<unknown>, failure: string): Promise<boolean> {
    const target = this.target();
    if (!target || this.busy()) return false;
    this.busy.set(true);
    this.error.set(null);
    try {
      await action(target);
      this.busy.set(false);
      this.target.set(null);
      return true;
    } catch {
      this.busy.set(false);
      this.error.set(failure);
      return false;
    }
  }
}
