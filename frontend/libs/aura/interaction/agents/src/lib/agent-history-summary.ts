import type { AgentRevision } from './agent-models';

/**
 * Plain-language summaries for the assistant History (ASST-20) and Compare (ASST-21) views.
 * Pure functions: everything is worked out from the revisions the API already returns.
 */
export type RevisionField = 'name' | 'purpose' | 'instructions' | 'personality' | 'tools' | 'memory' | 'model';

export const REVISION_FIELD_LABELS: Readonly<Record<RevisionField, string>> = {
  name: 'name',
  purpose: "what it's for",
  instructions: 'instructions',
  personality: 'personality',
  tools: 'what it can use',
  memory: 'what it remembers',
  model: 'model settings',
};

const FIELD_ORDER: ReadonlyArray<RevisionField> = ['name', 'purpose', 'instructions', 'personality', 'tools', 'memory', 'model'];

/** Fields compared by the Compare view's note (instructions are shown side by side instead). */
const NOTE_FIELDS: ReadonlyArray<RevisionField> = ['name', 'purpose', 'personality'];

export function changedFields(before: AgentRevision, after: AgentRevision): RevisionField[] {
  const differs: Record<RevisionField, boolean> = {
    name: before.displayName.trim() !== after.displayName.trim(),
    purpose: before.purpose.trim() !== after.purpose.trim(),
    instructions: before.behavioralInstructions.trim() !== after.behavioralInstructions.trim(),
    personality: before.personaRevisionId !== after.personaRevisionId,
    tools: (before.toolPolicyRevisionId ?? '') !== (after.toolPolicyRevisionId ?? ''),
    memory: (before.memoryPolicyRevisionId ?? '') !== (after.memoryPolicyRevisionId ?? ''),
    model: before.modelPolicyRevisionId !== after.modelPolicyRevisionId,
  };
  return FIELD_ORDER.filter((field) => differs[field]);
}

/** "Created", "Changed: instructions, personality (was Friendly coach)" or "Saved without changes". */
export function describeChanges(
  previous: AgentRevision | undefined,
  current: AgentRevision,
  personaName: (revisionId: string) => string | undefined = () => undefined,
): string {
  if (!previous) return 'Created';
  const fields = changedFields(previous, current);
  if (fields.length === 0) return 'Saved without changes';
  const words = fields.map((field) => {
    if (field !== 'personality') return REVISION_FIELD_LABELS[field];
    const was = personaName(previous.personaRevisionId);
    return was ? `personality (was ${was})` : 'personality';
  });
  return `Changed: ${words.join(', ')}`;
}

/** The Compare view's line about the fields it doesn't show side by side. */
export function compareNote(before: AgentRevision, after: AgentRevision): string {
  const changed = new Set(changedFields(before, after));
  const same = NOTE_FIELDS.filter((field) => !changed.has(field)).map((field) => REVISION_FIELD_LABELS[field]);
  const differ = NOTE_FIELDS.filter((field) => changed.has(field)).map((field) => REVISION_FIELD_LABELS[field]);
  const parts: string[] = [];
  if (differ.length) parts.push(`Also changed: ${joinWords(differ)}.`);
  if (same.length) parts.push(`${capitalize(joinWords(same))}: no change.`);
  return parts.join(' ');
}

export function joinWords(words: ReadonlyArray<string>): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

function capitalize(text: string): string {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

/** "20 Nov, 09:12" this year, "20 Nov 2025, 09:12" otherwise. */
export function formatVersionDate(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  if (!date) return 'Date not recorded';
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  return `${day(date, now)}, ${time}`;
}

/** "20 Nov" this year, "20 Nov 2025" otherwise (for the version pickers). */
export function formatVersionDay(iso: string, now: Date = new Date()): string {
  const date = parse(iso);
  return date ? day(date, now) : 'no date';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parse(iso: string): Date | null {
  const date = new Date(iso);
  return iso && !Number.isNaN(date.getTime()) ? date : null;
}

function day(date: Date, now: Date): string {
  const base = `${date.getDate()} ${MONTHS[date.getMonth()]}`;
  return date.getFullYear() === now.getFullYear() ? base : `${base} ${date.getFullYear()}`;
}

/** Newest first. */
export function sortRevisions(revisions: ReadonlyArray<AgentRevision>): AgentRevision[] {
  return [...revisions].sort((a, b) => b.revision - a.revision);
}
