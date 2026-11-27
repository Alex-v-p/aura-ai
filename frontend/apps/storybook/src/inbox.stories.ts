import { applicationConfig } from '@storybook/angular';
import type { Meta, StoryObj } from '@storybook/angular';
import { computed, signal, type EnvironmentProviders, type Provider, type Signal, type Type } from '@angular/core';
import { provideLocationMocks } from '@angular/common/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, withDisabledInitialNavigation, type Params } from '@angular/router';
import { of } from 'rxjs';
import type {
  BriefingNotification, DurableTaskDetail, DurableTaskPage, DurableTaskSummary, Reminder, ReminderApproval, ReminderNotification, TaskCommandReceipt, WorkflowApproval,
  WorkflowApprovalDetail, WorkflowNotification,
} from '@aura/aura-api-client';
import { ApprovalsPageComponent, ApprovalStore, InboxHubTabs, type ApprovalCollection, type ApprovalDetail, type ApprovalSummary, type ApprovalView } from '@aura/aura/governance/approvals';
import { NotificationsPageComponent, NotificationStore, type AcknowledgeAllResult, type NotificationCollection, type NotificationRecord, type NotificationView } from '@aura/aura/automation/notifications';
import { ReminderStore, type ReminderCollection } from '@aura/aura/automation/reminders';
import { TASKS_API, TasksPageComponent, TasksStore, type TaskListQuery, type TasksApi } from '@aura/aura/activity/tasks';
import {
  AuraCalendarApi, CalendarManagementPageComponent, CalendarStore, IntegrationsPageComponent, type CalendarApi, type CalendarConflictPage, type CalendarConflictQueryInput,
  type CalendarConnection, type CalendarEvent, type CalendarEventPage, type CalendarEventQueryInput, type SelectableCalendar,
} from '@aura/aura/integrations/calendar';

/*
 * Redesigned Inbox (Needs you · Updates · Tasks) and Settings › Connections pages.
 * Approvals and Updates use complete fixture stores; Tasks and Calendar run their real stores
 * against fake APIs (TASKS_API, AuraCalendarApi). Nothing here touches the network.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** ISO time relative to now, so "expires in 45 minutes" and Today/Yesterday groups stay true. */
const at = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();

/** An HTTP-style failure: the stores read `status` from what the API rejects with. */
class StoryHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); this.name = 'StoryHttpError'; }
}
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

// ---------------------------------------------------------------------------------------------
// Shared providers
// ---------------------------------------------------------------------------------------------

type AppProvider = Provider | EnvironmentProviders;

/** Links and navigations resolve without leaving the Storybook iframe. */
const baseProviders: AppProvider[] = [provideRouter([{ path: '**', children: [] }], withDisabledInitialNavigation()), provideLocationMocks()];
const withProviders = (...providers: AppProvider[]) => applicationConfig({ providers: [...baseProviders, ...providers] });

function routeFor(params: Params = {}, query: Params = {}): ActivatedRoute {
  const paramMap = convertToParamMap(params);
  const queryParamMap = convertToParamMap(query);
  return { paramMap: of(paramMap), queryParamMap: of(queryParamMap), params: of(params), queryParams: of(query), snapshot: { paramMap, queryParamMap, params, queryParams: query } } as unknown as ActivatedRoute;
}

const renderPage = (component: Type<unknown>, selector: string) => () => ({ template: `<${selector}></${selector}>`, moduleMetadata: { imports: [component] } });

// ---------------------------------------------------------------------------------------------
// Needs you (approvals)
// ---------------------------------------------------------------------------------------------

const seedlingsRequest: ReminderApproval = {
  id: 'approval-seedlings', proposalId: 'proposal-seedlings', runId: 'run-seedlings', conversationId: 'conversation-balcony', toolCallId: 'call-seedlings', toolId: 'reminder.create', toolVersion: 1,
  status: 'pending', executionStatus: 'not_started', version: 1, expiresAt: at(45 * MINUTE), createdAt: at(-20 * MINUTE), updatedAt: at(-20 * MINUTE), decidedAt: null,
};
const yogaRequest: ReminderApproval = {
  ...seedlingsRequest, id: 'approval-yoga', proposalId: 'proposal-yoga', runId: 'run-yoga', conversationId: 'conversation-travel', toolCallId: 'call-yoga', toolId: 'reminder.series.pause',
  expiresAt: at(3 * HOUR), createdAt: at(-1 * HOUR), updatedAt: at(-1 * HOUR),
};
const gardenRequest: WorkflowApproval = {
  id: 'approval-garden', proposalId: 'proposal-garden', origin: 'manual_workflow_instance', runId: null, conversationId: null, toolCallId: null, toolId: 'workflow.owner_approval', toolVersion: 1,
  workflowId: 'workflow-garden', workflowRevisionId: 'revision-garden-3', workflowInstanceId: 'instance-garden-12', workflowStepOrdinal: 2, workflowStepExecutionId: 'execution-garden-12-2',
  status: 'pending', executionStatus: 'not_started', version: 1, expiresAt: at(6 * HOUR), createdAt: at(-2 * HOUR), updatedAt: at(-2 * HOUR), decidedAt: null,
};
const dentistDecided: ReminderApproval = {
  ...seedlingsRequest, id: 'approval-dentist', proposalId: 'proposal-dentist', runId: 'run-dentist', conversationId: 'conversation-dentist', toolCallId: 'call-dentist',
  status: 'approved', executionStatus: 'completed', version: 2, createdAt: at(-4 * HOUR), updatedAt: at(-3 * HOUR), decidedAt: at(-3 * HOUR), expiresAt: at(-2 * HOUR),
};
const newsletterDecided: ReminderApproval = {
  ...seedlingsRequest, id: 'approval-newsletter', proposalId: 'proposal-newsletter', runId: 'run-newsletter', conversationId: 'conversation-newsletter', toolCallId: 'call-newsletter', toolId: 'reminder.cancel',
  status: 'rejected', executionStatus: 'denied', version: 2, createdAt: at(-27 * HOUR), updatedAt: at(-26 * HOUR), decidedAt: at(-26 * HOUR), expiresAt: at(-25 * HOUR),
};
const libraryExpired: ReminderApproval = {
  ...seedlingsRequest, id: 'approval-library', proposalId: 'proposal-library', runId: 'run-library', conversationId: 'conversation-library', toolCallId: 'call-library',
  status: 'expired', executionStatus: 'not_started', version: 2, createdAt: at(-4 * DAY), updatedAt: at(-4 * DAY + HOUR), decidedAt: null, expiresAt: at(-4 * DAY + HOUR),
};

