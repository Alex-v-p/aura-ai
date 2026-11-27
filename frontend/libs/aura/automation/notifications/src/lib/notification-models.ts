import type { Notification, NotificationAcknowledgeAllRequest, NotificationBulkAcknowledgement, NotificationLifecycleEvent, NotificationPage, NotificationStatus, WorkflowNotification } from '@aura/aura-api-client';

export type NotificationRecord = Notification;
export type NotificationEvent = NotificationLifecycleEvent;
export type { NotificationPage, NotificationStatus };

export type NotificationCollection = NotificationPage;
export type NotificationView = 'unread' | 'history';

/**
 * Source-neutral browser projection for the generated notification union.
 *
 * The generated client remains the transport authority.  This projection is
 * deliberately content-free and exists only so legacy reminder responses can
 * be consumed while the additive `source` field rolls through the API.
 */
export type NotificationSourceView =
  | { readonly kind: 'reminder'; readonly reminderId: string }
  | { readonly kind: 'briefing'; readonly briefingScheduleId: string; readonly briefingOccurrenceId: string; readonly briefingResultId: string; readonly destination: 'briefing_result' }
  | { readonly kind: 'workflow'; readonly workflowId: string; readonly workflowRevisionId: string; readonly workflowInstanceId: string; readonly workflowStepOrdinal: number; readonly workflowStepExecutionId: string; readonly workflowResultId: string };

function isBoundedIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160;
}

/** Returns the closed source union, accepting the pre-union reminder shape. */
export function notificationSource(notification: NotificationRecord): NotificationSourceView | null {
  if (isWorkflowNotification(notification)) {
    return { kind: 'workflow', workflowId: notification.workflowId, workflowRevisionId: notification.workflowRevisionId, workflowInstanceId: notification.workflowInstanceId, workflowStepOrdinal: notification.workflowStepOrdinal, workflowStepExecutionId: notification.workflowStepExecutionId, workflowResultId: notification.workflowResultId };
  }
  const source = (notification as unknown as { readonly source?: unknown }).source;
  if (source && typeof source === 'object') {
    const candidate = source as { readonly kind?: unknown; readonly reminderId?: unknown; readonly briefingScheduleId?: unknown; readonly briefingOccurrenceId?: unknown; readonly briefingResultId?: unknown; readonly destination?: unknown };
    if (candidate.kind === 'reminder' && isBoundedIdentifier(candidate.reminderId)) return { kind: 'reminder', reminderId: candidate.reminderId };
    if (candidate.kind === 'briefing' && isBoundedIdentifier(candidate.briefingScheduleId) && isBoundedIdentifier(candidate.briefingOccurrenceId) && isBoundedIdentifier(candidate.briefingResultId) && candidate.destination === 'briefing_result') {
      return briefingSource(candidate.briefingScheduleId, candidate.briefingOccurrenceId, candidate.briefingResultId);
    }
  }
  const briefingResultId = (notification as unknown as { readonly briefingResultId?: unknown }).briefingResultId;
  const briefingScheduleId = (notification as unknown as { readonly briefingScheduleId?: unknown }).briefingScheduleId;
  const briefingOccurrenceId = (notification as unknown as { readonly briefingOccurrenceId?: unknown }).briefingOccurrenceId;
  if (isBoundedIdentifier(briefingScheduleId) && isBoundedIdentifier(briefingOccurrenceId) && isBoundedIdentifier(briefingResultId)) return briefingSource(briefingScheduleId, briefingOccurrenceId, briefingResultId);
  const legacyReminderId = (notification as unknown as { readonly reminderId?: unknown }).reminderId;
  return isBoundedIdentifier(legacyReminderId) ? { kind: 'reminder', reminderId: legacyReminderId } : null;
}

export function isWorkflowNotification(notification: NotificationRecord): notification is WorkflowNotification {
  return 'workflowId' in notification && typeof notification.workflowId === 'string';
}

export function notificationWorkflow(notification: NotificationRecord): Extract<NotificationSourceView, { readonly kind: 'workflow' }> | null {
  const source = notificationSource(notification);
  return source?.kind === 'workflow' ? source : null;
}

/** Keeps the canonical route lineage available to the feature while retaining
 * the compact source projection's historical enumerable shape. */
function briefingSource(scheduleId: string, occurrenceId: string, resultId: string): Extract<NotificationSourceView, { readonly kind: 'briefing' }> {
  const source = { kind: 'briefing' as const, briefingResultId: resultId, destination: 'briefing_result' as const } as Extract<NotificationSourceView, { readonly kind: 'briefing' }> & { briefingScheduleId: string; briefingOccurrenceId: string };
  Object.defineProperties(source, { briefingScheduleId: { value: scheduleId, enumerable: false }, briefingOccurrenceId: { value: occurrenceId, enumerable: false } });
  return source;
}

