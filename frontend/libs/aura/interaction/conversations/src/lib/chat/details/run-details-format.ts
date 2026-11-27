import type { Run, RunStatus, ToolStatusData } from '@aura/aura-api-client';
import type { AuraIconName } from '@aura/shared/ui';
import { safeTraceReference } from '../../run-detail-safety';

/** Plain-language helpers shared by the chat details drawer and the "Details (advanced)" dialog. */

export type RunTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export const ACTIVE_RUN_STATUSES: ReadonlySet<RunStatus> = new Set(['queued', 'running', 'waiting_for_confirmation', 'cancel_requested']);
export const RETRYABLE_RUN_STATUSES: ReadonlySet<RunStatus> = new Set(['failed', 'canceled', 'interrupted']);

const STATUS_LABELS: Readonly<Record<RunStatus, string>> = {
  queued: 'Waiting to start',
  running: 'Answering now',
  waiting_for_confirmation: 'Needs your OK',
  cancel_requested: 'Stopping',
  canceled: 'Stopped',
  completed: 'Finished',
  failed: 'Failed',
  interrupted: 'Interrupted',
};

const STATUS_TONES: Readonly<Record<RunStatus, RunTone>> = {
  queued: 'info',
  running: 'info',
  waiting_for_confirmation: 'warning',
  cancel_requested: 'info',
  canceled: 'neutral',
  completed: 'success',
  failed: 'danger',
  interrupted: 'warning',
};

export function runStatusLabel(status: RunStatus): string { return STATUS_LABELS[status] ?? 'Unknown'; }
export function runStatusTone(status: RunStatus): RunTone { return STATUS_TONES[status] ?? 'neutral'; }
export function isActiveRun(run: Pick<Run, 'status'>): boolean { return ACTIVE_RUN_STATUSES.has(run.status); }

/** Newest first. */
export function sortRunsNewestFirst(runs: ReadonlyArray<Run>): ReadonlyArray<Run> {
  return runs.slice().sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

/** "14 s", "2 min 5 s", "1 h 3 min". */
export function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 ? `${minutes} min ${seconds % 60} s` : `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
}

/** "Today 10:21", "Yesterday 21:40", "12 Oct 09:05", "12 Oct 2025 09:05". */
export function formatWhen(iso: string | null | undefined, now: number = Date.now()): string {
  if (!iso) return '';
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '';
  const date = new Date(time);
  const today = new Date(now);
  const clock = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const startOfDay = (value: Date): number => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(today) - startOfDay(date)) / 86_400_000);
  if (dayDiff === 0) return `Today ${clock}`;
  if (dayDiff === 1) return `Yesterday ${clock}`;
  const sameYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${day} ${clock}`;
}

type RunTiming = Pick<Run, 'status' | 'createdAt' | 'startedAt' | 'finishedAt'>;

/** "took 14 s", "6 s so far", "after 60 s", or '' when the times are unknown. */
export function runDurationPhrase(run: RunTiming, now: number = Date.now()): string {
  const start = Date.parse(run.startedAt ?? '');
  if (!Number.isFinite(start)) return '';
  if (ACTIVE_RUN_STATUSES.has(run.status)) return `${formatDuration(now - start)} so far`;
  const end = Date.parse(run.finishedAt ?? '');
  if (!Number.isFinite(end)) return '';
  return `${run.status === 'completed' ? 'took' : 'after'} ${formatDuration(end - start)}`;
}

/** The meta line under a run's status: "Today 10:14 · took 14 s". */
export function runTimingLine(run: RunTiming, now: number = Date.now()): string {
  const when = formatWhen(run.startedAt ?? run.createdAt, now);
  const duration = runDurationPhrase(run, now);
  return duration ? `${when} · ${duration}` : when;
}

/** The drawer's one-liner: "Finished in 14 s", "Failed after 60 s", "Answering now, 6 s so far". */
export function lastAnswerSummary(run: RunTiming, now: number = Date.now()): string {
  const status = runStatusLabel(run.status);
  const duration = runDurationPhrase(run, now);
  if (!duration) return status;
  return duration.startsWith('took ') ? `${status} in ${duration.slice(5)}` : duration.startsWith('after ') ? `${status} ${duration}` : `${status}, ${duration}`;
}

