import { computed, signal } from '@angular/core';
import { BUILT_IN_AURA_AGENT_PROFILE_ID, type AgentProfile, type AgentReference } from '@aura/aura/interaction/agents';
import type { PersonaProfile } from '@aura/aura/interaction/personas';
import type { DocumentUploadItem } from '@aura/aura/knowledge/documents';
import type { AttachmentSelection, AttachmentUploadItem, ImageAttachment } from '../../conversation-attachments';

/**
 * Test doubles for the stores the composer pieces inject. Spec-only (not exported from the library); specs call
 * setMockFactory(vi.fn) first so this file needs no test-runner import.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;
type MockFactory = <T extends AnyFn>(impl?: T) => T;
let fn: MockFactory = <T extends AnyFn>(impl?: T): T => (impl ?? ((() => undefined) as unknown as T));
export function setMockFactory(factory: unknown): void { fn = factory as MockFactory; }

export function agentProfile(id: string, name: string, purpose: string, status: 'active' | 'disabled' = 'active', personaRevisionId = ''): AgentProfile {
  return {
    id, displayName: name, status, version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ profileId: id, revisionId: `${id}-r1`, revision: 1, displayName: name, status, purpose, behavioralInstructions: '', personaRevisionId, promptBundleRevisionId: '', modelPolicyRevisionId: '', createdAt: '2026-11-01T09:00:00Z' }],
  } as AgentProfile;
}

export function personaProfile(id: string, name: string, status: 'active' | 'disabled' = 'active'): PersonaProfile {
  return {
    id, displayName: name, status, version: 1, currentRevisionId: `${id}-r1`, assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false,
    revisions: [{ id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description: '', behavioralInstructions: '', status, createdAt: '2026-11-01T09:00:00Z' }],
  } as PersonaProfile;
}

export const AURA = agentProfile(BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', 'Default');
export const HOME_HELPER = agentProfile('home-helper', 'Home helper', 'Everyday questions, bills, planning', 'active', 'friendly-r1');
export const RESEARCHER = agentProfile('researcher', 'Researcher', 'Careful answers with sources');
export const BUDGET = agentProfile('budget', 'Budget buddy', 'Money', 'disabled');

export function agentRef(profile: AgentProfile): AgentReference {
  const revision = profile.revisions[0];
  return { profileId: profile.id, revisionId: revision.revisionId, revision: revision.revision, displayName: revision.displayName, status: profile.status };
}

export const MODELS = [
  { id: 'llama3.1:8b', displayName: 'Llama 3.1 8B', provider: 'ollama', capabilities: ['chat'], availability: 'available', selectable: true, disabledReason: null },
  { id: 'llava:13b', displayName: 'LLaVA 13B', provider: 'ollama', capabilities: ['chat', 'vision'], availability: 'available', selectable: true, disabledReason: null },
  { id: 'old:1b', displayName: 'Old 1B', provider: 'ollama', capabilities: ['chat'], availability: 'unavailable', selectable: false, disabledReason: 'gone' },
] as const;

export interface FakeConversationOptions {
  readonly id?: string;
  readonly turns?: number;
  readonly modelId?: string;
  readonly agent?: AgentReference | null;
  readonly archived?: boolean;
  readonly runState?: 'idle' | 'working' | 'waiting' | 'interrupted' | 'error';
  readonly draft?: string;
  readonly authState?: 'authenticated' | 'unauthenticated';
}

export function fakeConversationStore(options: FakeConversationOptions = {}) {
  const selected = signal({
    id: options.id ?? 'conversation-1', version: 3, turns: Array.from({ length: options.turns ?? 2 }, (_, index) => ({ id: `t${index}`, role: index % 2 ? 'assistant' : 'user', text: 'x' })),
    agent: options.agent === undefined ? agentRef(HOME_HELPER) : options.agent, persona: null as unknown, personaOverride: false,
    modelId: options.modelId ?? 'llama3.1:8b', archivedAt: options.archived ? '2026-11-20T10:00:00Z' : null, branch: null as unknown,
  });
  const drafts = signal<Record<string, string>>({ [selected().id]: options.draft ?? '' });
  const runState = signal(options.runState ?? 'idle');
  const authState = signal(options.authState ?? 'authenticated');
  const pendingConfiguration = signal<null | Record<string, unknown>>(null);
  const draftAttachments = signal<Record<string, ReadonlyArray<AttachmentSelection>>>({});
  const store = {
    selected,
    selectedId: computed(() => selected().id),
    selectedAgent: computed(() => selected().agent ?? { profileId: '', revisionId: '', revision: 1, displayName: 'Aura', status: 'active' }),
    selectedModelId: computed(() => selected().modelId),
    selectedBranch: signal({ editingMessageId: null as string | null, loading: false, summaries: [], activeId: null, error: null }),
    models: signal<ReadonlyArray<(typeof MODELS)[number]>>(MODELS),
    draft: computed(() => drafts()[selected().id] ?? ''),
    notice: signal<string | null>(null),
    runState,
    authState,
    loading: signal(false),
    session: signal(null),
    defaultDraftAgentResolution: signal<'resolved' | 'pending' | 'failed'>('resolved'),
    attachmentAcceptanceRevision: signal(0),
    attachmentAcceptanceConversationId: signal<string | null>(null),
    agentRefreshRequested: signal(0),
    pendingConfiguration,
    canSend: computed(() => Boolean((drafts()[selected().id] ?? '').trim()) && runState() === 'idle' && authState() === 'authenticated' && !selected().archivedAt),
    updateDraft: fn((value: string) => drafts.update((items) => ({ ...items, [selected().id]: value }))),
    send: fn(() => true),
    stop: fn(),
    login: fn(),
    modelVisionRequiredFor: fn(() => false),
    setDraftAttachments: fn((items: ReadonlyArray<AttachmentSelection>) => draftAttachments.update((all) => ({ ...all, [selected().id]: items }))),
    setDraftAttachmentsFor: fn(),
    attachmentsFor: fn((id: string) => draftAttachments()[id] ?? []),
    requireDefaultDraftAgent: fn(),
    setDefaultDraftAgent: fn(),
    failDefaultDraftAgent: fn(),
    selectModel: fn(async (modelId: string) => { selected.update((value) => ({ ...value, modelId })); }),
    stageConfiguration: fn((agent: AgentReference | null, persona: unknown, useAgentDefaultPersona: boolean) => {
      const conversation = selected();
      if (conversation.id.startsWith('draft-') || conversation.turns.length === 0) { selected.update((value) => ({ ...value, agent })); return; }
      pendingConfiguration.set({ conversationId: conversation.id, expectedVersion: conversation.version, agent, persona, useAgentDefaultPersona, agentChanged: agent?.revisionId !== conversation.agent?.revisionId, personaChanged: false, action: 'switch' });
    }),
    cancelPendingConfiguration: fn(() => pendingConfiguration.set(null)),
    confirmConfigurationChange: fn(async () => {
      const pending = pendingConfiguration();
      pendingConfiguration.set(null);
      if (pending) selected.update((value) => ({ ...value, agent: pending['agent'] as AgentReference, version: value.version + 1 }));
    }),
  };
  return { store, drafts, selected, runState, pendingConfiguration };
}

export function fakeAgentStore(agents: ReadonlyArray<AgentProfile> = [AURA, HOME_HELPER, RESEARCHER, BUDGET]) {
  const list = signal(agents);
  return { agents: list, activeAgents: computed(() => list().filter((agent) => agent.status === 'active')), loading: signal(false), loadFailed: signal(false), notice: signal<string | null>(null), load: fn(async () => undefined) };
}

export function fakePersonaStore(personas: ReadonlyArray<PersonaProfile> = [personaProfile('friendly', 'Friendly and brief'), personaProfile('calm', 'Calm and thorough'), personaProfile('formal', 'Formal', 'disabled')]) {
  return { personas: signal(personas), loading: signal(false), activePersonas: computed(() => personas.filter((persona) => persona.status === 'active')) };
}

export function fakeAttachmentStore(images: ReadonlyArray<ImageAttachment> = []) {
  const selected = signal<ReadonlyArray<AttachmentSelection>>([]);
  const key = (item: AttachmentSelection): string => item.kind === 'image' ? `i:${item.attachmentId}` : `d:${item.documentId}`;
  return {
    images: signal(images),
    uploads: signal<ReadonlyArray<AttachmentUploadItem>>([]),
    loading: signal(false),
    error: signal<string | null>(null),
    errorKind: signal<'auth' | 'permission' | 'storage' | 'unknown' | null>(null),
    selected,
    limitNotice: signal<string | null>(null),
    load: fn(async () => undefined),
    upload: fn(async () => true),
    retryUpload: fn(),
    removeUpload: fn(),
    toggle: fn((item: AttachmentSelection) => selected.update((items) => items.some((candidate) => key(candidate) === key(item)) ? items.filter((candidate) => key(candidate) !== key(item)) : [...items, item])),
    remove: fn((item: AttachmentSelection) => selected.update((items) => items.filter((candidate) => key(candidate) !== key(item)))),
    setSelected: fn((items: ReadonlyArray<AttachmentSelection>) => selected.set([...items])),
    clear: fn(() => selected.set([])),
    isSelected: (item: AttachmentSelection) => selected().some((candidate) => key(candidate) === key(item)),
    preview: fn(async (): Promise<string | null> => 'blob:preview-1'),
    revokePreview: fn(),
    deleteImage: fn(async (): Promise<'removed' | 'accepted' | 'failed'> => 'removed'),
    reset: fn(),
  };
}

export function imageAttachment(id: string, name: string, availability: 'available' | 'unavailable' = 'available'): ImageAttachment {
  return { kind: 'image', attachmentId: id, sourceId: id, displayFilename: name, mediaType: 'image/jpeg', byteCount: 1_800_000, availability };
}

export function fakeDocumentsStore(items: ReadonlyArray<{ id: string; filename: string; status?: string }> = []) {
  return {
    documents: signal({ items: items.map((item) => ({ mediaType: 'application/pdf', byteCount: 2_400_000, version: 1, createdAt: '2026-11-03T10:00:00Z', updatedAt: '2026-11-03T10:00:00Z', failure: null, status: 'ready', ...item })), nextCursor: null }),
    uploads: signal<ReadonlyArray<DocumentUploadItem>>([]),
    loading: signal(false),
    error: signal<string | null>(null),
    authRequired: signal(false),
    permissionDenied: signal(false),
    load: fn(async () => undefined),
    upload: fn(async () => true),
    retryUpload: fn(),
    remove: fn(async () => true),
    removeUpload: fn(),
  };
}
