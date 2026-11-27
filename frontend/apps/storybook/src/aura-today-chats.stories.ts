import { applicationConfig, moduleMetadata } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { computed, signal } from '@angular/core';
import { provideRouter, withDisabledInitialNavigation } from '@angular/router';
import { AgentStore, BUILT_IN_AURA_AGENT_PROFILE_ID, type AgentProfile, type AgentReference } from '@aura/aura/interaction/agents';
import { AllChatsPageComponent, ConversationStore, NewChatWelcomeComponent, type ConversationListFilters } from '@aura/aura/interaction/conversations';
import { AuraInputDirective, FieldComponent } from '@aura/shared/ui';
import {
  TodayAskComponent, TodayBriefingComponent, TodayLiveStatusComponent, TodayMemorySuggestionComponent, TodayNeedsYouComponent,
  TodayPickUpComponent, TodayRemindersComponent, TodayRunningComponent, TodayScheduleComponent,
  type TodayApprovalItem, type TodayMemorySuggestion, type TodayRecentItem, type TodayReminderItem, type TodayRunningItem,
  type TodayScheduleEvent, type TodayUpdateItem,
} from '@aura/aura/daily-action';

/*
 * Stories for slice UI2 (Today cards and the chat pieces that render without a live backend).
 * Every Today card is presentational, so each story only sets inputs. The chat stories use small
 * in-memory stand-ins for ConversationStore and AgentStore. Sample data is invented.
 * Every story renders inside a `data-story-root` wrapper: apps/aura-web-e2e/src/storybook-a11y.spec.ts
 * scopes its axe scan to it and lists every export below by story id. Add new exports there too.
 */

const LONG_TEXT = 'A much longer title than usual, to check that the text wraps or truncates cleanly on a narrow phone screen without pushing the buttons off the edge';
const fixedNow = new Date('2026-11-27T10:00:00');

// ---------------------------------------------------------------- Today fixtures

const approval = (index: number, extra: Partial<TodayApprovalItem> = {}): TodayApprovalItem => ({
  id: `approval-${index}`,
  title: `Continue "Friday wrap-up ${index}"?`,
  subject: `Friday wrap-up ${index}`,
  summary: "The workflow wants to read this week's calendar and send you a summary.",
  expiresLabel: 'expires in 2 hours',
  href: `/approvals/approval-${index}`,
  canDecide: true,
  expired: false,
  review: { status: 'idle', steps: [] },
  decision: 'idle',
  ...extra,
});

const updates: TodayUpdateItem[] = [
  { id: 'update-1', title: 'Your morning briefing is ready', meta: 'Briefing · delivered 07:30', kind: 'briefing', href: '/notifications/update-1', markReadState: 'idle' },
  { id: 'update-2', title: 'Reminder: water the plants', meta: 'Reminder · 09:00', kind: 'reminder', href: '/notifications/update-2', markReadState: 'idle' },
];

const memory: TodayMemorySuggestion = { id: 'memory-1', text: 'Prefers vegetarian restaurants', sourceTitle: 'Dinner ideas for Saturday', sourceHref: '/conversation/chat-1', error: null };

const reminder = (index: number, extra: Partial<TodayReminderItem> = {}): TodayReminderItem => ({
  id: `reminder-${index}`,
  title: ['Call the dentist', 'Water the plants', 'Pay the electricity bill', 'Return the library books', 'Book train tickets', 'Send the birthday card', 'Renew the gym pass'][index % 7] ?? 'Reminder',
  href: `/reminders/reminder-${index}`,
  dueLabel: `Today ${String(11 + index).padStart(2, '0')}:00`,
  dueTimeLabel: `${String(11 + index).padStart(2, '0')}:00`,
  dueNow: false,
  repeatsLabel: null,
  doneError: null,
  snoozeState: 'idle',
  ...extra,
});

