import type {
  MemoryDetail, MemoryEmbeddingGenerationStatus, MemoryKind, MemoryLifecycleStatus, MemoryProvenanceType, MemoryRelation, MemoryScope,
} from '@aura/aura-api-client';
import type { AuraIconName, AuraPillTone } from '@aura/shared/ui';

/** Flows the list page can ask the detail to open once after load (`?action=`). */
export type MemoryDetailAction = 'correct' | 'disable' | 'reactivate' | 'archive' | 'link' | 'delete' | 'pin';
/** Status changes the short confirm dialog handles. */
export type MemoryStatusTarget = 'disabled' | 'active' | 'archived';
export type MemoryLinkKind = 'superseded' | 'disputed';

/** The UI asks for DELETE; the API still requires its own phrase. */
export const MEMORY_DELETE_WORD = 'DELETE';
export const MEMORY_PURGE_PHRASE = 'PURGE MEMORY';

export function isDeleteWord(value: string): boolean { return value.trim().toUpperCase() === MEMORY_DELETE_WORD; }

export function statusWord(status: MemoryLifecycleStatus): string {
  switch (status) {
    case 'disabled': return 'Turned off';
    case 'archived': return 'Archived';
    case 'dormant': return 'Not used lately';
    case 'superseded': return 'Replaced';
    case 'disputed': return 'Contradicted';
    default: return 'Active';
  }
}
export function statusTone(status: MemoryLifecycleStatus): AuraPillTone { return status === 'disputed' ? 'warning' : 'neutral'; }

export const KIND_OPTIONS: ReadonlyArray<{ readonly value: MemoryKind; readonly label: string }> = [
  { value: 'preference', label: 'Preference' },
  { value: 'semantic', label: 'Fact' },
  { value: 'episodic', label: 'Event' },
  { value: 'procedural', label: 'How-to' },
];
export function kindWord(kind: MemoryKind): string { return kind === 'system' ? 'System note' : KIND_OPTIONS.find((option) => option.value === kind)?.label ?? kind; }

export function percent(value: number): string { return `${Math.round(value * 100)}%`; }
export function confidenceWord(value: number): string {
  if (value >= 0.995) return 'Certain';
  if (value >= 0.85) return 'Very sure';
  if (value >= 0.6) return 'Fairly sure';
  return 'Not sure';
}
export function importanceWord(value: number): string { return value >= 0.7 ? 'High' : value >= 0.35 ? 'Normal' : 'Low'; }

export function fadeWord(days: number): string {
  if (days < 1) return 'Less than a day unless used';
  if (days < 14) return `About ${Math.round(days)} ${Math.round(days) === 1 ? 'day' : 'days'} unless used`;
  if (days < 300) return `About ${Math.round(days)} days unless used`;
  const years = Math.round(days / 365);
  return years <= 1 ? 'About a year unless used' : `About ${years} years unless used`;
}

export interface NumberOption { readonly value: number; readonly label: string }
export const CONFIDENCE_OPTIONS: ReadonlyArray<NumberOption> = [
  { value: 0.9, label: 'Very sure' }, { value: 0.7, label: 'Fairly sure' }, { value: 0.4, label: 'Not sure' },
];
export const IMPORTANCE_OPTIONS: ReadonlyArray<NumberOption> = [
  { value: 0.8, label: 'High' }, { value: 0.5, label: 'Normal' }, { value: 0.2, label: 'Low' },
];
export const FADE_OPTIONS: ReadonlyArray<NumberOption> = [
  { value: 30, label: 'About 30 days unless used' }, { value: 90, label: 'About 90 days unless used' }, { value: 365, label: 'About a year unless used' },
];
/** Word options plus the current exact value when it is not one of the presets, so saving never changes it silently. */
export function withCurrent(options: ReadonlyArray<NumberOption>, current: number, label: (value: number) => string): ReadonlyArray<NumberOption> {
  return options.some((option) => option.value === current) ? options : [{ value: current, label: `${label(current)} (current)` }, ...options];
}

export function scopeWord(scope: MemoryScope, agentName: string | null): string {
  if (scope.type === 'user') return 'All my assistants';
  return agentName ? `Only ${agentName}` : 'Only one assistant';
}

