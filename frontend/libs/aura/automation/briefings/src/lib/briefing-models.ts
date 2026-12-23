import { InjectionToken } from '@angular/core';
import type { BriefingCapabilities, BriefingOccurrence, BriefingResult, BriefingSchedule, ClientTimeZone, CreateBriefingScheduleRequest, BriefingDeletionReceipt } from '@aura/aura-api-client';

export type { BriefingCapabilities, BriefingDailyCadence, BriefingExecutionPolicyReferences, BriefingOccurrence, BriefingResult, BriefingSchedule, BriefingSourceGrants, ClientTimeZone, CreateBriefingScheduleRequest, BriefingDeletionReceipt } from '@aura/aura-api-client';

export interface BriefingApi {
  clearSession?(): void;
  capabilities(): Promise<BriefingCapabilities>;
  list(status?: 'active' | 'paused' | 'deleted'): Promise<{ readonly items: ReadonlyArray<BriefingSchedule>; readonly nextCursor: string | null }>;
  get(id: string): Promise<BriefingSchedule>;
  create(request: CreateBriefingScheduleRequest, idempotencyKey?: string): Promise<BriefingSchedule>;
  pause(id: string, expectedVersion: number, idempotencyKey?: string): Promise<BriefingSchedule>;
  resume(id: string, expectedVersion: number, idempotencyKey?: string): Promise<BriefingSchedule>;
  deleteSchedule(id: string, expectedVersion: number, idempotencyKey?: string): Promise<BriefingDeletionReceipt>;
  requestNow(scheduleId: string, command: { readonly expectedVersion: number }, idempotencyKey?: string): Promise<BriefingOccurrence>;
  occurrences(id: string, options?: { readonly cursor?: string; readonly limit?: number }): Promise<{ readonly items: ReadonlyArray<BriefingOccurrence>; readonly nextCursor: string | null }>;
  occurrence(scheduleId: string, occurrenceId: string): Promise<BriefingOccurrence>;
  deleteHistory(scheduleId: string, expectedScheduleVersion: number, idempotencyKey?: string): Promise<BriefingDeletionReceipt>;
  result(id: string): Promise<BriefingResult>;
  deleteResult(id: string, expectedVersion: number, idempotencyKey?: string): Promise<BriefingDeletionReceipt>;
}

export const BRIEFING_API = new InjectionToken<BriefingApi>('AURA_BRIEFING_API');

export interface BriefingDraft {
  readonly displayName: string;
  readonly localTime: string;
  readonly timeZone: ClientTimeZone | '';
  readonly agentRevisionId: string;
  readonly calendarIds: ReadonlyArray<string>;
  readonly documentIds: ReadonlyArray<string>;
}

export const emptyBriefingDraft = (): BriefingDraft => ({ displayName: '', localTime: '08:00', timeZone: '', agentRevisionId: '', calendarIds: [], documentIds: [] });

export function validateBriefingDraft(draft: BriefingDraft, capabilities: BriefingCapabilities | null, eligibleAgentRevisionIds: ReadonlySet<string> | null = null): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (!draft.displayName.trim()) errors['displayName'] = 'Give this briefing a name.';
  else if (draft.displayName.trim().length > 80) errors['displayName'] = 'Use 80 characters or fewer.';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(draft.localTime)) errors['localTime'] = 'Use a local time such as 08:00.';
  if (!draft.timeZone || !isIanaTimeZone(draft.timeZone)) errors['timeZone'] = 'Choose a valid IANA timezone.';
  if (!draft.agentRevisionId) errors['agentRevisionId'] = 'Choose an active agent revision.';
  else if (eligibleAgentRevisionIds && !eligibleAgentRevisionIds.has(draft.agentRevisionId)) errors['agentRevisionId'] = 'Choose an active revision with a valid pinned tool policy.';
  if (!draft.calendarIds.length) errors['calendarIds'] = 'Choose at least one calendar.';
  if (!draft.documentIds.length) errors['documentIds'] = 'Choose at least one ready document.';
  if (!capabilities) errors['capability'] = 'Briefing settings are still loading.';
  else if (capabilities.cadenceKind !== 'daily' || capabilities.memoryEnabled || capabilities.toolsEnabled) errors['capability'] = 'The briefing capability is not available for this workspace.';
  return errors;
}

