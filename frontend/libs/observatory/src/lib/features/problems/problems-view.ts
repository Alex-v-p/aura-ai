import type { FailedRun, RunStatus, RunSummary } from '@aura/observatory-api-client';
import type { AuraPillTone } from '@aura/shared/ui';
import type { ObsPeriod, ObsPeriodPreset } from '../../ui/obs-period';
import { formatClockTime } from '../../ui/obs-format';

/**
 * Pure view logic for Problems › Failed / Slow and All runs (OBS-P-01…04, 10, 11).
 * No Angular here: everything is plain data in, plain words out, so it is easy to test.
 */

// ---------------------------------------------------------------------------------------------
// Parts of Aura

/** Plain names for the parts of Aura a run can belong to (design: "Chat answers", "Research" …). */
export type AuraPartId = 'chat' | 'research' | 'workflows' | 'briefings' | 'reminders' | 'files' | 'memory' | 'connections' | 'other';

export interface AuraPart {
  readonly id: AuraPartId;
  /** Group name, as in "Part of Aura: Chat answers". */
  readonly label: string;
  /** A single run of this part, as in "Chat answer · 10:42". */
  readonly runNoun: string;
}

export const AURA_PARTS: Readonly<Record<AuraPartId, AuraPart>> = {
  chat: { id: 'chat', label: 'Chat answers', runNoun: 'Chat answer' },
  research: { id: 'research', label: 'Research', runNoun: 'Research' },
  workflows: { id: 'workflows', label: 'Workflows', runNoun: 'Workflow run' },
  briefings: { id: 'briefings', label: 'Briefings', runNoun: 'Briefing' },
  reminders: { id: 'reminders', label: 'Reminders', runNoun: 'Reminder' },
  files: { id: 'files', label: 'File reading', runNoun: 'File reading' },
  memory: { id: 'memory', label: 'Memory', runNoun: 'Memory update' },
  connections: { id: 'connections', label: 'Connections', runNoun: 'Connection check' },
  other: { id: 'other', label: 'Other background work', runNoun: 'Background job' },
};

/** Which part of Aura one component id belongs to (`aura.<area>.<name>`). */
export function partOfComponent(componentId: string | null | undefined): AuraPartId {
  const id = componentId ?? '';
  if (id.startsWith('aura.research.') || id.includes('research_')) return 'research';
  if (id.startsWith('aura.automation.workflow')) return 'workflows';
  if (id.includes('briefing')) return 'briefings';
  if (id.startsWith('aura.automation.reminder') || id.startsWith('aura.automation.notification')) return 'reminders';
  if (id.startsWith('aura.knowledge.document') && !id.endsWith('_retrieval')) return 'files';
  if (id.startsWith('aura.knowledge.memory') && !id.endsWith('_retrieval')) return 'memory';
  if (id.startsWith('aura.integration.')) return 'connections';
  if (id.startsWith('aura.runtime.') || id.startsWith('aura.interaction.') || id.startsWith('aura.models.') || id.startsWith('aura.execution.') || id.startsWith('aura.governance.') || id.endsWith('_retrieval')) return 'chat';
  return 'other';
}

// The most specific part wins: a research run also calls the model runtime, a chat answer
// also reads memory.
const PART_PRIORITY: ReadonlyArray<AuraPartId> = ['research', 'workflows', 'briefings', 'reminders', 'files', 'memory', 'connections', 'chat', 'other'];

/** The part of Aura a run belongs to, from all the components it touched. */
export function partOfRun(componentIds: ReadonlyArray<string>): AuraPart {
  if (!componentIds.length) return AURA_PARTS.other;
  const parts = new Set(componentIds.map(partOfComponent));
  // A chat answer that read files or memory is still a chat answer.
  if (parts.has('chat') && !parts.has('research') && !parts.has('workflows') && !parts.has('briefings') && !parts.has('reminders')) return AURA_PARTS.chat;
  return AURA_PARTS[PART_PRIORITY.find((part) => parts.has(part)) ?? 'other'];
}

/** "aura.research.static_fetch" → "Static fetch". Technical ids stay behind technical details. */
export function componentPlainName(componentId: string): string {
  const last = componentId.split('.').filter(Boolean).pop() ?? componentId;
  const words = last.replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : componentId;
}

