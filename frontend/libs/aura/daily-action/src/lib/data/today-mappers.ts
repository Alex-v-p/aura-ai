import type {
  BriefingOccurrence,
  BriefingSchedule,
  DurableTaskSummary,
  Notification,
  Reminder,
  ReminderSeries,
  ResearchSummary,
  RunStatus,
} from '@aura/aura-api-client';
import type { AuthState, Conversation } from '@aura/aura/interaction/conversations';
import type {
  TodayAccess,
  TodayBriefingView,
  TodayChat,
  TodayChatTone,
  TodayLiveState,
  TodayReminder,
  TodayResearch,
  TodayRunningTask,
  TodaySnoozeOption,
  TodayUpdateKind,
} from './today-models';

export const TODAY_SECTION_LIMIT = 5;
export const TODAY_RUNNING_LIMIT = 3;
/** Finished and failed background tasks stay on Today for an hour. */
export const TODAY_TASK_LINGER_MS = 60 * 60 * 1000;

type StreamConnection = 'offline' | 'connecting' | 'reconnecting' | 'live' | 'unavailable';

export function endOfLocalDay(now: Date): number {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
}

/** YYYY-MM-DD for `now` in a time zone (browser zone when omitted). */
export function localDateIn(now: Date, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', ...(timeZone ? { timeZone } : {}) }).format(now);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  }
}

export function todayAccess(state: AuthState): TodayAccess {
  switch (state) {
    case 'loading': return 'checking';
    case 'authenticated': return 'signed-in';
    case 'unauthenticated': return 'signed-out';
    case 'forbidden': return 'forbidden';
    default: return 'unavailable';
  }
}

/** One strip for the page, from the shell-owned approval and notification streams. */
export function todayLiveState(online: boolean, connections: ReadonlyArray<StreamConnection>): TodayLiveState {
  if (!online) return 'offline';
  if (connections.includes('unavailable')) return 'paused';
  if (connections.includes('reconnecting')) return 'reconnecting';
  if (connections.includes('connecting')) return 'connecting';
  if (connections.includes('live')) return 'live';
  return 'idle';
}

export function chatStatus(status: RunStatus | null | undefined): { readonly status: string; readonly tone: TodayChatTone } {
  switch (status) {
    case 'queued':
    case 'running': return { status: 'Answering', tone: 'active' };
    case 'waiting_for_confirmation': return { status: 'Needs you', tone: 'attention' };
    case 'cancel_requested':
    case 'canceled':
    case 'interrupted':
    case 'failed': return { status: 'Stopped', tone: 'muted' };
    default: return { status: 'Ready to continue', tone: 'neutral' };
  }
}

export function toTodayChat(conversation: Conversation): TodayChat {
  const { status, tone } = chatStatus(conversation.currentRun?.status);
  return {
    id: conversation.id,
    title: conversation.title.trim() || 'Untitled chat',
    status,
    tone,
    updatedAt: conversation.updatedAt,
    pinned: Boolean(conversation.pinned),
    href: `/conversation/${conversation.id}`,
  };
}

export function researchStatus(summary: Pick<ResearchSummary, 'stage' | 'outcome'>): { readonly status: string; readonly tone: TodayChatTone } {
  if (summary.stage !== 'terminal') return { status: summary.stage === 'queued' ? 'Waiting to start' : 'Researching', tone: 'active' };
  switch (summary.outcome) {
    case 'completed': return { status: 'Report ready', tone: 'neutral' };
    case 'partial':
    case 'budget_exhausted': return { status: 'Partly done', tone: 'attention' };
    default: return { status: 'Stopped', tone: 'muted' };
  }
}

export function toTodayResearch(summary: ResearchSummary, question: string | null): TodayResearch {
  const { status, tone } = researchStatus(summary);
  return {
    id: summary.id,
    title: question?.trim() || 'Web research',
    status,
    tone,
    updatedAt: summary.updatedAt,
    href: `/research/${summary.id}`,
  };
}