const seedlingsDetail: ApprovalDetail = { ...seedlingsRequest, proposal: { id: 'proposal-seedlings', content: 'Water the tomato seedlings on the balcony', dueAt: at(20 * HOUR) } };
const yogaDetail: ApprovalDetail = {
  ...yogaRequest,
  proposal: { id: 'proposal-yoga', operation: 'series.pause', summary: 'Pause the weekly "Stretch before yoga" reminder while you are travelling.', targetType: 'series', targetId: 'series-yoga', expectedVersion: 4 },
};
const gardenDetail: WorkflowApprovalDetail = {
  ...gardenRequest,
  proposal: {
    workflowId: gardenRequest.workflowId, workflowRevisionId: gardenRequest.workflowRevisionId, workflowInstanceId: gardenRequest.workflowInstanceId, workflowDisplayName: 'Weekly garden log',
    stepOrdinal: 2, stepExecutionId: gardenRequest.workflowStepExecutionId, nextStepKind: 'owner_notification', consequence: 'continue_to_owner_notification',
    consequenceCopy: 'Approve this step to continue to the private notification.', ownerScopeId: 'owner-scope-story', workspaceScopeId: 'workspace-scope-story', origin: 'manual_workflow_instance',
    expiresAt: gardenRequest.expiresAt,
  },
};
const dentistDetail: ApprovalDetail = { ...dentistDecided, proposal: { id: 'proposal-dentist', content: 'Book the dentist check-up', dueAt: at(2 * DAY) } };
const newsletterDetail: ApprovalDetail = {
  ...newsletterDecided,
  proposal: { id: 'proposal-newsletter', operation: 'cancel', summary: 'Cancel the "Read the club newsletter" reminder.', targetType: 'reminder', targetId: 'reminder-newsletter', expectedVersion: 2 },
};
const libraryDetail: ApprovalDetail = { ...libraryExpired, proposal: { id: 'proposal-library', content: 'Return the library books', dueAt: at(-3 * DAY) } };

const waitingApprovals: ReadonlyArray<ApprovalSummary> = [seedlingsRequest, yogaRequest, gardenRequest];
const decidedApprovals: ReadonlyArray<ApprovalSummary> = [dentistDecided, newsletterDecided, libraryExpired];
const approvalDetails: ReadonlyArray<ApprovalDetail> = [seedlingsDetail, yogaDetail, gardenDetail, dentistDetail, newsletterDetail, libraryDetail];

/** Every ApprovalStore member the page, the Inbox hub tabs and the app shell read. */
type ApprovalStoreFixture = Pick<ApprovalStore,
  | 'collection' | 'pendingCollection' | 'selected' | 'loading' | 'loadingMore' | 'detailLoading' | 'detailError' | 'saving' | 'decisionConfirmationApprovalIds' | 'decisionConfirmationRequired'
  | 'notice' | 'errorStatus' | 'retryAvailable' | 'connectionState' | 'view' | 'loadedView' | 'filter' | 'pendingCount' | 'pendingCountReconciled' | 'pendingCountExact' | 'resetEpoch'
  | 'start' | 'stop' | 'retryConnection' | 'refresh' | 'retry' | 'loadMore' | 'inspect' | 'clearDetail' | 'decisionConfirmationRequiredFor' | 'canDecide' | 'approve' | 'reject' | 'setView'
  | 'setFilter' | 'clearNotice' | 'registerSessionResetHandler' | 'resumeAfterAcceptedSession' | 'forConversation' | 'statusLabel' | 'executionLabel' | 'resetSessionState'>;

interface ApprovalFixture {
  readonly waiting?: ReadonlyArray<ApprovalSummary>;
  readonly decided?: ReadonlyArray<ApprovalSummary>;
  readonly view?: ApprovalView;
  /** 'failed' is a load that did not come back (the list shows its error, or the 401/403 block). */
  readonly state?: 'ready' | 'loading' | 'failed';
  readonly notice?: string | null;
  readonly errorStatus?: number | null;
}

const emptyApprovals = (): ApprovalCollection => ({ items: [], nextCursor: null, pendingCount: 0 });

