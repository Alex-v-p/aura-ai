import { signal } from '@angular/core';
import type { MemoryCandidateDetail, MemoryCandidateEdit, MemoryCandidatePage, MemoryDetail, MemoryPage } from '@aura/aura-api-client';
import type { MemoryApi } from './memory-models';

/** Test helpers for Memory › To review specs. Not exported from the library. */

export function fakeCandidate(id: string, content: string | null, overrides: Partial<MemoryCandidateDetail> = {}): MemoryCandidateDetail {
  return {
    id, jobId: `job-${id}`, runId: `run-${id}`, version: 1, action: 'create', state: 'review', content,
    kind: content === null ? null : 'preference', scope: content === null ? null : { type: 'user' }, confidence: 0.81,
    importance: content === null ? null : 0.5, halfLifeDays: content === null ? null : 30, validTo: null, sensitivity: 'ordinary',
    relatedMemoryId: null, memoryId: null, decisionReason: null, createdAt: '2026-11-26T09:00:00Z', decidedAt: null,
    groundedMessageIds: [`message-${id}`], ...overrides,
  };
}

export function apiError(status: number): Error & { status: number } {
  return Object.assign(new Error(`status ${status}`), { status });
}

export interface FakeReviewApi extends MemoryApi {
  readonly calls: Array<{ readonly op: 'approve' | 'reject'; readonly id: string; readonly version: number; readonly edit?: MemoryCandidateEdit; readonly reason?: string }>;
  candidates: MemoryCandidateDetail[];
  failures: Map<string, number>;
  listFailure: number | null;
  nextCursor: string | null;
  /** Ids served only by the second page (cursor 'page-2'). */
  secondPage: Set<string>;
}

/** In-memory MemoryApi: approve/reject remove the item from the queue; `failures` maps ids to an HTTP status to throw. */
export function fakeReviewApi(candidates: MemoryCandidateDetail[]): FakeReviewApi {
  const notUsed = () => Promise.reject(apiError(404));
  const api: FakeReviewApi = {
    calls: [], candidates: [...candidates], failures: new Map(), listFailure: null, nextCursor: null, secondPage: new Set(),
    listMemories: (): Promise<MemoryPage> => Promise.resolve({ items: [], nextCursor: null }),
    getMemory: (id: string): Promise<MemoryDetail> => Promise.resolve({ id, currentRevision: { content: `Memory ${id}` } } as MemoryDetail),
    createMemory: notUsed, correctMemory: notUsed, updateStatus: notUsed, updatePin: notUsed, purge: notUsed,
    listCandidates: (cursor?: string): Promise<MemoryCandidatePage> => {
      if (api.listFailure) return Promise.reject(apiError(api.listFailure));
      const open = api.candidates.filter((item) => item.state === 'review');
      if (cursor === 'page-2') return Promise.resolve({ items: open.filter((item) => api.secondPage.has(item.id)), nextCursor: null });
      const firstPage = open.filter((item) => !api.secondPage.has(item.id));
      return Promise.resolve({ items: firstPage, nextCursor: open.length > firstPage.length ? 'page-2' : api.nextCursor });
    },
    getCandidate: (id: string): Promise<MemoryCandidateDetail> => { const found = api.candidates.find((item) => item.id === id); return found ? Promise.resolve(found) : Promise.reject(apiError(404)); },
    approveCandidate: (id: string, version: number, edit?: MemoryCandidateEdit) => decide(api, 'approve', id, version, { edit }),
    rejectCandidate: (id: string, version: number, reason: string) => decide(api, 'reject', id, version, { reason }),
    getModelInventory: notUsed, getModelConfiguration: notUsed, updateModelConfiguration: notUsed, getReindexStatus: notUsed, resumeReindex: notUsed,
    listAgentPolicies: notUsed, createAgentPolicy: notUsed, attachAgentPolicy: notUsed,
  };
  return api;
}

function decide(api: FakeReviewApi, op: 'approve' | 'reject', id: string, version: number, extra: { edit?: MemoryCandidateEdit; reason?: string }) {
  api.calls.push({ op, id, version, ...extra });
  const status = api.failures.get(id);
  if (status) return Promise.reject(apiError(status));
  const current = api.candidates.find((item) => item.id === id);
  if (!current) return Promise.reject(apiError(404));
  const decided: MemoryCandidateDetail = { ...current, state: op === 'approve' ? 'accepted' : 'rejected', version: current.version + 1, memoryId: op === 'approve' ? `memory-${id}` : null };
  api.candidates = api.candidates.map((item) => item.id === id ? decided : item);
  return Promise.resolve({ candidate: decided, activityId: `activity-${id}` });
}

export function fakeAgentStore() {
  const agents = signal([{ id: 'home', displayName: 'Home helper', status: 'active' }]);
  return { agents, activeAgents: agents, loading: signal(false), find: (id: string) => agents().find((agent) => agent.id === id) };
}

/** Lets pending promises and timers settle. */
export async function settle(times = 4): Promise<void> {
  for (let i = 0; i < times; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}
