/**
 * Shared, pure view helpers for the Research tab: labels, stage → step mapping, outcome → reason
 * mapping, deletion states, budget field metadata, date formatting, report parsing and the
 * browser-boundary safety checks. No Angular state lives here.
 */
import type { AuraTab, AuraPillTone } from '@aura/shared/ui';
import type {
  ActiveResearchDetail, DeletedResearchTombstone, ResearchBudget, ResearchDetail, ResearchFailureClass, ResearchMode, ResearchStage, ResearchSummary,
} from '@aura/aura-api-client';

// ---------------------------------------------------------------------------------------------
// Library hub tabs (local copy; no cross-library imports)
// ---------------------------------------------------------------------------------------------
export const LIBRARY_TABS: AuraTab[] = [
  { id: 'files', label: 'Files', route: '/documents' },
  { id: 'research', label: 'Research', route: '/research' },
  { id: 'made', label: 'Made by Aura', route: '/artifacts' },
];

// ---------------------------------------------------------------------------------------------
// Depths. The design shows Quick / Standard / Deep plus "Let Aura decide"; the API modes are
// quick / auto / deep / agent_led.
// ---------------------------------------------------------------------------------------------
export const DEPTH_MODES: ReadonlyArray<ResearchMode> = ['quick', 'auto', 'deep'];
export const LET_AURA_DECIDE_MODE: ResearchMode = 'agent_led';
export const RECOMMENDED_MODE: ResearchMode = 'auto';
export function depthLabel(mode: ResearchMode): string {
  switch (mode) {
    case 'quick': return 'Quick';
    case 'auto': return 'Standard';
    case 'deep': return 'Deep';
    default: return 'Let Aura decide';
  }
}
/** "About 5 min · 12 sources · recommended" from the server's defaults for that depth. */
export function depthDescription(mode: ResearchMode, defaults: ResearchBudget): string {
  const minutes = Math.max(1, Math.round(defaults.wallTimeSeconds / 60));
  return `About ${minutes} min · ${plural(defaults.fetchedSources, 'source')}${mode === RECOMMENDED_MODE ? ' · recommended' : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Budget fields (API units: seconds for wallTimeSeconds, counts otherwise)
// ---------------------------------------------------------------------------------------------
export type BudgetField = keyof ResearchBudget;
export interface BudgetFieldMeta {
  readonly key: BudgetField;
  /** Start form Advanced label. */
  readonly label: string;
  /** Defaults table column header. */
  readonly column: string;
  /** Screen-reader label inside the defaults table: "Quick: Time limit". */
  readonly short: string;
  /** Keep going Advanced label (cumulative). */
  readonly total: string;
}
export const BUDGET_FIELDS: ReadonlyArray<BudgetFieldMeta> = [
  { key: 'wallTimeSeconds', label: 'Time limit (minutes)', column: 'Time limit (min)', short: 'Time limit', total: 'Time limit (minutes, total)' },
  { key: 'fetchedSources', label: 'Sources to read', column: 'Sources', short: 'Sources', total: 'Sources to read (total)' },
  { key: 'searchRequests', label: 'Web searches', column: 'Web searches', short: 'Web searches', total: 'Web searches (total)' },
  { key: 'browserPages', label: 'Pages opened in a browser', column: 'Browser pages', short: 'Browser pages', total: 'Pages opened in a browser' },
  { key: 'modelCalls', label: 'AI thinking steps', column: 'Thinking steps', short: 'Thinking steps', total: 'AI thinking steps (total)' },
];
/** Smallest allowed API value per field (time: 1 minute). */
export function budgetMinimum(field: BudgetField): number { return field === 'browserPages' ? 0 : field === 'wallTimeSeconds' ? 60 : 1; }
/** API value → number shown in the input (minutes for time, one decimal at most). */
export function toDisplay(field: BudgetField, value: number): number { return field === 'wallTimeSeconds' ? Math.round(value / 6) / 10 : value; }
/** Input value → API value. NaN stays NaN so validation can flag it. */
export function fromDisplay(field: BudgetField, value: number | string): number {
  const numeric = typeof value === 'number' ? value : value.trim() === '' ? Number.NaN : Number(value);
  if (!Number.isFinite(numeric)) return Number.NaN;
  return field === 'wallTimeSeconds' ? Math.round(numeric * 60) : Math.round(numeric);
}
export function formatDisplay(field: BudgetField, value: number): string { return String(toDisplay(field, value)); }
/** The input `step`: half minutes for time, whole numbers otherwise. */
export function budgetStep(field: BudgetField): number { return field === 'wallTimeSeconds' ? 0.5 : 1; }
/**
 * Board copy for a budget field. `value` is in API units. `admitted` is set for Keep going
 * (cumulative totals must not go below what this research already had).
 */
export function budgetError(field: BudgetField, value: number, maximum: number, mode: ResearchMode, admitted?: number): string | undefined {
  if (!Number.isFinite(value) || value < budgetMinimum(field)) return field === 'browserPages' ? "Can't be less than 0." : 'Needs to be at least 1.';
  // Totals can stay at what was already used (another limit can grow), so equal is allowed.
  if (admitted !== undefined && value < admitted) return `Can't be less than the ${formatDisplay(field, admitted)} already used.`;
  if (value > maximum) return `Can't be more than ${formatDisplay(field, maximum)} for ${depthLabel(mode)}.`;
  return undefined;
}
export function budgetErrors(budget: ResearchBudget, maximum: ResearchBudget, mode: ResearchMode, admitted?: ResearchBudget): Partial<Record<BudgetField, string>> {
  const errors: Partial<Record<BudgetField, string>> = {};
  for (const { key } of BUDGET_FIELDS) {
    const message = budgetError(key, budget[key], maximum[key], mode, admitted?.[key]);
    if (message) errors[key] = message;
  }
  return errors;
}