function approvalStore(fixture: ApprovalFixture = {}): ApprovalStoreFixture {
  const state = fixture.state ?? 'ready';
  const waiting = fixture.waiting ?? waitingApprovals;
  const decided = fixture.decided ?? decidedApprovals;
  const pageFor = (view: ApprovalView): ApprovalCollection => {
    if (state !== 'ready') return emptyApprovals();
    const items = view === 'pending' ? waiting : decided;
    return { items, nextCursor: null, pendingCount: items.filter((item) => item.status === 'pending').length };
  };
  const view = signal<ApprovalView>(fixture.view ?? 'pending');
  const collection = signal<ApprovalCollection>(pageFor(view()));
  const pendingCollection = signal<ApprovalCollection>(state === 'ready' ? { items: waiting, nextCursor: null, pendingCount: waiting.length } : emptyApprovals());
  const selected = signal<ApprovalDetail | null>(null);
  const loading = signal(state === 'loading');
  const detailLoading = signal(false);
  const detailError = signal<string | null>(null);
  const saving = signal(false);
  const confirmationIds = signal<ReadonlySet<string>>(new Set<string>());
  const notice = signal<string | null>(fixture.notice ?? null);
  const errorStatus = signal<number | null>(fixture.errorStatus ?? null);
  const loadedView = signal<ApprovalView | null>(state === 'ready' ? view() : null);
  const filter = signal<ReturnType<ApprovalStore['filter']>>(view() === 'pending' ? 'pending' : 'all');
  const pendingCountReconciled = signal(state === 'ready');
  const decisionConfirmationRequiredFor = (id: string): boolean => confirmationIds().has(id);

  const setView = async (next: ApprovalView): Promise<void> => {
    if (view() === next) return;
    view.set(next);
    filter.set(next === 'pending' ? 'pending' : 'all');
    collection.set(pageFor(next));
    loadedView.set(state === 'ready' ? next : null);
  };
  const decide = async (approval: ApprovalSummary, status: 'approved' | 'rejected'): Promise<boolean> => {
    const current = selected();
    if (!current || current.id !== approval.id || current.status !== 'pending') return false;
    const decidedAt = new Date().toISOString();
    selected.set({ ...current, status, executionStatus: status === 'approved' ? 'queued' : 'denied', version: current.version + 1, decidedAt, updatedAt: decidedAt });
    const without = (page: ApprovalCollection): ApprovalCollection => ({ ...page, items: page.items.filter((item) => item.id !== approval.id), pendingCount: Math.max(0, page.pendingCount - 1) });
    pendingCollection.update(without);
    if (view() === 'pending') collection.update(without);
    return true;
  };

  return {
    collection, pendingCollection, selected, loading, loadingMore: signal(false), detailLoading, detailError, saving,
    decisionConfirmationApprovalIds: confirmationIds,
    decisionConfirmationRequired: computed(() => { const open = selected(); return open === null ? confirmationIds().size > 0 : confirmationIds().has(open.id); }),
    notice, errorStatus,
    retryAvailable: computed(() => notice() !== null && errorStatus() !== 401 && errorStatus() !== 403),
    connectionState: signal<ReturnType<ApprovalStore['connectionState']>>(state === 'ready' ? 'live' : 'offline'),
    view, loadedView, filter,
    pendingCount: computed(() => pendingCollection().items.length),
    pendingCountReconciled,
    pendingCountExact: computed(() => pendingCountReconciled() && pendingCollection().nextCursor === null),
    resetEpoch: signal(0),
    start: async () => undefined,
    stop: () => undefined,
    retryConnection: () => undefined,
    refresh: async () => { if (state !== 'ready') return false; collection.set(pageFor(view())); loadedView.set(view()); notice.set(null); errorStatus.set(null); return true; },
    retry: async () => { confirmationIds.set(new Set<string>()); if (state !== 'ready') return false; notice.set(null); errorStatus.set(null); return true; },
    loadMore: async () => undefined,
    inspect: async (id: string) => {
      detailError.set(null);
      const match = approvalDetails.find((item) => item.id === id) ?? null;
      selected.set(match);
      if (!match) { errorStatus.set(404); detailError.set('That approval is no longer available.'); }
      return match;
    },
    clearDetail: () => { selected.set(null); detailLoading.set(false); detailError.set(null); saving.set(false); },
    decisionConfirmationRequiredFor,
    canDecide: (approval: ApprovalSummary) => !decisionConfirmationRequiredFor(approval.id) && approval.status === 'pending' && selected()?.id === approval.id && selected()?.status === 'pending',
    approve: (approval: ApprovalSummary) => decide(approval, 'approved'),
    reject: (approval: ApprovalSummary) => decide(approval, 'rejected'),
    setView,
    setFilter: (next: ReturnType<ApprovalStore['filter']>) => setView(next === 'pending' ? 'pending' : 'history'),
    clearNotice: () => { notice.set(null); errorStatus.set(null); },
    registerSessionResetHandler: () => undefined,
    resumeAfterAcceptedSession: () => undefined,
    forConversation: (conversationId: string) => pendingCollection().items.filter((item) => item.conversationId === conversationId),
    statusLabel: (status: ApprovalSummary['status']) => status[0].toUpperCase() + status.slice(1),
    executionLabel: (status: ApprovalSummary['executionStatus']) => status === 'not_started' ? 'Waiting to run' : status === 'queued' ? 'Queued' : status === 'executing' ? 'Executing' : status === 'completed' ? 'Completed' : status === 'denied' ? 'Denied' : 'Failed',
    resetSessionState: () => undefined,
  };
}

/**
 * The Inbox hub tab strip reads Needs you from ApprovalStore; Updates is normally connected by the
 * real NotificationStore's constructor, so the fixture connects it here.
 */
function inboxProviders(approvals: ApprovalStoreFixture, unread: Signal<number | null>): Provider[] {
  return [
    { provide: ApprovalStore, useValue: approvals },
    { provide: InboxHubTabs, useFactory: () => { const hub = new InboxHubTabs(); hub.connectUnreadCount(unread); return hub; } },
  ];
}
const needsYou = (fixture: ApprovalFixture = {}, route: ActivatedRoute = routeFor()) => withProviders({ provide: ActivatedRoute, useValue: route }, ...inboxProviders(approvalStore(fixture), signal(2)));

// ---------------------------------------------------------------------------------------------
// Updates (notifications)
// ---------------------------------------------------------------------------------------------

const seedlingsReminder: Reminder = {
  id: 'reminder-seedlings', content: 'Water the tomato seedlings on the balcony', dueAt: at(-35 * MINUTE), status: 'fired', version: 2,
  createdAt: at(-2 * DAY), updatedAt: at(-35 * MINUTE), firedAt: at(-35 * MINUTE), completedAt: null, canceledAt: null,
};
const libraryReminder: Reminder = {
  id: 'reminder-library', content: 'Return the library books', dueAt: at(-4 * DAY), status: 'completed', version: 3,
  createdAt: at(-6 * DAY), updatedAt: at(-4 * DAY + HOUR), firedAt: at(-4 * DAY), completedAt: at(-4 * DAY + HOUR), canceledAt: null,
};
const storyReminders: ReadonlyArray<Reminder> = [seedlingsReminder, libraryReminder];

