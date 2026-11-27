import { describe, expect, it } from 'vitest';
import type { AlertInstance, AlertRule, AlertSuppression, Annotation, Dashboard, DashboardPreset, Incident, RunSummary } from '@aura/observatory-api-client';
import type { OperationsWorkspaceData } from '../operations/operations-workspace.store';
import {
  alertRuleRows, alertsHubCounts, alertsHubTabs, alertsPageState, dashboardRows, dayTime, liveAlertsSummary, noteExcerpt, noteRows,
  noteSubjectLabels, noteSubjectOptions, noteTypeSupported, parseSavedQueryKey, partName, presetCards, quietPeriodRows, quietPeriodsSummary,
  savedQueryKey, staleMessage, validateNewDashboard, validateNoteDraft, hasNoteErrors,
} from './alerts-view-models';

const NOW = Date.parse('2026-11-26T12:00:00Z');
const page = <T>(items: T[]) => ({ items, nextCursor: null, snapshotAt: '2026-11-26T11:59:00Z', partial: false });
const empty: OperationsWorkspaceData = { presets: null, dashboards: null, queries: null, rules: null, instances: null, suppressions: null, incidents: null, annotations: null };

const rule = (overrides: Partial<AlertRule> = {}): AlertRule => ({
  ruleId: 'rule-1', ruleVersion: '1', name: 'Slow answers in the last hour', severity: 'warning', state: 'enabled',
  condition: {} as AlertRule['condition'], cadence: 'five_minutes', createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-01T00:00:00Z', ...overrides,
});
const instance = (overrides: Partial<AlertInstance> = {}): AlertInstance => ({
  instanceId: 'inst-1', instanceVersion: '1', rule: { resourceType: 'alert_rule', resourceId: 'rule-2', resourceVersion: '1' }, groupingId: 'group-1',
  groupingFacets: [], severity: 'warning', state: 'firing', evidenceState: 'complete', observedValue: 4, unit: 'count', sampleSize: 4, evidence: [],
  firstObservedAt: '2026-11-26T08:00:00Z', lastObservedAt: '2026-11-26T11:00:00Z', occurrenceCount: 4, suppressed: true, acknowledged: false, ...overrides,
});
const suppression = (overrides: Partial<AlertSuppression> = {}): AlertSuppression => ({
  suppressionId: 'sup-1', suppressionVersion: '1', scope: 'group', target: { resourceType: 'alert_group', resourceId: 'group-1', resourceVersion: '1' },
  startsAt: '2026-11-26T08:20:00Z', endsAt: null, state: 'active', reason: 'known_issue', createdAt: '2026-11-26T08:20:00Z', clearedAt: null, ...overrides,
});

describe('hub tabs and page state', () => {
  it('counts dashboards, quiet periods in effect and notes, and stays null until loaded', () => {
    expect(alertsHubCounts(empty)).toEqual({ dashboards: null, quiet: null, notes: null });
    const data = { ...empty, dashboards: page([{} as Dashboard, {} as Dashboard]), suppressions: page([suppression(), suppression({ suppressionId: 's2', state: 'cleared' })]), annotations: page([]) };
    expect(alertsHubCounts(data)).toEqual({ dashboards: 2, quiet: 1, notes: 0 });
  });

  it('points the Dashboards tab at the hub only on the hub', () => {
    const counts = { dashboards: 4, quiet: 1, notes: null };
    expect(alertsHubTabs(counts, true)[0]).toMatchObject({ route: '/more/alerts', exact: true, count: 4 });
    expect(alertsHubTabs(counts, false)[0]).toMatchObject({ route: '/more/alerts/dashboards', exact: false });
    expect(alertsHubTabs(counts, false)[2].count).toBeUndefined();
  });

  it('keeps earlier data visible while loading and marks stopped live updates as stale', () => {
    expect(alertsPageState('loading', false)).toBe('loading');
    expect(alertsPageState('loading', true)).toBe('ready');
    expect(alertsPageState('disconnected', true)).toBe('stale');
    expect(alertsPageState('error', false)).toBe('error');
    expect(alertsPageState('unavailable', true)).toBe('stale');
    expect(alertsPageState('unauthorized', true)).toBe('signed-out');
    expect(alertsPageState('partial', true)).toBe('ready');
  });

  it('says what the stale data is', () => {
    expect(staleMessage('2026-11-26T11:48:00Z', NOW)).toMatch(/^Showing what we had at .+ \(12 minutes ago\)\.$/);
    expect(staleMessage(null, NOW)).toContain('before updates stopped');
  });
});