// ---------------------------------------------------------------------------------------------
// Steps: a frontend mapping of the ResearchStage enum (the API has no steps field)
// ---------------------------------------------------------------------------------------------
export interface ResearchStep { readonly id: 'planning' | 'searching' | 'reading' | 'checking' | 'writing'; readonly short: string; readonly long: string }
export const RESEARCH_STEPS: ReadonlyArray<ResearchStep> = [
  { id: 'planning', short: 'Planning', long: 'Planning' },
  { id: 'searching', short: 'Searching', long: 'Searching the web' },
  { id: 'reading', short: 'Reading sources', long: 'Reading sources' },
  { id: 'checking', short: 'Checking facts', long: 'Checking facts' },
  { id: 'writing', short: 'Writing report', long: 'Writing the report' },
];
/** 0-based index of the current step; RESEARCH_STEPS.length when the research is over. */
export function stepIndex(stage: ResearchStage): number {
  switch (stage) {
    case 'queued': case 'planning': return 0;
    case 'searching': return 1;
    case 'fetching': return 2;
    case 'validating_evidence': return 3;
    case 'synthesizing': case 'persisting': case 'draining': return 4;
    default: return RESEARCH_STEPS.length;
  }
}
export type StepState = 'done' | 'now' | 'todo';
export interface StepView extends ResearchStep { readonly state: StepState; readonly number: number; readonly detail: string | null }
/** Vertical / inline steps with honest sub-lines (counts only when the API has them). */
export function researchSteps(stage: ResearchStage, detail?: ActiveResearchDetail | null): StepView[] {
  const current = stepIndex(stage);
  return RESEARCH_STEPS.map((step, index) => {
    const state: StepState = index < current ? 'done' : index === current ? 'now' : 'todo';
    let text: string | null = null;
    if (step.id === 'planning' && state === 'now') text = 'Working out what to look for';
    if (step.id === 'searching' && state !== 'todo' && detail) text = `${plural(detail.consumedBudget.searchRequests, 'search', 'searches')} so far`;
    if (step.id === 'reading' && state === 'now') text = 'Opening the most useful pages first';
    return { ...step, state, number: index + 1, detail: text };
  });
}
export interface ProgressView {
  /** "Reading sources · 6 of 12" or "Planning · step 1 of 5". */
  readonly headline: string;
  /** Screen-reader label: "Reading sources, 6 of 12". */
  readonly label: string;
  readonly percent: number;
  readonly stepNumber: number;
  readonly totalSteps: number;
}
export function researchProgress(stage: ResearchStage, detail?: ActiveResearchDetail | null): ProgressView {
  const index = Math.min(stepIndex(stage), RESEARCH_STEPS.length - 1);
  const step = RESEARCH_STEPS[index];
  const total = RESEARCH_STEPS.length;
  if (step.id === 'reading' && detail && detail.admittedBudget.fetchedSources > 0) {
    const done = Math.min(detail.consumedBudget.fetchedSources, detail.admittedBudget.fetchedSources);
    const of = detail.admittedBudget.fetchedSources;
    // Reading fills its own step slot, so the bar never goes backwards between steps.
    return { headline: `${step.short} · ${done} of ${of}`, label: `${step.short}, ${done} of ${of}`, percent: Math.round(((index + done / of) / total) * 100), stepNumber: index + 1, totalSteps: total };
  }
  return { headline: `${step.short} · step ${index + 1} of ${total}`, label: `${step.short}, step ${index + 1} of ${total}`, percent: Math.round((index / total) * 100), stepNumber: index + 1, totalSteps: total };
}

