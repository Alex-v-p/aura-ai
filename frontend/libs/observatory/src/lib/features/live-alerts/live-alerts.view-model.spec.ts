import { describe, expect, it } from 'vitest';
import {
  ACK_REASONS,
  alertRows,
  alertSummary,
  firingAlertOptions,
  formatObservedValue,
  incidentCards,
  incidentMoves,
  incidentSummary,
  liveAlertsView,
  liveBanner,
  moveToast,
  nextIncidentStates,
  overlapsWindow,
  validateNewIncident,
} from './live-alerts.view-model';
import { NOW, incident, instance, rule } from './live-alerts.fixtures';

const today = { from: '2026-11-26T00:00:00.000Z', to: '2026-11-26T10:00:00.000Z' };

describe('alert rows', () => {
  it('uses the rule name, plain severity and state words, and an 8-character group', () => {
    const [row] = alertRows([instance()], [rule()], today, new Map(), NOW);
    expect(row.name).toBe('Slow answers in the last hour');
    expect(row.severity).toBe('Warning');
    expect(row.severityTone).toBe('warning');
    expect(row.state).toBe('Firing');
    expect(row.stateTone).toBe('danger');
    expect(row.groupShort).toBe('a1b2c3d4…');
    expect(row.groupFull).toBe('a1b2c3d4e5f60718');
    expect(row.seen).toBe('4.80 s');
    expect(row.howOften).toMatch(/^4 times since /);
  });

  it('falls back to a plain rule label when the rule is not loaded', () => {
    expect(alertRows([instance()], [], null)[0].name).toBe('Alert rule rule-slo');
  });

  it('shows paused and acknowledged alerts honestly, with the reason only when known', () => {
    const paused = instance({ instanceId: 'p', suppressed: true });
    const acked = instance({ instanceId: 'a', acknowledged: true, state: 'recovered' });
    const rows = alertRows([paused, acked], [rule()], null, new Map([['a', 'false_positive']]));
    expect(rows.find((row) => row.id === 'p')?.state).toBe('Firing · paused');
    expect(rows.find((row) => row.id === 'p')?.stateTone).toBe('neutral');
    expect(rows.find((row) => row.id === 'a')?.ackNote).toBe('Acknowledged: False alarm');
    expect(alertRows([acked], [rule()], null)[0].ackNote).toBe('Acknowledged');
  });

  it('keeps firing alerts first and always visible, and filters the rest by period', () => {
    const old = instance({ instanceId: 'old', state: 'recovered', firstObservedAt: '2026-11-20T08:00:00.000Z', lastObservedAt: '2026-11-20T09:00:00.000Z' });
    const recent = instance({ instanceId: 'recent', state: 'recovered', lastObservedAt: '2026-11-26T09:59:00.000Z' });
    const firingOld = instance({ instanceId: 'firing', firstObservedAt: '2026-11-20T08:00:00.000Z', lastObservedAt: '2026-11-20T09:00:00.000Z' });
    expect(alertRows([old, recent, firingOld], [], today).map((row) => row.id)).toEqual(['firing', 'recent']);
    expect(alertRows([old, recent, firingOld], [], null).map((row) => row.id)).toEqual(['firing', 'recent', 'old']);
  });

  it('summarises firing and paused counts', () => {
    const rows = alertRows([instance(), instance({ instanceId: 'b', suppressed: true }), instance({ instanceId: 'c', state: 'recovered' })], [], null);
    expect(alertSummary(rows)).toBe('2 firing · 1 of them paused');
    expect(alertSummary(alertRows([instance({ state: 'recovered' })], [], null))).toBe('Nothing is firing right now.');
    expect(alertSummary([])).toBe('');
  });

  it('formats observed values by unit and says when nothing was measured', () => {
    expect(formatObservedValue(0.09, 'ratio')).toBe('9%');
    expect(formatObservedValue(12, 'count')).toBe('12');
    expect(formatObservedValue(null, 'count')).toBe('No value measured');
    const [row] = alertRows([instance({ evidenceState: 'partial', observedValue: 3, unit: 'count' })], [], null);
    expect(row.seen).toBe('3 (partly measured)');
  });

  it('offers the four acknowledgement reasons in plain words', () => {
    expect(ACK_REASONS.map((reason) => [reason.value, reason.label])).toEqual([
      ['investigating', "I'm looking into it"],
      ['known_issue', 'Known issue'],
      ['accepted_risk', 'Fine for now'],
      ['false_positive', 'False alarm'],
    ]);
  });

  it('treats invalid timestamps as inside the period', () => {
    expect(overlapsWindow('nope', 'nope', today)).toBe(true);
  });
});