// ---------------------------------------------------------------------------------------------
// Run titles, status and times

/**
 * Run titles. Chat and job titles are not in the content-free run contracts (backend gap), so
 * the title is the kind of run: "Chat answer", "Research failed".
 */
export function runTitle(part: AuraPart, status: RunStatus): string {
  return status === 'failed' ? `${part.runNoun} failed` : part.runNoun;
}

export const RUN_STATUS_LABELS: Readonly<Record<RunStatus, string>> = {
  succeeded: 'Succeeded',
  failed: 'Failed',
  running: 'Running',
  queued: 'Waiting',
  cancelled: 'Cancelled',
  unknown: 'Unknown',
};

export function runStatusTone(status: RunStatus): AuraPillTone {
  switch (status) {
    case 'succeeded': return 'success';
    case 'failed': return 'danger';
    case 'running': return 'info';
    case 'queued': return 'warning';
    default: return 'neutral';
  }
}

/** "Today 14:05" or "26 Nov, 14:05" in the owner's time zone. */
export function startedLabel(iso: string | null | undefined, now: number = Date.now()): string {
  const clock = formatClockTime(iso, now);
  return /^\d{2}:\d{2}$/.test(clock) ? `Today ${clock}` : clock;
}

/** "6 min so far" for a running run without a duration yet. */
export function runningForLabel(startedAt: string, now: number = Date.now()): string {
  const started = Date.parse(startedAt);
  if (Number.isNaN(started)) return 'Still running';
  const minutes = Math.max(0, Math.floor((now - started) / 60_000));
  if (minutes < 1) return 'Under a minute so far';
  if (minutes < 60) return `${minutes} min so far`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min so far`;
}

/** Older runs may lack the model or the step tree ("Some details missing"). */
export function hasMissingDetails(run: Pick<RunSummary, 'model' | 'traceId'>): boolean {
  return run.model === null || run.traceId === null;
}

export function missingDetailsReason(run: Pick<RunSummary, 'model' | 'traceId'>): string {
  if (run.model === null && run.traceId === null) return "The model and the step tree weren't recorded for this older run.";
  if (run.model === null) return "The model wasn't recorded for this older run.";
  return "The step tree wasn't recorded for this older run.";
}

// ---------------------------------------------------------------------------------------------
// Period wording

const DAY_MS = 86_400_000;

/** "18 Nov" in the owner's time zone. */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

/** Chip label for a picked range: "18 Nov – 24 Nov" (one day: "18 Nov"). */
export function rangeLabel(from: string, to: string): string {
  const start = shortDate(from);
  // A range ending at local midnight ends on the day before ("until 24 Nov 23:59").
  const end = shortDate(new Date(Date.parse(to) - 1).toISOString());
  return start === end ? start : `${start} – ${end}`;
}

/** Words that finish "Nothing failed …": "today", "in the last 7 days", "between 18 Nov and 24 Nov". */
export function periodPhrase(period: Pick<ObsPeriod, 'preset' | 'from' | 'to'>): string {
  switch (period.preset) {
    case 'today': return 'today';
    case '7d': return 'in the last 7 days';
    case '30d': return 'in the last 30 days';
    default: {
      const [start, end] = rangeLabel(period.from, period.to).split(' – ');
      return end ? `between ${start} and ${end}` : `on ${start}`;
    }
  }
}

/** Group counts: "2 today", "2 in the last 7 days". */
export function periodCount(count: number, period: Pick<ObsPeriod, 'preset' | 'from' | 'to'>): string {
  return `${count} ${periodPhrase(period)}`;
}

/** The next wider preset for "Show last 7 days" on an empty period, or null at the widest. */
export function widerPreset(preset: ObsPeriodPreset): { readonly preset: '7d' | '30d'; readonly label: string } | null {
  if (preset === 'today') return { preset: '7d', label: 'Show last 7 days' };
  if (preset === '7d') return { preset: '30d', label: 'Show last 30 days' };
  return null;
}

// ---------------------------------------------------------------------------------------------
// Failed

/** `listFailedRuns` accepts at most 7 days. */
export const FAILED_MAX_WINDOW_MS = 7 * DAY_MS;
export const FAILED_LIMIT = 50;
export const FAILED_GROUP_PREVIEW = 5;

export interface FailedWindow {
  readonly from: string;
  readonly to: string;
  /** True when the period was longer than 7 days and only its last 7 days are listed. */
  readonly clamped: boolean;
}

/** The window sent to `listFailedRuns`: the period, or its most recent 7 days. */
export function failedWindow(period: Pick<ObsPeriod, 'from' | 'to'>): FailedWindow {
  const to = Date.parse(period.to);
  const from = Date.parse(period.from);
  if (to - from <= FAILED_MAX_WINDOW_MS) return { from: period.from, to: period.to, clamped: false };
  return { from: new Date(to - FAILED_MAX_WINDOW_MS).toISOString(), to: period.to, clamped: true };
}

export type FailedGroupIcon = 'clock' | 'wrench' | 'circle-x';

export interface FailedRunRow {
  readonly runId: string;
  readonly title: string;
  /** "10:42 · Chat answers · qwen3:8b" */
  readonly meta: string;
  readonly durationMs: number | null;
  readonly failedAt: string;
}

export interface FailedGroup {
  /** errorClass, or "unknown". Shown only as a technical detail. */
  readonly key: string;
  /** The plain errorSummary sentence. */
  readonly title: string;
  readonly icon: FailedGroupIcon;
  readonly count: number;
  readonly newestAt: string;
  /** Newest first. */
  readonly rows: ReadonlyArray<FailedRunRow>;
}

function groupIcon(errorClass: string | null): FailedGroupIcon {
  const value = (errorClass ?? '').toLowerCase();
  if (value.includes('timeout') || value.includes('deadline')) return 'clock';
  if (value.includes('tool') || value.includes('fetch') || value.includes('provider') || value.includes('dependency')) return 'wrench';
  return 'circle-x';
}

/** One row line under a run title, joined with " · ". */
export function runMeta(at: string | null, partLabel: string, extra: string | null, now: number = Date.now()): string {
  return [formatClockTime(at, now), partLabel, extra].filter((part): part is string => Boolean(part)).join(' · ');
}

export function failedRow(run: FailedRun, now: number = Date.now()): FailedRunRow {
  const part = AURA_PARTS[partOfComponent(run.componentId)];
  return {
    runId: run.runId,
    title: runTitle(part, 'failed'),
    meta: runMeta(run.failedAt, part.label, run.model, now),
    durationMs: run.durationMs,
    failedAt: run.failedAt,
  };
}

/** Groups failed runs by kind of error: biggest group first, then the most recent. */
export function groupFailedRuns(items: ReadonlyArray<FailedRun>, now: number = Date.now()): ReadonlyArray<FailedGroup> {
  const groups = new Map<string, FailedRun[]>();
  for (const item of items) {
    const key = item.errorClass ?? 'unknown';
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  return [...groups.entries()]
    .map(([key, runs]) => {
      const sorted = [...runs].sort((a, b) => Date.parse(b.failedAt) - Date.parse(a.failedAt));
      return {
        key,
        title: sorted[0].errorSummary || 'Something went wrong',
        icon: groupIcon(sorted[0].errorClass),
        count: sorted.length,
        newestAt: sorted[0].failedAt,
        rows: sorted.map((run) => failedRow(run, now)),
      };
    })
    .sort((a, b) => b.count - a.count || Date.parse(b.newestAt) - Date.parse(a.newestAt));
}

// ---------------------------------------------------------------------------------------------
// Slow

/**
 * Proposed rule (coverage OBS-P-04, needs owner confirmation): a finished, successful answer
 * that took longer than 20 s. Research and workflows are long by nature and not counted;
 * failed runs are under Failed.
 */
export const SLOW_THRESHOLD_MS = 20_000;
/** The bar scale on the Slow tab: 30 s fills the bar, the mark sits at 20 s. */
export const SLOW_BAR_SCALE_MS = 30_000;
export const SLOW_PAGE_SIZE = 50;
const SLOW_EXCLUDED_PARTS: ReadonlySet<AuraPartId> = new Set(['research', 'workflows']);

export function isSlowRun(run: RunSummary): boolean {
  return run.status === 'succeeded'
    && run.durationMs !== null
    && run.durationMs > SLOW_THRESHOLD_MS
    && !SLOW_EXCLUDED_PARTS.has(partOfRun(run.componentIds).id);
}

/** Slow runs, slowest first (ties: newest first). */
export function slowRuns(runs: ReadonlyArray<RunSummary>): ReadonlyArray<RunSummary> {
  const seen = new Set<string>();
  return runs
    .filter((run) => {
      if (seen.has(run.runId) || !isSlowRun(run)) return false;
      seen.add(run.runId);
      return true;
    })
    .sort((a, b) => (b.durationMs ?? 0) - (a.durationMs ?? 0) || Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

/** Bar fill in percent on the 30 s scale. */
export function slowBarPercent(durationMs: number | null): number {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return Math.min(100, Math.round((durationMs / SLOW_BAR_SCALE_MS) * 100));
}

export const SLOW_MARK_PERCENT = Math.round((SLOW_THRESHOLD_MS / SLOW_BAR_SCALE_MS) * 1000) / 10;

// ---------------------------------------------------------------------------------------------
// Pick dates (owner's local time zone)

export interface PickDatesDraft {
  readonly fromDate: string;
  readonly fromTime: string;
  readonly toDate: string;
  readonly toTime: string;
}

export type PickDatesResult =
  | { readonly ok: true; readonly from: string; readonly to: string }
  | { readonly ok: false; readonly field: 'from' | 'to'; readonly message: string };

/** "2026-11-18" + "09:30" in local time → UTC ISO, or null. */
export function localDateTimeToUtc(date: string, time: string): string | null {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const clock = /^(\d{2}):(\d{2})$/.exec(time || '00:00');
  if (!day || !clock) return null;
  const at = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(clock[1]), Number(clock[2]), 0, 0);
  if (Number.isNaN(at.getTime()) || at.getDate() !== Number(day[3])) return null;
  return at.toISOString();
}

/** A local "datetime-local" value ("2026-11-18T09:30") → UTC ISO, or null. */
export function localDateTimeInputToUtc(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  return match ? localDateTimeToUtc(match[1], match[2]) : null;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** UTC ISO → local "YYYY-MM-DD" and "HH:MM" parts for date/time inputs. */
export function utcToLocalParts(iso: string): { readonly date: string; readonly time: string } {
  const at = new Date(iso);
  return {
    date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    time: `${pad(at.getHours())}:${pad(at.getMinutes())}`,
  };
}

/** UTC ISO → local "datetime-local" value. */
export function utcToLocalInput(iso: string | undefined | null): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return '';
  const parts = utcToLocalParts(iso);
  return `${parts.date}T${parts.time}`;
}

/** Validates the Pick dates fields. "To" time 23:59 means the whole minute, so it ends at :59.999. */
export function validatePickDates(draft: PickDatesDraft): PickDatesResult {
  const from = localDateTimeToUtc(draft.fromDate, draft.fromTime);
  if (!from) return { ok: false, field: 'from', message: 'Choose a start date.' };
  const toStart = localDateTimeToUtc(draft.toDate, draft.toTime || '23:59');
  if (!toStart) return { ok: false, field: 'to', message: 'Choose an end date.' };
  const to = new Date(Date.parse(toStart) + 60_000).toISOString();
  if (Date.parse(to) <= Date.parse(from)) return { ok: false, field: 'to', message: '"To" must be after "From".' };
  return { ok: true, from, to };
}

/** Default fields when the dialog opens: the current period. */
export function pickDatesDraftFor(period: Pick<ObsPeriod, 'from' | 'to'>): PickDatesDraft {
  const from = utcToLocalParts(period.from);
  const to = utcToLocalParts(new Date(Date.parse(period.to) - 60_000).toISOString());
  return { fromDate: from.date, fromTime: from.time, toDate: to.date, toTime: to.time };
}

/** The browser's time zone name for "Times are in your time zone (Europe/Berlin)". */
export function localTimeZoneName(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'your local time';
  } catch {
    return 'your local time';
  }
}