// ---------------------------------------------------------------------------------------------
// Status pill per research (summary or detail)
// ---------------------------------------------------------------------------------------------
export type ResearchStatusKind = 'running' | 'finished' | 'partly_done' | 'stopped' | 'not_finished' | 'deleting' | 'cleanup_failed' | 'cleanup_unknown' | 'deleted';
export interface ResearchStatusView { readonly kind: ResearchStatusKind; readonly label: string; readonly tone: AuraPillTone }
export function researchStatus(item: Pick<ResearchSummary, 'outcome' | 'contentState'>): ResearchStatusView {
  switch (item.contentState) {
    case 'deletion_pending': return { kind: 'deleting', label: 'Deleting…', tone: 'info' };
    case 'deletion_failed': return { kind: 'cleanup_failed', label: 'Needs a retry', tone: 'danger' };
    case 'cleanup_unknown': return { kind: 'cleanup_unknown', label: "Can't confirm", tone: 'warning' };
    case 'deleted': return { kind: 'deleted', label: 'Deleted', tone: 'neutral' };
    default: break;
  }
  switch (item.outcome) {
    case null: return { kind: 'running', label: 'Running', tone: 'info' };
    case 'completed': return { kind: 'finished', label: 'Finished', tone: 'success' };
    case 'partial': case 'budget_exhausted': return { kind: 'partly_done', label: 'Partly done', tone: 'warning' };
    case 'canceled': return { kind: 'stopped', label: 'Stopped', tone: 'neutral' };
    default: return { kind: 'not_finished', label: "Didn't finish", tone: 'danger' };
  }
}
export const isActiveResearch = (detail: ResearchDetail | null | undefined): detail is ActiveResearchDetail => !!detail && detail.contentState === 'active';

