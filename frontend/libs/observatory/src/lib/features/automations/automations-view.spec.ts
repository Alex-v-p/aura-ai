import { describe, expect, it } from 'vitest';
import { snapshotFixture } from './automations-fixtures';
import {
  activePreset,
  customFilters,
  errorWord,
  failureRows,
  incompleteLines,
  latencyCards,
  lifecycleGroups,
  lifecycleRows,
  metricWord,
  pointEvery,
  presetFilters,
  seriesView,
  summaryTiles,
  utcToLocalInput,
} from './automations-view';

const NOW = Date.parse('2026-11-26T10:00:00.000Z');

describe('automations period', () => {
  it('builds preset windows in UTC minutes and recognises them', () => {
    const week = presetFilters('week', 'auto', NOW);
    expect(week).toEqual({ from: '2026-11-19T10:00', to: '2026-11-26T10:00', bucket: 'auto' });
    expect(activePreset(week, NOW)).toBe('week');
    expect(activePreset(presetFilters('hour', 'one_hour', NOW), NOW)).toBe('hour');
    expect(activePreset({ from: '2026-11-01T00:00', to: '2026-11-03T00:00', bucket: 'auto' }, NOW)).toBe('custom');
  });

  it('converts own-time dates to UTC and validates the 31-day limit', () => {
    const local = utcToLocalInput('2026-11-20T08:00');
    const back = customFilters(local, utcToLocalInput('2026-11-21T08:00'), 'one_day');
    expect(back).toEqual({ from: '2026-11-20T08:00', to: '2026-11-21T08:00', bucket: 'one_day' });
    expect(customFilters(utcToLocalInput('2026-11-21T08:00'), utcToLocalInput('2026-11-20T08:00'), 'auto')).toBeNull();
    expect(customFilters(utcToLocalInput('2026-10-01T08:00'), utcToLocalInput('2026-11-20T08:00'), 'auto')).toBeNull();
    expect(customFilters('', '2026-11-20T08:00', 'auto')).toBeNull();
  });

  it('says how often a point is drawn', () => {
    expect(pointEvery(21_600)).toBe('a point every 6 hours');
    expect(pointEvery(86_400)).toBe('a point every day');
    expect(pointEvery(3_600)).toBe('a point every hour');
    expect(pointEvery(900)).toBe('a point every 15 minutes');
  });
});

describe('automations wording', () => {
  const snapshot = snapshotFixture();

  it('names measurements, errors and steps plainly', () => {
    expect(metricWord('workflow_wait_lag_ms')).toBe('Late to resume');
    expect(metricWord('workflow_agent_run_step_duration_ms')).toBe('Assistant steps');
    expect(errorWord('conflict')).toBe('Changed at the same time');
    expect(errorWord(null)).toBe('–');
    expect(failureRows(snapshot.failureBreakdowns)[0]).toMatchObject({ part: 'Assistant step', step: 'Run', error: 'Took too long', count: '7' });
  });

  it('summarises the period without treating missing as zero', () => {
    const tiles = summaryTiles(snapshot);
    expect(tiles.map((t) => [t.label, t.value])).toEqual([
      ['Steps recorded', '2,475'],
      ['Failed', '17'],
      ['Late to resume', '2.40 s'],
      ['Runs you can open', '1'],
    ]);
    expect(tiles[1].note).toContain('9 moving to the next step');
    const missing = summaryTiles({ ...snapshot, unavailableSignals: ['lifecycle_counts'] });
    expect(missing[0].value).toBe('Not reported');
  });

  it('builds lifecycle rows, phone cards and latency cards', () => {
    expect(lifecycleRows(snapshot.lifecycleCounts)[0]).toMatchObject({ kind: 'Moving to the next step', outcome: 'Succeeded', count: '1,190' });
    expect(lifecycleGroups(snapshot.lifecycleCounts)[1]).toEqual({ kind: 'Saving progress', line: '1,268 succeeded · 8 failed' });
    const cards = latencyCards(snapshot.latencySummaries);
    expect(cards.main.map((c) => c.name)).toEqual(['Assistant steps', 'Moving between steps', 'Late to resume']);
    expect(cards.more[0]).toMatchObject({ name: 'Finishing up', measured: 'No data in this period', typical: '–' });
  });

  it('keeps a missing point distinct from zero in trends', () => {
    const view = seriesView(snapshot.series[0]);
    expect(view.bars[1].missing).toBe(true);
    expect(view.rows[1].value).toBe('No data');
    expect(view.rows[0].value).toBe('4.00 s');
  });

  it('lists everything incomplete in one notice', () => {
    const lines = incompleteLines({ ...snapshot, partialReasons: ['scan_limit'], unavailableSignals: ['latency_summaries'], limits: { ...snapshot.limits, truncatedByExecutionLimit: true } });
    expect(lines[0]).toBe('Saving progress: only part of the data came in.');
    expect(lines.join(' ')).toContain('there was too much data to read');
    expect(lines.join(' ')).toContain('Not reported in this period: how long steps took.');
    expect(lines.join(' ')).toContain('Pick a shorter period to see all.');
  });
});