const SAFE_ERROR_CODE = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
const ERROR_EXPLANATIONS: Readonly<Record<string, string>> = {
  MODEL_TIMEOUT: 'The model took too long to answer.',
  RUN_TIMEOUT: 'The model took too long to answer.',
  PROVIDER_TIMEOUT: 'The model took too long to answer.',
  PROVIDER_ERROR: "The model couldn't finish this answer.",
  DELIVERY_ERROR: "The answer couldn't reach this page.",
  PERSISTENCE_ERROR: "Aura couldn't save this answer.",
};

/** "What happened", in plain words. Never shows server text. */
export function runWhatHappened(run: Pick<Run, 'status' | 'error'>): string | null {
  if (run.error) {
    const code = SAFE_ERROR_CODE.test(run.error.code) ? run.error.code.toUpperCase() : '';
    return ERROR_EXPLANATIONS[code] ?? "Aura couldn't finish this answer.";
  }
  if (run.status === 'failed') return "Aura couldn't finish this answer.";
  if (run.status === 'interrupted') return 'The answer stopped before it finished.';
  if (run.status === 'canceled') return 'This answer was stopped.';
  return null;
}

/** Technical-details only: the error code when it is a plain identifier. */
export function safeErrorCode(run: Pick<Run, 'error'>): string | null {
  const code = run.error?.code;
  return code && SAFE_ERROR_CODE.test(code) ? code : null;
}

export function safeTrace(run: Pick<Run, 'error'>): string | null { return safeTraceReference(run.error?.traceId); }

export interface ToolActivityRow {
  readonly callId: string;
  readonly name: string;
  readonly status: string;
  readonly tone: RunTone;
  readonly detail: string | null;
  readonly icon: AuraIconName;
}

const TOOL_STATUS: Readonly<Record<ToolStatusData['status'], { readonly label: string; readonly tone: RunTone; readonly icon: AuraIconName }>> = {
  pending: { label: 'Waiting', tone: 'neutral', icon: 'clock' },
  awaiting_confirmation: { label: 'Needs your OK', tone: 'warning', icon: 'circle-help' },
  executing: { label: 'Running', tone: 'info', icon: 'loader' },
  completed: { label: 'Done', tone: 'success', icon: 'circle-check' },
  denied: { label: 'Not allowed', tone: 'warning', icon: 'lock' },
  failed: { label: 'Failed', tone: 'danger', icon: 'circle-x' },
};

const TOOL_ERROR_DETAILS: Readonly<Record<NonNullable<ToolStatusData['errorClass']>, string>> = {
  capability: "this tool isn't available",
  validation: "the request didn't fit this tool",
  policy: 'blocked by your tool settings',
  budget: 'the tool limit for this answer was reached',
  timeout: 'took too long',
  provider_protocol: "the source didn't respond properly",
  execution: "the tool couldn't finish",
  cancellation: 'stopped',
};

/** "memory.search" -> "Memory search". */
export function friendlyToolName(toolId: string): string {
  const words = toolId.replace(/[._\-/]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim().toLowerCase();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Tool';
}

/** The tool lifecycle arrives as appended events; show each call once with its latest state. */
export function toolActivityRows(events: ReadonlyArray<ToolStatusData>): ReadonlyArray<ToolActivityRow> {
  const latest = new Map<string, ToolStatusData>();
  for (const event of events) {
    latest.delete(event.callId);
    latest.set(event.callId, event);
  }
  const order = new Map<string, number>();
  events.forEach((event) => { if (!order.has(event.callId)) order.set(event.callId, order.size); });
  return [...latest.values()]
    .sort((left, right) => (order.get(left.callId) ?? 0) - (order.get(right.callId) ?? 0))
    .map((event) => {
      const status = TOOL_STATUS[event.status] ?? TOOL_STATUS.failed;
      const detail = event.errorClass
        ? TOOL_ERROR_DETAILS[event.errorClass] ?? null
        : event.status === 'completed' && typeof event.resultCount === 'number'
          ? `${event.resultCount} result${event.resultCount === 1 ? '' : 's'}`
          : null;
      return { callId: event.callId, name: friendlyToolName(event.toolId), status: status.label, tone: status.tone, detail, icon: status.icon };
    });
}
