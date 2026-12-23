import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { Approval, MemoryCandidateSummary, Notification, Reminder } from '@aura/aura-api-client';
import { BRIEFING_API } from '@aura/aura/automation/briefings';
import { AuraNotificationsApi, NotificationStore } from '@aura/aura/automation/notifications';
import { AuraRemindersApi, ReminderStore } from '@aura/aura/automation/reminders';
import { TASKS_API } from '@aura/aura/activity/tasks';
import { ApprovalStore, AuraApprovalsApi, InboxHubTabs } from '@aura/aura/governance/approvals';
import { ConversationStore, type AuthState } from '@aura/aura/interaction/conversations';
import { MEMORY_API } from '@aura/aura/knowledge/memory';
import { RESEARCH_API } from '@aura/aura/knowledge/research';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TODAY_TASK_POLL_MS, TodayDataService } from './today-data.service';

// Only the store's DI token is needed; the fake below stands in for it. This
// also keeps the spec independent of the chat components loaded by that index.
vi.mock('@aura/aura/interaction/conversations', () => ({ ConversationStore: class ConversationStore {}, CitationsPanelComponent: class CitationsPanelComponent {} }));

const NOW = new Date(2026, 10, 26, 14, 0, 0);
const at = (hours: number, days = 0): string => new Date(2026, 10, 26 + days, hours, 0, 0).toISOString();

const approval = (id: string, expiresHours = 18, version = 1): Approval => ({
  id, proposalId: `p-${id}`, runId: 'r', conversationId: 'c-1', toolCallId: 't', toolId: 'reminder.create', toolVersion: 1, status: 'pending', executionStatus: 'not_started', version,
  expiresAt: at(expiresHours), createdAt: at(9), updatedAt: at(9), decidedAt: null,
});
const reminderNote = (id: string, reminderId: string): Notification => ({ id, reminderId, status: 'delivered', version: 1, createdAt: at(9), updatedAt: at(9), deliveredAt: at(9), acknowledgedAt: null });
const reminder = (id: string, dueAt: string, content = `Reminder ${id}`, status: Reminder['status'] = 'scheduled'): Reminder => ({ id, content, dueAt, status, version: 3, createdAt: at(8), updatedAt: at(8), firedAt: null, completedAt: null, canceledAt: null });
const candidate = (id: string): MemoryCandidateSummary => ({
  id, jobId: 'j', runId: 'r', version: 2, action: 'create', state: 'proposed', content: 'Prefers short answers', kind: null, scope: null, confidence: 0.9, importance: null, halfLifeDays: null, validTo: null,
  sensitivity: 'normal' as MemoryCandidateSummary['sensitivity'], relatedMemoryId: null, memoryId: null, decisionReason: null, createdAt: at(9), decidedAt: null,
});