const seedlingsUpdate: ReminderNotification = {
  id: 'notification-seedlings', reminderId: seedlingsReminder.id, status: 'delivered', version: 1,
  createdAt: at(-35 * MINUTE), updatedAt: at(-35 * MINUTE), deliveredAt: at(-35 * MINUTE), acknowledgedAt: null,
};
const briefingUpdate: BriefingNotification = {
  id: 'notification-briefing', briefingScheduleId: 'briefing-morning', briefingOccurrenceId: 'occurrence-today', briefingResultId: 'result-today', status: 'delivered', version: 1,
  createdAt: at(-3 * HOUR), updatedAt: at(-3 * HOUR), deliveredAt: at(-3 * HOUR), acknowledgedAt: null,
};
const gardenUpdate: WorkflowNotification = {
  id: 'notification-garden', workflowId: 'workflow-garden', workflowRevisionId: 'revision-garden-3', workflowInstanceId: 'instance-garden-11', workflowStepOrdinal: 3,
  workflowStepExecutionId: 'execution-garden-11-3', workflowResultId: 'result-garden-11', status: 'acknowledged', version: 2,
  createdAt: at(-26 * HOUR), updatedAt: at(-25 * HOUR), deliveredAt: at(-26 * HOUR), acknowledgedAt: at(-25 * HOUR),
};
const libraryUpdate: ReminderNotification = {
  id: 'notification-library', reminderId: libraryReminder.id, status: 'acknowledged', version: 2,
  createdAt: at(-4 * DAY), updatedAt: at(-4 * DAY + HOUR), deliveredAt: at(-4 * DAY), acknowledgedAt: at(-4 * DAY + HOUR),
};
const storyUpdates: ReadonlyArray<NotificationRecord> = [seedlingsUpdate, briefingUpdate, gardenUpdate, libraryUpdate];

/** Every NotificationStore member the Updates page and the app shell read. */
type NotificationStoreFixture = Pick<NotificationStore,
  | 'collection' | 'selected' | 'loading' | 'detailLoading' | 'detailError' | 'detailErrorStatus' | 'saving' | 'notice' | 'errorStatus' | 'connectionState' | 'view' | 'loadedView'
  | 'filter' | 'unreadCollection' | 'unreadLoaded' | 'unreadCount' | 'unreadTabCount' | 'resetEpoch' | 'markAllRunning' | 'markAllProgress' | 'markAllResult'
  | 'start' | 'stop' | 'retryConnection' | 'refresh' | 'loadMore' | 'inspect' | 'clearDetail' | 'acknowledge' | 'clearNotice' | 'setView' | 'setFilter' | 'markAllRead'
  | 'clearMarkAllResult' | 'refreshUnreadProjection' | 'registerSessionResetHandler' | 'resetSessionState' | 'resumeAfterAcceptedSession'>;

interface UpdatesFixture {
  readonly updates?: ReadonlyArray<NotificationRecord>;
  readonly state?: 'ready' | 'loading' | 'failed';
  readonly notice?: string | null;
  readonly errorStatus?: number | null;
}

const emptyUpdates = (): NotificationCollection => ({ items: [], nextCursor: null, unacknowledgedCount: 0 });

function notificationStore(fixture: UpdatesFixture = {}): NotificationStoreFixture {
  const state = fixture.state ?? 'ready';
  let all: ReadonlyArray<NotificationRecord> = state === 'ready' ? [...(fixture.updates ?? storyUpdates)].sort((left, right) => right.deliveredAt.localeCompare(left.deliveredAt)) : [];
  const pageFor = (view: NotificationView): NotificationCollection => state !== 'ready' ? emptyUpdates() : {
    items: view === 'unread' ? all.filter((item) => item.status === 'delivered') : all,
    nextCursor: null,
    unacknowledgedCount: all.filter((item) => item.status === 'delivered').length,
  };
  const view = signal<NotificationView>('unread');
  const collection = signal<NotificationCollection>(pageFor('unread'));
  const unreadCollection = signal<NotificationCollection | null>(state === 'ready' ? pageFor('unread') : null);
  const loadedView = signal<NotificationView | null>(state === 'ready' ? 'unread' : null);
  const filter = signal<ReturnType<NotificationStore['filter']>>('delivered');
  const selected = signal<NotificationRecord | null>(null);
  const detailLoading = signal(false);
  const detailError = signal<string | null>(null);
  const detailErrorStatus = signal<number | null>(null);
  const saving = signal(false);
  const notice = signal<string | null>(fixture.notice ?? null);
  const errorStatus = signal<number | null>(fixture.errorStatus ?? null);
  const markAllRunning = signal(false);
  const markAllResult = signal<AcknowledgeAllResult | null>(null);
  const publish = (): void => { collection.set(pageFor(view())); if (state === 'ready') unreadCollection.set(pageFor('unread')); };
  const markRead = (item: NotificationRecord, when: string): NotificationRecord => item.status === 'acknowledged' ? item : { ...item, status: 'acknowledged', version: item.version + 1, acknowledgedAt: when, updatedAt: when };

  const setView = async (next: NotificationView): Promise<void> => {
    if (view() === next) return;
    view.set(next);
    filter.set(next === 'unread' ? 'delivered' : 'all');
    collection.set(pageFor(next));
    loadedView.set(state === 'ready' ? next : null);
  };

  return {
    collection, selected, loading: signal(state === 'loading'), detailLoading, detailError, detailErrorStatus, saving, notice, errorStatus,
    connectionState: signal<ReturnType<NotificationStore['connectionState']>>(state === 'ready' ? 'live' : 'offline'),
    view, loadedView, filter, unreadCollection,
    unreadLoaded: computed(() => unreadCollection() !== null),
    unreadCount: computed(() => collection().unacknowledgedCount),
    unreadTabCount: computed(() => unreadCollection()?.unacknowledgedCount ?? null),
    resetEpoch: signal(0),
    markAllRunning,
    markAllProgress: signal<ReturnType<NotificationStore['markAllProgress']>>(null),
    markAllResult,
    start: async () => undefined,
    stop: () => undefined,
    retryConnection: () => undefined,
    refresh: async () => { if (state !== 'ready') return false; publish(); loadedView.set(view()); return true; },
    loadMore: async () => undefined,
    inspect: async (id: string) => {
      detailError.set(null); detailErrorStatus.set(null);
      const match = all.find((item) => item.id === id) ?? null;
      selected.set(match);
      if (!match) { detailError.set("That update couldn't be loaded."); detailErrorStatus.set(404); }
      return match;
    },
    clearDetail: () => { selected.set(null); detailLoading.set(false); detailError.set(null); detailErrorStatus.set(null); saving.set(false); },
    acknowledge: async (notification: NotificationRecord) => {
      const updated = markRead(notification, new Date().toISOString());
      all = all.map((item) => item.id === updated.id ? updated : item);
      if (selected()?.id === updated.id) selected.set(updated);
      publish();
      return true;
    },
    clearNotice: () => { notice.set(null); errorStatus.set(null); },
    setView,
    setFilter: (next: ReturnType<NotificationStore['filter']>) => setView(next === 'acknowledged' ? 'history' : 'unread'),
    markAllRead: async () => {
      const total = all.filter((item) => item.status === 'delivered').length;
      const when = new Date().toISOString();
      all = all.map((item) => markRead(item, when));
      const open = selected();
      if (open) selected.set(all.find((item) => item.id === open.id) ?? open);
      publish();
      const result: AcknowledgeAllResult = { total, acknowledged: total, skipped: 0, failed: 0, aborted: false, firstErrorStatus: null };
      markAllResult.set(result);
      return result;
    },
    clearMarkAllResult: () => markAllResult.set(null),
    refreshUnreadProjection: async () => { if (state !== 'ready') return false; unreadCollection.set(pageFor('unread')); return true; },
    registerSessionResetHandler: () => undefined,
    resetSessionState: () => undefined,
    resumeAfterAcceptedSession: () => undefined,
  };
}

