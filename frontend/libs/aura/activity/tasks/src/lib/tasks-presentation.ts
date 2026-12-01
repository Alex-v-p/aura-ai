import type { DurableTaskDetail, DurableTaskSummary, TaskNormalizedStatus, TaskSourceKind } from '@aura/aura-api-client';
import type { AuraIconName, AuraPillTone } from '@aura/shared/ui';
import { resolveTaskSource } from './tasks-models';

/**
 * Plain-language presentation of durable tasks for Inbox › Tasks (boards W2Task*). Pure functions
 * only: the page and the detail drawer render what these return, so the copy is tested here.
 */

/** A list row: the summary, plus the detail fields once the task has been opened. */
export type TaskLike = DurableTaskSummary & Partial<Pick<DurableTaskDetail, 'displayLabel' | 'failureClass' | 'recoveryAction' | 'artifactRefs'>>;

export type TaskStatusGroup = 'running' | 'done' | 'failed';

/** Seven service statuses, three chips (W2TaskStatesList, "Status mapping (decided)"). */
export const TASK_STATUS_GROUPS: Readonly<Record<TaskStatusGroup, readonly TaskNormalizedStatus[]>> = {
  running: ['queued', 'running', 'waiting', 'unknown'],
  done: ['completed', 'canceled'],
  failed: ['failed'],
};

/** Order of the groups in the default (no chip pressed) view. */
export const TASK_GROUP_ORDER: readonly TaskStatusGroup[] = ['running', 'failed', 'done'];

export const TASK_GROUP_LABELS: Readonly<Record<TaskStatusGroup, string>> = { running: 'Running', done: 'Done', failed: 'Failed' };

export function taskStatusGroup(status: TaskNormalizedStatus): TaskStatusGroup {
  if (status === 'failed') return 'failed';
  return status === 'completed' || status === 'canceled' ? 'done' : 'running';
}

export function parseTaskStatusGroup(value: string | null | undefined): TaskStatusGroup | null {
  return value === 'running' || value === 'done' || value === 'failed' ? value : null;
}

const SOURCE_KINDS: readonly TaskSourceKind[] = ['research', 'workflow_instance', 'briefing_occurrence', 'document_processing', 'memory_reindex'];
export function parseTaskSourceKind(value: string | null | undefined): TaskSourceKind | null {
  return SOURCE_KINDS.find((kind) => kind === value) ?? null;
}

/** "Started from" options in More filters, single choice like the API's sourceKind filter. */
export const TASK_SOURCE_OPTIONS: ReadonlyArray<{ readonly value: TaskSourceKind | null; readonly label: string }> = [
  { value: null, label: 'Anywhere' },
  { value: 'briefing_occurrence', label: 'Briefings' },
  { value: 'document_processing', label: 'Files' },
  { value: 'memory_reindex', label: 'Memory' },
  { value: 'research', label: 'Research' },
  { value: 'workflow_instance', label: 'Workflows' },
];

export interface TaskPill { readonly label: string; readonly tone: AuraPillTone }

export function taskPill(status: TaskNormalizedStatus): TaskPill {
  switch (status) {
    case 'queued': return { label: 'Not started', tone: 'neutral' };
    case 'running': return { label: 'Running', tone: 'info' };
    case 'waiting': return { label: 'Needs you', tone: 'warning' };
    case 'completed': return { label: 'Done', tone: 'success' };
    case 'canceled': return { label: 'Stopped', tone: 'neutral' };
    case 'failed': return { label: 'Failed', tone: 'danger' };
    default: return { label: 'Checking…', tone: 'neutral' };
  }
}

/** Short kind word, read before the plain line ("Research: Reading sources"). */
export function taskKindLabel(kind: TaskSourceKind): string {
  switch (kind) {
    case 'research': return 'Research';
    case 'document_processing': return 'File';
    case 'workflow_instance': return 'Workflow';
    case 'briefing_occurrence': return 'Briefing';
    default: return 'Memory';
  }
}

export function taskKindIcon(kind: TaskSourceKind): AuraIconName {
  switch (kind) {
    case 'research': return 'search';
    case 'document_processing': return 'file-text';
    case 'workflow_instance': return 'workflow';
    case 'briefing_occurrence': return 'sun';
    default: return 'brain';
  }
}

/** Icon tile tone: briefings use the info tile, as Today does (TASK-01 notes). */
export function taskKindTone(kind: TaskSourceKind): 'info' | 'accent' | 'neutral' {
  if (kind === 'research' || kind === 'briefing_occurrence') return 'info';
  return kind === 'workflow_instance' ? 'accent' : 'neutral';
}