function harness(options: { authState?: AuthState; snooze?: boolean; realNotificationStore?: boolean } = {}) {
  const approvalsApi = {
    list: vi.fn(async () => ({ items: [approval('a1'), approval('a2')], nextCursor: null })),
    get: vi.fn(async (id: string) => ({ ...approval(id), proposal: { id: 'p', content: 'Call the plumber', dueAt: at(17) } })),
    approve: vi.fn(async (id: string) => ({ ...approval(id), status: 'approved' as const })),
    reject: vi.fn(async (id: string) => ({ ...approval(id), status: 'rejected' as const })),
  };
  const notificationsApi = {
    list: vi.fn(async (_cursor?: string, _status?: Notification['status']) => ({ items: [reminderNote('n1', 'r1'), reminderNote('n2', 'r2'), reminderNote('n3', 'r3'), reminderNote('n4', 'r4')], nextCursor: null as string | null, unacknowledgedCount: 4 })),
    acknowledge: vi.fn(async (id: string) => ({ ...reminderNote(id, 'r1'), status: 'acknowledged' as const })),
  };
  const remindersApi: Record<string, unknown> = {
    list: vi.fn(async () => ({ items: [reminder('r1', at(16), 'Water the plants', 'fired'), reminder('r2', at(18)), reminder('r9', at(9, 2))], nextCursor: null })),
    listSeries: vi.fn(async () => ({ items: [], nextCursor: null })),
    get: vi.fn(async (id: string) => reminder(id, at(16))),
    complete: vi.fn(async (id: string) => ({ ...reminder(id, at(16)), status: 'completed' as const })),
  };
  // AuraRemindersApi ships snooze, so the fake has it unless a test opts out.
  if (options.snooze !== false) remindersApi['snooze'] = vi.fn(async (id: string, until: string) => reminder(id, until));
  const memoryApi = {
    listCandidates: vi.fn(async () => ({ items: [candidate('m1')], nextCursor: null })),
    approveCandidate: vi.fn(async () => ({})),
    rejectCandidate: vi.fn(async () => ({})),
  };
  const tasksApi = {
    list: vi.fn(async () => ({ items: [
      { id: 't1', sourceKind: 'document_processing', sourceId: 'd', sourceVersion: 1, status: 'running', sourceStatus: 'running', sourceOutcome: null, stage: null, progress: null, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: false }, routeKey: 'document_detail', createdAt: at(13), updatedAt: at(13) },
      { id: 't2', sourceKind: 'workflow_instance', sourceId: 'w', sourceVersion: 1, status: 'completed', sourceStatus: 'done', sourceOutcome: null, stage: null, progress: null, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: false }, routeKey: 'workflow_instance_detail', createdAt: at(8), updatedAt: at(9) },
    ], nextCursor: null })),
  };
  const researchApi = {
    list: vi.fn(async () => ({ items: [{ id: 'res-1', taskRef: { taskId: 'x' }, mode: 'auto', stage: 'terminal', outcome: 'completed', contentState: 'active', version: 1, capabilities: {}, createdAt: at(10), updatedAt: at(11), finishedAt: at(11) }], nextCursor: null })),
    get: vi.fn(async () => ({ question: 'Best way to store winter tyres?' })),
  };
  const briefingApi = {
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
    occurrences: vi.fn(async () => ({ items: [], nextCursor: null })),
    result: vi.fn(),
  };
  const authState = signal<AuthState>(options.authState ?? 'authenticated');
  const conversations = {
    authState,
    loading: signal(false),
    libraryError: signal<string | null>(null),
    accountName: signal<string | null>('Sam'),
    recentConversations: vi.fn(() => [{ id: 'c-1', title: 'Trip packing list', updatedAt: 5, currentRun: null, pinned: true }]),
    load: vi.fn(async () => undefined),
  };
  const approvalStore = { connectionState: signal<'offline' | 'connecting' | 'reconnecting' | 'live' | 'unavailable'>('live'), pendingCollection: signal({ items: [], nextCursor: null, pendingCount: 0 }), retryConnection: vi.fn() };
  const notificationStore = { connectionState: signal<'offline' | 'connecting' | 'reconnecting' | 'live' | 'unavailable'>('live'), unreadCollection: signal(null), retryConnection: vi.fn() };

  TestBed.configureTestingModule({
    providers: [
      { provide: AuraApprovalsApi, useValue: approvalsApi },
      { provide: AuraNotificationsApi, useValue: notificationsApi },
      { provide: AuraRemindersApi, useValue: remindersApi },
      { provide: MEMORY_API, useValue: memoryApi },
      { provide: TASKS_API, useValue: tasksApi },
      { provide: RESEARCH_API, useValue: researchApi },
      { provide: BRIEFING_API, useValue: briefingApi },
      { provide: ConversationStore, useValue: conversations },
      { provide: ApprovalStore, useValue: approvalStore },
      // The real store needs its own collaborators faked instead of being replaced.
      ...(options.realNotificationStore
        ? [{ provide: ReminderStore, useValue: { load: vi.fn() } }, { provide: InboxHubTabs, useValue: { connectUnreadCount: vi.fn() } }]
        : [{ provide: NotificationStore, useValue: notificationStore }]),
      { provide: TODAY_TASK_POLL_MS, useValue: 0 },
    ],
  });
  const service = TestBed.inject(TodayDataService);
  return { service, approvalsApi, notificationsApi, remindersApi, memoryApi, tasksApi, researchApi, briefingApi, conversations, approvalStore, notificationStore };
}

async function settle(): Promise<void> {
  for (let index = 0; index < 10; index += 1) await vi.advanceTimersByTimeAsync(0);
}

