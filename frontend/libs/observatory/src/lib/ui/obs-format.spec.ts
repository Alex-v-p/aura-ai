import { describe, expect, it } from 'vitest';
import { formatCost, formatCount, formatPercent, formatRelativeTime, plural } from './obs-format';
import { periodFromQuery, periodToQuery, resolvePeriod } from './obs-period';

const NOW = Date.parse('2026-11-26T12:00:00.000Z');

describe('Observatory formatting', () => {
  it('describes how long ago something happened in plain words', () => {
    expect(formatRelativeTime(null, NOW)).toBe('never');
    expect(formatRelativeTime('2026-11-26T11:59:30.000Z', NOW)).toBe('just now');
    expect(formatRelativeTime('2026-11-26T11:56:00.000Z', NOW)).toBe('4 min ago');
    expect(formatRelativeTime('2026-11-26T09:00:00.000Z', NOW)).toBe('3 h ago');
    expect(formatRelativeTime('2026-11-25T11:00:00.000Z', NOW)).toBe('1 day ago');
  });

  it('formats counts, percentages and costs without inventing data', () => {
    expect(formatCount(12480)).toBe('12,480');
    expect(formatCount(null)).toBe('—');
    expect(formatPercent(0.937)).toBe('94%');
    expect(formatPercent(null)).toBe('—');
    expect(formatCost(null, 'EUR')).toBe('Not tracked yet');
    expect(formatCost(0.004, 'EUR')).toBe('less than €0.01');
    expect(plural(1, 'failed answer')).toBe('1 failed answer');
    expect(plural(3, 'failed answer')).toBe('3 failed answers');
  });
});

describe('Problems period', () => {
  it('round-trips presets through the URL and rejects bad custom ranges', () => {
    const now = new Date(NOW);
    expect(periodFromQuery({}, now).preset).toBe('today');
    expect(periodFromQuery({ when: '7d' }, now)).toEqual(resolvePeriod('7d', now));
    expect(periodFromQuery({ when: 'custom', from: '2026-11-20T00:00:00Z', to: '2026-11-19T00:00:00Z' }, now).preset).toBe('today');
    const custom = periodFromQuery({ when: 'custom', from: '2026-11-19T00:00:00Z', to: '2026-11-20T00:00:00Z' }, now);
    expect(periodToQuery(custom)).toEqual({ when: 'custom', from: '2026-11-19T00:00:00.000Z', to: '2026-11-20T00:00:00.000Z' });
    expect(periodToQuery(resolvePeriod('today', now))).toEqual({ when: null, from: null, to: null });
  });
});