const laterReminders: TodayReminderItem[] = [
  reminder(10, { title: 'Plan the weekend hike', dueLabel: 'Sat 28 Nov, 09:00' }),
  reminder(11, { title: 'Weekly team notes', dueLabel: 'Thu 3 Dec, 19:00', repeatsLabel: 'Repeats every Thursday' }),
];

const recent = (index: number, extra: Partial<TodayRecentItem> = {}): TodayRecentItem => ({
  id: `recent-${index}`, kind: 'chat', title: `Trip packing list ${index}`, href: `/conversation/recent-${index}`, detail: 'ready to continue · 2 hours ago', status: null, ...extra,
});

const scheduleEvents: TodayScheduleEvent[] = [
  { key: 'cal-1', kind: 'all_day', title: 'Planning day', timeLabel: '', detail: 'All day' },
  { key: 'cal-2', kind: 'timed', title: 'Team call', timeLabel: '10:00', detail: 'Video call' },
  { key: 'cal-3', kind: 'timed', title: 'Design review', timeLabel: '10:00', detail: 'Room 2', overlapLabel: 'Overlaps with "Team call" (same time)' },
  { key: 'cal-4', kind: 'timed', title: 'Call with the New York office', timeLabel: '16:00', detail: null, originalTimeLabel: '10:00 New York time' },
];

const running = (index: number, extra: Partial<TodayRunningItem> = {}): TodayRunningItem => ({
  id: `run-${index}`, kind: 'research', title: `Research: "Best e-bikes under 2,000 ${index}"`, href: `/research/run-${index}`, state: 'running', progressLabel: 'Step 3 of 5', ...extra,
});

// ---------------------------------------------------------------- Chat fixtures

const auraProfile: AgentProfile = agentProfile(BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', 'active', 'The default assistant');
const writerProfile: AgentProfile = agentProfile('agent-writer', 'Writing helper', 'active', 'Helps you draft and polish emails and notes');
const plannerProfile: AgentProfile = agentProfile('agent-planner', 'Trip planner', 'disabled', 'Plans trips and day outings');

function agentProfile(id: string, displayName: string, status: 'active' | 'disabled', purpose: string): AgentProfile {
  return {
    id, displayName, status, version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ profileId: id, revisionId: `${id}-r1`, revision: 1, displayName, status, purpose, behavioralInstructions: '', personaRevisionId: 'persona-r1', promptBundleRevisionId: 'bundle-r1', modelPolicyRevisionId: 'policy-r1', createdAt: fixedNow.toISOString() }],
  } as AgentProfile;
}

function agentStoreFake(options: { readonly agents?: ReadonlyArray<AgentProfile>; readonly loading?: boolean; readonly failed?: boolean } = {}): AgentStore {
  return {
    agents: signal(options.agents ?? [auraProfile, writerProfile, plannerProfile]),
    loading: signal(options.loading ?? false),
    loadFailed: signal(options.failed ?? false),
    load: async () => undefined,
  } as unknown as AgentStore;
}

interface FakeChat {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly pinned: boolean;
  readonly pinnedAt: string | null;
  readonly archivedAt: string | null;
  readonly agent: AgentReference | null;
  readonly currentRun: { readonly status: string } | null;
}

const minutesAgo = (minutes: number): string => new Date(Date.now() - minutes * 60_000).toISOString();
const writerRef: AgentReference = { profileId: 'agent-writer', revisionId: 'agent-writer-r1', revision: 1, displayName: 'Writing helper', status: 'active' };

