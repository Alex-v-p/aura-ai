import { describe, expect, it } from 'vitest';
import type { DurableTaskSummary } from '@aura/aura-api-client';
import {
  TASK_STATUS_GROUPS, formatTaskWhen, parseTaskStatusGroup, taskDateRangeError, taskDestinations, taskEmptyCopy, taskFailure, taskFilterCount, taskFilterSummary,
  taskLine, taskMadeLink, taskPill, taskStatusGroup, taskStepPosition, taskSteps, taskStopCopy, taskTitle,
} from './tasks-presentation';

const ID = '11111111-1111-4111-8111-111111111111';
function task(patch: Partial<DurableTaskSummary> = {}): DurableTaskSummary {
  return { id: '22222222-2222-4222-8222-222222222222', sourceKind: 'research', sourceId: ID, sourceVersion: 1, status: 'running', sourceStatus: 'fetching', sourceOutcome: null, stage: 'fetching', progress: .6, capabilities: { canCancel: true, canRetry: false, hasSourceDetail: true }, routeKey: 'research_detail', createdAt: '2026-11-26T09:00:00Z', updatedAt: '2026-11-26T09:05:00Z', ...patch };
}

describe('task status mapping (TASK-02)', () => {
  it('maps seven service statuses to three chips and plain pills', () => {
    expect(TASK_STATUS_GROUPS.running).toEqual(['queued', 'running', 'waiting', 'unknown']);
    expect(taskStatusGroup('canceled')).toBe('done');
    expect(taskStatusGroup('failed')).toBe('failed');
    expect(taskStatusGroup('unknown')).toBe('running');
    expect(taskPill('waiting')).toEqual({ label: 'Needs you', tone: 'warning' });
    expect(taskPill('queued').label).toBe('Not started');
    expect(taskPill('unknown').label).toBe('Checking…');
    expect(taskPill('canceled').label).toBe('Stopped');
    expect(taskPill('failed').tone).toBe('danger');
    expect(parseTaskStatusGroup('done')).toBe('done');
    expect(parseTaskStatusGroup('completed')).toBeNull();
  });
});

describe('task rows (TASK-01, TASK-09)', () => {
  it('names tasks without leaking ids and writes one plain line', () => {
    expect(taskTitle(task())).toBe('Web research');
    expect(taskTitle({ sourceKind: 'research', displayLabel: 'Best e-bikes under €2,000' })).toBe('Best e-bikes under €2,000');
    const now = new Date('2026-11-26T12:00:00');
    expect(taskTitle(task({ sourceKind: 'document_processing', createdAt: '2026-11-26T09:12:00', stage: 'queued' }), now)).toBe('File added today 09:12');
    expect(taskTitle(task({ sourceKind: 'document_processing', stage: 'deleting' }), now)).toBe('Removing a file');
    expect(taskTitle({ sourceKind: 'document_processing', displayLabel: '   ' })).toBe('Reading a file');
    expect(taskTitle(task({ sourceKind: 'document_processing', displayLabel: 'garden-plan.pdf' }), now)).toBe('garden-plan.pdf');
    expect(taskLine(task())).toBe('Reading sources · step 3 of 5');
    expect(taskLine(task({ status: 'waiting', stage: 'waiting', sourceKind: 'workflow_instance' }))).toBe('Waiting for your OK in Needs you');
    expect(taskLine(task({ status: 'unknown' }))).toBe('Aura is checking on this task');
    expect(taskLine(task({ status: 'queued' }))).toBe('Waiting to start');
    expect(taskLine(task({ status: 'running', sourceKind: 'workflow_instance', stage: 'collecting_events' }))).toBe('Collecting events');
    expect(taskLine(task())).not.toContain(ID);
  });

  it('starts failed lines with the reason and the next step', () => {
    expect(taskLine(task({ status: 'failed', sourceKind: 'document_processing', sourceOutcome: 'encrypted_pdf', stage: 'failed' }))).toBe("Couldn't finish: the file is password-protected. Upload a copy without a password.");
    expect(taskLine(task({ status: 'failed', sourceOutcome: 'timeout', stage: 'terminal' }))).toBe("Couldn't finish: the websites took too long to answer. Trying again usually works.");
  });

  it('formats times as today, yesterday or a day', () => {
    const now = new Date(2026, 10, 26, 15, 0);
    expect(formatTaskWhen(new Date(2026, 10, 26, 11, 20).toISOString(), now)).toBe('today 11:20');
    expect(formatTaskWhen(new Date(2026, 10, 25, 22, 10).toISOString(), now)).toBe('yesterday 22:10');
    expect(formatTaskWhen(new Date(2026, 10, 12, 9, 0).toISOString(), now)).toBe('on 12 Nov');
    expect(formatTaskWhen(new Date(2025, 2, 3, 9, 0).toISOString(), now)).toBe('on 3 Mar 2025');
  });
});