describe('wording', () => {
  it('reads part names and times plainly', () => {
    expect(partName('aura.research.web_page_reader')).toBe('Web page reader');
    expect(partName(null)).toBe('Unknown part');
    expect(dayTime('2026-11-26T08:20:00Z', NOW)).toMatch(/^today \d\d:\d\d$/);
    expect(dayTime('2026-11-20T09:00:00Z', NOW)).toMatch(/^20 Nov, \d\d:\d\d$/);
  });

  it('summarises live alerts without inventing zeros', () => {
    expect(liveAlertsSummary(null, null)).toBe('See firing alerts and incidents in Problems.');
    expect(liveAlertsSummary(2, 0)).toBe('2 alerts are firing. Acknowledge or pause them in Problems.');
    expect(liveAlertsSummary(1, 1)).toBe('1 alert is firing and 1 incident is open. Acknowledge or pause them in Problems.');
    expect(liveAlertsSummary(0, null)).toContain('No alerts are firing');
  });

  it('lists alert rules with enabled ones first', () => {
    const rows = alertRuleRows([rule({ ruleId: 'b', name: 'B', state: 'disabled' }), rule({ ruleId: 'a', name: 'A', severity: 'critical' })]);
    expect(rows.map((row) => [row.name, row.stateLabel, row.severity])).toEqual([['A', 'On', 'Critical'], ['B', 'Off', 'Warning']]);
  });
});

describe('quiet periods', () => {
  it('names what is paused through the rule, puts active rows first and only lets those be cleared', () => {
    const rules = [rule({ ruleId: 'rule-2', name: 'Calendar sync retried 4 times' })];
    const rows = quietPeriodRows([
      suppression({ suppressionId: 'old', state: 'expired', scope: 'instance', target: { resourceType: 'alert_instance', resourceId: 'gone', resourceVersion: '1' }, startsAt: '2026-11-14T07:00:00Z', endsAt: '2026-11-15T07:00:00Z' }),
      suppression(),
      suppression({ suppressionId: 'cleared', scope: 'rule', target: { resourceType: 'alert_rule', resourceId: 'rule-2', resourceVersion: '1' }, state: 'cleared', clearedAt: '2026-11-21T09:00:00Z', reason: 'testing' }),
    ], rules, [instance()], NOW);
    expect(rows.map((row) => row.id)).toEqual(['sup-1', 'cleared', 'old']);
    expect(rows[0]).toMatchObject({ what: 'Calendar sync retried 4 times', covers: 'This group of alerts', why: 'Known issue', statusLabel: 'Paused', canClear: true });
    expect(rows[0].when).toMatch(/^Paused today \d\d:\d\d · until you clear it$/);
    expect(rows[1]).toMatchObject({ statusLabel: 'Cleared', canClear: false, covers: 'This alert rule', why: 'Testing a change' });
    expect(rows[1].when).toContain('cleared 21 Nov');
    expect(rows[2]).toMatchObject({ what: 'One alert', statusLabel: 'Ended', covers: 'Just this alert' });
    expect(quietPeriodsSummary(rows)).toBe('1 paused now · 2 earlier');
  });
});