export function updateKind(notification: Notification): TodayUpdateKind {
  if ('workflowId' in notification) return 'workflow';
  if ('briefingResultId' in notification) return 'briefing';
  if ('researchId' in notification) return 'research';
  if ('reminderId' in notification) return 'reminder';
  return 'other';
}

export function updateTitle(kind: TodayUpdateKind, reminderTitle: string | null): string {
  switch (kind) {
    case 'briefing': return 'Your briefing is ready';
    case 'workflow': return 'A workflow finished';
    case 'research': return 'Your research is ready';
    case 'reminder': return reminderTitle ? `Reminder: ${reminderTitle}` : 'Reminder';
    default: return 'New update';
  }
}

export function reminderRowFromReminder(reminder: Reminder, snoozedFrom: string | null = null): TodayReminder {
  return {
    key: reminder.id,
    kind: 'reminder',
    reminderId: reminder.id,
    seriesId: null,
    title: reminder.content,
    dueAt: reminder.dueAt,
    dueNow: reminder.status === 'fired',
    repeating: false,
    rule: null,
    href: `/reminders/${reminder.id}`,
    snoozedFrom,
    busy: false,
    error: null,
  };
}

export function reminderRowFromSeries(series: ReminderSeries, nextReminder: Reminder | null, snoozedFrom: string | null = null): TodayReminder {
  return {
    key: series.id,
    kind: 'series',
    reminderId: series.nextReminderId,
    seriesId: series.id,
    title: series.content,
    dueAt: nextReminder?.dueAt ?? series.nextOccurrence ?? '',
    dueNow: nextReminder?.status === 'fired',
    repeating: true,
    rule: series.readableRule,
    href: `/reminders/series/${series.id}`,
    snoozedFrom,
    busy: false,
    error: null,
  };
}

/** Fixed snooze choices: in 1 hour, tonight at 20:00 (or tomorrow if past), tomorrow at 09:00. */
export function todaySnoozeOptions(now: Date): ReadonlyArray<TodaySnoozeOption> {
  const inAnHour = new Date(now.getTime() + 60 * 60 * 1000);
  const tonight = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 20, 0, 0, 0);
  const options: TodaySnoozeOption[] = [{ id: '1h', label: '1 hour', until: inAnHour.toISOString() }];
  if (tonight.getTime() > inAnHour.getTime()) options.push({ id: 'tonight', label: 'Tonight', until: tonight.toISOString() });
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 9, 0, 0, 0);
  options.push({ id: 'tomorrow', label: 'Tomorrow 09:00', until: tomorrow.toISOString() });
  return options;
}

const ACTIVE_TASK_STATUSES = new Set(['queued', 'running', 'waiting']);

/** Running, queued and waiting tasks, plus finished ones from the last hour. */
export function isTodayTask(task: Pick<DurableTaskSummary, 'status' | 'updatedAt'>, now: number): boolean {
  if (ACTIVE_TASK_STATUSES.has(task.status)) return true;
  const updated = Date.parse(task.updatedAt);
  return Number.isFinite(updated) && now - updated <= TODAY_TASK_LINGER_MS && task.status !== 'unknown';
}

export function isActiveTask(task: Pick<DurableTaskSummary, 'status'>): boolean { return ACTIVE_TASK_STATUSES.has(task.status); }

const TASK_TITLES: Readonly<Record<DurableTaskSummary['sourceKind'], string>> = {
  research: 'Web research',
  workflow_instance: 'Workflow',
  briefing_occurrence: 'Morning briefing',
  document_processing: 'Reading a file',
  memory_reindex: 'Updating memory',
};