/** Every ReminderStore member the Updates page reads (row titles, the reminder in the panel). */
type ReminderStoreFixture = Pick<ReminderStore,
  'upcoming' | 'history' | 'selected' | 'loading' | 'detailLoading' | 'detailError' | 'saving' | 'notice' | 'errorStatus' | 'load' | 'inspect' | 'complete' | 'clearDetail'>;

function reminderStore(): ReminderStoreFixture {
  const selected = signal<Reminder | null>(null);
  const saving = signal(false);
  return {
    upcoming: signal<ReminderCollection>({ items: storyReminders.filter((item) => item.status === 'scheduled' || item.status === 'fired'), nextCursor: null }),
    history: signal<ReminderCollection>({ items: storyReminders.filter((item) => item.status === 'completed' || item.status === 'canceled'), nextCursor: null }),
    selected, loading: signal(false), detailLoading: signal(false), detailError: signal<string | null>(null), saving, notice: signal<string | null>(null), errorStatus: signal<number | null>(null),
    load: async () => undefined,
    inspect: async (id: string) => { const match = storyReminders.find((item) => item.id === id) ?? null; selected.set(match); return match; },
    complete: async (reminder: Reminder) => {
      const when = new Date().toISOString();
      selected.set({ ...reminder, status: 'completed', version: reminder.version + 1, completedAt: when, updatedAt: when });
      return true;
    },
    clearDetail: () => selected.set(null),
  };
}

function updates(fixture: UpdatesFixture = {}, route: ActivatedRoute = routeFor()) {
  const store = notificationStore(fixture);
  return withProviders(
    { provide: ActivatedRoute, useValue: route },
    { provide: NotificationStore, useValue: store },
    { provide: ReminderStore, useValue: reminderStore() },
    ...inboxProviders(approvalStore(), store.unreadTabCount),
  );
}

// ---------------------------------------------------------------------------------------------
// Tasks (real TasksStore over a fake TASKS_API)
// ---------------------------------------------------------------------------------------------