export function hasPinnedToolPolicy(revision: { readonly toolPolicyRevisionId?: string }): boolean {
  const value = revision.toolPolicyRevisionId?.trim();
  return Boolean(value && !value.includes(' '));
}

export function isIanaTimeZone(value: string): value is ClientTimeZone {
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }).format(); return value === 'UTC' || value.includes('/'); } catch { return false; }
}

/** True while an occurrence is still being prepared (scheduled, admitted or running). */
export function isOccurrencePending(status: BriefingOccurrence['status']): boolean { return status === 'scheduled' || status === 'admitted' || status === 'running'; }

export function briefingStatusLabel(status: BriefingSchedule['status']): string { return status === 'active' ? 'Active' : status === 'paused' ? 'Paused' : 'Deleted'; }
export function occurrenceStatusLabel(status: BriefingOccurrence['status']): string { return status.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase()); }
export function sourceCompletenessLabel(value: BriefingOccurrence['sourceCompleteness'] | BriefingResult['sourceCompleteness']): string { return value === 'complete' ? 'All selected sources were available' : value === 'partial' ? 'Some selected sources were unavailable' : value === 'unavailable' ? 'Selected sources were unavailable' : 'Source completeness is unknown'; }

/** Pill tone for a past briefing; matches the shared `aura-pill` tones. */
export type BriefingPlainTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
/** Plain status name, pill tone and one-line explanation for a past briefing (raw status stays under Advanced). */
export interface BriefingPlainStatus { readonly label: string; readonly tone: BriefingPlainTone; readonly hint: string }

export function occurrencePlainStatus(status: BriefingOccurrence['status']): BriefingPlainStatus {
  switch (status) {
    case 'completed': return { label: 'Delivered', tone: 'success', hint: 'All the calendars and files you picked were used.' };
    case 'partial': return { label: 'Partly delivered', tone: 'warning', hint: "Some of your calendars or files couldn't be read." };
    case 'failed': return { label: "Didn't arrive", tone: 'danger', hint: "Aura couldn't make this briefing." };
    case 'canceled': return { label: 'Stopped', tone: 'neutral', hint: 'Stopped before it finished.' };
    case 'skipped': return { label: 'Skipped', tone: 'neutral', hint: 'It was paused at that time.' };
    case 'unknown': return { label: 'Checking', tone: 'warning', hint: "We're not sure it finished. Refresh to check." };
    case 'admitted': case 'running': return { label: 'Preparing', tone: 'info', hint: 'Aura is writing it now.' };
    default: return { label: 'Coming up', tone: 'neutral', hint: 'Scheduled, not run yet.' };
  }
}

/** Plain sentence for which sources a briefing could use. */
export function sourceCompletenessSentence(value: BriefingOccurrence['sourceCompleteness'] | BriefingResult['sourceCompleteness']): string {
  return value === 'complete' ? 'All the calendars and files you picked were available.' : value === 'partial' ? "Some of the calendars and files you picked weren't available." : value === 'unavailable' ? "None of the calendars and files you picked were available." : "We're not sure which calendars and files were available.";
}

const zonedParts = (iso: string, timeZone: string | undefined, options: Intl.DateTimeFormatOptions): string => {
  try { return new Intl.DateTimeFormat('en-GB', { ...options, timeZone }).format(new Date(iso)); } catch { return new Intl.DateTimeFormat('en-GB', options).format(new Date(iso)); }
};
/** "Thu 26 Nov" in the given timezone. */
export function briefingDayLabel(iso: string, timeZone?: string): string { return zonedParts(iso, timeZone, { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ''); }
/** A wall-clock time as HH:mm: the API may send "07:30:00"; anything unexpected is returned as is. */
export function briefingClock(value: string | null | undefined): string { const match = /^(\d{1,2}):(\d{2})/.exec(value ?? ''); return match ? `${match[1].padStart(2, '0')}:${match[2]}` : value ?? ''; }
/** "07:31" (24h) in the given timezone. */
export function briefingTimeLabel(iso: string, timeZone?: string): string { return zonedParts(iso, timeZone, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); }
/** "2026-11-26" (calendar date) in the given timezone. */
export function briefingLocalDate(iso: string, timeZone?: string): string { return zonedParts(iso, timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' }).split('/').reverse().join('-'); }
