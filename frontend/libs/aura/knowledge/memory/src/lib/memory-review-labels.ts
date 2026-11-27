import type { MemoryCandidateAction, MemoryCandidateSummary, MemoryKind, MemoryScope, MemorySensitivity } from '@aura/aura-api-client';
import type { AuraPillTone } from '@aura/shared/ui';
import { isActionableReviewCandidate } from './memory-models';

/** Plain-language copy for Memory › To review (MEM-18 to MEM-23). Pure, so it is unit-tested. */

export type ReviewApprovalAction = Exclude<MemoryCandidateAction, 'ignore' | 'review'>;

export interface ReviewPill { readonly label: string; readonly tone: AuraPillTone }

export const REJECT_REASONS: ReadonlyArray<string> = ['Not worth keeping', 'Not true', 'Too personal', 'Out of date'];
export const DEFAULT_REJECT_REASON = REJECT_REASONS[0];
/** Core keeps the first 64 characters of a rejection reason. */
export const REJECT_REASON_MAX = 64;

export const APPROVAL_ACTIONS: ReadonlyArray<{ readonly value: ReviewApprovalAction; readonly label: string }> = [
  { value: 'create', label: 'Adds a new memory' },
  { value: 'supersede', label: 'Replaces the related memory' },
  { value: 'reinforce', label: 'Strengthens the related memory' },
  { value: 'dispute', label: 'Contradicts the related memory' },
];

export const KIND_OPTIONS: ReadonlyArray<{ readonly value: MemoryKind; readonly label: string }> = [
  { value: 'preference', label: 'Preference' },
  { value: 'semantic', label: 'Fact' },
  { value: 'episodic', label: 'Event' },
  { value: 'procedural', label: 'How-to' },
  { value: 'system', label: 'System note' },
];

const SENSITIVITY_LABELS: Readonly<Record<MemorySensitivity, string>> = {
  ordinary: 'Normal', health: 'Health', finance: 'Money', identity: 'Identity', intimate: 'Private life',
  precise_location: 'Exact location', sensitive: 'Personal', credential: 'Password or key', unknown_risk: 'Might be personal',
};

export function sensitivityLabel(sensitivity: MemorySensitivity): string { return SENSITIVITY_LABELS[sensitivity] ?? 'Personal'; }

export function approvalAction(action: MemoryCandidateAction): ReviewApprovalAction {
  return action === 'ignore' || action === 'review' ? 'create' : action;
}

export function actionLabel(action: MemoryCandidateAction): string {
  switch (action) {
    case 'supersede': return 'Replaces an existing memory';
    case 'reinforce': return 'Strengthens an existing memory';
    case 'dispute': return 'Contradicts an existing memory';
    default: return 'Adds a new memory';
  }
}

export function kindLabel(kind: MemoryKind | null): string {
  return KIND_OPTIONS.find((option) => option.value === kind)?.label ?? 'Not set';
}

/** True when the suggestion can't be kept or edited (MEM-23). */
export function isIncompleteSuggestion(candidate: MemoryCandidateSummary): boolean {
  return candidate.state === 'review' && !isActionableReviewCandidate(candidate);
}

/** Pills appear only when the data says something worth flagging. */
export function suggestionPills(candidate: MemoryCandidateSummary): ReadonlyArray<ReviewPill> {
  if (isIncompleteSuggestion(candidate)) return [{ label: 'Incomplete', tone: 'danger' }];
  const pills: ReviewPill[] = [];
  if (candidate.sensitivity !== 'ordinary') pills.push({ label: sensitivityLabel(candidate.sensitivity), tone: 'warning' });
  if (candidate.action === 'supersede') pills.push({ label: 'Updates a memory', tone: 'info' });
  else if (candidate.action === 'reinforce') pills.push({ label: 'Confirms a memory', tone: 'info' });
  else if (candidate.action === 'dispute') pills.push({ label: 'Contradicts a memory', tone: 'info' });
  return pills;
}

export function suggestionText(candidate: MemoryCandidateSummary): string {
  return candidate.content?.trim() || 'Suggestion text is missing';
}