const heatPumpTask: DurableTaskDetail = {
  id: 'task-heat-pumps', sourceKind: 'research', sourceId: 'b7c1e0a2-4d3f-4a8e-9c21-5f6a7b8c9d01', sourceVersion: 4, status: 'running', sourceStatus: 'fetching', sourceOutcome: null,
  stage: 'fetching', progress: 0.4, capabilities: { canCancel: true, canRetry: false, hasSourceDetail: true }, routeKey: 'research_detail',
  createdAt: at(-12 * MINUTE), updatedAt: at(-1 * MINUTE), displayLabel: 'Compare heat pump models for a small flat', failureClass: null, recoveryAction: null, artifactRefs: [],
};
const gardenRunTask: DurableTaskDetail = {
  id: 'task-garden-run', sourceKind: 'workflow_instance', sourceId: 'c2d3e4f5-a6b7-4c8d-9e0f-1a2b3c4d5e6f', sourceVersion: 3, status: 'waiting', sourceStatus: 'awaiting_approval', sourceOutcome: null,
  stage: 'owner_approval', progress: null, capabilities: { canCancel: true, canRetry: false, hasSourceDetail: false }, routeKey: 'workflow_instance_detail',
  createdAt: at(-2 * HOUR), updatedAt: at(-2 * HOUR), displayLabel: 'Weekly garden log', failureClass: null, recoveryAction: null, artifactRefs: [],
};
const trainTimesTask: DurableTaskDetail = {
  id: 'task-train-times', sourceKind: 'research', sourceId: 'd4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f70', sourceVersion: 6, status: 'failed', sourceStatus: 'failed', sourceOutcome: 'timeout',
  stage: 'fetching', progress: null, capabilities: { canCancel: false, canRetry: true, hasSourceDetail: true }, routeKey: 'research_detail',
  createdAt: at(-5 * HOUR), updatedAt: at(-4 * HOUR), displayLabel: 'Find weekend train times to the coast', failureClass: 'timeout', recoveryAction: null, artifactRefs: [],
};
const leaseTask: DurableTaskDetail = {
  id: 'task-lease', sourceKind: 'document_processing', sourceId: 'e5f6a7b8-c9d0-4e1f-9a2b-3c4d5e6f7081', sourceVersion: 5, status: 'completed', sourceStatus: 'ready', sourceOutcome: 'succeeded',
  stage: null, progress: 1, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: true }, routeKey: 'document_detail',
  createdAt: at(-26 * HOUR), updatedAt: at(-25 * HOUR), displayLabel: 'Reading "Flat lease 2026.pdf"', failureClass: null, recoveryAction: null, artifactRefs: [],
};
const briefingTask: DurableTaskDetail = {
  id: 'task-briefing', sourceKind: 'briefing_occurrence', sourceId: 'f6a7b8c9-d0e1-4f2a-8b3c-4d5e6f708192', sourceVersion: 3, status: 'completed', sourceStatus: 'delivered', sourceOutcome: 'succeeded',
  stage: null, progress: 1, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: false }, routeKey: 'briefing_occurrence_detail',
  createdAt: at(-3 * HOUR - 5 * MINUTE), updatedAt: at(-3 * HOUR), displayLabel: 'Morning briefing', failureClass: null, recoveryAction: null, artifactRefs: [{ artifactId: 'artifact-briefing-today' }],
};
const reindexTask: DurableTaskDetail = {
  id: 'task-reindex', sourceKind: 'memory_reindex', sourceId: 'a7b8c9d0-e1f2-4a3b-9c4d-5e6f708192a3', sourceVersion: 2, status: 'canceled', sourceStatus: 'canceled', sourceOutcome: 'canceled',
  stage: null, progress: null, capabilities: { canCancel: false, canRetry: false, hasSourceDetail: false }, routeKey: 'memory_reindex_detail',
  createdAt: at(-3 * DAY), updatedAt: at(-3 * DAY + 10 * MINUTE), displayLabel: null, failureClass: null, recoveryAction: null, artifactRefs: [],
};
const storyTasks: ReadonlyArray<DurableTaskDetail> = [heatPumpTask, gardenRunTask, trainTimesTask, leaseTask, briefingTask, reindexTask];

/** The list endpoint returns summaries only (no displayLabel). */
function taskSummary(detail: DurableTaskDetail): DurableTaskSummary {
  const { id, sourceKind, sourceId, sourceVersion, status, sourceStatus, sourceOutcome, stage, progress, capabilities, routeKey, createdAt, updatedAt } = detail;
  return { id, sourceKind, sourceId, sourceVersion, status, sourceStatus, sourceOutcome, stage, progress, capabilities, routeKey, createdAt, updatedAt };
}

interface TasksFixture {
  readonly tasks?: ReadonlyArray<DurableTaskDetail>;
  readonly list?: 'ready' | 'loading' | 'failed' | 'forbidden';
}

function tasksApi(fixture: TasksFixture = {}): TasksApi {
  const rows = fixture.tasks ?? storyTasks;
  const list = fixture.list ?? 'ready';
  const receipt = (taskId: string, command: TaskCommandReceipt['command'], version: number): Promise<TaskCommandReceipt> => Promise.resolve({ taskId, command, state: 'accepted', sourceVersion: version + 1 });
  return {
    clearSession: () => undefined,
    list: (query?: TaskListQuery): Promise<DurableTaskPage> => {
      if (list === 'loading') return never<DurableTaskPage>();
      if (list === 'failed') return Promise.reject(new StoryHttpError(503, 'Tasks are temporarily unavailable.'));
      if (list === 'forbidden') return Promise.reject(new StoryHttpError(403, 'Forbidden'));
      const items = rows.filter((task) => !query?.status || task.status === query.status).map(taskSummary);
      return Promise.resolve({ items, nextCursor: null });
    },
    get: (id: string) => {
      const match = rows.find((task) => task.id === id);
      return match ? Promise.resolve(match) : Promise.reject(new StoryHttpError(404, 'Not found'));
    },
    cancel: (id: string, version: number) => receipt(id, 'cancel', version),
    retry: (id: string, version: number) => receipt(id, 'retry', version),
    subscribe: (_id, _lastEventId, _onEvent, onState) => { onState?.('connected'); return () => undefined; },
  };
}

function tasks(fixture: TasksFixture = {}, route: ActivatedRoute = routeFor()) {
  const known = fixture.tasks ?? storyTasks;
  return withProviders(
    { provide: ActivatedRoute, useValue: route },
    { provide: TASKS_API, useValue: tasksApi(fixture) },
    {
      provide: TasksStore,
      // Names the owner has seen before (the store learns them from opened tasks).
      useFactory: () => { const store = new TasksStore(); store.taskLabels.set(new Map(known.flatMap((task) => task.displayLabel ? [[task.id, task.displayLabel] as const] : []))); return store; },
    },
    ...inboxProviders(approvalStore(), signal(2)),
  );
}

// ---------------------------------------------------------------------------------------------
// Settings › Connections (real CalendarStore over a fake AuraCalendarApi)
// ---------------------------------------------------------------------------------------------

const storyCalendars: ReadonlyArray<SelectableCalendar> = [
  { id: 'cal-personal', displayName: 'Personal', timeZone: 'Europe/Brussels', selected: true, discoveredAt: at(-30 * DAY) },
  { id: 'cal-work', displayName: 'Work', timeZone: 'Europe/Brussels', selected: true, discoveredAt: at(-30 * DAY) },
  { id: 'cal-family', displayName: 'Family', timeZone: 'Europe/Brussels', selected: false, discoveredAt: at(-30 * DAY) },
  { id: 'cal-holidays', displayName: 'Public holidays', timeZone: 'Europe/Brussels', selected: false, discoveredAt: at(-30 * DAY) },
];