function chatFixtures(long = false): FakeChat[] {
  const base: FakeChat[] = [
    { id: 'chat-1', title: 'Dinner ideas for Saturday', updatedAt: minutesAgo(30), pinned: true, pinnedAt: minutesAgo(60 * 24 * 3), archivedAt: null, agent: null, currentRun: null },
    { id: 'chat-2', title: 'Weekly budget check', updatedAt: minutesAgo(5), pinned: false, pinnedAt: null, archivedAt: null, agent: null, currentRun: { status: 'running' } },
    { id: 'chat-3', title: 'Email to the landlord about the heating', updatedAt: minutesAgo(90), pinned: false, pinnedAt: null, archivedAt: null, agent: writerRef, currentRun: { status: 'failed' } },
    { id: 'chat-4', title: 'Summer hiking routes', updatedAt: minutesAgo(60 * 24 * 2), pinned: false, pinnedAt: null, archivedAt: null, agent: null, currentRun: { status: 'interrupted' } },
    { id: 'chat-5', title: 'Sourdough starter questions', updatedAt: minutesAgo(60 * 24 * 20), pinned: false, pinnedAt: null, archivedAt: null, agent: null, currentRun: null },
    { id: 'chat-6', title: 'Old moving checklist', updatedAt: minutesAgo(60 * 24 * 40), pinned: false, pinnedAt: null, archivedAt: minutesAgo(60 * 24 * 10), agent: null, currentRun: null },
  ];
  if (!long) return base;
  const extra = Array.from({ length: 18 }, (_, index): FakeChat => ({
    id: `chat-long-${index}`, title: index === 0 ? LONG_TEXT : `Question about houseplants, part ${index + 1}`, updatedAt: minutesAgo(60 * (index + 3)),
    pinned: false, pinnedAt: null, archivedAt: null, agent: index % 3 === 0 ? writerRef : null, currentRun: null,
  }));
  return [...base, ...extra];
}

type ChatStoreOptions = {
  readonly chats?: FakeChat[];
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly signedOut?: boolean;
  readonly hasMore?: boolean;
  readonly filters?: ConversationListFilters;
};

/** In-memory ConversationStore for All chats: search, archive, pin and rename work on the fixture list. */
function allChatsStore(options: ChatStoreOptions = {}): ConversationStore {
  const all = signal<FakeChat[]>(options.chats ?? chatFixtures());
  const libraryFilters = signal<ConversationListFilters>(options.filters ?? { archiveState: 'active' });
  const conversations = computed(() => {
    const q = (libraryFilters().q ?? '').trim().toLowerCase();
    const agentId = libraryFilters().agentProfileId;
    return all().filter((chat) => (!q || chat.title.toLowerCase().includes(q))
      && (!agentId || (chat.agent?.profileId ?? BUILT_IN_AURA_AGENT_PROFILE_ID) === agentId));
  });
  const patch = (id: string, change: Partial<FakeChat>): boolean => {
    all.update((chats) => chats.map((chat) => chat.id === id ? { ...chat, ...change } : chat));
    return true;
  };
  return {
    conversations,
    libraryFilters,
    runStates: signal<Record<string, string>>({}),
    authState: signal(options.signedOut ? 'unauthenticated' : 'authenticated'),
    loading: signal(options.loading ?? false),
    libraryLoading: signal(false),
    libraryLoadingMore: signal(false),
    libraryError: signal<string | null>(options.error ?? null),
    hasMoreConversations: signal(options.hasMore ?? false),
    login: () => undefined,
    create: () => undefined,
    setLibraryFilters: (filters: ConversationListFilters) => libraryFilters.set(filters),
    reloadConversationLibrary: async () => undefined,
    loadMoreConversations: async () => undefined,
    openRunInspector: () => undefined,
    setPinned: async (id: string, pinned: boolean) => { patch(id, { pinned, pinnedAt: pinned ? new Date().toISOString() : null }); },
    archiveConversation: async (id: string) => patch(id, { archivedAt: new Date().toISOString() }),
    restoreConversation: async (id: string) => patch(id, { archivedAt: null }),
    renameConversation: async (id: string, title: string) => patch(id, { title }),
  } as unknown as ConversationStore;
}

