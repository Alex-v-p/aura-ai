import { Injectable, computed, signal } from '@angular/core';

/** Problems "When" filter: Today, 7 days, 30 days, Pick dates. */
export type ObsPeriodPreset = 'today' | '7d' | '30d' | 'custom';

export interface ObsPeriod {
  readonly preset: ObsPeriodPreset;
  /** UTC ISO-8601 with Z. */
  readonly from: string;
  /** UTC ISO-8601 with Z. */
  readonly to: string;
}

export const OBS_PERIOD_LABELS: Record<ObsPeriodPreset, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  custom: 'Picked dates',
};

/** Resolves a preset to a concrete window ending now; "today" starts at local midnight. */
export function resolvePeriod(preset: Exclude<ObsPeriodPreset, 'custom'>, now: Date = new Date()): ObsPeriod {
  const to = now.toISOString();
  if (preset === 'today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { preset, from: start.toISOString(), to };
  }
  const days = preset === '7d' ? 7 : 30;
  return { preset, from: new Date(now.getTime() - days * 86400000).toISOString(), to };
}

/** Parses the when / from / to query parameters; anything invalid falls back to today. */
export function periodFromQuery(query: { readonly when?: string | null; readonly from?: string | null; readonly to?: string | null }, now: Date = new Date()): ObsPeriod {
  if (query.when === 'custom' && query.from && query.to) {
    const from = Date.parse(query.from);
    const to = Date.parse(query.to);
    if (!Number.isNaN(from) && !Number.isNaN(to) && from < to) return { preset: 'custom', from: new Date(from).toISOString(), to: new Date(to).toISOString() };
  }
  if (query.when === '7d' || query.when === '30d') return resolvePeriod(query.when, now);
  return resolvePeriod('today', now);
}

/** Query parameters that encode a period in the URL (Today is the default and is omitted). */
export function periodToQuery(period: ObsPeriod): Record<string, string | null> {
  if (period.preset === 'today') return { when: null, from: null, to: null };
  if (period.preset === 'custom') return { when: 'custom', from: period.from, to: period.to };
  return { when: period.preset, from: null, to: null };
}

/**
 * The selected period on the Problems page. Provided by ObsProblemsPageComponent (A4) and read by
 * every Problems tab, including Alerts and Incidents (A5). The URL query is the source of truth;
 * the parent page calls set() when the query changes.
 */
@Injectable()
export class ObsPeriodService {
  private readonly state = signal<ObsPeriod>(resolvePeriod('today'));
  readonly period = this.state.asReadonly();
  readonly label = computed(() => OBS_PERIOD_LABELS[this.state().preset]);

  set(period: ObsPeriod): void {
    this.state.set(period);
  }
}
