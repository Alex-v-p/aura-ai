import { describe, expect, it } from 'vitest';
import type { HealthHistoryPage } from '../../observatory-models';
import {
  historyTrend,
  historyTrendBars,
  latencyTriple,
  rejectionReasonLabel,
  selfMonitoringDuration,
  stateLabel,
  stateMessage,
  stateTone,
} from './health-technical-format';

function page(backlogs: number[]): HealthHistoryPage {
  return {
    snapshotAt: '2026-11-26T10:42:00Z',
    nextCursor: null,
    items: backlogs.map((backlogCount, index) => ({
      snapshotId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      observedAt: new Date(Date.parse('2026-11-26T10:42:00Z') - index * 30 * 60_000).toISOString(),
      state: 'healthy',
      intakeLagMs: 400,
      visibilityWatermark: 10,
      visibilityLagCount: 0,
      rejectionReasons: [],
      duplicateCount: 0,
      storageLatency: { sampleCount: 1, latestMs: 12, p50Ms: 9, p95Ms: 31 },
      queryLatency: { sampleCount: 1, latestMs: 48, p50Ms: 35, p95Ms: 120 },
      queryFreshnessLagMs: 40_000,
      workerHeartbeatAt: null,
      workerHeartbeatAgeMs: 8000,
      backlogCount,
      oldestBacklogAgeMs: null,
    })),
  } as HealthHistoryPage;
}

describe('self-monitoring wording', () => {
  it('keeps the old duration rules', () => {
    expect(selfMonitoringDuration(null)).toBe('Not reported');
    expect(selfMonitoringDuration(640)).toBe('640 ms');
    expect(selfMonitoringDuration(7200)).toBe('7.2 s');
    expect(selfMonitoringDuration(90_000)).toBe('1.5 min');
    expect(latencyTriple({ latestMs: 12, p50Ms: 9, p95Ms: null })).toBe('12 ms / 9 ms / Not reported');
  });

  it('labels states with words and tones', () => {
    expect(stateLabel('delayed')).toBe('Delayed');
    expect(stateTone('healthy')).toBe('success');
    expect(stateTone('partial')).toBe('warning');
    expect(stateTone('degraded')).toBe('danger');
    expect(stateTone('unavailable')).toBe('neutral');
    expect(stateMessage('unavailable')).toBe('No current health snapshot is available.');
  });

  it('turns reason codes into plain labels', () => {
    expect(rejectionReasonLabel('malformed')).toBe('Malformed message');
    expect(rejectionReasonLabel('shape_span_id')).toBe('Shape span id');
  });

  it('keeps the newest 12 snapshots for the backlog trend', () => {
    const history = page(Array.from({ length: 15 }, (_, index) => index));
    expect(historyTrend(history)).toHaveLength(12);
    const bars = historyTrendBars(history, Date.parse('2026-11-26T10:44:00Z'));
    expect(bars).toHaveLength(12);
    expect(bars[0]).toMatchObject({ value: 0, highlight: true });
    expect(bars[11].highlight).toBe(false);
    expect(historyTrend(null)).toEqual([]);
  });
});