export function toTodayTask(task: DurableTaskSummary): TodayRunningTask {
  const status = task.status;
  const statusLabel = status === 'running' ? 'Running'
    : status === 'queued' ? 'Waiting to start'
      : status === 'waiting' ? 'Needs you'
        : status === 'completed' ? 'Done'
          : status === 'failed' ? 'Failed'
            : status === 'canceled' ? 'Stopped' : 'Unknown';
  const tone: TodayRunningTask['tone'] = status === 'running' || status === 'queued' ? 'active'
    : status === 'waiting' ? 'attention'
      : status === 'completed' ? 'success'
        : status === 'failed' ? 'danger' : 'muted';
  const href = task.sourceKind === 'research' && task.routeKey === 'research_detail' && task.capabilities.hasSourceDetail
    ? `/research/${task.sourceId}`
    : `/tasks/${task.id}`;
  const progress = typeof task.progress === 'number' && Number.isFinite(task.progress) ? Math.min(1, Math.max(0, task.progress)) : null;
  return {
    id: task.id,
    title: TASK_TITLES[task.sourceKind] ?? 'Background task',
    detail: task.stage ? sentence(task.stage) : null,
    status,
    statusLabel,
    tone,
    progress,
    href,
    updatedAt: task.updatedAt,
  };
}

function sentence(value: string): string {
  const words = value.replaceAll('_', ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : words;
}

/** Strips light Markdown and clamps to a short plain summary. */
export function briefingSummary(content: string | null, maxLength = 280): string | null {
  if (!content) return null;
  const text = content
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/[*_`>]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/** Picks the schedule shown on Today: the active one due soonest. */
export function pickBriefingSchedule(schedules: ReadonlyArray<BriefingSchedule>): BriefingSchedule | null {
  const active = schedules.filter((schedule) => schedule.status === 'active');
  if (!active.length) return null;
  return [...active].sort((left, right) => (Date.parse(left.nextDueAt ?? '') || Infinity) - (Date.parse(right.nextDueAt ?? '') || Infinity))[0];
}

/** Today's occurrence for the schedule (in the schedule's own time zone), if any. */
export function todaysOccurrence(occurrences: ReadonlyArray<BriefingOccurrence>, now: Date): BriefingOccurrence | null {
  const due = occurrences
    .filter((occurrence) => occurrence.dueLocalDate === localDateIn(now, occurrence.timeZone) && Date.parse(occurrence.dueAt) <= now.getTime())
    .sort((left, right) => Date.parse(right.dueAt) - Date.parse(left.dueAt));
  return due[0] ?? null;
}

const FAILED_REASON: Partial<Record<BriefingOccurrence['status'], string>> = {
  failed: 'Aura could not put it together this time.',
  canceled: 'It was stopped before it finished.',
  skipped: 'It was skipped today.',
  unknown: "We're not sure what happened.",
};

export function briefingView(schedule: BriefingSchedule | null, occurrence: BriefingOccurrence | null, content: string | null): TodayBriefingView {
  if (!schedule) {
    return { state: 'not-set-up', scheduleId: null, scheduleName: null, occurrenceId: null, summary: null, deliveredAt: null, nextDueAt: null, reason: null, href: '/briefings/new', settingsHref: null };
  }
  const base = { scheduleId: schedule.id, scheduleName: schedule.displayName, nextDueAt: schedule.nextDueAt, settingsHref: `/briefings/${schedule.id}` };
  if (!occurrence) return { ...base, state: 'scheduled', occurrenceId: null, summary: null, deliveredAt: null, reason: null, href: `/briefings/${schedule.id}` };
  const href = `/briefings/${schedule.id}/occurrences/${occurrence.id}`;
  if (occurrence.status === 'completed' || occurrence.status === 'partial') {
    return { ...base, state: 'delivered', occurrenceId: occurrence.id, summary: briefingSummary(content), deliveredAt: occurrence.finishedAt ?? occurrence.updatedAt, reason: occurrence.status === 'partial' ? 'Some sources were not available.' : null, href };
  }
  if (occurrence.status === 'scheduled' || occurrence.status === 'admitted' || occurrence.status === 'running') {
    return { ...base, state: 'running', occurrenceId: occurrence.id, summary: null, deliveredAt: null, reason: null, href };
  }
  return { ...base, state: 'failed', occurrenceId: occurrence.id, summary: null, deliveredAt: null, reason: FAILED_REASON[occurrence.status] ?? "We're not sure what happened.", href };
}

export function errorStatusOf(error: unknown): number | null {
  const status = (error as { readonly status?: unknown } | null)?.status;
  return typeof status === 'number' && status > 0 ? status : null;
}
