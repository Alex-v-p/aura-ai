import type { AlertInstance, AlertRule, Incident } from '@aura/observatory-api-client';

/** Fictional test data for the live-alerts specs. */
export const NOW = Date.parse('2026-11-26T10:00:00.000Z');

export function rule(overrides: Partial<AlertRule> = {}): AlertRule {
  return {
    ruleId: 'rule-slow-answers',
    ruleVersion: '1',
    name: 'Slow answers in the last hour',
    severity: 'warning',
    condition: {} as AlertRule['condition'],
    cadence: 'five_minutes',
    state: 'enabled',
    createdAt: '2026-11-01T08:00:00.000Z',
    updatedAt: '2026-11-01T08:00:00.000Z',
    ...overrides,
  };
}

export function instance(overrides: Partial<AlertInstance> = {}): AlertInstance {
  return {
    instanceId: 'alert-1',
    instanceVersion: '3',
    rule: { resourceType: 'alert_rule', resourceId: 'rule-slow-answers', resourceVersion: '1' },
    groupingId: 'a1b2c3d4e5f60718',
    groupingFacets: [],
    severity: 'warning',
    state: 'firing',
    evidenceState: 'complete',
    observedValue: 4800,
    unit: 'milliseconds',
    sampleSize: 12,
    evidence: [],
    firstObservedAt: '2026-11-26T09:10:00.000Z',
    lastObservedAt: '2026-11-26T09:55:00.000Z',
    occurrenceCount: 4,
    suppressed: false,
    acknowledged: false,
    ...overrides,
  };
}

export function incident(overrides: Partial<Incident> = {}): Incident {
  return {
    incidentId: 'incident-1',
    incidentVersion: '2',
    title: 'Research tool failing since this morning',
    state: 'investigating',
    severity: 'error',
    impact: 'degraded',
    relatedAlerts: [{ resourceType: 'alert_instance', resourceId: 'alert-1', resourceVersion: '3' }],
    evidence: [],
    resolutionNote: null,
    createdAt: '2026-11-26T08:10:00.000Z',
    updatedAt: '2026-11-26T08:30:00.000Z',
    ...overrides,
  };
}