describe('TodayDataService', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] }); vi.setSystemTime(NOW); });
  afterEach(() => { TestBed.inject(TodayDataService).stop(); TestBed.resetTestingModule(); vi.useRealTimers(); });

  it('waits for sign-in, then loads every section', async () => {
    const h = harness({ authState: 'loading' });
    h.service.start();
    await settle();
    expect(h.service.access()).toBe('checking');
    expect(h.approvalsApi.list).not.toHaveBeenCalled();
    h.conversations.authState.set('authenticated');
    TestBed.flushEffects();
    await settle();
    expect(h.approvalsApi.list).toHaveBeenCalledWith(undefined, 'pending');
    expect(h.service.approvalsState().status).toBe('ready');
    expect(h.service.memoryState().status).toBe('ready');
    expect(h.service.remindersState().status).toBe('ready');
    expect(h.service.runningState().status).toBe('ready');
  });

  it('caps Needs you at 5 rows, decisions first', async () => {
    const h = harness();
    h.service.start();
    await settle();
    const view = h.service.needsYou();
    expect(view.approvals.map((item) => item.id)).toEqual(['a1', 'a2']);
    expect(view.updates).toHaveLength(3);
    expect(view.shown).toBe(5);
    expect(view.total).toBe(6);
    expect(view.hasMore).toBe(true);
    expect(view.updates[0].title).toBe('Reminder: Water the plants');
    expect(h.service.attentionCount()).toBe(3);
  });

  it('keeps other sections working when one fails, and retries only that one', async () => {
    const h = harness();
    h.memoryApi.listCandidates.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503 }));
    h.service.start();
    await settle();
    expect(h.service.memoryState().status).toBe('error');
    expect(h.service.memoryState().errorStatus).toBe(503);
    expect(h.service.approvalsState().status).toBe('ready');
    h.service.memoryState().retry();
    await settle();
    expect(h.service.memoryState().status).toBe('ready');
    expect(h.service.memorySuggestions()[0].text).toBe('Prefers short answers');
    expect(h.approvalsApi.list).toHaveBeenCalledTimes(1);
  });

  it('marks a section stale when a refresh fails after a good load', async () => {
    const h = harness();
    h.service.start();
    await settle();
    h.remindersApi['list'] = vi.fn(async () => { throw Object.assign(new Error('x'), { status: 500 }); });
    await h.service.reloadReminders();
    expect(h.service.remindersState()).toMatchObject({ status: 'ready', stale: true });
    expect(h.service.reminders().today.length).toBeGreaterThan(0);
  });

  it('groups reminders into today and later', async () => {
    const h = harness();
    h.service.start();
    await settle();
    const view = h.service.reminders();
    expect(view.today.map((row) => row.key)).toEqual(['r1', 'r2']);
    expect(view.today[0].dueNow).toBe(true);
    expect(view.later.map((row) => row.key)).toEqual(['r9']);
  });

  it('can snooze with the real reminders API, which has snooze(id, until)', () => {
    expect(typeof AuraRemindersApi.prototype.snooze).toBe('function');
    const h = harness();
    expect(h.service.canSnooze()).toBe(true);
    expect(h.service.snoozeOptions().length).toBeGreaterThan(0);
  });

  it('hides snoozing when the reminders API has no snooze', () => {
    const h = harness({ snooze: false });
    expect(h.service.canSnooze()).toBe(false);
    expect(h.service.snoozeOptions()).toEqual([]);
  });

  it('reviews then approves a decision', async () => {
    const h = harness();
    h.service.start();
    await settle();
    await h.service.inspect('a1');
    expect(h.service.approvals()[0]).toMatchObject({ review: 'ready', consequence: 'If you approve, Aura will add the reminder "Call the plumber".' });
    await h.service.approve('a1');
    expect(h.approvalsApi.approve).toHaveBeenCalledWith('a1', 1);
    expect(h.service.approvals().map((item) => item.id)).toEqual(['a2']);
  });

  it('shows changed-elsewhere and unknown outcomes', async () => {
    const h = harness();
    h.service.start();
    await settle();
    h.approvalsApi.reject.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409 }));
    h.approvalsApi.list.mockResolvedValueOnce({ items: [approval('a1', 18, 2), approval('a2')], nextCursor: null });
    await expect(h.service.decline('a1')).rejects.toThrow('changed');
    await settle();
    expect(h.approvalsApi.list).toHaveBeenCalledTimes(2);
    expect(h.service.approvals()[0]).toMatchObject({ version: 2, outcome: 'idle' });
    h.approvalsApi.approve.mockRejectedValueOnce(Object.assign(new Error('offline'), { status: null }));
    await expect(h.service.approve('a2')).rejects.toThrow('offline');
    expect(h.service.approvals().find((item) => item.id === 'a2')?.outcome).toBe('unknown');
  });

  it('marks an update as read', async () => {
    const h = harness();
    h.service.start();
    await settle();
    await h.service.markRead('n1');
    expect(h.notificationsApi.acknowledge).toHaveBeenCalledWith('n1', 1);
    expect(h.service.updates().map((item) => item.id)).toEqual(['n2', 'n3', 'n4']);
    expect(h.service.needsYou().unreadCount).toBe(3);
  });

  it('ticks a reminder off at once (the card ran the Undo window), hiding the row while it saves', async () => {
    const h = harness();
    h.service.start();
    await settle();
    const done = h.service.complete('r2');
    expect(h.service.reminders().today.map((row) => row.key)).toEqual(['r1']);
    await expect(done).resolves.toBeUndefined();
    expect(h.remindersApi['complete']).toHaveBeenCalledWith('r2', 3);
    expect(h.service.reminders().today.map((row) => row.key)).toEqual(['r1']);
  });

  it('puts the reminder back with a conflict error when ticking off fails', async () => {
    const h = harness();
    h.service.start();
    await settle();
    (h.remindersApi['complete'] as ReturnType<typeof vi.fn>).mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409 }));
    await expect(h.service.complete('r2')).rejects.toThrow('changed');
    expect(h.service.reminders().today.find((row) => row.key === 'r2')?.error).toBe('conflict');
  });

  it('snoozes through RemindersApi.snooze with the reminder id and new time, moving the row to later', async () => {
    const h = harness();
    h.service.start();
    await settle();
    expect(h.service.canSnooze()).toBe(true);
    const tomorrow = h.service.snoozeOptions().find((option) => option.id === 'tomorrow');
    expect(tomorrow).toBeDefined();
    const action = h.service.snooze('r2', tomorrow?.until ?? '');
    expect(h.service.reminders().later.find((row) => row.key === 'r2')?.snoozedFrom).toBe(at(18));
    await expect(action).resolves.toBeUndefined();
    expect(h.remindersApi['snooze']).toHaveBeenCalledTimes(1);
    expect(h.remindersApi['snooze']).toHaveBeenCalledWith('r2', tomorrow?.until);
    expect(h.service.reminders().later.find((row) => row.key === 'r2')?.dueAt).toBe(tomorrow?.until);
  });

  it('puts the old time back when a snooze fails, marking the row only on a 409', async () => {
    const h = harness();
    h.service.start();
    await settle();
    const api = h.remindersApi['snooze'] as ReturnType<typeof vi.fn>;
    api.mockRejectedValueOnce(new Error('nope'));
    await expect(h.service.snooze('r2', at(9, 1))).rejects.toThrow('nope');
    const row = () => [...h.service.reminders().today, ...h.service.reminders().later].find((item) => item.key === 'r2');
    expect(row()?.dueAt).toBe(at(18));
    expect(row()?.error).toBeNull();
    api.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409 }));
    await expect(h.service.snooze('r2', at(9, 1))).rejects.toThrow('changed');
    expect(row()?.error).toBe('conflict');
  });

  it('undoes a snooze by snoozing back to the original (still future) time', async () => {
    const h = harness();
    const original = at(18);
    h.service.start();
    await settle();
    expect(Date.parse(original)).toBeGreaterThan(NOW.getTime());
    await h.service.snooze('r2', at(9, 1));
    await h.service.snooze('r2', original);
    const row = [...h.service.reminders().today, ...h.service.reminders().later].find((item) => item.key === 'r2');
    expect(row?.dueAt).toBe(original);
    expect(row?.snoozedFrom).toBeNull();
    expect(h.remindersApi['snooze']).toHaveBeenLastCalledWith('r2', original);
  });

  it('rejects snooze when the API has no snooze', async () => {
    const h = harness({ snooze: false });
    await expect(h.service.snooze('r2', at(20))).rejects.toThrow('not available');
  });

  it("remembers or doesn't remember a suggestion at once, and restores it when saving fails", async () => {
    const h = harness();
    h.service.start();
    await settle();
    h.memoryApi.approveCandidate.mockRejectedValueOnce(Object.assign(new Error('down'), { status: 503 }));
    const remember = h.service.remember('m1');
    expect(h.service.memorySuggestions()).toHaveLength(0);
    await expect(remember).rejects.toThrow('down');
    expect(h.service.memorySuggestions()).toHaveLength(1);
    expect(h.service.memorySuggestions()[0].failed).toBe(true);
    await expect(h.service.dontRemember('m1')).resolves.toBeUndefined();
    expect(h.memoryApi.rejectCandidate).toHaveBeenCalledWith('m1', 2, 'Not useful');
    expect(h.service.memorySuggestions()).toHaveLength(0);
  });

  it('builds pick-up, running and briefing views', async () => {
    const h = harness();
    h.service.start();
    await settle();
    expect(h.service.pickUp().chats[0]).toMatchObject({ title: 'Trip packing list', status: 'Ready to continue', href: '/conversation/c-1', pinned: true });
    expect(h.conversations.recentConversations).toHaveBeenCalledWith(2);
    expect(h.service.pickUp().research[0]).toMatchObject({ title: 'Best way to store winter tyres?', status: 'Report ready', href: '/research/res-1' });
    expect(h.service.running().items.map((item) => item.id)).toEqual(['t1']);
    expect(h.service.briefing().state).toBe('not-set-up');
    expect(h.service.schedule()).toMatchObject({ available: false, status: 'disconnected' });
  });

  it('follows the shell live streams and retries them', async () => {
    const h = harness();
    h.service.start();
    await settle();
    expect(h.service.live()).toBe('live');
    h.approvalStore.connectionState.set('unavailable');
    expect(h.service.live()).toBe('paused');
    h.service.retryLive();
    expect(h.approvalStore.retryConnection).toHaveBeenCalled();
    expect(h.notificationStore.retryConnection).toHaveBeenCalled();
    TestBed.flushEffects();
    h.approvalStore.pendingCollection.set({ items: [], nextCursor: null, pendingCount: 1 });
    TestBed.flushEffects();
    await settle();
    expect(h.approvalsApi.list).toHaveBeenCalledTimes(2);
  });

  describe('with the Inbox workspace on the real notification store', () => {
    const unavailable = (): Error => Object.assign(new Error('down'), { status: 503 });

    async function openBoth() {
      const h = harness({ realNotificationStore: true });
      const store = TestBed.inject(NotificationStore);
      await store.refresh();
      h.service.start();
      TestBed.flushEffects();
      await settle();
      return { ...h, store };
    }

    it('keeps Today on a stable unread projection when the workspace changes view', async () => {
      const h = await openBoth();
      h.notificationsApi.list.mockImplementation(async (_cursor, status) => status === 'delivered'
        ? { items: [reminderNote('n1', 'r1'), reminderNote('n2', 'r2')], nextCursor: null, unacknowledgedCount: 2 }
        : { items: [{ ...reminderNote('old', 'r9'), status: 'acknowledged' }], nextCursor: null, unacknowledgedCount: 0 });
      await h.service.reloadUpdates();

      await h.store.setView('history');
      TestBed.flushEffects();
      await settle();

      expect(h.store.collection().items.map((item) => item.id)).toEqual(['old']);
      expect(h.service.updates().map((item) => item.id)).toEqual(['n1', 'n2']);
      expect(h.service.needsYou().unreadCount).toBe(2);
      expect(h.store.unreadTabCount()).toBe(4);
    });

    it('keeps Today projection recovery separate from the active History connection', async () => {
      const h = await openBoth();
      const healthy = h.notificationsApi.list.getMockImplementation()!;
      h.notificationsApi.list.mockImplementation(async (cursor, status) => {
        if (status !== 'delivered') throw unavailable();
        return healthy(cursor, status);
      });

      // History fails: Today's updates are untouched.
      await h.store.setView('history');
      TestBed.flushEffects();
      await settle();
      expect(h.store.errorStatus()).toBe(503);
      expect(h.service.updatesState()).toMatchObject({ status: 'ready', stale: false, errorStatus: null });
      expect(h.service.updates()).toHaveLength(4);

      // Today's retry asks only for unread updates and leaves the History workspace as it is.
      h.notificationsApi.list.mockClear();
      h.service.updatesState().retry();
      await settle();
      expect(h.notificationsApi.list.mock.calls).toEqual([[undefined, 'delivered']]);
      expect(h.store.view()).toBe('history');
      expect(h.store.errorStatus()).toBe(503);

      // And a failure on Today's side is not reported to the workspace.
      h.notificationsApi.list.mockImplementation(healthy);
      await h.store.refresh();
      h.notificationsApi.list.mockRejectedValueOnce(unavailable());
      await h.service.reloadUpdates();
      expect(h.service.updatesState()).toMatchObject({ stale: true, errorStatus: 503 });
      expect(h.store.errorStatus()).toBeNull();
    });
  });
});
