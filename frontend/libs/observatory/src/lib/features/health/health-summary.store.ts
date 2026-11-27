import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import type { HealthLandingSummary, UsageReport } from '@aura/observatory-api-client';
import { OBSERVATORY_GATEWAY, ObservatorySessionRequiredError, blankInput, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { browserUtcOffsetMinutes } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';

export type HealthLoadState = 'loading' | 'ready' | 'error';
/** `session`: the owner session ended (show "Sign in as owner"); `unavailable`: anything else. */
export type HealthErrorKind = 'session' | 'unavailable';

/**
 * The Health landing summary (`getHealthSummary`) plus the 7-day usage report (`getUsageReport`,
 * for the words-by-day chart). Root-provided so the shell header can read
 * `summary()?.today.failures` for the Problems count. A failed reload keeps the last good
 * summary (state `error`), so pages can say "Can't check right now" with the last good time.
 * Reloads whenever the header Refresh bumps `ObsRefreshService.revision()`.
 */
@Injectable({ providedIn: 'root' })
export class HealthSummaryStore {
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;
  private readonly refreshService = inject(ObsRefreshService);

  private readonly summaryState = signal<HealthLandingSummary | null>(null);
  private readonly loadState = signal<HealthLoadState>('loading');
  private readonly errorState = signal<string | null>(null);
  private readonly errorKindState = signal<HealthErrorKind | null>(null);
  private readonly loadedAtState = signal<string | null>(null);
  private readonly refreshingState = signal(false);
  private readonly usageState = signal<UsageReport | null>(null);
  private readonly usageLoadState = signal<HealthLoadState>('loading');
  private readonly usageLoadedAtState = signal<string | null>(null);

  readonly summary = this.summaryState.asReadonly();
  readonly state = this.loadState.asReadonly();
  /** Bounded, content-free transport message ("Observatory request failed (503)"), for Technical details only. */
  readonly error = this.errorState.asReadonly();
  readonly errorKind = this.errorKindState.asReadonly();
  /** When the last good summary arrived (browser clock). */
  readonly loadedAt = this.loadedAtState.asReadonly();
  /** A reload is running (first load or Refresh). */
  readonly refreshing = this.refreshingState.asReadonly();
  readonly usage = this.usageState.asReadonly();
  readonly usageLoad = this.usageLoadState.asReadonly();
  readonly usageLoadedAt = this.usageLoadedAtState.asReadonly();
  readonly hasLoaded = computed(() => this.summaryState() !== null);

  private controller: AbortController | null = null;
  private started = false;
  private seenRevision: number;

  constructor() {
    this.seenRevision = untracked(() => this.refreshService.revision());
    effect(() => {
      const revision = this.refreshService.revision();
      untracked(() => {
        if (revision === this.seenRevision) return;
        this.seenRevision = revision;
        void this.refresh();
      });
    });
  }

  /** Load once (pages and the shell call this on first use); later calls do nothing. */
  ensureLoaded(): void {
    if (this.started) return;
    void this.refresh();
  }

  /** Load if never loaded, or reload when the last good summary is older than `maxAgeMs` (page visits). */
  refreshIfOlderThan(maxAgeMs: number, now: number = Date.now()): void {
    if (!this.started) { void this.refresh(); return; }
    if (this.refreshingState()) return;
    const loadedAt = this.loadedAtState();
    if (!loadedAt || now - Date.parse(loadedAt) > maxAgeMs) void this.refresh();
  }

  /** Reload the summary and the usage report in place. */
  async refresh(): Promise<void> {
    this.started = true;
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.refreshingState.set(true);
    if (this.summaryState() === null) this.loadState.set('loading');

    const summaryRequest = this.gateway.execute(
      'getHealthSummary',
      { ...blankInput('getHealthSummary'), query: { utc_offset_minutes: browserUtcOffsetMinutes() } },
      controller.signal,
    );
    const usageRequest = this.gateway.execute('getUsageReport', blankInput('getUsageReport'), controller.signal);
    const [summaryResult, usageResult] = await Promise.allSettled([summaryRequest, usageRequest]);
    if (this.controller !== controller) return;
    this.controller = null;
    this.refreshingState.set(false);
    const now = new Date().toISOString();

    if (usageResult.status === 'fulfilled') {
      this.usageState.set(usageResult.value);
      this.usageLoadState.set('ready');
      this.usageLoadedAtState.set(now);
    } else {
      this.usageLoadState.set('error');
    }

    if (summaryResult.status === 'fulfilled') {
      this.summaryState.set(summaryResult.value);
      this.loadState.set('ready');
      this.errorState.set(null);
      this.errorKindState.set(null);
      this.loadedAtState.set(now);
      this.refreshService.settled(summaryResult.value.observedAt ?? now);
    } else {
      const reason: unknown = summaryResult.reason;
      this.loadState.set('error');
      this.errorKindState.set(reason instanceof ObservatorySessionRequiredError ? 'session' : 'unavailable');
      this.errorState.set(reason instanceof Error ? reason.message : 'The Observatory did not answer.');
      // Clear the header's busy state without claiming fresh numbers.
      this.refreshService.settled(this.refreshService.lastUpdatedAt() ?? this.loadedAtState() ?? now);
    }
  }
}
