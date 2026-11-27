import { vi } from 'vitest';
import type { MemoryDetail, MemoryRevision, MemorySummary } from '@aura/aura-api-client';
import type { MemoryApi } from './memory-models';

/** Test fixtures for the memory detail specs (fictional content only). */
export function fakeRevision(overrides: Partial<MemoryRevision> = {}): MemoryRevision {
  return {
    id: 'revision-1', memoryId: 'memory-1', revision: 1, kind: 'preference', content: 'Prefers trains over short flights',
    correctionReason: null, confidence: 0.92, importance: 0.8, halfLifeDays: 90, observedAt: null, validFrom: null, validTo: null,
    createdAt: '2026-11-12T09:00:00Z', ...overrides,
  };
}

export function fakeDetail(overrides: Partial<MemoryDetail> = {}): MemoryDetail {
  const current = overrides.currentRevision ?? fakeRevision();
  return {
    id: 'memory-1', scope: { type: 'user' }, status: 'active', pinned: false, version: 3, currentRevision: current,
    reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: '2026-11-12T09:00:00Z', updatedAt: '2026-11-20T09:00:00Z',
    revisions: [current], provenance: [], embeddingGenerations: [], embeddings: [], relations: [], ...overrides,
  };
}

export function fakeSummary(id: string, content: string, overrides: Partial<MemorySummary> = {}): MemorySummary {
  return {
    id, scope: { type: 'user' }, status: 'active', pinned: false, version: 1,
    currentRevision: fakeRevision({ id: `${id}-revision`, memoryId: id, content }),
    reinforcedAt: null, dormantAt: null, archivedAt: null, createdAt: '2026-10-02T09:00:00Z', updatedAt: '2026-10-02T09:00:00Z', ...overrides,
  };
}

export class FakeApiError extends Error {
  constructor(readonly status: number) { super(`status ${status}`); }
}

/** A MemoryApi whose detail calls work against one in-memory record. */
export function fakeMemoryApi(initial: MemoryDetail) {
  let record = initial;
  const bump = (change: Partial<MemoryDetail>) => { record = { ...record, ...change, version: record.version + 1 }; return record; };
  const others = new Map<string, MemoryDetail>();
  const api = {
    record: () => record,
    set: (next: MemoryDetail) => { record = next; },
    listMemories: vi.fn(async () => ({ items: [] as MemorySummary[], nextCursor: null })),
    others,
    getMemory: vi.fn(async (id: string): Promise<MemoryDetail> => {
      if (id === record.id) return record;
      const other = others.get(id);
      if (!other) throw new FakeApiError(404);
      return other;
    }),
    correctMemory: vi.fn(async (_id: string, _scope: unknown, input: Parameters<MemoryApi['correctMemory']>[2]) => {
      const revision = fakeRevision({ id: `revision-${record.revisions.length + 1}`, revision: record.revisions.length + 1, content: input.content, correctionReason: input.reason, kind: input.kind ?? record.currentRevision.kind });
      return bump({ currentRevision: revision, revisions: [...record.revisions, revision] });
    }),
    updateStatus: vi.fn(async (id: string, status: MemoryDetail['status'], _version: number, related?: string | null) => {
      if (id !== record.id) return { ...record, id, status };
      return bump({ status, relations: related ? [...record.relations, { type: status === 'disputed' ? 'disputes' as const : 'supersedes' as const, memoryId: related, createdAt: '2026-11-21T09:00:00Z' }] : record.relations });
    }),
    updatePin: vi.fn(async (_id: string, pinned: boolean) => bump({ pinned })),
    purge: vi.fn(async (id: string) => ({ memoryId: id, auditId: 'audit-1', purgedAt: '2026-11-21T09:00:00Z' })),
  };
  return api;
}
