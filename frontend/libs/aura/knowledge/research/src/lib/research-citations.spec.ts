import type { ActiveResearchDetail, ResearchBudget, ResearchCitation } from '@aura/aura-api-client';
import { describe, expect, it } from 'vitest';
import { researchCitationKey, researchCitationSources } from './research-citations';

const budget: ResearchBudget = { wallTimeSeconds: 300, fetchedSources: 12, searchRequests: 16, browserPages: 0, modelCalls: 4 };
function detail(citations: ReadonlyArray<ResearchCitation>): ActiveResearchDetail {
  return {
    id: 'research-7', taskRef: { taskId: 'task-7' }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 2,
    capabilities: { canCancel: false, canExtend: false, canDelete: true, canRetryCleanup: false, canReconcileCleanup: false },
    createdAt: '2026-11-26T10:00:00Z', updatedAt: '2026-11-26T10:05:00Z', finishedAt: '2026-11-26T10:05:00Z', question: 'Which houseplants cope with a dark hallway?',
    admittedBudget: budget, consumedBudget: budget, extensionAccepted: false, sourceCount: citations.length, failureClass: null, artifactRefs: [],
    citations,
  } as ActiveResearchDetail;
}
const web = (sourceId: string, label: string, url: string): ResearchCitation => ({ kind: 'web', sourceId, label, url, retrievedAt: '2026-11-26T10:02:00Z', locator: null });

describe('researchCitationSources', () => {
  it('numbers sources in report order and keys them by source id', () => {
    const sources = researchCitationSources(detail([web('s1', 'Plant care basics', 'https://plants.example/care'), web('s2', 'Low light guide', 'https://greenery.example/low-light')]), []);
    expect(sources.map((source) => [source.key, source.number, source.title])).toEqual([['web:s1', 1, 'Plant care basics'], ['web:s2', 2, 'Low light guide']]);
    expect(sources[0].ref).toEqual({ kind: 'web', sourceId: 's1', url: 'https://plants.example/care', researchId: 'research-7', taskId: 'task-7' });
    expect(sources[0].retrievedAt).toBe('2026-11-26T10:02:00Z');
    expect(researchCitationKey('s2')).toBe('web:s2');
  });

  it('uses the first finding that cites a source as its claim, or null', () => {
    const findings = [
      { text: 'Snake plants tolerate low light.', sourceIds: ['s2'] },
      { text: 'ZZ plants need water only monthly.', sourceIds: ['s1', 's2'] },
    ];
    const sources = researchCitationSources(detail([web('s1', 'A', 'https://a.example/'), web('s2', 'B', 'https://b.example/'), web('s3', 'C', 'https://c.example/')]), findings);
    expect(sources.map((source) => source.claim)).toEqual(['ZZ plants need water only monthly.', 'Snake plants tolerate low light.', null]);
  });

  it('drops unsafe links but keeps the source so the panel can say why', () => {
    const sources = researchCitationSources(detail([web('s1', 'Internal page', 'http://10.0.0.1/notes'), web('s2', 'Tracked link', 'https://plants.example/care?ref=mail')]), []);
    expect(sources.map((source) => source.ref)).toEqual([
      { kind: 'web', sourceId: 's1', url: null, researchId: 'research-7', taskId: 'task-7' },
      { kind: 'web', sourceId: 's2', url: null, researchId: 'research-7', taskId: 'task-7' },
    ]);
  });

  it('shows a deleted source as no longer available', () => {
    const sources = researchCitationSources(detail([{ kind: 'deleted_research', sourceId: 's9', label: 'Research source deleted' }]), []);
    expect(sources).toEqual([{ key: 'web:s9', number: 1, title: 'Source no longer available', ref: { kind: 'gone' } }]);
  });
});
