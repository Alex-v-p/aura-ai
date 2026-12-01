import type { DurableTaskDetail, MemoryActivity, ToolStatusData } from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import { memoryLine, memoryLineText, researchCardMessage, researchCardState, stepViews, stepsSummary, toolLabel, versionLabel, webHost } from './thread-copy';

const tool = (callId: string, toolId: string, status: ToolStatusData['status'], resultCount?: number): ToolStatusData =>
  ({ callId, toolId, toolVersion: 1, status, ...(resultCount === undefined ? {} : { resultCount }) });
const memory = (id: string, action: MemoryActivity['action']): MemoryActivity =>
  ({ id, action, status: 'applied', scope: { type: 'user' }, candidateId: null, memoryId: 'mem', memoryRevisionId: null, policyRevisionId: null, embeddingGenerationId: null, reconciliationStatus: 'settled', occurredAt: '' } as unknown as MemoryActivity);
const task = (status: DurableTaskDetail['status'], extra: Partial<DurableTaskDetail> = {}): DurableTaskDetail =>
  ({ id: 't', sourceKind: 'research', sourceId: 's', status, sourceStatus: status, sourceOutcome: null, stage: null, progress: null, artifactRefs: [], displayLabel: null, ...extra } as unknown as DurableTaskDetail);

describe('thread copy', () => {
  it('names tools in plain words and keeps the latest status per call', () => {
    expect(toolLabel('documents.search', 'completed')).toBe('Searched your files');
    expect(toolLabel('reminder.create', 'awaiting_confirmation')).toBe('Wants to set up a reminder');
    const steps = stepViews([tool('a', 'documents.search', 'executing'), tool('a', 'documents.search', 'completed', 3), tool('b', 'web.fetch', 'failed')]);
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ label: 'Searched your files', detail: '3 results', tone: 'done' });
    expect(steps[1].detail).toBe("couldn't finish · skipped");
    expect(stepsSummary(steps, false)).toBe("Took 2 steps · 1 couldn't finish");
    expect(stepsSummary(steps, true)).toBe('Working on it · 2 steps so far');
    expect(stepsSummary(stepViews([tool('c', 'calendar.read', 'awaiting_confirmation')]), true)).toBe('Waiting for you');
  });

  it('summarises memory use', () => {
    const view = memoryLine([memory('1', 'recalled'), memory('2', 'recalled'), memory('3', 'created')]);
    expect(memoryLineText(view)).toBe('Used 2 memories · saved 1 new');
    expect(memoryLineText(memoryLine([memory('4', 'queued_for_review')]))).toBe('1 to review');
  });

  it('labels versions and web hosts', () => {
    expect(versionLabel(1, 3)).toBe('Version 2 of 3');
    expect(webHost({ kind: 'web', sourceId: 'x', label: 'L', url: 'https://www.example.org/page', retrievedAt: '', locator: null })).toBe('example.org');
  });

  it('maps research task states to card states', () => {
    expect(researchCardState(null, true, false)).toBe('cant-start');
    expect(researchCardState(null, false, false)).toBe('loading');
    expect(researchCardState(null, false, true)).toBe('unavailable');
    expect(researchCardState(task('queued'), false, false)).toBe('waiting');
    expect(researchCardState(task('running', { sourceStatus: 'detached' }), false, false)).toBe('background');
    expect(researchCardState(task('completed'), false, false)).toBe('finished');
    expect(researchCardMessage('running', task('running', { stage: 'reading_sources', progress: 0.4 }))).toBe('Reading sources · 40% done');
  });
});