/** In-memory ConversationStore for the new chat welcome. */
function newChatStore(options: { readonly agent?: AgentReference | null; readonly startFails?: boolean } = {}): ConversationStore {
  const selected = signal({ id: 'draft-story', agent: options.agent ?? null, turns: [] as unknown[] });
  return {
    selected,
    selectedAgent: computed(() => selected().agent ?? { displayName: 'Aura' }),
    updateDraft: () => undefined,
    requestAgent: (agent: AgentReference) => selected.update((value) => ({ ...value, agent })),
    startWithPrompt: async () => { if (options.startFails) throw new Error('Story start failure'); },
  } as unknown as ConversationStore;
}

const router = () => provideRouter([], withDisabledInitialNavigation());
const withStores = (conversationStore: ConversationStore, agentStore: AgentStore = agentStoreFake()) =>
  applicationConfig({ providers: [router(), { provide: ConversationStore, useValue: conversationStore }, { provide: AgentStore, useValue: agentStore }] });

// ---------------------------------------------------------------- Meta

const meta: Meta = {
  title: 'Aura/Today and chats',
  parameters: { layout: 'fullscreen' },
  decorators: [
    applicationConfig({ providers: [router()] }),
    moduleMetadata({
      imports: [
        TodayAskComponent, TodayBriefingComponent, TodayLiveStatusComponent, TodayMemorySuggestionComponent, TodayNeedsYouComponent,
        TodayPickUpComponent, TodayRemindersComponent, TodayRunningComponent, TodayScheduleComponent,
        NewChatWelcomeComponent, AllChatsPageComponent, FieldComponent, AuraInputDirective,
      ],
    }),
  ],
};
export default meta;
type Story = StoryObj;

/** Wraps a Today card in a page-like column so it renders at a realistic width. */
const card = (template: string, props: Record<string, unknown> = {}): Story => ({
  render: () => ({ props, template: `<div data-story-root style="box-sizing: border-box; max-width: 720px; padding: var(--space-6) var(--space-4); background: var(--canvas); min-height: 100vh;">${template}</div>` }),
});

// ---------------------------------------------------------------- Today: Ask (TODAY-02)

export const AskReady: Story = { ...card('<aura-today-ask />'), name: 'Today / Ask / Ready' };
export const AskBusy: Story = { ...card('<aura-today-ask busy />'), name: 'Today / Ask / Sending' };
export const AskError: Story = { ...card(`<aura-today-ask error="failed" />`), name: 'Today / Ask / Error' };
export const AskOffline: Story = { ...card('<aura-today-ask offline error="offline" />'), name: 'Today / Ask / Offline' };

// ---------------------------------------------------------------- Today: Needs you (TODAY-03..05)

const needsYou = (props: Record<string, unknown>): Story => card(`
  <aura-today-needs-you [approvalsStatus]="approvalsStatus" [approvals]="approvals" [approvalsTotal]="approvalsTotal"
    [memorySuggestions]="memorySuggestions" [updatesStatus]="updatesStatus" [updates]="updates" [updatesTotal]="updatesTotal" [offline]="offline" />`,
  { approvalsStatus: 'ready', approvals: [], approvalsTotal: 0, memorySuggestions: [], updatesStatus: 'ready', updates: [], updatesTotal: 0, offline: false, ...props });