describe('notes', () => {
  const annotation = (overrides: Partial<Annotation> = {}): Annotation => ({
    annotationId: 'note-1', annotationVersion: '1', target: { targetType: 'incident', targetId: 'inc-1', targetVersion: '3' },
    text: 'Calendar sync failures line up with the provider outage.', createdAt: '2026-11-26T08:25:00Z', updatedAt: '2026-11-26T08:25:00Z', ...overrides,
  });

  it('builds readable subjects from loaded lists and keeps versions only when known', () => {
    const runs = [{ runId: 'run-1', status: 'failed', startedAt: '2026-11-26T10:42:00Z', componentIds: ['aura.chat.replies'] } as unknown as RunSummary];
    const incidents = [{ incidentId: 'inc-1', incidentVersion: '3', title: 'Calendar sync failing', createdAt: '2026-11-26T08:00:00Z' } as Incident];
    const options = noteSubjectOptions(runs, [], incidents, NOW);
    expect(options.run[0].label).toMatch(/^Today \d\d:\d\d · Replies · failed$/);
    expect(options.run[0].version).toBeNull();
    expect(options.incident[0]).toEqual({ id: 'inc-1', version: '3', label: 'Calendar sync failing' });
    const rows = noteRows([annotation(), annotation({ annotationId: 'note-0', createdAt: '2026-11-20T08:00:00Z', target: { targetType: 'run', targetId: 'x', targetVersion: '1' } })], noteSubjectLabels(options), NOW);
    expect(rows[0].meta).toMatch(/^Incident · Calendar sync failing · today \d\d:\d\d$/);
    expect(rows[1].meta).toContain('Run · run you picked');
    expect(rows[0].rawTarget).toBe('incident inc-1 version 3');
  });

  it('validates the draft next to each field', () => {
    expect(validateNoteDraft('', '', '  ')).toEqual({ subject: 'Choose what the note is about.', version: 'Fill in the version under Advanced.', text: 'Write the note first.' });
    expect(validateNoteDraft('a', '1', 'x'.repeat(2001)).text).toContain('2,000');
    expect(hasNoteErrors(validateNoteDraft('a', '1', 'ok'))).toBe(false);
  });

  it('only incidents can be saved today, and long notes are cut for the delete dialog', () => {
    expect(noteTypeSupported('incident')).toBe(true);
    expect(noteTypeSupported('run')).toBe(false);
    expect(noteExcerpt('a'.repeat(100))).toHaveLength(80);
    expect(noteExcerpt('first line\nsecond')).toBe('first line');
  });
});

describe('dashboards list', () => {
  const dashboard = (id: string, createdAt: string, name = id): Dashboard => ({
    dashboardId: id, dashboardVersion: createdAt, name, description: '', createdAt,
    panels: [{ panelId: 'p', title: 'Errors today', query: { queryId: 'q', queryVersion: '1' }, visualization: 'table', size: 'full_width', position: 0 }],
  });

  it('shows one row per dashboard, newest first, with plain meta', () => {
    const rows = dashboardRows([dashboard('a', '2026-11-12T10:00:00Z'), dashboard('b', '2026-11-26T09:00:00Z'), dashboard('a', '2026-11-13T10:00:00Z', 'A renamed')], NOW);
    expect(rows.map((row) => row.name)).toEqual(['b', 'A renamed']);
    expect(rows[0]).toMatchObject({ meta: '1 panel · Made today', firstPanel: 'Errors today', route: '/more/alerts/dashboards/b' });
    expect(rows[1].meta).toBe('1 panel · Made 13 Nov');
  });

  it('describes ready-made dashboards', () => {
    const preset = { presetId: 'aura_health', presetVersion: '2', kind: 'system', name: 'Aura health', panels: [{}, {}], immutable: true } as unknown as DashboardPreset;
    expect(presetCards([preset])[0]).toMatchObject({ panels: '2 panels', route: '/more/alerts/dashboards/aura_health', description: 'How each part of Aura is doing, hour by hour.' });
  });

  it('validates a new dashboard and round-trips the saved view key', () => {
    expect(validateNewDashboard(' ', '')).toEqual({ name: 'Give the dashboard a name.', query: 'Choose a saved view for the first panel.' });
    expect(validateNewDashboard('Evening check', 'q|1')).toEqual({ name: null, query: null });
    expect(parseSavedQueryKey(savedQueryKey('q-1', '1.0.0'))).toEqual({ queryId: 'q-1', queryVersion: '1.0.0' });
    expect(parseSavedQueryKey('broken')).toBeNull();
  });
});
