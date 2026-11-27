/**
 * Where the old Observatory pages went (OBS-H-12 / OBS-M-21, boards ObsStructure and
 * W2ObsMNotFound). The router redirects old links by itself; this list feeds the "It moved"
 * table on the not-found page.
 */
export interface ObsMovedPage {
  readonly old: string;
  readonly destinations: ReadonlyArray<{ readonly label: string; readonly route: string }>;
}

export const OBS_MOVED_PAGES: readonly ObsMovedPage[] = [
  { old: 'Overview', destinations: [{ label: 'Health', route: '/health' }] },
  { old: 'Runs, Trace', destinations: [{ label: 'Problems', route: '/problems' }, { label: 'Problems › All runs', route: '/problems/all' }] },
  { old: 'Evaluations', destinations: [{ label: 'Quality', route: '/quality' }] },
  { old: 'Experiments', destinations: [{ label: 'More › Experiments and baselines', route: '/more/experiments' }] },
  { old: 'Components', destinations: [{ label: 'More › Parts of Aura', route: '/more/parts' }] },
  { old: 'Workflows', destinations: [{ label: 'More › Automations', route: '/more/automations' }] },
  { old: 'Analytics, Compare', destinations: [{ label: 'More › Activity charts', route: '/more/charts' }, { label: 'More › Compare two runs', route: '/more/compare' }] },
  {
    old: 'Operations',
    destinations: [
      { label: 'Problems › Alerts', route: '/problems/alerts' },
      { label: 'Problems › Incidents', route: '/problems/incidents' },
      { label: 'More › Alerts and dashboards', route: '/more/alerts' },
    ],
  },
  { old: 'Retention', destinations: [{ label: 'More › Storage and cleanup', route: '/more/storage' }] },
];

/** Run ids in old links are opaque; accept only a bounded, path-safe value. */
export function safeRunId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : null;
}

/** Old `/trace?run=<id>` and `/trace/<id>` links open the run's Steps tab; bare `/trace` opens Problems. */
export function oldTraceTarget(runId: unknown): string {
  const id = safeRunId(runId);
  return id ? `/problems/${id}/steps` : '/problems';
}
