import type { SavedQuery } from '@aura/observatory-api-client';
import { describe, expect, it } from 'vitest';
import { saveDefaultsFor, savedViewDefinition, savedViewRows, suggestedName, validateSavedViewName, windowLabel } from './saved-views-model';

const query = (overrides: Partial<SavedQuery> = {}): SavedQuery => ({
  queryId: 'query-1', queryVersion: '1', name: 'Task speed, last 7 days', createdAt: '2026-11-20T10:00:00Z',
  definition: savedViewDefinition('operation_duration_ms', 'seven_days'),
  ...overrides,
});

describe('saved views', () => {
  it('stores the same closed analytics definition as the old saved-query form', () => {
    expect(savedViewDefinition('errors', 'twenty_four_hours')).toEqual({ kind: 'analytics', metric: 'errors', unit: 'count', aggregation: 'sum', window: 'twenty_four_hours', bucket: 'auto', groupBy: 'component', focus: 'all', facets: [], seriesLimit: 12, pointLimit: 200 });
    expect(savedViewDefinition('queue_wait_ms', 'one_hour')).toMatchObject({ unit: 'milliseconds', aggregation: 'p95' });
  });

  it('pre-fills the dialog from the chart on screen', () => {
    expect(saveDefaultsFor('errors', 'last_24_hours')).toEqual({ metric: 'errors', window: 'twenty_four_hours' });
    expect(saveDefaultsFor('tool_execution_duration_ms', 'last_30_days')).toEqual({ metric: 'operation_duration_ms', window: 'seven_days' });
    expect(suggestedName('operation_duration_ms', 'seven_days')).toBe('How long each task took, last 7 days');
  });

  it('asks for a name of 120 characters or fewer', () => {
    expect(validateSavedViewName('  ')).toBe('Give the view a name.');
    expect(validateSavedViewName('x'.repeat(121))).toBe('Use 120 characters or fewer.');
    expect(validateSavedViewName('Errors today')).toBeNull();
  });

  it('lists newest first with plain measures and periods', () => {
    const rows = savedViewRows([
      query(),
      query({ queryId: 'query-2', name: 'Errors today', createdAt: '2026-11-24T10:00:00Z', definition: savedViewDefinition('errors', 'twenty_four_hours') }),
      query({ queryId: 'query-3', name: 'Two runs', createdAt: '2026-11-01T10:00:00Z', definition: { kind: 'run_comparison', baselineRunId: 'a', candidateRunId: 'b' } }),
    ], Date.parse('2026-11-26T10:00:00Z'));
    expect(rows.map((row) => row.name)).toEqual(['Errors today', 'Task speed, last 7 days', 'Two runs']);
    expect(rows[0]).toMatchObject({ measures: 'Errors', period: 'Last 24 hours' });
    expect(rows[2]).toMatchObject({ measures: 'Two runs compared', period: '—' });
    expect(rows[1].technical).toContain('kind analytics · version 1 · id query-1');
    expect(windowLabel('thirty_one_days')).toBe('Last 31 days');
  });
});