// ---------------------------------------------------------------------------------------------
// Outcome → plain reason (RES-10 partly done, RES-14 didn't finish)
// ---------------------------------------------------------------------------------------------
export type ResearchReasonKind = 'used_all' | 'used_all_again' | 'partial' | 'interrupted' | 'stopped' | 'web_off' | 'search_unreachable' | 'other';
export interface ResearchReason {
  readonly kind: ResearchReasonKind;
  /** Short line for the list row meta: "used all 12 sources before it was done". */
  readonly rowLine: string;
  readonly heading: string;
  readonly message: string;
  readonly tone: 'info' | 'warning' | 'danger';
  /** Show "Keep going (once)" (only when the API allows it). */
  readonly keepGoing: boolean;
  /** Show "Try again" (a new research with the same question; there is no retry endpoint). */
  readonly tryAgain: boolean;
  /** Show "Start new research". */
  readonly startNew: boolean;
}
export function researchReason(detail: ActiveResearchDetail): ResearchReason | null {
  const read = detail.sourceCount;
  const sources = plural(read, 'source');
  const kept = read === 1 ? 'is kept' : 'are kept';
  switch (detail.outcome) {
    case null: case 'completed': return null;
    case 'budget_exhausted': {
      const usedUp = detail.consumedBudget.fetchedSources >= detail.admittedBudget.fetchedSources;
      const all = detail.admittedBudget.fetchedSources;
      if (detail.extensionAccepted) {
        return { kind: 'used_all_again', rowLine: usedUp ? `used all ${plural(all, 'source')} before it was done` : 'reached its limit before it was done', heading: 'Aura used all its sources again', message: 'You already used Keep going once for this research. Start a new research to dig deeper.', tone: 'warning', keepGoing: false, tryAgain: false, startNew: true };
      }
      const canKeepGoing = detail.capabilities.canExtend;
      return { kind: 'used_all', rowLine: usedUp ? `used all ${plural(all, 'source')} before it was done` : 'reached its limit before it was done', heading: usedUp ? `Aura used all ${plural(all, 'source')} before it was done` : 'Aura reached its limit before it was done', message: 'What it found so far is below, but the answer may be incomplete.', tone: 'warning', keepGoing: canKeepGoing, tryAgain: false, startNew: !canKeepGoing };
    }
    case 'partial': {
      const missing = Math.max(0, detail.admittedBudget.fetchedSources - detail.consumedBudget.fetchedSources);
      const gap = missing > 0 ? `${missing} ${missing === 1 ? 'page' : 'pages'} it wanted wouldn't open` : "some pages it wanted wouldn't open";
      return { kind: 'partial', rowLine: "part of the question isn't covered", heading: "Part of the question isn't covered", message: `Aura read ${sources} but ${gap}. The partial report is below.`, tone: 'warning', keepGoing: false, tryAgain: false, startNew: true };
    }
    case 'interrupted':
      return { kind: 'interrupted', rowLine: 'Aura was interrupted', heading: 'Aura was interrupted', message: `It stopped before the research was complete, for example after a restart. ${read ? `The ${sources} it read ${kept}.` : 'No sources were collected.'}`, tone: 'warning', keepGoing: false, tryAgain: true, startNew: true };
    case 'canceled':
      return { kind: 'stopped', rowLine: 'stopped by you', heading: 'You stopped this research', message: `${read ? `The ${sources} Aura read ${kept} below.` : 'No sources were collected.'} There's no full report.`, tone: 'info', keepGoing: false, tryAgain: false, startNew: true };
    default:
      break;
  }
  if (detail.failureClass === 'provider_disabled') {
    return { kind: 'web_off', rowLine: 'web research was turned off', heading: 'Web research was turned off', message: `Aura stopped because web research is off. ${read ? `The ${sources} it read ${kept}.` : 'No sources were collected.'} You can try again once it's back on.`, tone: 'danger', keepGoing: false, tryAgain: false, startNew: false };
  }
  if (detail.failureClass === 'provider_unavailable') {
    return { kind: 'search_unreachable', rowLine: "the web search service wasn't reachable", heading: "The web search service wasn't reachable", message: `Aura stopped before it could write a report. ${read ? `The ${sources} it read ${kept} below.` : 'No sources were collected.'}`, tone: 'danger', keepGoing: false, tryAgain: true, startNew: true };
  }
  return { kind: 'other', rowLine: "Aura couldn't finish", heading: "Aura couldn't finish this research", message: `It stopped after reading ${sources}. The result isn't complete.`, tone: 'danger', keepGoing: false, tryAgain: true, startNew: true };
}
/** Plain words for the Advanced "Reason" row. */
export function failureReasonLabel(failure: ResearchFailureClass | null): string | null {
  switch (failure) {
    case null: return null;
    case 'provider_disabled': return 'Web research turned off';
    case 'provider_unavailable': return 'Search provider unavailable';
    case 'timeout': return 'Took too long';
    case 'quota_exceeded': return 'Usage limit reached';
    case 'authorization_denied': return 'Not allowed';
    case 'validation_failed': return "Sources couldn't be checked";
    default: return 'Something went wrong';
  }
}