export function confidenceLabel(confidence: number): string {
  const percent = Math.round(Math.max(0, Math.min(1, confidence)) * 100);
  const words = confidence >= 0.85 ? 'Very sure' : confidence >= 0.65 ? 'Fairly sure' : confidence >= 0.4 ? 'Not very sure' : 'Unsure';
  return `${words} (${percent}%)`;
}

export function scopeLabel(scope: MemoryScope | null, agentName: (id: string) => string | null): string {
  if (!scope) return 'Not decided yet';
  if (scope.type === 'user') return 'All my assistants';
  return `Only ${agentName(scope.agentProfileId) ?? 'one assistant'}`;
}

/** "2 hours ago", "Yesterday", "Mon", "3 Nov" or "3 Nov 2025". */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return '';
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (then.getTime() >= startOfToday) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.ceil((startOfToday - then.getTime()) / 86400000);
  if (days <= 1) return 'Yesterday';
  if (days < 7) return then.toLocaleDateString('en-GB', { weekday: 'short' });
  return then.toLocaleDateString('en-GB', then.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The source line under each row. Core gives no chat title for a suggestion, so it says "a chat". */
export function sourceLine(candidate: MemoryCandidateSummary, now?: Date): string {
  const when = relativeTime(candidate.createdAt, now);
  return when ? `From a chat · ${when}` : 'From a chat';
}

/** Chip label plus the optional note, never empty, within Core's limit. */
export function rejectReason(chip: string, note: string): string {
  const base = chip.trim() || DEFAULT_REJECT_REASON;
  const extra = note.trim().replace(/\s+/g, ' ');
  return (extra ? `${base}: ${extra}` : base).slice(0, REJECT_REASON_MAX);
}

/** "If you keep it" sentence start; the related memory link follows when there is one. */
export function keepEffect(action: MemoryCandidateAction, hasRelated: boolean): string {
  if (!hasRelated) return 'It becomes a new memory.';
  switch (action) {
    case 'supersede': return 'It replaces';
    case 'reinforce': return 'It strengthens';
    case 'dispute': return 'It marks as contradicted';
    default: return 'It is linked to';
  }
}

export function positionText(index: number, loaded: number, hasMore: boolean): string {
  if (index < 0) return '';
  return hasMore ? `Suggestion ${index + 1}` : `Suggestion ${index + 1} of ${loaded}`;
}

/** The id that opens after the current one leaves the queue (same slot, else the one before). */
export function nextSuggestionId(ids: ReadonlyArray<string>, currentId: string): string | null {
  const index = ids.indexOf(currentId);
  const rest = ids.filter((id) => id !== currentId);
  if (rest.length === 0) return null;
  if (index < 0) return rest[0];
  return rest[Math.min(index, rest.length - 1)];
}

/** `yyyy-mm-dd` for a date input, from an ISO timestamp. */
export function dateInputValue(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

/** End of the chosen day, as ISO, or null for "no end". */
export function validToFromInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(`${value}T23:59:59Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** `?scopeType=&agentProfileId=` for a /memory/:id link, so the Saved page opens the memory in the right scope. */
export function memoryScopeQuery(scope: MemoryScope | null): Record<string, string> {
  if (!scope) return {};
  return scope.type === 'agent' ? { scopeType: 'agent', agentProfileId: scope.agentProfileId } : { scopeType: 'user' };
}

/** Page state from the store's last error status (401 and 403 reset the session). */
export function sessionIssue(failed: boolean, status: number | null): 'none' | 'session' | 'forbidden' | 'error' {
  if (status === 401) return 'session';
  if (status === 403) return 'forbidden';
  return failed ? 'error' : 'none';
}

/** Plain text for a failed Keep / Don't keep, from the store's last error status. */
export function actionErrorMessage(status: number | null): string {
  if (status === 409) return 'It changed somewhere else. Reload the page and try again.';
  if (status === 404) return 'It was already handled somewhere else.';
  if (status === 503) return 'Memory is busy right now.';
  return 'Something went wrong.';
}