/**
 * The task's name. The list summary has no displayLabel (backend-assumptions › Tasks), so rows
 * fall back to a plain name per kind until the task has been opened once. A file task without its
 * file name says when the file was added ("File added today 09:12"), so several file rows can be
 * told apart, or "Removing a file" while the file is being deleted.
 */
export function taskTitle(
  task: Pick<TaskLike, 'sourceKind'> & { readonly displayLabel?: string | null; readonly stage?: string | null; readonly createdAt?: string | null },
  now: Date = new Date(),
): string {
  const label = task.displayLabel?.trim();
  if (label) return label;
  switch (task.sourceKind) {
    case 'research': return 'Web research';
    case 'document_processing': {
      if (task.stage === 'deleting') return 'Removing a file';
      const added = task.createdAt ? formatTaskWhen(task.createdAt, now) : '';
      return added ? `File added ${added}` : 'Reading a file';
    }
    case 'workflow_instance': return 'Workflow run';
    case 'briefing_occurrence': return 'Briefing';
    default: return 'Refresh memory search';
  }
}

export type TaskStepState = 'done' | 'now' | 'todo' | 'failed' | 'stopped';
export interface TaskStep { readonly label: string; readonly state: TaskStepState }

const RESEARCH_STEPS = ['Planning the search', 'Searching the web', 'Reading sources', 'Checking the facts', 'Writing the report'] as const;
const RESEARCH_STAGE_INDEX: Readonly<Record<string, number>> = { queued: 0, planning: 0, searching: 1, fetching: 2, validating_evidence: 3, synthesizing: 4, persisting: 4, draining: 4 };
const DOCUMENT_STEPS = ['Uploaded', 'Reading the file', 'Ready to search'] as const;
const DOCUMENT_STAGE_INDEX: Readonly<Record<string, number>> = { uploading: 0, queued: 1, processing: 1, failed: 1, deleting: 1 };

function stepModel(task: Pick<TaskLike, 'sourceKind' | 'stage' | 'status'>): { readonly labels: readonly string[]; readonly index: number | null } | null {
  const stage = task.stage ?? '';
  if (task.sourceKind === 'research') return { labels: RESEARCH_STEPS, index: RESEARCH_STAGE_INDEX[stage] ?? null };
  if (task.sourceKind === 'document_processing') return { labels: DOCUMENT_STEPS, index: DOCUMENT_STAGE_INDEX[stage] ?? null };
  return null;
}

/**
 * Plain step timeline. The task API only returns a stage, so steps exist only for kinds whose
 * stages are known (research, files); other kinds show no timeline.
 */
export function taskSteps(task: Pick<TaskLike, 'sourceKind' | 'stage' | 'status'>): readonly TaskStep[] | null {
  const model = stepModel(task);
  if (!model) return null;
  if (task.status === 'completed') return model.labels.map((label) => ({ label, state: 'done' }));
  if (model.index === null) return null;
  const index = model.index;
  const current: TaskStepState = task.status === 'failed' ? 'failed' : task.status === 'canceled' ? 'stopped' : task.status === 'queued' ? 'todo' : 'now';
  return model.labels.map((label, position) => ({ label, state: position < index ? 'done' : position === index ? current : 'todo' }));
}

/** "Step 3 of 5" for tasks with a known timeline that is not finished. */
export function taskStepPosition(task: Pick<TaskLike, 'sourceKind' | 'stage' | 'status'>): { readonly current: number; readonly total: number } | null {
  if (task.status === 'completed' || task.status === 'queued') return null;
  const model = stepModel(task);
  if (!model || model.index === null) return null;
  return { current: model.index + 1, total: model.labels.length };
}

export const TASK_STEP_WORDS: Readonly<Record<TaskStepState, string>> = { done: 'Done', now: 'Now', todo: 'Not yet', failed: 'Failed', stopped: 'Stopped' };

function humanize(value: string): string {
  const words = value.replace(/[_-]+/g, ' ').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : '';
}

/** What a running task is doing right now, in plain words. */
export function taskStageWords(task: Pick<TaskLike, 'sourceKind' | 'stage' | 'status'>): string {
  const model = stepModel(task);
  if (model && model.index !== null) return model.labels[model.index] ?? 'Working on it';
  const stage = task.stage ? humanize(task.stage) : '';
  return stage && !/^(running|unknown|terminal)$/i.test(stage) ? stage : 'Working on it';
}

