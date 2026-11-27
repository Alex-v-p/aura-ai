import type { MemoryCollectionScopeType, MemoryKind, MemoryLifecycleStatus, MemoryProvenanceType, MemoryScope } from '@aura/aura-api-client';
import type { MemoryFilters } from './memory-models';

/** Plain-language words for the Saved list (design: W2MemSaved, W2MemFilters). */
export type MemoryStatusChoice = 'active' | 'dormant' | 'disabled' | 'archived' | 'all';
export type MemoryRowAction = 'pin' | 'unpin' | 'correct' | 'disable' | 'reactivate' | 'archive' | 'link' | 'delete';

export const MEMORY_STATUS_CHOICES: ReadonlyArray<{ readonly value: MemoryStatusChoice; readonly label: string }> = [
  { value: 'active', label: 'Active' },
  { value: 'dormant', label: 'Not used lately' },
  { value: 'disabled', label: 'Turned off' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
];

export const MEMORY_KIND_CHOICES: ReadonlyArray<{ readonly value: MemoryKind; readonly label: string }> = [
  { value: 'semantic', label: 'Fact' },
  { value: 'preference', label: 'Preference' },
  { value: 'episodic', label: 'Event' },
  { value: 'procedural', label: 'How-to' },
  { value: 'system', label: 'System' },
];

export const MEMORY_SOURCE_CHOICES: ReadonlyArray<{ readonly value: MemoryProvenanceType; readonly label: string; readonly summary: string }> = [
  { value: 'conversation_message', label: 'Chat', summary: 'From chats' },
  { value: 'manual', label: 'Added by you', summary: 'Added by you' },
  { value: 'run', label: 'Workflow run', summary: 'From workflow runs' },
  { value: 'system', label: 'Aura', summary: 'From Aura' },
  { value: 'import', label: 'Import', summary: 'Imported' },
];

export const MEMORY_CONFIDENCE_CHOICES: ReadonlyArray<{ readonly value: number; readonly label: string }> = [
  { value: 0.6, label: 'Fairly sure (60%+)' },
  { value: 0.85, label: 'Very sure (85%+)' },
];

export const MEMORY_AUDIENCE_CHOICES: ReadonlyArray<{ readonly value: MemoryCollectionScopeType; readonly label: string }> = [
  { value: 'all', label: 'Any' },
  { value: 'user', label: 'All my assistants' },
  { value: 'agent', label: 'Only one assistant' },
];

const statusPillLabels: Partial<Record<MemoryLifecycleStatus, string>> = {
  dormant: 'Not used lately', disabled: 'Turned off', archived: 'Archived', disputed: 'Contradicted', superseded: 'Replaced',
};

/** Pill words for a non-active memory; null for active memories (no pill). */
export function memoryStatusPill(status: MemoryLifecycleStatus): string | null { return statusPillLabels[status] ?? null; }

export function memoryStatusChoice(filters: MemoryFilters): MemoryStatusChoice {
  const status = filters.status;
  return status === 'active' || status === 'dormant' || status === 'disabled' || status === 'archived' ? status : 'all';
}

export function memoryStatusLabel(filters: MemoryFilters): string {
  const status = filters.status;
  if (status === 'disputed') return 'Contradicted';
  if (status === 'superseded') return 'Replaced';
  return MEMORY_STATUS_CHOICES.find((choice) => choice.value === memoryStatusChoice(filters))?.label ?? 'All';
}

/** The list opens on Active, as drawn on every Saved board. */
export function defaultSavedFilters(): MemoryFilters { return { scopeType: 'all', status: 'active' }; }

const lifecycleStatuses: ReadonlyArray<MemoryLifecycleStatus> = ['active', 'dormant', 'archived', 'disabled', 'disputed', 'superseded'];

/** Reads `?status=` (absent = Active, `all` = every status), `?q=` and `?pinned=1` (only pinned) from the list URL. */
export function savedFiltersFromQuery(current: MemoryFilters, query: { readonly get: (key: string) => string | null }): MemoryFilters {
  const rawStatus = query.get('status');
  const status: MemoryLifecycleStatus | undefined = rawStatus === 'all' ? undefined : lifecycleStatuses.find((value) => value === rawStatus) ?? 'active';
  const q = (query.get('q') ?? '').slice(0, 200);
  const pinned = query.get('pinned') === '1' ? true : undefined;
  return { ...current, q: q || undefined, status, pinned };
}

/** The list part of the URL: search text, a non-default status and the Pinned filter. */
export function savedListQuery(filters: MemoryFilters): Record<string, string> {
  const query: Record<string, string> = {};
  if (filters.q) query['q'] = filters.q;
  if (!filters.status) query['status'] = 'all';
  else if (filters.status !== 'active') query['status'] = filters.status;
  if (filters.pinned === true) query['pinned'] = '1';
  return query;
}

/** True when the URL-backed part of the view (search, status or Pinned) differs, e.g. after back/forward. */
export function savedQueryChanged(a: MemoryFilters, b: MemoryFilters): boolean {
  return (a.q ?? '') !== (b.q ?? '') || a.status !== b.status || (a.pinned === true) !== (b.pinned === true);
}

export function memoryAudience(filters: MemoryFilters): MemoryCollectionScopeType {
  return filters.scopeType === 'user' || filters.scopeType === 'agent' ? filters.scopeType : 'all';
}

/** Number of "More filters" in use, for the badge (the date range counts once). */
export function moreFiltersCount(filters: MemoryFilters): number {
  return [
    filters.agentProfileId || memoryAudience(filters) !== 'all',
    filters.kind,
    filters.provenanceType,
    filters.confidenceMin !== undefined,
    filters.createdFrom || filters.createdTo,
    filters.includeHistorical,
  ].filter(Boolean).length;
}

/** True when anything other than the default view is applied (search, status, Pinned or More filters). */
export function hasSavedFilters(filters: MemoryFilters): boolean {
  return Boolean(filters.q) || filters.status !== 'active' || filters.pinned === true || moreFiltersCount(filters) > 0;
}

/** One line under the toolbar when More filters is folded: "Home helper · From chats · Saved after 1 Oct". */
export function moreFiltersSummary(filters: MemoryFilters, agentName: (id: string) => string | null): string {
  const parts: string[] = [];
  if (filters.agentProfileId) parts.push(agentName(filters.agentProfileId) ?? 'One assistant');
  else if (filters.scopeType === 'user') parts.push('All my assistants');
  else if (filters.scopeType === 'agent') parts.push('Only one assistant');
  const kind = MEMORY_KIND_CHOICES.find((choice) => choice.value === filters.kind);
  if (kind) parts.push(kind.label);
  const source = MEMORY_SOURCE_CHOICES.find((choice) => choice.value === filters.provenanceType);
  if (source) parts.push(source.summary);
  if (filters.createdFrom && filters.createdTo) parts.push(`Saved ${shortDay(filters.createdFrom)} to ${shortDay(filters.createdTo)}`);
  else if (filters.createdFrom) parts.push(`Saved after ${shortDay(filters.createdFrom)}`);
  else if (filters.createdTo) parts.push(`Saved before ${shortDay(filters.createdTo)}`);
  if (filters.confidenceMin !== undefined) parts.push(`At least ${Math.round(filters.confidenceMin * 100)}% sure`);
  if (filters.includeHistorical) parts.push('With replaced and contradicted');
  return parts.join(' · ');
}

export function memoryScopeWho(scope: MemoryScope, agentName: (id: string) => string | null): { readonly label: string; readonly agentId: string | null; readonly agentName: string | null } {
  if (scope.type === 'user') return { label: 'All my assistants', agentId: null, agentName: null };
  return { label: 'Only', agentId: scope.agentProfileId, agentName: agentName(scope.agentProfileId) ?? 'one assistant' };
}

/** "just now", "Today", "Yesterday", "3 days ago", then "12 Nov" (or "12 Nov 2025" in another year). */
export function memoryUpdatedLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  const elapsed = now.getTime() - date.getTime();
  if (elapsed >= 0 && elapsed < 60_000) return 'just now';
  const startOfDay = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return `${days} days ago`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

function shortDay(day: string): string {
  const date = new Date(`${day}T00:00:00`);
  return Number.isNaN(date.getTime()) ? day : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(date);
}

/** Shortened memory text for a toast: `Pinned "Prefers trains over short flights…"`. */
export function memoryToastText(content: string, max = 40): string {
  const text = content.replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