// ---------------------------------------------------------------------------------------------
// Deleted research and cleanup (RES-15)
// ---------------------------------------------------------------------------------------------
export interface DeletionView {
  readonly heading: string;
  readonly message: string;
  readonly tone: 'info' | 'warning' | 'danger';
  /** Board row line, without the date for 'deleted'. */
  readonly rowLine: string;
  readonly action: { readonly kind: 'retry_cleanup' | 'reconcile_cleanup'; readonly label: string } | null;
  readonly supportReference: string;
}
export function deletionView(detail: Pick<DeletedResearchTombstone, 'id' | 'version' | 'contentState'>): DeletionView {
  const supportReference = researchSupportReference(detail.id, detail.version);
  switch (detail.contentState) {
    case 'deletion_pending': return { heading: 'Deleting this research', message: 'The question, sources and excerpts are already gone. Aura is finishing the cleanup. You can leave this page.', tone: 'info', rowLine: 'Deleting… · the question and sources are already removed', action: null, supportReference };
    case 'deletion_failed': return { heading: "Deleting didn't finish", message: "The content is already hidden and can't be opened. Ask Aura to finish removing it.", tone: 'danger', rowLine: "Deleting didn't finish · content already removed", action: { kind: 'retry_cleanup', label: 'Finish deleting' }, supportReference };
    case 'cleanup_unknown': return { heading: "Aura can't confirm the delete finished", message: 'The content is hidden. Check again before doing anything else.', tone: 'warning', rowLine: "Aura can't confirm the delete finished · content already removed", action: { kind: 'reconcile_cleanup', label: 'Check again' }, supportReference };
    default: return { heading: 'Research deleted', message: 'This research was deleted. Chats that mentioned it keep a placeholder.', tone: 'info', rowLine: 'Deleted', action: null, supportReference };
  }
}
export function researchSupportReference(id: string, version: number): string {
  let hash = 2166136261;
  for (const character of `research:${id}:${version}`) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return `RS-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

// ---------------------------------------------------------------------------------------------
// Keep going once: three plain choices worked out on the device as new cumulative limits
// ---------------------------------------------------------------------------------------------
export interface ExtensionChoice { readonly id: 'little' | 'more' | 'max'; readonly label: string; readonly description: string; readonly budget: ResearchBudget; readonly recommended: boolean }
export function extensionChoices(admitted: ResearchBudget, maximum: ResearchBudget): ExtensionChoice[] {
  const grows = (budget: ResearchBudget) => BUDGET_FIELDS.some(({ key }) => budget[key] > admitted[key]);
  const minutesMore = (budget: ResearchBudget) => {
    const minutes = Math.max(1, Math.round((budget.wallTimeSeconds - admitted.wallTimeSeconds) / 60));
    return `about ${minutes} more ${minutes === 1 ? 'minute' : 'minutes'}`;
  };
  const scaled = (extra: number): ResearchBudget => {
    const sources = Math.min(maximum.fetchedSources, admitted.fetchedSources + extra);
    const ratio = sources / Math.max(1, admitted.fetchedSources);
    const grow = (key: BudgetField) => Math.min(maximum[key], Math.max(admitted[key], Math.ceil(admitted[key] * ratio)));
    return { wallTimeSeconds: grow('wallTimeSeconds'), fetchedSources: sources, searchRequests: grow('searchRequests'), browserPages: grow('browserPages'), modelCalls: grow('modelCalls') };
  };
  const choices: ExtensionChoice[] = [];
  const seen = new Set<number>();
  for (const [id, label, extra] of [['little', 'A little more', 4], ['more', 'More', 10]] as const) {
    const budget = scaled(extra);
    const added = budget.fetchedSources - admitted.fetchedSources;
    if (added <= 0 || seen.has(budget.fetchedSources) || budget.fetchedSources >= maximum.fetchedSources) continue;
    seen.add(budget.fetchedSources);
    choices.push({ id, label, description: `+${plural(added, 'source')} · ${minutesMore(budget)}${id === 'more' ? ' · recommended' : ''}`, budget, recommended: id === 'more' });
  }
  const all: ResearchBudget = { ...maximum };
  if (grows(all)) {
    const added = all.fetchedSources - admitted.fetchedSources;
    const sourcesPart = added > 0 ? `+${plural(added, 'source')} (up to ${all.fetchedSources}) · ` : '';
    choices.push({ id: 'max', label: 'As much as allowed', description: `${sourcesPart}${minutesMore(all)}`, budget: all, recommended: !choices.some((choice) => choice.recommended) });
  }
  return choices;
}

// ---------------------------------------------------------------------------------------------
// Report text from the linked "Made by Aura" artifact (markdown preview)
// ---------------------------------------------------------------------------------------------
export interface ReportFinding { readonly text: string; readonly sourceIds: ReadonlyArray<string> }
export interface ParsedReport { readonly summary: ReadonlyArray<string>; readonly findings: ReadonlyArray<ReportFinding> }
const sourceTag = /\s*\[source:([^\]\s]+)\]/gu;
/**
 * Bullets become key findings (with their `[source:id]` tags lifted out); other paragraphs become
 * the summary. Headings and a paragraph that only repeats the question are dropped.
 */
export function parseResearchReport(text: string, question?: string | null): ParsedReport {
  const summary: string[] = [];
  const findings: ReportFinding[] = [];
  const normalizedQuestion = (question ?? '').trim();
  let paragraph: string[] = [];
  const flush = () => {
    const value = paragraph.join(' ').replace(sourceTag, '').trim();
    paragraph = [];
    if (value && value !== normalizedQuestion) summary.push(value);
  };
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    if (/^#{1,6}\s/u.test(line)) { flush(); continue; }
    const bullet = /^(?:[-*+]|\d+[.)])\s+(.*)$/u.exec(line);
    if (bullet) {
      flush();
      const ids = Array.from(bullet[1].matchAll(sourceTag), (match) => match[1]);
      const value = bullet[1].replace(sourceTag, '').trim();
      if (value) findings.push({ text: value, sourceIds: ids });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return { summary, findings };
}

// ---------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------
export function plural(count: number, one: string, many = `${one}s`): string { return `${count} ${count === 1 ? one : many}`; }
/** "consumertest.example" for a source line; empty when the URL can't be parsed. */
export function hostOf(url: string): string { try { return new URL(url).hostname.replace(/^www\./u, ''); } catch { return ''; } }

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short' });
const DAY_YEAR = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' });
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const valid = (iso: string | null | undefined): Date | null => { if (!iso) return null; const date = new Date(iso); return Number.isFinite(date.getTime()) ? date : null; };
/** "today 11:20" or "Monday 23 Nov" (with the year when it isn't this year). */
export function formatDay(iso: string | null | undefined, now: Date = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  if (sameDay(date, now)) return `today ${TIME.format(date)}`;
  return (date.getFullYear() === now.getFullYear() ? DAY : DAY_YEAR).format(date).replace(',', '');
}
/** "today 11:20" or "Friday 20 Nov 16:42". */
export function formatDayTime(iso: string | null | undefined, now: Date = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  if (sameDay(date, now)) return `today ${TIME.format(date)}`;
  return `${formatDay(iso, now)} ${TIME.format(date)}`;
}
/** "a few seconds ago", "3 minutes ago", "2 hours ago", else the day. */
export function formatAgo(iso: string | null | undefined, now: Date = new Date()): string {
  const date = valid(iso);
  if (!date) return '';
  const seconds = Math.max(0, Math.round((now.getTime() - date.getTime()) / 1000));
  if (seconds < 45) return 'a few seconds ago';
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${plural(hours, 'hour')} ago`;
  return formatDay(iso, now);
}
/** "3 of 5 min" style for the Advanced "Time used" row. */
export function formatMinutesUsed(usedSeconds: number, admittedSeconds: number): string {
  return `${toDisplay('wallTimeSeconds', usedSeconds)} of ${toDisplay('wallTimeSeconds', admittedSeconds)} min`;
}

