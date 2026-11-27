import { Injectable, signal } from '@angular/core';

/**
 * Header "Refresh" (OBS-H-01). The shell calls request(); every page that shows loaded data
 * reacts to revision() in an effect and reloads in place, then calls settled() so the header
 * can show "Updated just now". lastUpdatedAt() feeds "Updated x ago".
 */
@Injectable({ providedIn: 'root' })
export class ObsRefreshService {
  private readonly revisionState = signal(0);
  private readonly busyState = signal(false);
  private readonly updatedState = signal<string | null>(null);
  readonly revision = this.revisionState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly lastUpdatedAt = this.updatedState.asReadonly();

  request(): void {
    this.busyState.set(true);
    this.revisionState.update((value) => value + 1);
  }

  /** A page finished loading (first load or after request()). */
  settled(at: string = new Date().toISOString()): void {
    this.busyState.set(false);
    this.updatedState.set(at);
  }
}