export const NeedsYouLoading: Story = { ...needsYou({ approvalsStatus: 'loading', updatesStatus: 'loading' }), name: 'Today / Needs you / Loading' };
export const NeedsYouEmpty: Story = { ...needsYou({}), name: 'Today / Needs you / Empty' };
export const NeedsYouError: Story = { ...needsYou({ approvalsStatus: 'error', updatesStatus: 'error' }), name: 'Today / Needs you / Error' };
export const NeedsYouReady: Story = {
  ...needsYou({
    approvals: [
      approval(1),
      approval(2, { canDecide: false, expiresLabel: null }),
      approval(3, { expired: true, expiredLabel: 'Expired at 08:00 · nothing was done' }),
      approval(4, { review: { status: 'ready', steps: ["Read this week's calendar", 'Write a short summary', 'Send it to your Aura inbox'], note: 'Nothing is sent outside Aura.' } }),
      approval(5, { decision: 'unknown' }),
    ],
    approvalsTotal: 5, memorySuggestions: [memory], updates, updatesTotal: 2,
  }),
  name: 'Today / Needs you / Ready',
};
export const NeedsYouLong: Story = {
  ...needsYou({
    approvals: Array.from({ length: 5 }, (_, index) => approval(index + 1, index === 0 ? { title: LONG_TEXT, summary: LONG_TEXT } : {})),
    approvalsTotal: 12, memorySuggestions: [{ ...memory, text: LONG_TEXT }],
    updates: Array.from({ length: 5 }, (_, index) => ({ ...updates[0], id: `update-long-${index}`, title: index === 0 ? LONG_TEXT : `Update ${index + 1}` })),
    updatesTotal: 9,
  }),
  name: 'Today / Needs you / Long',
};
export const NeedsYouOffline: Story = { ...needsYou({ approvals: [approval(1)], approvalsTotal: 1, updates, updatesTotal: 2, offline: true }), name: 'Today / Needs you / Offline' };

// ---------------------------------------------------------------- Today: Memory suggestion (TODAY-05)

const memoryCard = (props: Record<string, unknown>): Story => card('<aura-today-memory-suggestion [suggestion]="suggestion" [offline]="offline" />', { suggestion: memory, offline: false, ...props });
export const MemoryEmpty: Story = { ...memoryCard({ suggestion: null }), name: 'Today / Memory suggestion / Empty' };
export const MemoryError: Story = { ...memoryCard({ suggestion: { ...memory, error: "Couldn't save your choice. Try again." } }), name: 'Today / Memory suggestion / Error' };
export const MemoryReady: Story = { ...memoryCard({}), name: 'Today / Memory suggestion / Ready' };
export const MemoryLong: Story = { ...memoryCard({ suggestion: { ...memory, text: LONG_TEXT, sourceTitle: LONG_TEXT } }), name: 'Today / Memory suggestion / Long' };
export const MemoryNoSource: Story = { ...memoryCard({ suggestion: { ...memory, sourceTitle: null, sourceHref: null } }), name: 'Today / Memory suggestion / No source chat' };

// ---------------------------------------------------------------- Today: Reminders (TODAY-06..08)

const reminders = (props: Record<string, unknown>): Story => card(`
  <aura-today-reminders [status]="status" [stale]="stale" [dueToday]="dueToday" [dueTodayTotal]="dueTodayTotal"
    [laterStatus]="laterStatus" [later]="later" [laterTotal]="laterTotal" [canSnooze]="canSnooze" [offline]="offline" [now]="now" />`,
  { status: 'ready', stale: false, dueToday: [], dueTodayTotal: 0, laterStatus: 'ready', later: [], laterTotal: 0, canSnooze: true, offline: false, now: fixedNow, ...props });

export const RemindersLoading: Story = { ...reminders({ status: 'loading', laterStatus: 'loading' }), name: 'Today / Reminders / Loading' };
export const RemindersEmpty: Story = { ...reminders({}), name: 'Today / Reminders / Empty' };
export const RemindersError: Story = { ...reminders({ status: 'error', laterStatus: 'error' }), name: 'Today / Reminders / Error' };
export const RemindersReady: Story = {
  ...reminders({
    dueToday: [
      reminder(0, { dueNow: true, dueLabel: 'Due now · was 09:00', dueTimeLabel: '09:00' }),
      reminder(1, { repeatsLabel: 'Repeats every day', nextOccurrenceLabel: 'Sat 28 Nov, 12:00' }),
      reminder(2, { snoozedFromLabel: '10:00' }),
      reminder(3, { doneError: 'failed' }),
    ],
    dueTodayTotal: 4, later: laterReminders, laterTotal: 2,
  }),
  name: 'Today / Reminders / Ready',
};
export const RemindersLong: Story = {
  ...reminders({
    dueToday: Array.from({ length: 5 }, (_, index) => reminder(index, index === 0 ? { title: LONG_TEXT } : {})),
    dueTodayTotal: 11, later: [...laterReminders, reminder(12), reminder(13), reminder(14)], laterTotal: 8,
  }),
  name: 'Today / Reminders / Long',
};
export const RemindersStale: Story = { ...reminders({ stale: true, dueToday: [reminder(0)], dueTodayTotal: 1 }), name: 'Today / Reminders / Not up to date' };
export const RemindersOffline: Story = { ...reminders({ offline: true, dueToday: [reminder(0)], dueTodayTotal: 1, later: laterReminders, laterTotal: 2 }), name: 'Today / Reminders / Offline' };