/** "today 14:05", "yesterday 22:10", "on 12 Nov", "on 3 Mar 2025". */
export function formatTaskWhen(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return `today ${time}`;
  if (days === 1) return `yesterday ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return `on ${date.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/** Advanced timestamps: "26 Nov 2026, 14:05:12". */
export function formatTaskTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${day}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
}

export interface TaskLink { readonly label: string; readonly commands: readonly string[] }

export interface TaskFailureCopy {
  /** After "Couldn't finish: ". */
  readonly reason: string;
  readonly explanation: string;
  /** Numbered "What you can do" steps. */
  readonly steps: readonly string[];
  /** Whether trying again with nothing changed is likely to work. */
  readonly retryHelps: boolean;
  /** The fix happens elsewhere: a new upload, or another page. */
  readonly fix: { readonly kind: 'upload' } | { readonly kind: 'link'; readonly link: TaskLink } | null;
  /** Short next step for the list row. */
  readonly rowHint: string;
  /** Shown under Try again when it is not the primary action. */
  readonly retryNote: string | null;
}

const RETRY_STEPS = ['Try again. This fixes it most of the time.', 'If it fails again, wait a few minutes and try once more.'];
const UPLOAD_STEP = 'Upload that copy with Upload a new copy below. Aura reads it from the start.';

/**
 * Plain failure reason and next steps from the task's failure code (failureClass in the detail,
 * sourceOutcome in the list). The codes are free strings today (backend-assumptions › Tasks), so
 * unknown codes get a generic reason.
 */
export function taskFailure(task: Pick<TaskLike, 'sourceKind' | 'sourceOutcome' | 'capabilities'> & { readonly failureClass?: string | null }): TaskFailureCopy {
  const code = (task.failureClass ?? task.sourceOutcome ?? '').toLowerCase();
  const file = task.sourceKind === 'document_processing';
  if (code === 'timeout') {
    return {
      reason: task.sourceKind === 'research' ? 'the websites took too long to answer' : 'it took too long',
      explanation: task.sourceKind === 'research'
        ? "Some of the sites Aura was reading didn't respond in time. This usually passes by itself."
        : "Part of the work didn't finish in time. This usually passes by itself.",
      steps: RETRY_STEPS, retryHelps: true, fix: null, rowHint: 'Trying again usually works.', retryNote: null,
    };
  }
  if (code === 'provider_unavailable' || code === 'object_storage_failed') {
    return {
      reason: "a service Aura needs wasn't available",
      explanation: "Aura couldn't reach a service it needs for this. This usually passes by itself.",
      steps: RETRY_STEPS, retryHelps: true, fix: null, rowHint: 'Trying again usually works.', retryNote: null,
    };
  }
  if (code === 'encrypted_pdf' || code === 'password_protected') {
    return {
      reason: 'the file is password-protected',
      explanation: "Aura can't open files that need a password, so it couldn't read the text.",
      steps: ['Open the PDF on your device and save a copy without a password.', UPLOAD_STEP],
      retryHelps: false, fix: { kind: 'upload' }, rowHint: 'Upload a copy without a password.',
      retryNote: 'Trying again with the same file will fail again until the password is gone.',
    };
  }
  if (file && (code === 'parse_failed' || code === 'validation_failed')) {
    return {
      reason: code === 'parse_failed' ? "Aura couldn't read the text in this file" : "this file isn't one Aura can read",
      explanation: code === 'parse_failed'
        ? "The file may be damaged, or it may be a scan with no text in it."
        : "The file type or size isn't one Aura can work with.",
      steps: ['Open the file on your device and save it again, for example as a new PDF.', UPLOAD_STEP],
      retryHelps: false, fix: { kind: 'upload' }, rowHint: 'Upload a new copy of the file.',
      retryNote: 'Trying again with the same file will likely fail again.',
    };
  }
  if (code === 'provider_disabled') {
    return {
      reason: 'web research is turned off',
      explanation: "Aura isn't allowed to search the web right now, so it couldn't do this research.",
      steps: ['Turn web research back on in Library › Research.', 'Come back here and try again.'],
      retryHelps: false, fix: { kind: 'link', link: { label: 'Go to Research', commands: ['/research'] } },
      rowHint: 'Turn web research back on, then try again.', retryNote: 'Trying again fails until web research is back on.',
    };
  }
  if (code === 'authorization_denied') {
    return {
      reason: "Aura wasn't allowed to do this",
      explanation: 'A connection or permission Aura needed is missing or has expired.',
      steps: ['Check the connection in Settings › Connections.', 'Come back here and try again.'],
      retryHelps: false, fix: { kind: 'link', link: { label: 'Open Connections', commands: ['/integrations'] } },
      rowHint: 'Check Settings › Connections, then try again.', retryNote: 'Trying again fails until the connection is fixed.',
    };
  }
  if (code === 'quota_exceeded') {
    return {
      reason: 'it reached its usage limit',
      explanation: 'Aura used up the amount of work it is allowed for this right now.',
      steps: ['Wait a while for the limit to reset.', 'Then try again.'],
      retryHelps: false, fix: null, rowHint: 'Wait a while, then try again.', retryNote: 'Trying again right away will likely fail again.',
    };
  }
  return {
    reason: 'something went wrong',
    explanation: 'Aura stopped before this task was finished.',
    steps: task.capabilities.canRetry ? ['Try again.', 'If it keeps failing, open where the task came from to check it.'] : ['Open where the task came from to check it.'],
    retryHelps: task.capabilities.canRetry, fix: null, rowHint: task.capabilities.canRetry ? 'Try again.' : '', retryNote: null,
  };
}

/** One plain line per task (W2TaskStatesList, "Status mapping"). */
export function taskLine(task: TaskLike, now: Date = new Date()): string {
  const position = taskStepPosition(task);
  const step = position ? ` · step ${position.current} of ${position.total}` : '';
  switch (task.status) {
    case 'queued': return 'Waiting to start';
    case 'running': return `${taskStageWords(task)}${step}`;
    case 'waiting': return `Waiting for your OK in Needs you${step}`;
    case 'completed': {
      const extra = task.sourceKind === 'document_processing' ? ' · ready to search in chat' : task.artifactRefs?.length ? ' · saved to Made by Aura' : '';
      return `Finished ${formatTaskWhen(task.updatedAt, now)}${extra}`;
    }
    case 'canceled': return `Stopped ${formatTaskWhen(task.updatedAt, now)}`;
    case 'failed': {
      const failure = taskFailure(task);
      return `Couldn't finish: ${failure.reason}.${failure.rowHint ? ` ${failure.rowHint}` : ''}`;
    }
    default: return 'Aura is checking on this task';
  }
}

export interface TaskSourceNote { readonly text: string; readonly link: TaskLink | null }
export interface TaskDestinations {
  /** Named after what it opens; falls back to the space when the source has no page. */
  readonly open: TaskLink | null;
  /** Explanation that takes the place of the Open button (TASK-11). */
  readonly note: TaskSourceNote | null;
}

/** Where a task's source lives (TASK-04 menu, TASK-05 buttons, TASK-11 notes). */
export function taskDestinations(task: Pick<TaskLike, 'sourceKind' | 'sourceId' | 'routeKey' | 'capabilities'>): TaskDestinations {
  const route = resolveTaskSource(task);
  if (route) return { open: { label: task.sourceKind === 'research' ? 'Open research' : 'Open file', commands: route.commands }, note: null };
  switch (task.sourceKind) {
    case 'workflow_instance': {
      const link = { label: 'Go to Workflows', commands: ['/workflows'] };
      return { open: link, note: { text: "Workflow runs don't open from here. Find this run under its workflow › Run history.", link } };
    }
    case 'briefing_occurrence': {
      const link = { label: 'Go to Briefings', commands: ['/briefings'] };
      return { open: link, note: { text: "This briefing doesn't open from here. Find it under Automations › Briefings.", link } };
    }
    case 'memory_reindex':
      return { open: { label: 'Open memory options', commands: ['/memory/settings'] }, note: null };
    default:
      if (!task.capabilities.hasSourceDetail) {
        return { open: null, note: { text: task.sourceKind === 'research' ? "The research this task belongs to has been deleted, so there's nothing to open." : "The file this task was reading has been deleted, so there's nothing to open.", link: null } };
      }
      return { open: null, note: { text: "Aura can't find where this task came from. It may have been removed.", link: null } };
  }
}

const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** "Open in Made by Aura" when the task made something (was "Inspect artifacts"). */
export function taskMadeLink(task: Pick<TaskLike, 'artifactRefs'>): TaskLink | null {
  const refs = task.artifactRefs ?? [];
  if (!refs.length) return null;
  const only = refs.length === 1 ? refs[0]?.artifactId : null;
  return { label: 'Open in Made by Aura', commands: only && OPAQUE_ID.test(only) ? ['/artifacts', only] : ['/artifacts'] };
}

export interface TaskStopCopy { readonly lead: string; readonly kept: string; readonly notMade: string; readonly hint: string }

/** "Stop this task?" body (TASK-07): what is kept and what won't be made. */
export function taskStopCopy(task: Pick<TaskLike, 'sourceKind'> & { readonly displayLabel?: string | null }): TaskStopCopy {
  const title = taskTitle(task);
  switch (task.sourceKind) {
    case 'research': return { lead: `Aura will stop researching "${title}".`, kept: 'The sources already read', notMade: 'The report. You can start the research again from Library › Research.', hint: 'Stopping keeps the sources already read. You can close this; the research keeps going.' };
    case 'document_processing': return { lead: `Aura will stop reading "${title}".`, kept: 'The uploaded file', notMade: 'Search for this file in chat. You can upload it again from Library › Files.', hint: 'You can close this; Aura keeps reading the file.' };
    case 'workflow_instance': return { lead: `Aura will stop running "${title}".`, kept: 'The steps that already finished', notMade: 'The remaining steps.', hint: 'Stopping keeps the steps that already finished. You can close this; the workflow keeps going.' };
    case 'briefing_occurrence': return { lead: `Aura will stop preparing "${title}".`, kept: 'Your calendar and reminders, unchanged', notMade: 'This briefing.', hint: 'You can close this; the briefing keeps going.' };
    default: return { lead: 'Aura will stop refreshing memory search.', kept: 'Your saved memories', notMade: 'The refreshed search. Aura keeps using the current one.', hint: 'You can close this; the refresh keeps going.' };
  }
}

/** YYYY-MM-DD from a date input, or null. */
export function parseTaskDay(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? null : value;
}

/** Start of a local day as an ISO datetime (updatedFrom). */
export function taskDayStart(day: string): string { return new Date(`${day}T00:00:00`).toISOString(); }
/** End of a local day as an ISO datetime (updatedTo). */
export function taskDayEnd(day: string): string { return new Date(`${day}T23:59:59.999`).toISOString(); }

export function taskDateRangeError(from: string | null, to: string | null): string | null {
  return from && to && to < from ? 'The end date is before the start date.' : null;
}

function formatDay(day: string, withMonth: boolean): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString('en-GB', withMonth ? { day: 'numeric', month: 'short' } : { day: 'numeric' });
}

