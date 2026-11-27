import { describe, expect, it } from 'vitest';
import { DEFAULT_ANALYTICS_FILTERS } from '../observatory-models';
import { alignAnalyticsFilters, analyticsQueryFor } from './analytics-query';
import { comparisonFailureState, isComparisonLiveInvalidation } from './comparison.store';
import { failedComponentParts } from './component-catalogue.store';
import { LiveEventIdWindow, parseLiveInvalidation } from './live-events';
import { isRetentionRunning, retentionBodyFor } from './retention.store';
import { isRunDetailProjection, isRunInspectionProjection, isTraceProjection } from './run-projections';
import { initialSnapshot, rejectedResourceNames, resourceErrorMessage, signedOutResourceStates, signedOutSnapshot, snapshotStateFor } from './snapshot-state';
import { ObservatorySessionState } from './store-context';

const NOW = Date.parse('2026-11-26T12:00:00.000Z');
const fulfilled = (value: unknown): PromiseSettledResult<unknown> => ({ status: 'fulfilled', value });
const rejected = (reason: unknown): PromiseSettledResult<unknown> => ({ status: 'rejected', reason });

describe('live frames', () => {
  it('reads the metadata-only target and ignores malformed payloads', () => {
    expect(parseLiveInvalidation('{"resourceType":"run","resourceId":"run-1"}')).toEqual({ resourceType: 'run', resourceId: 'run-1' });
    expect(parseLiveInvalidation('{"resourceType":3}')).toEqual({ resourceType: null, resourceId: null });
    expect(parseLiveInvalidation('not json')).toEqual({ resourceType: null, resourceId: null });
    expect(parseLiveInvalidation('')).toEqual({ resourceType: null, resourceId: null });
  });

  it('drops replayed event ids, always accepts frames without one, and stays bounded', () => {
    const window = new LiveEventIdWindow(2);
    expect(window.accept('a')).toBe(true);
    expect(window.accept('a')).toBe(false);
    expect(window.accept('')).toBe(true);
    expect(window.accept(null)).toBe(true);
    window.accept('b');
    window.accept('c');
    expect(window.size).toBe(2);
    expect(window.accept('a')).toBe(true);
    window.clear();
    expect(window.size).toBe(0);
  });
});

describe('run projection guards', () => {
  it('accepts only the shapes templates read', () => {
    expect(isRunDetailProjection({ runId: 'r', status: 'running', startedAt: 'x', observations: [] })).toBe(true);
    expect(isRunDetailProjection({ runId: 'r', status: 'running', startedAt: 'x' })).toBe(false);
    expect(isRunInspectionProjection({ steps: [], partialReasons: [], completeness: { reasons: [] } })).toBe(true);
    expect(isRunInspectionProjection({ steps: [], partialReasons: [], completeness: {} })).toBe(false);
    expect(isTraceProjection({ traceId: 't', spans: [] })).toBe(true);
    expect(isTraceProjection(null)).toBe(false);
  });
});

describe('snapshot state', () => {
  it('derives the overall view state', () => {
    const fresh = { observedAt: new Date(NOW - 1_000).toISOString() } as never;
    const old = { observedAt: new Date(NOW - 10 * 60_000).toISOString() } as never;
    expect(snapshotStateFor(null, 3, false, NOW)).toBe('loading');
    expect(snapshotStateFor(fresh, 3, true, NOW)).toBe('disconnected');
    expect(snapshotStateFor(old, 3, false, NOW)).toBe('stale');
    expect(snapshotStateFor(fresh, 0, false, NOW)).toBe('empty');
    expect(snapshotStateFor(fresh, 2, false, NOW)).toBe('ready');
  });

  it('names failed resources in request order and summarises them', () => {
    expect(rejectedResourceNames([fulfilled(1), rejected('x'), rejected('y')], ['overview', 'runs', 'components'])).toEqual(['runs', 'components']);
    expect(resourceErrorMessage(['runs', 'components'])).toBe('Some Observatory data is unavailable: runs, components.');
    expect(resourceErrorMessage([])).toBeNull();
  });

  it('builds fresh reset objects every time', () => {
    expect(initialSnapshot()).not.toBe(initialSnapshot());
    expect(signedOutResourceStates()).toEqual({ overview: 'error', runs: 'error', components: 'error', deployments: 'error' });
    expect(signedOutSnapshot('Signed out')).toMatchObject({ overview: null, state: 'error', error: 'Signed out', partial: false });
  });
});