export function notificationReminderId(notification: NotificationRecord): string | null {
  const source = notificationSource(notification);
  return source?.kind === 'reminder' ? source.reminderId : null;
}

export function notificationBriefingResult(notification: NotificationRecord): Extract<NotificationSourceView, { readonly kind: 'briefing' }> | null {
  const source = notificationSource(notification);
  return source?.kind === 'briefing' ? source : null;
}

export type NotificationMutationToken = Readonly<{ session: number; mutation: number; detail: number; detailKey: string; notificationId: string }>;
/** Small executable boundary for delayed acknowledgement responses. */
export class NotificationMutationGuard {
  private session = 0;
  private mutation = 0;
  private detail = 0;
  private detailKey = '';
  begin(notificationId: string): NotificationMutationToken { return { session: this.session, mutation: ++this.mutation, detail: this.detail, detailKey: this.detailKey, notificationId }; }
  routeChanged(id: string): void { ++this.detail; this.detailKey = id; }
  clearRoute(): void { ++this.detail; this.detailKey = ''; }
  resetSession(): void { ++this.session; ++this.detail; this.detailKey = ''; }
  isSessionMutationCurrent(token: NotificationMutationToken): boolean { return token.session === this.session && token.mutation === this.mutation; }
  isRouteCurrent(token: NotificationMutationToken): boolean {
    if (!this.isSessionMutationCurrent(token) || token.detail !== this.detail || token.detailKey !== this.detailKey) return false;
    // An empty detail key is the inbox/list surface. Detail tokens must match
    // the currently open record, while list tokens remain valid on the list.
    return token.detailKey === '' || token.notificationId === this.detailKey;
  }
}

const boundedUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const lifecycleBaseKeys = ['schemaVersion', 'eventId', 'eventType', 'notificationId', 'status', 'notificationVersion', 'occurredAt'] as const;
const reminderLifecycleKeys = new Set<string>([...lifecycleBaseKeys, 'reminderId']);
const briefingLifecycleKeys = new Set<string>([...lifecycleBaseKeys, 'briefingScheduleId', 'briefingOccurrenceId', 'briefingResultId']);
const workflowLifecycleKeys = new Set<string>([...lifecycleBaseKeys, 'workflowId', 'workflowRevisionId', 'workflowInstanceId', 'workflowStepOrdinal', 'workflowStepExecutionId', 'workflowResultId']);
function hasOnlyLifecycleKeys(value: object, allowed: ReadonlySet<string>): boolean { return Object.keys(value).every((key) => allowed.has(key)); }
function isWorkflowUuid(value: unknown): value is string { return typeof value === 'string' && boundedUuid.test(value); }
export function isValidNotificationEvent(value: unknown): value is NotificationEvent {
  if (!value || typeof value !== 'object') return false;
  const event = value as Partial<NotificationEvent>;
  const legacyReminderId = (value as { readonly reminderId?: unknown }).reminderId;
  const briefingScheduleId = (value as { readonly briefingScheduleId?: unknown }).briefingScheduleId;
  const briefingOccurrenceId = (value as { readonly briefingOccurrenceId?: unknown }).briefingOccurrenceId;
  const briefingResultId = (value as { readonly briefingResultId?: unknown }).briefingResultId;
  const workflowId = (value as { readonly workflowId?: unknown }).workflowId;
  const workflowRevisionId = (value as { readonly workflowRevisionId?: unknown }).workflowRevisionId;
  const workflowInstanceId = (value as { readonly workflowInstanceId?: unknown }).workflowInstanceId;
  const workflowStepOrdinal = (value as { readonly workflowStepOrdinal?: unknown }).workflowStepOrdinal;
  const workflowStepExecutionId = (value as { readonly workflowStepExecutionId?: unknown }).workflowStepExecutionId;
  const workflowResultId = (value as { readonly workflowResultId?: unknown }).workflowResultId;
  const commonValid = event.schemaVersion === 1 && typeof event.eventId === 'string' && boundedUuid.test(event.eventId) &&
    ((event.eventType === 'notification.delivered' && event.status === 'delivered') || (event.eventType === 'notification.acknowledged' && event.status === 'acknowledged')) &&
    typeof event.notificationId === 'string' && event.notificationId.length > 0 && event.notificationId.length <= 160 &&
    Number.isInteger(event.notificationVersion) &&
    Number(event.notificationVersion) > 0 && typeof event.occurredAt === 'string' && Number.isFinite(Date.parse(event.occurredAt));
  const hasReminder = isBoundedIdentifier(legacyReminderId) && hasOnlyLifecycleKeys(value, reminderLifecycleKeys);
  const hasBriefing = isBoundedIdentifier(briefingScheduleId) && isBoundedIdentifier(briefingOccurrenceId) && isBoundedIdentifier(briefingResultId) && hasOnlyLifecycleKeys(value, briefingLifecycleKeys);
  const hasWorkflow = isWorkflowUuid(workflowId) && isWorkflowUuid(workflowRevisionId) && isWorkflowUuid(workflowInstanceId) && Number.isInteger(workflowStepOrdinal) && Number(workflowStepOrdinal) >= 1 && Number(workflowStepOrdinal) <= 8 && isWorkflowUuid(workflowStepExecutionId) && isWorkflowUuid(workflowResultId) && hasOnlyLifecycleKeys(value, workflowLifecycleKeys);
  return commonValid && (hasReminder || hasBriefing || hasWorkflow);
}