const connectedConnection: CalendarConnection = {
  status: 'connected', readsEnabled: true, selectedCalendarCount: 2, connectedAt: at(-30 * DAY), updatedAt: at(-10 * MINUTE), lastError: null, availableActions: ['disconnect'],
};
const reconnectConnection: CalendarConnection = {
  status: 'reauthorization_required', readsEnabled: false, selectedCalendarCount: 2, connectedAt: at(-30 * DAY), updatedAt: at(-2 * HOUR),
  lastError: { category: 'provider_auth', message: 'Google stopped accepting Aura\'s access.', retryable: false, recoveryAction: 'reauthorize', occurredAt: at(-2 * HOUR) },
  availableActions: ['reauthorize', 'disconnect'],
};
const disconnectedConnection: CalendarConnection = {
  status: 'disconnected', readsEnabled: false, selectedCalendarCount: 0, connectedAt: null, updatedAt: at(-1 * DAY), lastError: null, availableActions: ['connect'],
};

/** Calendar date (YYYY-MM-DD) of an instant in a time zone. */
function dateIn(instant: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
}

function agendaFor(input: CalendarEventQueryInput): ReadonlyArray<CalendarEvent> {
  const start = Date.parse(input.rangeStart);
  const day = dateIn(start + 12 * HOUR, input.displayTimeZone);
  const nextDay = new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  const timed = (id: string, calendarId: string, title: string, fromHour: number, toHour: number, location: string | null, eventTimeZone = input.displayTimeZone): CalendarEvent => ({
    kind: 'timed', id, calendarId, title, description: null, location, availability: 'busy', startInstant: new Date(start + fromHour * HOUR).toISOString(), endInstant: new Date(start + toHour * HOUR).toISOString(),
    eventTimeZone, displayTimeZone: input.displayTimeZone, spansMultipleDays: false,
  });
  const events: CalendarEvent[] = [
    { kind: 'all_day', id: 'event-bins', calendarId: 'cal-personal', title: 'Recycling collection', description: null, location: null, availability: 'free', startDate: day, endDateExclusive: nextDay, eventTimeZone: input.displayTimeZone, displayTimeZone: input.displayTimeZone, spansMultipleDays: false },
    timed('event-dentist', 'cal-personal', 'Dentist check-up', 9, 10, 'Rue de la Loi 12'),
    timed('event-planning', 'cal-work', 'Quarterly planning with the design team', 9.5, 11, 'Room 3B'),
    timed('event-call', 'cal-work', 'Call with the Lisbon office', 14, 14.5, null, 'Europe/Lisbon'),
    timed('event-swim', 'cal-family', 'Swimming lesson', 17.5, 18.5, 'Municipal pool'),
  ];
  return events.filter((event) => input.calendarIds.includes(event.calendarId));
}

interface CalendarFixture {
  readonly connection?: CalendarConnection | 'loading' | 'failed' | 'forbidden';
  readonly calendars?: ReadonlyArray<SelectableCalendar>;
}

function calendarApi(fixture: CalendarFixture = {}): CalendarApi {
  const connection = fixture.connection ?? connectedConnection;
  const calendars = fixture.calendars ?? storyCalendars;
  let selection: ReadonlyArray<string> = calendars.filter((item) => item.selected).map((item) => item.id);
  let version = 3;
  return {
    getConnection: () => {
      if (connection === 'loading') return never<CalendarConnection>();
      if (connection === 'failed') return Promise.reject(new StoryHttpError(503, 'Service unavailable'));
      if (connection === 'forbidden') return Promise.reject(new StoryHttpError(403, 'Forbidden'));
      return Promise.resolve(connection);
    },
    // Google's consent page can't open inside Storybook, so Connect and Reconnect stay on "Opening Google…".
    startConnection: () => never(),
    reauthorizeConnection: () => never(),
    completeConnectionCallback: () => Promise.resolve(connectedConnection),
    disconnectConnection: () => Promise.resolve(disconnectedConnection),
    listCalendars: () => Promise.resolve({ items: calendars.map((item) => ({ ...item, selected: selection.includes(item.id) })), nextCursor: null, selectionVersion: version, observedAt: at(-5 * MINUTE) }),
    replaceSelection: (calendarIds: ReadonlyArray<string>) => { selection = [...calendarIds]; version += 1; return Promise.resolve({ calendarIds: selection, version, updatedAt: new Date().toISOString() }); },
    queryEvents: (input: CalendarEventQueryInput): Promise<CalendarEventPage> => Promise.resolve({
      rangeStart: input.rangeStart, rangeEnd: input.rangeEnd, displayTimeZone: input.displayTimeZone, items: agendaFor(input), nextCursor: null, partial: false, warnings: [], retrievedAt: new Date().toISOString(),
    }),
    queryConflicts: (input: CalendarConflictQueryInput): Promise<CalendarConflictPage> => {
      const start = Date.parse(input.rangeStart);
      const overlaps = input.calendarIds.includes('cal-personal') && input.calendarIds.includes('cal-work');
      return Promise.resolve({
        rangeStart: input.rangeStart, rangeEnd: input.rangeEnd, displayTimeZone: input.displayTimeZone, nextCursor: null, partial: false, warnings: [], evaluatedAt: new Date().toISOString(),
        items: overlaps ? [{ left: { eventId: 'event-dentist', calendarId: 'cal-personal' }, right: { eventId: 'event-planning', calendarId: 'cal-work' }, relationship: 'overlaps', overlapStart: new Date(start + 9.5 * HOUR).toISOString(), overlapEnd: new Date(start + 10 * HOUR).toISOString() }] : [],
      });
    },
    clearSession: () => undefined,
  };
}

const connections = (fixture: CalendarFixture = {}) => withProviders({ provide: AuraCalendarApi, useValue: calendarApi(fixture) }, CalendarStore);

// ---------------------------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------------------------

const meta: Meta<ApprovalsPageComponent> = {
  title: 'Aura/Redesign/Inbox and Connections',
  component: ApprovalsPageComponent,
  parameters: { layout: 'fullscreen' },
};
export default meta;
type NeedsYouStory = StoryObj<ApprovalsPageComponent>;
type PageStory = StoryObj;

