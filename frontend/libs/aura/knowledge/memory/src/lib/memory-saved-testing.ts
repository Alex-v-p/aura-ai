import type { MemoryDetail, MemorySummary } from '@aura/aura-api-client';

/** Test data for the Saved list specs (fictional content only). */
export function fakeMemory(id: string, content: string, overrides: Partial<MemorySummary> = {}): MemorySummary {
  const now = new Date().toISOString();
  return {
    id, scope: { type: 'user' }, status: 'active', pinned: false, version: 1,
    currentRevision: { id: `${id}-r1`, memoryId: id, revision: 1, kind: 'preference', content, correctionReason: null, confidence: 0.9, importance: 0.5, halfLifeDays: 90, observedAt: null, validFrom: null, validTo: null, createdAt: now },
    reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: now, updatedAt: now,
    ...overrides,
  };
}

export function fakeMemoryDetail(summary: MemorySummary, overrides: Partial<MemoryDetail> = {}): MemoryDetail {
  return { ...summary, revisions: [summary.currentRevision], provenance: [], embeddingGenerations: [], embeddings: [], relations: [], ...overrides };
}
