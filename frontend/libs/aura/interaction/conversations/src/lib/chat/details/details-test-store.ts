import { computed, signal } from '@angular/core';
import type { Model, Run, ToolStatusData } from '@aura/aura-api-client';
import type { AuthState, Conversation, MemoryPopupRecord } from '../../conversation-store';

/** Test-only stand-in for the ConversationStore members the details components read. */
export function run(overrides: Partial<Run> & { readonly id: string }): Run {
  return {
    conversationId: 'chat-1', userMessageId: null, assistantMessageId: null, status: 'completed', agentRevisionId: 'agr-1', modelPolicyRevisionId: 'mpr-1',
    provider: 'local', modelId: 'model-small', retryOfRunId: null, createdAt: '2026-11-26T10:12:00Z', startedAt: '2026-11-26T10:12:00Z',
    finishedAt: '2026-11-26T10:12:14Z', error: null, ...overrides,
  };
}

export function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'chat-1', title: 'Garden shed plan', turns: [], updatedAt: Date.now(), modelId: 'model-small', version: 1, archivedAt: null, currentRun: null, retryableRun: null,
    agent: { profileId: 'agent-home', revisionId: 'agr-1', revision: 3, displayName: 'Home helper', status: 'active' },
    assignments: [], persona: null, personaOverride: false, personaAssignments: [], runs: [], ...overrides,
  };
}

export function createDetailsStore(initial: Conversation = conversation()) {
  const selected = signal<Conversation>(initial);
  const tools = signal<Readonly<Record<string, ReadonlyArray<ToolStatusData>>>>({});
  const records = signal<Readonly<Record<string, MemoryPopupRecord | null>>>({});
  const branches = signal(0);
  const calls = { cancel: [] as string[], retry: [] as string[], loadMemory: [] as string[], load: 0 };
  return {
    calls,
    selectedSignal: selected,
    toolsSignal: tools,
    recordsSignal: records,
    branchCount: branches,
    selected: computed(() => selected()),
    selectedId: computed(() => selected().id),
    loading: signal(false),
    authState: signal<AuthState>('authenticated'),
    models: signal<ReadonlyArray<Model>>([{ id: 'model-small', displayName: 'Small model', provider: 'local', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null }]),
    selectedBranch: computed(() => ({ summaries: Array.from({ length: branches() }, (_, index) => ({ id: `b${index}` })) })),
    toolActivitiesForRun: (runId: string) => tools()[runId] ?? [],
    memoryPopupRecord: (id: string) => records()[id] ?? null,
    memoryPopupIsLoading: () => false,
    loadMemoryPopup: async (turnId: string) => { calls.loadMemory.push(turnId); },
    cancelRunById: (_conversationId: string, runId: string) => { calls.cancel.push(runId); },
    retryRunById: (_conversationId: string, runId: string) => { calls.retry.push(runId); },
    load: async () => { calls.load += 1; },
  };
}