describe('failure reasons pick the primary action (TASK-09)', () => {
  it('puts the fix first when it happens elsewhere', () => {
    const failure = taskFailure({ sourceKind: 'document_processing', sourceOutcome: null, failureClass: 'encrypted_pdf', capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true } });
    expect(failure.fix).toEqual({ kind: 'upload' });
    expect(failure.retryHelps).toBe(false);
    expect(failure.steps).toHaveLength(2);
    expect(failure.retryNote).toContain('until the password is gone');
  });

  it('makes Try again primary when the cause passes by itself', () => {
    const failure = taskFailure({ sourceKind: 'research', sourceOutcome: 'timeout', capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true } });
    expect(failure.fix).toBeNull();
    expect(failure.retryHelps).toBe(true);
    expect(failure.steps[0]).toBe('Try again. This fixes it most of the time.');
  });

  it('falls back to a generic reason for unknown codes', () => {
    expect(taskFailure({ sourceKind: 'workflow_instance', sourceOutcome: 'definitively_failed_after_provider_timeout_retry_budget_exhausted', capabilities: { canCancel: false, canRetry: false, hasSourceDetail: false } }).reason).toBe('something went wrong');
  });
});

describe('steps and destinations (TASK-05, TASK-11)', () => {
  it('builds a plain timeline for research and files only', () => {
    expect(taskSteps(task())?.map((step) => step.state)).toEqual(['done', 'done', 'now', 'todo', 'todo']);
    expect(taskStepPosition(task())).toEqual({ current: 3, total: 5 });
    expect(taskSteps(task({ status: 'canceled' }))?.[2]?.state).toBe('stopped');
    expect(taskSteps(task({ status: 'completed', stage: 'terminal' }))?.every((step) => step.state === 'done')).toBe(true);
    expect(taskSteps(task({ sourceKind: 'document_processing', status: 'failed', stage: 'failed' }))?.map((step) => step.state)).toEqual(['done', 'failed', 'todo']);
    expect(taskSteps(task({ sourceKind: 'workflow_instance' }))).toBeNull();
  });

  it('names Open after what it opens and falls back to the space', () => {
    expect(taskDestinations(task()).open).toEqual({ label: 'Open research', commands: ['/research', ID] });
    expect(taskDestinations(task({ sourceKind: 'document_processing', routeKey: 'document_detail' })).open?.label).toBe('Open file');
    const workflow = taskDestinations(task({ sourceKind: 'workflow_instance', routeKey: 'workflow_instance_detail' }));
    expect(workflow.open).toEqual({ label: 'Go to Workflows', commands: ['/workflows'] });
    expect(workflow.note?.text).toContain("don't open from here");
    expect(taskDestinations(task({ sourceKind: 'briefing_occurrence', routeKey: 'briefing_occurrence_detail' })).open?.commands).toEqual(['/briefings']);
    expect(taskDestinations(task({ sourceKind: 'memory_reindex', routeKey: 'memory_reindex_detail' })).open?.label).toBe('Open memory options');
    expect(taskDestinations(task({ sourceKind: 'document_processing', routeKey: 'document_detail', capabilities: { canCancel: false, canRetry: false, hasSourceDetail: false } })).note?.text).toBe("The file this task was reading has been deleted, so there's nothing to open.");
    expect(taskDestinations(task({ routeKey: 'document_detail' })).note?.text).toBe("Aura can't find where this task came from. It may have been removed.");
  });

  it('opens what the task made in Made by Aura', () => {
    expect(taskMadeLink({ artifactRefs: [] })).toBeNull();
    expect(taskMadeLink({ artifactRefs: [{ artifactId: ID }] })).toEqual({ label: 'Open in Made by Aura', commands: ['/artifacts', ID] });
  });

  it('says what stopping keeps and what it will not make', () => {
    const copy = taskStopCopy({ sourceKind: 'research', displayLabel: 'Best e-bikes under €2,000' });
    expect(copy.lead).toBe('Aura will stop researching "Best e-bikes under €2,000".');
    expect(copy.notMade).toContain('Library › Research');
  });
});

describe('More filters (TASK-03)', () => {
  it('counts, summarises and validates filters', () => {
    expect(taskFilterCount({ source: 'document_processing', from: '2026-11-01', to: '2026-11-26' })).toBe(2);
    expect(taskFilterSummary({ source: 'document_processing', from: '2026-11-01', to: '2026-11-26' })).toBe('From Files · updated 1–26 Nov');
    expect(taskDateRangeError('2026-11-01', '2026-10-20')).toBe('The end date is before the start date.');
    expect(taskDateRangeError('2026-11-01', null)).toBeNull();
  });

  it('has an empty state per chip and for filters', () => {
    const none = { source: null, from: null, to: null };
    expect(taskEmptyCopy(null, none).title).toBe('Nothing running right now');
    expect(taskEmptyCopy('done', none).title).toBe('Nothing finished yet');
    expect(taskEmptyCopy('failed', none).title).toBe('No failed tasks');
    expect(taskEmptyCopy('failed', { ...none, source: 'research' })).toMatchObject({ title: 'Nothing matches these filters', filtered: true });
  });
});