describe('incident lifecycle', () => {
  it('keeps the old workspace transitions and makes Closed final', () => {
    expect(nextIncidentStates('open')).toEqual(['investigating', 'mitigated', 'resolved']);
    expect(nextIncidentStates('investigating')).toEqual(['mitigated', 'resolved', 'open']);
    expect(nextIncidentStates('mitigated')).toEqual(['investigating', 'resolved', 'open']);
    expect(nextIncidentStates('resolved')).toEqual(['closed', 'investigating']);
    expect(nextIncidentStates('closed')).toEqual([]);
  });

  it('labels moves in plain words, including moves back', () => {
    expect(incidentMoves('investigating').map((move) => move.label)).toEqual(['Worked around', 'Fixed', 'Back to Open']);
    expect(incidentMoves('resolved')).toEqual([
      { state: 'closed', label: 'Closed', back: false },
      { state: 'investigating', label: 'Reopen (Looking into it)', back: true },
    ]);
    expect(moveToast('mitigated', false)).toBe('Status changed to Worked around');
    expect(moveToast('open', true)).toBe('Moved back to Open');
  });

  it('builds cards with linked alert names, impact words and the progress step', () => {
    const [card] = incidentCards([incident()], [instance()], [rule()], today, NOW);
    expect(card.state).toBe('Looking into it');
    expect(card.stepIndex).toBe(1);
    expect(card.impact).toBe('Degraded: some things fail');
    expect(card.linkedAlerts).toEqual([{ id: 'alert-1', name: 'Slow answers in the last hour' }]);
    expect(card.opened).toContain('1 alert linked');
    expect(card.terminal).toBe(false);
    expect(incidentCards([incident()], [], [], null)[0].linkedAlerts[0].name).toBe('An earlier alert');
  });

  it('always shows unclosed incidents, filters closed ones by period, closed last', () => {
    const closedOld = incident({ incidentId: 'c-old', state: 'closed', createdAt: '2026-11-20T08:00:00.000Z', updatedAt: '2026-11-21T08:00:00.000Z' });
    const closedToday = incident({ incidentId: 'c-new', state: 'closed', createdAt: '2026-11-26T09:00:00.000Z', updatedAt: '2026-11-26T09:30:00.000Z' });
    const openOld = incident({ incidentId: 'o-old', state: 'open', createdAt: '2026-11-19T08:00:00.000Z', updatedAt: '2026-11-19T08:00:00.000Z' });
    const cards = incidentCards([closedOld, closedToday, openOld], [], [], today);
    expect(cards.map((card) => card.id)).toEqual(['o-old', 'c-new']);
    expect(cards[1].terminal).toBe(true);
    expect(incidentSummary(cards)).toBe('1 open · 1 closed');
  });
});

describe('new incident form', () => {
  const firing = firingAlertOptions([instance(), instance({ instanceId: 'r', state: 'recovered' })], [rule()]);

  it('lists only firing alerts', () => {
    expect(firing).toEqual([{ id: 'alert-1', name: 'Slow answers in the last hour', severity: 'Warning' }]);
  });

  it('needs a title and at least one firing alert', () => {
    const draft = { title: '  ', severity: 'warning' as const, impact: 'degraded' as const, alertIds: new Set<string>() };
    expect(validateNewIncident(draft, firing)).toEqual({ title: 'Give the incident a short title.', alerts: 'Pick at least one.' });
    expect(validateNewIncident({ ...draft, title: 'Slow answers', alertIds: new Set(['alert-1']) }, firing)).toEqual({ title: null, alerts: null });
    expect(validateNewIncident({ ...draft, title: 'x', alertIds: new Set(['gone']) }, firing).alerts).toBe('Pick at least one.');
  });
});

describe('loading and live updates', () => {
  it('shows skeletons only without data and keeps the last data on a failed refresh', () => {
    expect(liveAlertsView('loading', false)).toBe('loading');
    expect(liveAlertsView('loading', true)).toBe('ready');
    expect(liveAlertsView('error', false)).toBe('error');
    expect(liveAlertsView('stale', true)).toBe('ready');
    expect(liveAlertsView('partial', false)).toBe('error');
    expect(liveAlertsView('unauthorized', true)).toBe('unauthorized');
  });

  it('explains disconnected, stale and partial snapshots', () => {
    expect(liveBanner('disconnected', true, true, null)?.action).toBe('Retry live updates');
    expect(liveBanner('stale', true, true, null)?.title).toBe("Couldn't refresh");
    expect(liveBanner('rejected', true, false, null)?.title).toBe("Couldn't load this list");
    expect(liveBanner('partial', true, true, null)?.title).toBe('Some details are missing');
    expect(liveBanner('ready', true, true, null)).toBeNull();
    expect(liveBanner('disconnected', false, false, null)).toBeNull();
  });
});