// ---------------------------------------------------------------------------------------------
// Browser-boundary safety (kept aligned with the conversation policy)
// ---------------------------------------------------------------------------------------------
const researchOpaqueUuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export const isSafeResearchOpaqueUuid = (value: unknown): value is string => typeof value === 'string' && researchOpaqueUuidPattern.test(value);
function researchIpv4(host: string): readonly [number, number, number, number] | null { if (!/^\d+(?:\.\d+){3}$/u.test(host)) return null; const octets = host.split('.').map(Number); return octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255) ? octets as [number, number, number, number] : null; }
function prohibitedResearchIpv4(octets: readonly [number, number, number, number]): boolean { const [first, second, third, fourth] = octets; return first === 0 || first === 10 || first === 127 || (first === 100 && second >= 64 && second <= 127) || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 0) || (first === 192 && second === 2) || (first === 192 && second === 88 && third === 99) || (first === 192 && second === 168) || (first === 198 && second >= 18 && second <= 19) || (first === 198 && second === 51) || (first === 203 && second === 0) || first >= 224 || (first === 255 && second === 255 && third === 255 && fourth === 255); }
function researchIpv6(host: string): readonly number[] | null { if (!host.includes(':')) return null; const halves = host.split('::'); if (halves.length > 2) return null; const parsePart = (part: string): number[] | null => { if (!part) return []; const groups: number[] = []; for (const [index, piece] of part.split(':').entries()) { if (/^\d+(?:\.\d+){3}$/u.test(piece)) { if (index !== part.split(':').length - 1) return null; const octets = researchIpv4(piece); if (!octets) return null; groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]); } else if (/^[0-9a-f]{1,4}$/iu.test(piece)) groups.push(Number.parseInt(piece, 16)); else return null; } return groups; }; const left = parsePart(halves[0]); const right = parsePart(halves[1] ?? ''); if (!left || !right) return null; if (halves.length === 1) return left.length === 8 ? left : null; const missing = 8 - left.length - right.length; return missing > 0 ? [...left, ...Array.from({ length: missing }, () => 0), ...right] : null; }
function researchIpv6Prefix(groups: readonly number[], prefix: readonly number[], bits: number): boolean { const fullGroups = Math.floor(bits / 16); const remainder = bits % 16; for (let index = 0; index < fullGroups; index += 1) if (groups[index] !== (prefix[index] ?? 0)) return false; return remainder === 0 || (groups[fullGroups] & (0xffff << (16 - remainder))) === ((prefix[fullGroups] ?? 0) & (0xffff << (16 - remainder))); }
function prohibitedResearchIpv6(groups: readonly number[]): boolean { return groups.every((group) => group === 0) || (groups.slice(0, 7).every((group) => group === 0) && groups[7] === 1) || researchIpv6Prefix(groups, [0xfc00], 7) || researchIpv6Prefix(groups, [0xfe80], 10) || researchIpv6Prefix(groups, [0xfec0], 10) || researchIpv6Prefix(groups, [0xff00], 8) || researchIpv6Prefix(groups, [0x0100], 64) || researchIpv6Prefix(groups, [0x2001, 0], 32) || researchIpv6Prefix(groups, [0x2001, 0x0002], 48) || researchIpv6Prefix(groups, [0x2001, 0x0010], 28) || researchIpv6Prefix(groups, [0x2001, 0x0db8], 32) || researchIpv6Prefix(groups, [0x3fff], 20) || (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff); }
export function isResearchPublicHostname(hostname: string): boolean { const host = hostname.toLowerCase().replace(/^\[|\]$/g, ''); if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === 'metadata' || host.endsWith('.metadata.google.internal')) return false; const ipv4 = researchIpv4(host); if (/^\d+(?:\.\d+){3}$/u.test(host)) return ipv4 !== null && !prohibitedResearchIpv4(ipv4); const ipv6 = researchIpv6(host); return ipv6 ? !prohibitedResearchIpv6(ipv6) : true; }
const researchRetrievedAtPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/u;
export function isValidResearchRetrievedAt(value: string): boolean { const match = researchRetrievedAtPattern.exec(value); if (!match) return false; const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]); const hour = Number(match[4]); const minute = Number(match[5]); const second = Number(match[6]); const timezone = match[7]; const offsetHour = timezone === 'Z' ? 0 : Number(timezone.slice(1, 3)); const offsetMinute = timezone === 'Z' ? 0 : Number(timezone.slice(4, 6)); const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate(); return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth && hour <= 23 && minute <= 59 && second <= 59 && offsetHour <= 23 && offsetMinute <= 59 && Number.isFinite(Date.parse(value)); }
/** Source links: public https only, no credentials, ports, query or fragment. */
export function safeResearchUrl(value: unknown): string | null { if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null; try { const url = new URL(value); if (url.protocol !== 'https:' || url.username || url.password || (url.port !== '' && url.port !== '443') || !isResearchPublicHostname(url.hostname) || url.search || url.hash) return null; return url.href; } catch { return null; } }
/** Starting links typed by the user: public https pages (queries allowed). */
export function isAllowedSeedUrl(value: string): boolean { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && (url.port === '' || url.port === '443') && isResearchPublicHostname(url.hostname) && value.length <= 2048; } catch { return false; } }