// ---------------------------------------------------------------- Today: Pick up where you left off (TODAY-09)

const pickUp = (props: Record<string, unknown>): Story => card('<aura-today-pick-up [status]="status" [items]="items" />', { status: 'ready', items: [], ...props });
export const PickUpLoading: Story = { ...pickUp({ status: 'loading' }), name: 'Today / Pick up / Loading' };
export const PickUpEmpty: Story = { ...pickUp({}), name: 'Today / Pick up / Empty' };
export const PickUpError: Story = { ...pickUp({ status: 'error' }), name: 'Today / Pick up / Error' };
export const PickUpReady: Story = {
  ...pickUp({
    items: [
      recent(1),
      recent(2, { title: 'Weekly budget check', detail: 'answering now', status: 'answering' }),
      recent(3, { kind: 'research', title: 'Quiet electric heaters', href: '/research/recent-3', detail: 'finished, 9 sources' }),
      recent(4, { kind: 'research', title: 'Running shoes for flat feet', href: '/research/recent-4', detail: 'waiting for you', status: 'needs-you' }),
    ],
  }),
  name: 'Today / Pick up / Ready',
};
export const PickUpLong: Story = { ...pickUp({ items: Array.from({ length: 5 }, (_, index) => recent(index + 1, index === 0 ? { title: LONG_TEXT, status: 'stopped' } : {})) }), name: 'Today / Pick up / Long' };

// ---------------------------------------------------------------- Today: Schedule (TODAY-10)

const schedule = (props: Record<string, unknown>): Story => card('<aura-today-schedule [status]="status" [dateLabel]="dateLabel" [events]="events" [staleSinceLabel]="staleSinceLabel" />',
  { status: 'ready', dateLabel: 'Friday 27 November', events: scheduleEvents, staleSinceLabel: null, ...props });
export const ScheduleLoading: Story = { ...schedule({ status: 'loading', events: [] }), name: 'Today / Schedule / Loading' };
export const ScheduleEmpty: Story = { ...schedule({ status: 'empty', events: [] }), name: 'Today / Schedule / Empty' };
export const ScheduleError: Story = { ...schedule({ status: 'unavailable', events: [] }), name: 'Today / Schedule / Error' };
export const ScheduleReady: Story = { ...schedule({}), name: 'Today / Schedule / Ready' };
export const ScheduleLong: Story = {
  ...schedule({
    events: [
      ...scheduleEvents,
      ...Array.from({ length: 8 }, (_, index): TodayScheduleEvent => ({ key: `cal-long-${index}`, kind: 'timed', title: index === 0 ? LONG_TEXT : `Focus block ${index + 1}`, timeLabel: `${String(11 + index).padStart(2, '0')}:30`, detail: index === 0 ? LONG_TEXT : null })),
    ],
  }),
  name: 'Today / Schedule / Long',
};
export const ScheduleNotConnected: Story = { ...schedule({ status: 'disconnected', events: [] }), name: 'Today / Schedule / Not connected' };
export const ScheduleStale: Story = { ...schedule({ status: 'stale', staleSinceLabel: '08:15' }), name: 'Today / Schedule / Not up to date' };