const renderApprovals = renderPage(ApprovalsPageComponent, 'aura-approvals-page');
const renderUpdates = renderPage(NotificationsPageComponent, 'aura-notifications-page');
const renderTasks = renderPage(TasksPageComponent, 'aura-tasks-page');
const renderIntegrations = renderPage(IntegrationsPageComponent, 'aura-integrations-page');
const renderCalendar = renderPage(CalendarManagementPageComponent, 'aura-calendar-management-page');

// Inbox › Needs you
export const NeedsYouLoaded: NeedsYouStory = { name: 'Needs you · waiting', render: renderApprovals, decorators: [needsYou()] };
export const NeedsYouDecided: NeedsYouStory = { name: 'Needs you · decided', render: renderApprovals, decorators: [needsYou({ view: 'history' })] };
export const NeedsYouEmpty: NeedsYouStory = { name: 'Needs you · nothing waiting', render: renderApprovals, decorators: [needsYou({ waiting: [] })] };
export const NeedsYouLoading: NeedsYouStory = { name: 'Needs you · loading', render: renderApprovals, decorators: [needsYou({ state: 'loading' })] };
export const NeedsYouError: NeedsYouStory = { name: 'Needs you · load failed', render: renderApprovals, decorators: [needsYou({ state: 'failed', notice: 'Approvals are temporarily unavailable.', errorStatus: 503 })] };
export const NeedsYouNoPermission: NeedsYouStory = { name: 'Needs you · no permission (403)', render: renderApprovals, decorators: [needsYou({ state: 'failed', notice: 'You do not have permission to view approvals.', errorStatus: 403 })] };
export const NeedsYouDetail: NeedsYouStory = { name: 'Needs you · request panel open', render: renderApprovals, decorators: [needsYou({}, routeFor({ id: seedlingsRequest.id }))] };

// Inbox › Updates
export const UpdatesLoaded: PageStory = { name: 'Updates · unread', render: renderUpdates, decorators: [updates()] };
export const UpdatesEmpty: PageStory = { name: 'Updates · all caught up', render: renderUpdates, decorators: [updates({ updates: [gardenUpdate, libraryUpdate] })] };
export const UpdatesLoading: PageStory = { name: 'Updates · loading', render: renderUpdates, decorators: [updates({ state: 'loading' })] };
export const UpdatesError: PageStory = { name: 'Updates · load failed', render: renderUpdates, decorators: [updates({ state: 'failed', notice: 'Updates are unavailable right now.', errorStatus: 503 })] };
export const UpdatesNoPermission: PageStory = { name: 'Updates · no permission (403)', render: renderUpdates, decorators: [updates({ state: 'failed', notice: "You can't see these updates.", errorStatus: 403 })] };
export const UpdatesDetail: PageStory = { name: 'Updates · update panel open', render: renderUpdates, decorators: [updates({}, routeFor({ id: seedlingsUpdate.id }))] };

// Inbox › Tasks (Tasks has no separate 403 state: 401 and 403 both show "Your session ended")
export const TasksLoaded: PageStory = { name: 'Tasks · running, failed and done', render: renderTasks, decorators: [tasks()] };
export const TasksEmpty: PageStory = { name: 'Tasks · no tasks yet', render: renderTasks, decorators: [tasks({ tasks: [] })] };
export const TasksLoading: PageStory = { name: 'Tasks · loading', render: renderTasks, decorators: [tasks({ list: 'loading' })] };
export const TasksError: PageStory = { name: 'Tasks · load failed', render: renderTasks, decorators: [tasks({ list: 'failed' })] };
export const TasksSignedOut: PageStory = { name: 'Tasks · session ended (403)', render: renderTasks, decorators: [tasks({ list: 'forbidden' })] };
export const TasksDetail: PageStory = { name: 'Tasks · task drawer open', render: renderTasks, decorators: [tasks({}, routeFor({ id: heatPumpTask.id }))] };

// Settings › Connections
export const ConnectionsLoaded: PageStory = { name: 'Connections · calendar connected', render: renderIntegrations, decorators: [connections()] };
export const ConnectionsEmpty: PageStory = { name: 'Connections · not connected', render: renderIntegrations, decorators: [connections({ connection: disconnectedConnection })] };
export const ConnectionsLoading: PageStory = { name: 'Connections · loading', render: renderIntegrations, decorators: [connections({ connection: 'loading' })] };
export const ConnectionsError: PageStory = { name: 'Connections · load failed', render: renderIntegrations, decorators: [connections({ connection: 'failed' })] };
export const ConnectionsNoPermission: PageStory = { name: 'Connections · no permission (403)', render: renderIntegrations, decorators: [connections({ connection: 'forbidden' })] };
export const ConnectionsNeedsReconnect: PageStory = { name: 'Connections · needs reconnect', render: renderIntegrations, decorators: [connections({ connection: reconnectConnection })] };

// Settings › Connections › Google Calendar
export const CalendarConnected: PageStory = { name: 'Google Calendar · connected', render: renderCalendar, decorators: [connections()] };
export const CalendarNeedsReconnect: PageStory = { name: 'Google Calendar · needs reconnect', render: renderCalendar, decorators: [connections({ connection: reconnectConnection })] };
export const CalendarEmpty: PageStory = { name: 'Google Calendar · no calendars found', render: renderCalendar, decorators: [connections({ calendars: [] })] };
export const CalendarLoading: PageStory = { name: 'Google Calendar · loading', render: renderCalendar, decorators: [connections({ connection: 'loading' })] };
export const CalendarError: PageStory = { name: 'Google Calendar · load failed', render: renderCalendar, decorators: [connections({ connection: 'failed' })] };
export const CalendarNoPermission: PageStory = { name: 'Google Calendar · no permission (403)', render: renderCalendar, decorators: [connections({ connection: 'forbidden' })] };