export function appendNotificationPage(current: NotificationCollection, next: NotificationCollection): NotificationCollection {
  return { items: [...current.items, ...next.items], nextCursor: next.nextCursor, unacknowledgedCount: next.unacknowledgedCount };
}

export function reconcileAcknowledged(current: NotificationCollection, updated: NotificationRecord, view: NotificationView): NotificationCollection {
  return {
    ...current,
    items: view === 'unread' ? current.items.filter((item) => item.id !== updated.id) : current.items.map((item) => item.id === updated.id ? updated : item),
    unacknowledgedCount: Math.max(0, current.unacknowledgedCount - 1),
  };
}

export interface NotificationsApi {
  list(cursor?: string, status?: NotificationStatus): Promise<NotificationPage>;
  get(id: string): Promise<NotificationRecord>;
  acknowledge(id: string, expectedVersion: number): Promise<NotificationRecord>;
  /**
   * Marks every unread notification as read. Optional so existing fakes keep compiling; callers
   * fall back to `acknowledgeUnreadOneByOne(api)` when an implementation does not provide it.
   */
  acknowledgeAllUnread?(options?: AcknowledgeAllOptions): Promise<AcknowledgeAllResult>;
  stream(lastEventId: string | undefined, onEvent: (event: NotificationEvent) => void, onError: (error: NotificationApiError) => void): NotificationStream;
  clearSession?(): void;
}

export interface AcknowledgeAllOptions {
  /** Called after each item settles: `done` counts marked, already-read and failed items. */
  readonly onProgress?: (done: number, total: number) => void;
  /** Called for every notification this call marked as read. */
  readonly onAcknowledged?: (updated: NotificationRecord) => void;
  /** Aborting stops new requests; requests already sent still settle. */
  readonly signal?: AbortSignal;
  /** Parallel acknowledge requests for the per-item loop (default 4). */
  readonly concurrency?: number;
  /** Only updates delivered at or before this ISO time are marked (newer arrivals stay unread). */
  readonly deliveredUpTo?: string;
}

export interface AcknowledgeAllResult {
  /** Unread notifications found when the call started. */
  readonly total: number;
  /** Notifications this call marked as read. */
  readonly acknowledged: number;
  /** Already read or removed elsewhere (409 / 404): nothing left to do for them. */
  readonly skipped: number;
  /** Still unread because their request failed. */
  readonly failed: number;
  /** True when the signal stopped the loop before every item was tried. */
  readonly aborted: boolean;
  /** Status of the first failure (401/403 mean the session ended). */
  readonly firstErrorStatus: number | null;
  /** A request failed without an answer, so some updates may have been marked after all. */
  readonly outcomeUnknown?: boolean;
}

const MAX_UNREAD_PAGES = 40;
const MAX_BULK_BATCHES = 200;
function errorStatus(error: unknown): number | null { const status = (error as { readonly status?: unknown })?.status; return typeof status === 'number' ? status : null; }

/** Body and answer of Core's bulk "mark all as read" call (`acknowledgeAllNotifications`), from the generated client. */
export type NotificationBulkRequest = NotificationAcknowledgeAllRequest;
export type NotificationBulkAnswer = NotificationBulkAcknowledgement;

/**
 * Maps Core's bulk call (at most 500 per call) onto `AcknowledgeAllResult`: repeats while
 * `hasMore` (the caller sends each call with a new Idempotency-Key), checks the abort signal
 * before every call and reports progress from the counts. If the very first call answers 404 or
 * 405 (an older Core without the endpoint), it runs `fallback` (the per-item loop) instead.
 */