// ---------------------------------------------------------------- Today: Briefing (TODAY-11)

const briefing = (props: Record<string, unknown>): Story => card('<aura-today-briefing [status]="status" [briefing]="briefing" />', { status: 'ready', briefing: { state: 'none' }, ...props });
export const BriefingLoading: Story = { ...briefing({ status: 'loading', briefing: null }), name: 'Today / Briefing / Loading' };
export const BriefingEmpty: Story = { ...briefing({}), name: 'Today / Briefing / Empty' };
export const BriefingError: Story = { ...briefing({ status: 'error', briefing: null }), name: 'Today / Briefing / Error' };
export const BriefingReady: Story = { ...briefing({ briefing: { state: 'delivered', summary: 'Three meetings today, a dry afternoon, and two reminders due before lunch.', href: '/briefings/b-1/occurrences/o-1' } }), name: 'Today / Briefing / Ready' };
export const BriefingLong: Story = { ...briefing({ briefing: { state: 'delivered', summary: `${LONG_TEXT}. ${LONG_TEXT}. ${LONG_TEXT}.`, href: '/briefings/b-1/occurrences/o-1' } }), name: 'Today / Briefing / Long' };
export const BriefingScheduled: Story = { ...briefing({ briefing: { state: 'scheduled', message: 'Your first briefing arrives tomorrow at 07:30.', href: '/briefings/b-1' } }), name: 'Today / Briefing / Scheduled' };
export const BriefingFailed: Story = { ...briefing({ briefing: { state: 'failed', reason: "Today's briefing couldn't be written because the calendar didn't answer.", href: '/briefings/b-1/occurrences/o-2' } }), name: 'Today / Briefing / Failed' };

// ---------------------------------------------------------------- Today: Running now (TODAY-12)

const runningCard = (props: Record<string, unknown>): Story => card('<aura-today-running [status]="status" [items]="items" [total]="total" />', { status: 'ready', items: [], total: 0, ...props });
export const RunningLoading: Story = { ...runningCard({ status: 'loading' }), name: 'Today / Running now / Loading' };
export const RunningEmpty: Story = { ...runningCard({}), name: 'Today / Running now / Empty' };
export const RunningError: Story = { ...runningCard({ status: 'error' }), name: 'Today / Running now / Error' };
export const RunningReady: Story = {
  ...runningCard({
    items: [
      running(1),
      running(2, { kind: 'task', title: 'Workflow: Friday wrap-up', href: '/tasks/run-2', state: 'needs-you', progressLabel: null }),
      running(3, { kind: 'task', title: 'Workflow: Tidy my inbox', href: '/tasks/run-3', state: 'queued', progressLabel: null }),
      running(4, { state: 'failed', progressLabel: null, reason: "Couldn't reach 3 of the shop websites." }),
      running(5, { title: 'Research: "Quiet electric heaters"', state: 'done', progressLabel: null }),
    ],
    total: 5,
  }),
  name: 'Today / Running now / Ready',
};
export const RunningLong: Story = { ...runningCard({ items: Array.from({ length: 5 }, (_, index) => running(index + 1, index === 0 ? { title: LONG_TEXT } : {})), total: 14 }), name: 'Today / Running now / Long' };

// ---------------------------------------------------------------- Today: Live updates (TODAY-13)

export const LiveConnected: Story = { ...card('<aura-today-live-status state="connected" loadedAtLabel="09:58" />'), name: 'Today / Live updates / Connected' };
export const LiveReconnecting: Story = { ...card('<aura-today-live-status state="reconnecting" loadedAtLabel="09:58" />'), name: 'Today / Live updates / Reconnecting' };
export const LivePaused: Story = { ...card('<aura-today-live-status state="paused" loadedAtLabel="09:58" />'), name: 'Today / Live updates / Paused' };
export const LiveOffline: Story = { ...card('<aura-today-live-status state="offline" loadedAtLabel="09:58" />'), name: 'Today / Live updates / Offline' };