describe('analytics query', () => {
  const item = (metric: string, unit: string, focusAreas: string[]) => ({ metric, unit, focusAreas }) as never;

  it('corrects the unit from the catalogue and keeps identity when nothing changes', () => {
    const aligned = alignAnalyticsFilters([item('operation_duration_ms', 'count', ['all'])], DEFAULT_ANALYTICS_FILTERS);
    expect(aligned).toEqual({ ...DEFAULT_ANALYTICS_FILTERS, unit: 'count' });
    expect(alignAnalyticsFilters([item('operation_duration_ms', 'milliseconds', ['all'])], DEFAULT_ANALYTICS_FILTERS)).toBe(DEFAULT_ANALYTICS_FILTERS);
    expect(alignAnalyticsFilters([], DEFAULT_ANALYTICS_FILTERS)).toBe(DEFAULT_ANALYTICS_FILTERS);
    const queueFocus = { ...DEFAULT_ANALYTICS_FILTERS, focus: 'queue' as const };
    expect(alignAnalyticsFilters([item('operation_duration_ms', 'count', ['model'])], queueFocus)).toBe(queueFocus);
  });

  it('omits empty optional filters from the query', () => {
    expect(analyticsQueryFor(DEFAULT_ANALYTICS_FILTERS)).toEqual({ metric: 'operation_duration_ms', unit: 'milliseconds', aggregation: 'p95', focus: 'all', bucket: 'auto', group_by: 'component' });
    expect(analyticsQueryFor({ ...DEFAULT_ANALYTICS_FILTERS, from: 'a', component: 'c' })).toMatchObject({ from: 'a', component: 'c' });
    expect(analyticsQueryFor({ ...DEFAULT_ANALYTICS_FILTERS, from: '' })).not.toHaveProperty('from');
  });
});

describe('comparison helpers', () => {
  it('maps failures to a view state', () => {
    expect(comparisonFailureState('Request failed (503)', true)).toBe('service_down');
    expect(comparisonFailureState('Request failed (422)', false)).toBe('rejected');
    expect(comparisonFailureState('Network down', true)).toBe('stale');
    expect(comparisonFailureState('Network down', false)).toBe('error');
  });

  it('follows only run-correlated changes and retention', () => {
    expect(isComparisonLiveInvalidation('observation.changed', 'run')).toBe(true);
    expect(isComparisonLiveInvalidation('observation.changed', 'span')).toBe(false);
    expect(isComparisonLiveInvalidation('retention.changed', null)).toBe(true);
    expect(isComparisonLiveInvalidation('health.changed', 'run')).toBe(false);
  });
});

describe('component detail parts', () => {
  it('names rejected or unparsable parts', () => {
    expect(failedComponentParts([fulfilled({}), fulfilled({})], true, true)).toEqual([]);
    expect(failedComponentParts([rejected('x'), fulfilled({})], false, true)).toEqual(['definition']);
    expect(failedComponentParts([fulfilled({}), fulfilled({})], true, false)).toEqual(['dependencies']);
    expect(failedComponentParts([rejected('x'), rejected('y')], false, false)).toEqual(['definition', 'dependencies']);
  });
});

describe('retention helpers', () => {
  it('polls only unfinished actions and builds the confirmed body', () => {
    expect(isRetentionRunning({ status: 'queued' } as never)).toBe(true);
    expect(isRetentionRunning({ status: 'running' } as never)).toBe(true);
    expect(isRetentionRunning({ status: 'completed' } as never)).toBe(false);
    expect(retentionBodyFor({ action: 'purge_all', confirmation: 'purge-all' } as never)).toEqual({ action: 'purge_all' });
    expect(retentionBodyFor({ action: 'delete_before', cutoff: '2026-01-01T00:00:00Z', confirmation: 'delete-before' } as never)).toEqual({ action: 'delete_before', cutoff: '2026-01-01T00:00:00Z' });
  });
});

describe('session state', () => {
  it('chooses the signed-out state from the explicit reason, a pending recovery marker or history', () => {
    const session = new ObservatorySessionState();
    expect(session.isActive()).toBe(false);
    session.markSignedOut();
    expect(session.authState()).toBe('initial');
    session.rememberRecoveryState('callback_failed');
    session.markSignedOut();
    expect(session.authState()).toBe('callback_failed');
    session.markAuthenticated();
    expect(session.isActive()).toBe(true);
    expect(session.hadAuthenticatedSession).toBe(true);
    session.markSignedOut();
    expect(session.authState()).toBe('expired');
    expect(session.sessionRequired()).toBe(true);
    session.markSignedOut('explicit_logout');
    expect(session.authState()).toBe('explicit_logout');
  });

  it('advances the generation and its public revision together', () => {
    const session = new ObservatorySessionState();
    session.advanceGeneration();
    session.advanceGeneration();
    expect(session.generation).toBe(2);
    expect(session.authGenerationRevision()).toBe(2);
  });
});
