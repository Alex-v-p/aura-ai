import type { MemoryDetail, MemoryLifecycleStatus, MemoryPage, MemoryScope, MemorySummary } from '@aura/aura-api-client';
import type { MemoryFilters } from './memory-models';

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

export interface SavedBulkCall { readonly op: 'pin' | 'status' | 'purge'; readonly id: string; readonly version: number; readonly value: boolean | string; readonly scope?: MemoryScope }

/**
 * A small in-memory Core for the Saved bulk specs: the single pin / status / purge calls change
 * `memories` (version + 1), `listMemories` honours `status` and `pinned`, and `failures` maps an
 * id to the HTTP status its next calls fail with.
 */
export function fakeSavedBulkApi(memories: ReadonlyArray<MemorySummary>) {
  const state: FakeSavedBulkState = { memories: [...memories], calls: [], failures: new Map<string, number>() };
  const api = {
    get memories(): MemorySummary[] { return state.memories; },
    set memories(value: MemorySummary[]) { state.memories = value; },
    calls: state.calls,
    failures: state.failures,
    listMemories: (_cursor?: string, filters?: MemoryFilters): Promise<MemoryPage> => Promise.resolve({
      items: state.memories.filter((item) => (!filters?.status || item.status === filters.status) && (typeof filters?.pinned !== 'boolean' || item.pinned === filters.pinned)),
      nextCursor: null,
    }),
    getMemory: (id: string): Promise<MemoryDetail> => {
      const found = state.memories.find((item) => item.id === id);
      return found ? Promise.resolve(fakeMemoryDetail(found)) : Promise.reject({ status: 404 });
    },
    updatePin: (id: string, pinned: boolean, version: number, scope?: MemoryScope): Promise<MemoryDetail> =>
      change(state, { op: 'pin', id, version, value: pinned, scope }, (item) => ({ ...item, pinned })),
    updateStatus: (id: string, status: MemoryLifecycleStatus, version: number, _related?: string | null, scope?: MemoryScope): Promise<MemoryDetail> =>
      change(state, { op: 'status', id, version, value: status, scope }, (item) => ({ ...item, status })),
    purge: async (id: string, scope: MemoryScope, confirmation: 'PURGE MEMORY', version: number): Promise<{ readonly memoryId: string; readonly auditId: string; readonly purgedAt: string }> => {
      await change(state, { op: 'purge', id, version, value: confirmation, scope }, null);
      return { memoryId: id, auditId: `audit-${id}`, purgedAt: new Date().toISOString() };
    },
  };
  return api;
}

export type FakeSavedBulkApi = ReturnType<typeof fakeSavedBulkApi>;

interface FakeSavedBulkState { memories: MemorySummary[]; readonly calls: SavedBulkCall[]; readonly failures: Map<string, number> }

function change(api: FakeSavedBulkState, call: SavedBulkCall, update: ((item: MemorySummary) => MemorySummary) | null): Promise<MemoryDetail> {
  api.calls.push(call);
  const status = api.failures.get(call.id);
  if (status) return Promise.reject({ status });
  const current = api.memories.find((item) => item.id === call.id);
  if (!current) return Promise.reject({ status: 404 });
  if (current.version !== call.version) return Promise.reject({ status: 409 });
  if (!update) {
    api.memories = api.memories.filter((item) => item.id !== call.id);
    return Promise.resolve(fakeMemoryDetail(current));
  }
  const next = { ...update(current), version: current.version + 1 };
  api.memories = api.memories.map((item) => (item.id === call.id ? next : item));
  return Promise.resolve(fakeMemoryDetail(next));
}