// ---------------------------------------------------------------- Chats: New chat welcome (CHAT-01, CHAT-02)

/** The real composer needs a live backend, so the stories project a plain message box in its slot. */
const welcomeTemplate = `
  <div data-story-root style="box-sizing: border-box; padding: 0 var(--space-4); background: var(--canvas); min-height: 100vh;">
    <aura-new-chat-welcome [starterMode]="starterMode">
      <aura-field label="Message" for="story-composer" hideLabel>
        <textarea auraInput id="story-composer" rows="3" placeholder="Message Aura"></textarea>
      </aura-field>
    </aura-new-chat-welcome>
  </div>`;
const welcome = (store: ConversationStore, agents: AgentStore = agentStoreFake(), starterMode: 'fill' | 'send' = 'fill'): Story => ({
  decorators: [withStores(store, agents)],
  render: () => ({ props: { starterMode }, template: welcomeTemplate }),
});

export const NewChatReady: Story = { ...welcome(newChatStore()), name: 'Chats / New chat / Ready' };
export const NewChatOnlyDefaultAssistant: Story = { ...welcome(newChatStore(), agentStoreFake({ agents: [auraProfile] })), name: 'Chats / New chat / Only the default assistant' };
export const NewChatAssistantsLoading: Story = { ...welcome(newChatStore(), agentStoreFake({ agents: [], loading: true })), name: 'Chats / New chat / Assistants loading' };
export const NewChatAssistantsError: Story = { ...welcome(newChatStore(), agentStoreFake({ agents: [], failed: true })), name: 'Chats / New chat / Assistants error' };
export const NewChatAssistantTurnedOff: Story = {
  ...welcome(
    newChatStore({ agent: { profileId: 'agent-planner', revisionId: 'agent-planner-r1', revision: 1, displayName: 'Trip planner', status: 'disabled' } }),
  ),
  name: 'Chats / New chat / Assistant turned off',
};
export const NewChatStartFails: Story = { ...welcome(newChatStore({ startFails: true }), agentStoreFake(), 'send'), name: 'Chats / New chat / Starter fails to start' };

// ---------------------------------------------------------------- Chats: All chats (CHAT-23..26)

const allChats = (store: ConversationStore, agents: AgentStore = agentStoreFake()): Story => ({
  decorators: [withStores(store, agents)],
  render: () => ({ template: '<div data-story-root><aura-all-chats /></div>' }),
});

export const AllChatsLoading: Story = { ...allChats(allChatsStore({ chats: [], loading: true })), name: 'Chats / All chats / Loading' };
export const AllChatsEmpty: Story = { ...allChats(allChatsStore({ chats: [] })), name: 'Chats / All chats / Empty' };
export const AllChatsError: Story = { ...allChats(allChatsStore({ chats: [], error: 'Story load failure' })), name: 'Chats / All chats / Error' };
export const AllChatsReady: Story = { ...allChats(allChatsStore()), name: 'Chats / All chats / Ready' };
export const AllChatsLong: Story = { ...allChats(allChatsStore({ chats: chatFixtures(true), hasMore: true })), name: 'Chats / All chats / Long' };
export const AllChatsNoMatches: Story = { ...allChats(allChatsStore({ filters: { archiveState: 'active', q: 'no chat has this title' } })), name: 'Chats / All chats / No matches' };
export const AllChatsShowArchived: Story = { ...allChats(allChatsStore({ filters: { archiveState: 'all' } })), name: 'Chats / All chats / Showing archived' };
export const AllChatsPartialError: Story = { ...allChats(allChatsStore({ error: 'Story load failure', hasMore: true })), name: 'Chats / All chats / Could not load more' };
export const AllChatsSignedOut: Story = { ...allChats(allChatsStore({ signedOut: true })), name: 'Chats / All chats / Signed out' };
