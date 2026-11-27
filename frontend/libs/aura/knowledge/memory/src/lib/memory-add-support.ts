import type { MemoryKind } from '@aura/aura-api-client';

/** Word choices for the Add memory form (MEM-08). Each one maps to the number Core stores. */
export interface MemoryAddChoice<T> {
  readonly id: string;
  readonly label: string;
  readonly value: T;
}

export interface MemoryAddKindChoice {
  readonly value: MemoryKind;
  readonly label: string;
  /** Shown only when Settings › Advanced › Show technical details is on. */
  readonly technical?: boolean;
}

export const MEMORY_ADD_KINDS: ReadonlyArray<MemoryAddKindChoice> = [
  { value: 'semantic', label: 'Fact' },
  { value: 'preference', label: 'Preference' },
  { value: 'episodic', label: 'Event' },
  { value: 'procedural', label: 'How-to' },
  { value: 'system', label: 'System note', technical: true },
];

export const MEMORY_ADD_CERTAINTY: ReadonlyArray<MemoryAddChoice<number>> = [
  { id: 'certain', label: 'Certain', value: 0.9 },
  { id: 'fairly-sure', label: 'Fairly sure', value: 0.7 },
  { id: 'not-sure', label: 'Not sure', value: 0.4 },
];

export const MEMORY_ADD_IMPORTANCE: ReadonlyArray<MemoryAddChoice<number>> = [
  { id: 'normal', label: 'Normal', value: 0.5 },
  { id: 'high', label: 'High', value: 0.8 },
  { id: 'low', label: 'Low', value: 0.25 },
];

/** The longest half-life Core accepts; used with a pin for "Until I delete it". */
export const MEMORY_MAX_HALF_LIFE_DAYS = 3650;
export const MEMORY_MIN_HALF_LIFE_DAYS = 0.25;
/** Core's `CreateMemoryRequest.content` limit. */
export const MEMORY_CONTENT_MAX_LENGTH = 32768;

export interface MemoryKeepChoice {
  readonly id: 'month' | 'quarter' | 'year' | 'pin';
  readonly label: string;
  readonly halfLifeDays: number;
  readonly pin: boolean;
}

export const MEMORY_ADD_KEEP: ReadonlyArray<MemoryKeepChoice> = [
  { id: 'month', label: 'Fades after about 30 days unless used', halfLifeDays: 30, pin: false },
  { id: 'quarter', label: 'About 90 days', halfLifeDays: 90, pin: false },
  { id: 'year', label: 'About a year', halfLifeDays: 365, pin: false },
  { id: 'pin', label: 'Until I delete it (pin)', halfLifeDays: MEMORY_MAX_HALF_LIFE_DAYS, pin: true },
];

/** Defaults match the previous form: a fact, certain (0.9), normal importance (0.5), kept about a year (365 days). */
export interface MemoryAddDraft {
  readonly content: string;
  readonly who: 'user' | 'agent';
  readonly agentProfileId: string;
  readonly kind: MemoryKind;
  readonly confidence: number;
  readonly importance: number;
  readonly halfLifeDays: number;
  readonly pin: boolean;
}

export function emptyMemoryAddDraft(): MemoryAddDraft {
  return { content: '', who: 'user', agentProfileId: '', kind: 'semantic', confidence: 0.9, importance: 0.5, halfLifeDays: 365, pin: false };
}

/** Id of the word choice that holds `value`, or '' when an exact technical value matches none. */
export function choiceIdFor(choices: ReadonlyArray<MemoryAddChoice<number>>, value: number): string {
  return choices.find((choice) => Math.abs(choice.value - value) < 1e-9)?.id ?? '';
}

export function keepChoiceIdFor(draft: Pick<MemoryAddDraft, 'halfLifeDays' | 'pin'>): string {
  if (draft.pin) return 'pin';
  return MEMORY_ADD_KEEP.find((choice) => !choice.pin && Math.abs(choice.halfLifeDays - draft.halfLifeDays) < 1e-9)?.id ?? '';
}

export function clampUnit(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function clampHalfLife(value: number): number {
  return Number.isFinite(value) ? Math.max(MEMORY_MIN_HALF_LIFE_DAYS, Math.min(MEMORY_MAX_HALF_LIFE_DAYS, value)) : 365;
}

export function canSaveMemoryDraft(draft: MemoryAddDraft): boolean {
  const content = draft.content.trim();
  return content.length > 0 && content.length <= MEMORY_CONTENT_MAX_LENGTH && (draft.who === 'user' || draft.agentProfileId.trim().length > 0);
}
