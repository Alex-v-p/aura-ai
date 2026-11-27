import type { BriefingOccurrence, BriefingSchedule, DurableTaskSummary } from '@aura/aura-api-client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  briefingSummary,
  briefingView,
  chatStatus,
  isTodayTask,
  pickBriefingSchedule,
  researchStatus,
  todayAccess,
  todayLiveState,
  todaySnoozeOptions,
  todaysOccurrence,
  toTodayTask,
  updateTitle,
} from './today-mappers';

const schedule = (overrides: Partial<BriefingSchedule> = {}): BriefingSchedule => ({
  id: 'sch-1', displayName: 'Morning briefing', status: 'active', version: 1, nextDueAt: '2026-11-27T08:00:00Z', createdAt: '', updatedAt: '', deletedAt: null,
  cadence: {} as BriefingSchedule['cadence'], sources: {} as BriefingSchedule['sources'], agentRevisionId: 'a', executionPolicies: {} as BriefingSchedule['executionPolicies'],
  ...overrides,
});
const occurrence = (overrides: Partial<BriefingOccurrence> = {}): BriefingOccurrence => ({
  id: 'occ-1', scheduleId: 'sch-1', sequence: 1, status: 'completed', version: 1, dueAt: '2026-11-26T07:00:00Z', dueLocalDate: '2026-11-26', dueLocalTime: '08:00', timeZone: 'UTC' as BriefingOccurrence['timeZone'],
  sourceCompleteness: 'complete', runId: null, resultId: 'res-1', createdAt: '', updatedAt: '2026-11-26T07:01:00Z', startedAt: null, finishedAt: '2026-11-26T07:02:00Z',
  ...overrides,
});
const task = (overrides: Partial<DurableTaskSummary> = {}): DurableTaskSummary => ({
  id: 'task-1', sourceKind: 'research', sourceId: '00000000-0000-4000-8000-000000000001', sourceVersion: 1, status: 'running', sourceStatus: 'running', sourceOutcome: null, stage: 'searching', progress: 0.4,
  capabilities: { canCancel: true, canRetry: false, hasSourceDetail: true }, routeKey: 'research_detail', createdAt: '2026-11-26T09:00:00Z', updatedAt: '2026-11-26T09:30:00Z',
  ...overrides,
});

describe('Today mappers', () => {
  afterEach(() => vi.useRealTimers());

  it('maps run status to plain words', () => {
    expect(chatStatus('running').status).toBe('Answering');
    expect(chatStatus('waiting_for_confirmation').status).toBe('Needs you');
    expect(chatStatus('failed').status).toBe('Stopped');
    expect(chatStatus(null).status).toBe('Ready to continue');
  });

  it('maps research progress to plain words', () => {
    expect(researchStatus({ stage: 'searching', outcome: null }).status).toBe('Researching');
    expect(researchStatus({ stage: 'terminal', outcome: 'completed' }).status).toBe('Report ready');
    expect(researchStatus({ stage: 'terminal', outcome: 'canceled' }).status).toBe('Stopped');
  });

  it('maps auth and live states', () => {
    expect(todayAccess('forbidden')).toBe('forbidden');
    expect(todayAccess('unauthenticated')).toBe('signed-out');
    expect(todayLiveState(false, ['live', 'live'])).toBe('offline');
    expect(todayLiveState(true, ['live', 'unavailable'])).toBe('paused');
    expect(todayLiveState(true, ['live', 'reconnecting'])).toBe('reconnecting');
    expect(todayLiveState(true, ['live', 'live'])).toBe('live');
    expect(todayLiveState(true, ['offline', 'offline'])).toBe('idle');
  });

  it('words update titles', () => {
    expect(updateTitle('briefing', null)).toBe('Your briefing is ready');
    expect(updateTitle('reminder', 'Water the plants')).toBe('Reminder: Water the plants');
  });

  it('offers tonight only when it is still ahead', () => {
    expect(todaySnoozeOptions(new Date(2026, 10, 26, 14, 0)).map((option) => option.id)).toEqual(['1h', 'tonight', 'tomorrow']);
    expect(todaySnoozeOptions(new Date(2026, 10, 26, 19, 30)).map((option) => option.id)).toEqual(['1h', 'tomorrow']);
    const tomorrow = todaySnoozeOptions(new Date(2026, 10, 26, 14, 0))[2];
    expect(new Date(tomorrow.until).getHours()).toBe(9);
  });

  it('keeps running tasks and finished ones for an hour', () => {
    const now = Date.parse('2026-11-26T10:00:00Z');
    expect(isTodayTask(task(), now)).toBe(true);
    expect(isTodayTask(task({ status: 'completed', updatedAt: '2026-11-26T09:30:00Z' }), now)).toBe(true);
    expect(isTodayTask(task({ status: 'failed', updatedAt: '2026-11-26T08:30:00Z' }), now)).toBe(false);
  });

  it('links research tasks to their report and others to the task page', () => {
    expect(toTodayTask(task()).href).toBe('/research/00000000-0000-4000-8000-000000000001');
    expect(toTodayTask(task({ sourceKind: 'workflow_instance', routeKey: 'workflow_instance_detail' })).href).toBe('/tasks/task-1');
    expect(toTodayTask(task({ status: 'waiting' })).statusLabel).toBe('Needs you');
    expect(toTodayTask(task({ progress: 4 })).progress).toBe(1);
  });

  it('builds the briefing card states', () => {
    expect(briefingView(null, null, null).state).toBe('not-set-up');
    expect(briefingView(null, null, null).href).toBe('/briefings/new');
    expect(briefingView(schedule(), null, null).state).toBe('scheduled');
    const delivered = briefingView(schedule(), occurrence(), '# Today\n- Two meetings\n- **Pay the invoice**');
    expect(delivered.state).toBe('delivered');
    expect(delivered.summary).toBe('Today Two meetings Pay the invoice');
    expect(delivered.href).toBe('/briefings/sch-1/occurrences/occ-1');
    expect(briefingView(schedule(), occurrence({ status: 'failed' }), null).state).toBe('failed');
    expect(briefingView(schedule(), occurrence({ status: 'running' }), null).state).toBe('running');
  });

  it("picks today's due occurrence and the soonest active schedule", () => {
    const now = new Date('2026-11-26T09:00:00Z');
    expect(todaysOccurrence([occurrence({ id: 'old', dueLocalDate: '2026-11-25', dueAt: '2026-11-25T07:00:00Z' }), occurrence()], now)?.id).toBe('occ-1');
    expect(todaysOccurrence([occurrence({ dueAt: '2026-11-26T10:00:00Z' })], now)).toBeNull();
    expect(pickBriefingSchedule([schedule({ id: 'late', nextDueAt: '2026-11-28T08:00:00Z' }), schedule({ id: 'soon' }), schedule({ id: 'paused', status: 'paused' })])?.id).toBe('soon');
  });

  it('clamps long briefing summaries', () => {
    expect(briefingSummary('a'.repeat(400), 10)).toBe(`${'a'.repeat(9)}…`);
    expect(briefingSummary(null)).toBeNull();
  });
});