export interface TaskFilterState { readonly source: TaskSourceKind | null; readonly from: string | null; readonly to: string | null }

export function taskFilterCount(filters: TaskFilterState): number {
  return (filters.source ? 1 : 0) + (filters.from || filters.to ? 1 : 0);
}

/** "From Files · updated 1–26 Nov". */
export function taskFilterSummary(filters: TaskFilterState): string {
  const parts: string[] = [];
  const source = TASK_SOURCE_OPTIONS.find((option) => option.value === filters.source && option.value !== null);
  if (source) parts.push(`From ${source.label}`);
  if (filters.from && filters.to) {
    const sameMonth = filters.from.slice(0, 7) === filters.to.slice(0, 7);
    parts.push(`updated ${formatDay(filters.from, !sameMonth)}–${formatDay(filters.to, true)}`);
  } else if (filters.from) parts.push(`updated since ${formatDay(filters.from, true)}`);
  else if (filters.to) parts.push(`updated until ${formatDay(filters.to, true)}`);
  return parts.join(' · ');
}

export interface TaskEmptyCopy { readonly title: string; readonly message: string; readonly filtered: boolean }

/** Empty states: none at all, per chip, and filtered (W2TaskStatesList). */
export function taskEmptyCopy(group: TaskStatusGroup | null, filters: TaskFilterState): TaskEmptyCopy {
  if (taskFilterCount(filters)) return { title: 'Nothing matches these filters', message: 'No tasks match these filters. Clear them to see everything.', filtered: true };
  if (group === 'done') return { title: 'Nothing finished yet', message: 'Finished and stopped tasks show up here.', filtered: false };
  if (group === 'failed') return { title: 'No failed tasks', message: 'Everything that failed has been tried again. Nice.', filtered: false };
  if (group === 'running') return { title: 'Nothing running right now', message: 'New work shows up here as soon as it starts.', filtered: false };
  return { title: 'Nothing running right now', message: "When Aura reads a file, does research, prepares a briefing or runs a workflow, you'll see it here.", filtered: false };
}
