import { DestroyRef, effect, signal, untracked } from '@angular/core';
import type { QualityRegression } from '@aura/observatory-api-client';
import type { ObsRefreshService } from '../../ui/obs-refresh';
import { QualityNotFoundError, type QualityApi } from './quality-api';

export type EntryState = 'loading' | 'ready' | 'not-found' | 'error';

/**
 * Loads one Got worse entry by id for the deep-link pages. Reloads when the id or the header
 * Refresh changes; `settled()` tells the header it is done.
 */
export class QualityEntryLoader {
  readonly state = signal<EntryState>('loading');
  readonly entry = signal<QualityRegression | null>(null);
  private readonly id = signal<string>('');
  private readonly tick = signal(0);
  private controller: AbortController | null = null;

  constructor(private readonly api: QualityApi, refresh: ObsRefreshService, destroy: DestroyRef) {
    destroy.onDestroy(() => this.controller?.abort());
    effect(() => {
      const id = this.id();
      refresh.revision();
      this.tick();
      if (id) untracked(() => void this.load(id, refresh));
    });
  }

  setId(id: string): void { this.id.set(id ?? ''); }
  retry(): void { this.tick.update((value) => value + 1); }

  private async load(id: string, refresh: ObsRefreshService): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    if (this.entry()?.regressionId !== id) this.entry.set(null);
    this.state.set('loading');
    try {
      const entry = await this.api.gotWorseEntry(id, controller.signal);
      if (controller.signal.aborted) return;
      this.entry.set(entry);
      this.state.set('ready');
    } catch (cause) {
      if (controller.signal.aborted) return;
      this.state.set(cause instanceof QualityNotFoundError ? 'not-found' : 'error');
    } finally {
      if (!controller.signal.aborted) refresh.settled();
    }
  }
}
