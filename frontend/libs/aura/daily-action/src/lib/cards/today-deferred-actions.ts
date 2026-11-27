import { signal } from '@angular/core';
import type { AuraToastRef, AuraToastService } from '@aura/shared/ui';
import { TODAY_UNDO_MS } from './today-card-models';

/** 'window' = the Undo toast is showing; 'committed' = the output was emitted, waiting for the data side. */
export type TodayDeferredState = 'window' | 'committed';

interface OpenWindow { readonly ref: AuraToastRef; readonly commit: () => void }

/**
 * Undo-before-commit for routine Today actions. `start` shows "message · Undo" for 5 seconds;
 * Undo cancels, anything else (timeout, dismiss, the card going away) commits once.
 */
export class TodayDeferredActions {
  private readonly windows = new Map<string, OpenWindow>();
  private readonly states = signal<ReadonlyMap<string, TodayDeferredState>>(new Map());

  constructor(private readonly toasts: AuraToastService) {}

  state(id: string): TodayDeferredState | undefined { return this.states().get(id); }

  start(id: string, message: string, commit: () => void): void {
    this.cancel(id);
    const ref = this.toasts.show({ message, actionLabel: 'Undo', action: () => undefined, durationMs: TODAY_UNDO_MS });
    this.windows.set(id, { ref, commit });
    this.set(id, 'window');
    void ref.dismissed.then((reason) => {
      if (this.windows.get(id)?.ref !== ref) return;
      this.windows.delete(id);
      if (reason === 'action') { this.set(id, null); return; }
      this.set(id, 'committed');
      commit();
    });
  }

  /** Undo from the card itself (for example unticking the box): nothing is committed. */
  cancel(id: string): void {
    const open = this.windows.get(id);
    if (open) { this.windows.delete(id); open.ref.dismiss(); }
    this.set(id, null);
  }

  /** Forget a committed id (it failed and is shown again, or it is gone). */
  settle(id: string): void { if (this.state(id) === 'committed') this.set(id, null); }

  /** Commit every open window now (call from ngOnDestroy so nothing is lost). */
  flush(): void {
    for (const [id, open] of [...this.windows]) {
      this.windows.delete(id);
      this.set(id, 'committed');
      open.commit();
      open.ref.dismiss();
    }
  }

  private set(id: string, value: TodayDeferredState | null): void {
    this.states.update((current) => {
      const next = new Map(current);
      if (value) next.set(id, value); else next.delete(id);
      return next;
    });
  }
}