export async function acknowledgeUnreadInBatches(bulk: (body: NotificationBulkRequest) => Promise<NotificationBulkAnswer>, fallback: () => Promise<AcknowledgeAllResult>, options: AcknowledgeAllOptions = {}): Promise<AcknowledgeAllResult> {
  const { signal, onProgress } = options;
  const body: NotificationBulkRequest = options.deliveredUpTo ? { deliveredUpTo: options.deliveredUpTo } : {};
  let acknowledged = 0;
  let remaining: number | null = null;
  const settle = (failed: number, extra: Partial<AcknowledgeAllResult> = {}): AcknowledgeAllResult => ({ total: acknowledged + failed, acknowledged, skipped: 0, failed, aborted: false, firstErrorStatus: null, ...extra });
  for (let batch = 0; batch < MAX_BULK_BATCHES; batch += 1) {
    if (signal?.aborted) return settle(remaining ?? 0, { aborted: true });
    let answer: NotificationBulkAnswer;
    try {
      answer = await bulk(body);
    } catch (error: unknown) {
      const status = errorStatus(error);
      if (batch === 0 && (status === 404 || status === 405)) return fallback();
      if (batch === 0) throw error;
      return settle(remaining ?? 1, { firstErrorStatus: status, outcomeUnknown: status === null });
    }
    acknowledged += Math.max(0, answer.acknowledgedCount);
    remaining = answer.hasMore ? Math.max(0, answer.unacknowledgedCount) : 0;
    onProgress?.(acknowledged, acknowledged + remaining);
    // Stop when Core is done, or when a call made no progress (nothing more it can mark).
    if (!answer.hasMore || answer.acknowledgedCount <= 0) return settle(remaining);
  }
  return settle(remaining ?? 0);
}

/**
 * Per-item "mark all as read": pages through every unread notification, then acknowledges each
 * one with a small worker pool. Kept on its own so a bulk endpoint can replace it with one call.
 */
export async function acknowledgeUnreadOneByOne(api: Pick<NotificationsApi, 'list' | 'acknowledge'>, options: AcknowledgeAllOptions = {}): Promise<AcknowledgeAllResult> {
  const { signal, onProgress, onAcknowledged } = options;
  const concurrency = Math.max(1, Math.min(8, Math.floor(options.concurrency ?? 4)));
  const cutoff = options.deliveredUpTo ? Date.parse(options.deliveredUpTo) : Number.NaN;
  const inScope = (item: NotificationRecord): boolean => { if (!Number.isFinite(cutoff)) return true; const delivered = Date.parse(item.deliveredAt ?? item.createdAt); return !Number.isFinite(delivered) || delivered <= cutoff; };
  const unread = new Map<string, NotificationRecord>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_UNREAD_PAGES; page += 1) {
    if (signal?.aborted) return { total: unread.size, acknowledged: 0, skipped: 0, failed: 0, aborted: true, firstErrorStatus: null };
    const next = await api.list(cursor, 'delivered');
    for (const item of next.items) if (item.status === 'delivered' && inScope(item)) unread.set(item.id, item);
    if (!next.nextCursor || next.nextCursor === cursor) break;
    cursor = next.nextCursor;
  }
  const queue = [...unread.values()];
  const total = queue.length;
  let acknowledged = 0; let skipped = 0; let failed = 0; let done = 0; let firstErrorStatus: number | null = null; let outcomeUnknown = false;
  onProgress?.(0, total);
  const worker = async (): Promise<void> => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      if (signal?.aborted) return;
      try {
        const updated = await api.acknowledge(item.id, item.version);
        acknowledged += 1;
        onAcknowledged?.(updated);
      } catch (error: unknown) {
        const status = errorStatus(error);
        if (status === 409 || status === 404) skipped += 1;
        else {
          failed += 1;
          if (status === null) outcomeUnknown = true;
          else if (firstErrorStatus === null) firstErrorStatus = status;
          // A lost session will fail every remaining request: stop early.
          if (status === 401 || status === 403) queue.length = 0;
        }
      }
      done += 1;
      onProgress?.(done, total);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, () => worker()));
  const untried = total - done;
  return { total, acknowledged, skipped, failed: failed + untried, aborted: Boolean(signal?.aborted) && untried > 0, firstErrorStatus, outcomeUnknown };
}

export interface NotificationStream {
  close(): void;
}

/** Fetches the owner-authorized unread projection without changing workspace view. */
export function loadUnreadProjection(api: Pick<NotificationsApi, 'list'>): Promise<NotificationCollection> {
  return api.list(undefined, 'delivered');
}

export class NotificationApiError extends Error {
  constructor(readonly status: number | null, message: string, readonly retryable = true) {
    super(message);
    this.name = 'NotificationApiError';
  }
}