/** Core records a chat suggestion you approved as `run`, so both read as a chat (shared with memory-source.ts). */
export function provenanceTitle(type: MemoryProvenanceType): string {
  switch (type) {
    case 'conversation_message':
    case 'run': return 'From a chat';
    case 'manual': return 'Added by you';
    case 'import': return 'Imported';
    default: return 'Added by Aura';
  }
}
export function provenanceIcon(type: MemoryProvenanceType): AuraIconName {
  switch (type) {
    case 'conversation_message':
    case 'run': return 'message-circle';
    case 'manual': return 'user';
    case 'import': return 'upload';
    default: return 'sparkles';
  }
}
/** An honest note for a chat source Aura can't link to; null when there is a chat to open or nothing to say. */
export function provenanceNote(type: MemoryProvenanceType, conversationId?: string | null): string | null {
  if (conversationId) return null;
  if (type === 'conversation_message' || type === 'run') return "Aura can't show which chat this came from yet.";
  return null;
}

export function searchIndexWord(status: MemoryEmbeddingGenerationStatus): string {
  switch (status) {
    case 'active': return 'Ready';
    case 'building': return 'Building';
    case 'retired': return 'Replaced';
    default: return 'Failed';
  }
}

/**
 * Core writes a relation on the memory whose status changed, typed by the transition:
 * a `supersedes` link on a replaced memory points at the memory that replaces it.
 */
export function relationWord(relation: MemoryRelation, detail: Pick<MemoryDetail, 'status'>): string {
  switch (relation.type) {
    case 'supersedes': return detail.status === 'superseded' ? 'Replaced by' : 'Replaces';
    case 'superseded_by': return 'Replaced by';
    case 'disputes': return 'Contradicts';
    default: return 'Contradicted by';
  }
}

export function shortText(text: string, max = 60): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

const dayFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const fullFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
/** "12 Nov" this year, "12 Nov 2025" otherwise. */
export function shortDate(value: string | null | undefined, now = new Date()): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.getFullYear() === now.getFullYear() ? dayFormat.format(date) : fullFormat.format(date);
}
export function longDate(value: string | null | undefined): string {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : fullFormat.format(date);
}

export function validWord(validFrom: string | null, validTo: string | null): string {
  if (!validFrom && !validTo) return 'Always (no start or end date)';
  if (validFrom && !validTo) return `From ${longDate(validFrom)}, no end date`;
  if (!validFrom && validTo) return `Until ${longDate(validTo)}`;
  return `${longDate(validFrom)} to ${longDate(validTo)}`;
}

/** Plain words for the status confirm dialog. */
export function statusDialogCopy(target: MemoryStatusTarget, text: string, from: MemoryLifecycleStatus): {
  readonly title: string; readonly body: string; readonly confirm: string; readonly busy: string; readonly errorTitle: string; readonly errorBody: string; readonly toast: string;
} {
  const quoted = `"${shortText(text, 80)}"`;
  if (target === 'disabled') return {
    title: 'Turn off this memory?', body: `Assistants won't use ${quoted} until you turn it back on. Nothing is deleted.`,
    confirm: 'Turn off', busy: 'Turning off…', errorTitle: "Couldn't turn it off", errorBody: "It's still on. Someone may have changed it a moment ago; try again.", toast: 'Turned off.',
  };
  if (target === 'archived') return {
    title: 'Archive this memory?', body: 'Assistants stop using it and it leaves your list. You can find it under Status: Archived and bring it back any time.',
    confirm: 'Archive', busy: 'Archiving…', errorTitle: "Couldn't archive it", errorBody: 'Nothing was changed. Try again.', toast: `Archived "${shortText(text, 28)}".`,
  };
  return {
    title: from === 'archived' ? 'Bring this memory back?' : 'Turn this memory back on?', body: `Assistants can use ${quoted} again from their next answer.`,
    confirm: from === 'archived' ? 'Bring back' : 'Turn back on', busy: 'Turning on…', errorTitle: "Couldn't turn it back on", errorBody: 'Nothing was changed. Try again.',
    toast: from === 'archived' ? 'Brought back.' : 'Turned back on.',
  };
}
