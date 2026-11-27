import type { AgentMemoryPolicy, MemoryRecallMode } from '@aura/aura-api-client';
import { defaultMemoryPolicySettings, hydratedMemoryPolicySettings, type MemoryApi, type MemoryPolicySettings } from './memory-models';

/**
 * Pure mapping between the plain words on Assistant › What it remembers and the policy numbers
 * Core stores. Words are what people pick; the raw numbers stay reachable under "Exact values".
 */

export type MatchLevel = 'loose' | 'balanced' | 'strict';
export type RoomLevel = 'small' | 'medium' | 'large' | 'largest';
export const CUSTOM_LEVEL = 'custom';

interface Level<T extends string> { readonly id: T; readonly label: string; readonly value: number; }

/** How closely a memory must match the chat before it is brought in (relevance threshold). */
export const MATCH_LEVELS: ReadonlyArray<Level<MatchLevel>> = [
  { id: 'loose', label: 'Loose', value: 0.45 },
  { id: 'balanced', label: 'Balanced', value: 0.7 },
  { id: 'strict', label: 'Strict', value: 0.85 },
];

/** Room for memories in each answer (share of the context budget). */
export const ROOM_LEVELS: ReadonlyArray<Level<RoomLevel>> = [
  { id: 'small', label: 'Small', value: 0.05 },
  { id: 'medium', label: 'Medium', value: 0.1 },
  { id: 'large', label: 'Large', value: 0.15 },
  { id: 'largest', label: 'Largest', value: 0.2 },
];

export const MAX_MEMORIES_MIN = 1;
export const MAX_MEMORIES_MAX = 8;
export const BUDGET_MAX = 0.2;

export interface LevelOption { readonly value: string; readonly label: string; }

const EPSILON = 1e-6;

function levelFor<T extends string>(levels: ReadonlyArray<Level<T>>, value: number): T | typeof CUSTOM_LEVEL {
  return levels.find((level) => Math.abs(level.value - value) < EPSILON)?.id ?? CUSTOM_LEVEL;
}

export function matchLevelFor(value: number): MatchLevel | typeof CUSTOM_LEVEL { return levelFor(MATCH_LEVELS, value); }
export function roomLevelFor(value: number): RoomLevel | typeof CUSTOM_LEVEL { return levelFor(ROOM_LEVELS, value); }
export function matchLevelValue(level: string): number | null { return MATCH_LEVELS.find((item) => item.id === level)?.value ?? null; }
export function roomLevelValue(level: string): number | null { return ROOM_LEVELS.find((item) => item.id === level)?.value ?? null; }

export function percentText(fraction: number): string { return `${Math.round(fraction * 1000) / 10}%`; }

/** Select options; "(recommended)" marks the level that equals Aura's starting value. A value between levels adds "Custom". */
export function matchOptions(current: number, recommended: number): ReadonlyArray<LevelOption> {
  const options: LevelOption[] = MATCH_LEVELS.map((level) => ({
    value: level.id,
    label: Math.abs(level.value - recommended) < EPSILON ? `${level.label} (recommended)` : level.label,
  }));
  if (matchLevelFor(current) === CUSTOM_LEVEL) options.push({ value: CUSTOM_LEVEL, label: Number.isFinite(current) ? `Custom (${current})` : 'Custom' });
  return options;
}

export function roomOptions(current: number, recommended: number): ReadonlyArray<LevelOption> {
  const options: LevelOption[] = ROOM_LEVELS.map((level) => ({
    value: level.id,
    label: Math.abs(level.value - recommended) < EPSILON ? `${level.label} (${percentText(level.value)}, recommended)` : `${level.label} (${percentText(level.value)})`,
  }));
  if (roomLevelFor(current) === CUSTOM_LEVEL) options.push({ value: CUSTOM_LEVEL, label: Number.isFinite(current) && current > 0 ? `Custom (${percentText(current)})` : 'Custom' });
  return options;
}

export function matchLevelLabel(value: number): string {
  return MATCH_LEVELS.find((level) => level.id === matchLevelFor(value))?.label ?? `Custom (${value})`;
}

export function roomLevelLabel(value: number): string {
  const level = ROOM_LEVELS.find((item) => item.id === roomLevelFor(value));
  return level ? `${level.label} (${percentText(level.value)})` : `Custom (${percentText(value)})`;
}

/** Form state. Numbers stay as typed text so an out-of-range value is kept next to its error. */
export interface MemoryPolicyForm {
  readonly recallMode: MemoryRecallMode;
  readonly sharedUserRead: boolean;
  readonly currentAgentRead: boolean;
  readonly sharedUserPromotion: boolean;
  readonly recallThreshold: string;
  readonly fallbackThreshold: string;
  readonly maxMemories: string;
  readonly budgetFraction: string;
  readonly fallbackAgentIds: ReadonlyArray<string>;
}

export type MemoryPolicyField = 'recallThreshold' | 'fallbackThreshold' | 'maxMemories' | 'budgetFraction';
export type MemoryPolicyFormErrors = Partial<Record<MemoryPolicyField, string>>;
export type CreateMemoryPolicyBody = Parameters<MemoryApi['createAgentPolicy']>[1];

export function formFromSettings(settings: MemoryPolicySettings): MemoryPolicyForm {
  return {
    recallMode: settings.recallMode,
    sharedUserRead: settings.sharedUserRead,
    currentAgentRead: settings.currentAgentRead,
    sharedUserPromotion: settings.sharedUserPromotion,
    recallThreshold: String(settings.automaticRecallThreshold),
    fallbackThreshold: String(settings.fallbackRelevanceThreshold),
    maxMemories: String(settings.maxMemories),
    budgetFraction: String(settings.contextBudgetFraction),
    fallbackAgentIds: [...settings.fallbackAgentProfileIds],
  };
}

/** The attached policy's values, or Aura's starting settings when nothing was saved yet. */
export function formFromPolicy(policy: AgentMemoryPolicy | null): MemoryPolicyForm {
  return formFromSettings(policy ? hydratedMemoryPolicySettings(policy) : defaultMemoryPolicySettings());
}

function parsed(text: string): number { return text.trim() === '' ? Number.NaN : Number(text); }

export function validateMemoryPolicyForm(form: MemoryPolicyForm): MemoryPolicyFormErrors {
  const errors: MemoryPolicyFormErrors = {};
  const recall = parsed(form.recallThreshold);
  if (!Number.isFinite(recall) || recall < 0 || recall > 1) errors.recallThreshold = 'Between 0 and 1.';
  const fallback = parsed(form.fallbackThreshold);
  if (!Number.isFinite(fallback) || fallback < 0 || fallback > 1) errors.fallbackThreshold = 'Between 0 and 1.';
  const max = parsed(form.maxMemories);
  if (!Number.isInteger(max) || max < MAX_MEMORIES_MIN || max > MAX_MEMORIES_MAX) errors.maxMemories = `Between ${MAX_MEMORIES_MIN} and ${MAX_MEMORIES_MAX}.`;
  const budget = parsed(form.budgetFraction);
  if (!Number.isFinite(budget) || budget <= 0 || budget > BUDGET_MAX) errors.budgetFraction = `Above 0, up to ${BUDGET_MAX}.`;
  return errors;
}

export function hasFormErrors(errors: MemoryPolicyFormErrors): boolean { return Object.keys(errors).length > 0; }

export function sameMemoryPolicyForm(a: MemoryPolicyForm, b: MemoryPolicyForm): boolean {
  return a.recallMode === b.recallMode && a.sharedUserRead === b.sharedUserRead && a.currentAgentRead === b.currentAgentRead
    && a.sharedUserPromotion === b.sharedUserPromotion && parsed(a.recallThreshold) === parsed(b.recallThreshold)
    && parsed(a.fallbackThreshold) === parsed(b.fallbackThreshold) && parsed(a.maxMemories) === parsed(b.maxMemories)
    && parsed(a.budgetFraction) === parsed(b.budgetFraction)
    && a.fallbackAgentIds.length === b.fallbackAgentIds.length && a.fallbackAgentIds.every((id, index) => b.fallbackAgentIds[index] === id);
}

/** Core rejects a stale revision, so the next one is based on the newest revision it returned. */
export function nextExpectedRevision(policies: ReadonlyArray<AgentMemoryPolicy>): number {
  return policies.reduce((max, policy) => Math.max(max, policy.revision), 0);
}

export function createPolicyBody(form: MemoryPolicyForm, expectedRevision: number): CreateMemoryPolicyBody {
  return {
    recallMode: form.recallMode,
    automaticRecallThreshold: Number(form.recallThreshold),
    sharedUserRead: form.sharedUserRead,
    currentAgentRead: form.currentAgentRead,
    sharedUserPromotion: form.sharedUserPromotion,
    fallbackRelevanceThreshold: Number(form.fallbackThreshold),
    maxMemories: Number(form.maxMemories),
    contextBudgetFraction: Number(form.budgetFraction),
    fallbackAgentProfileIds: [...form.fallbackAgentIds],
    expectedRevision,
  };
}

export function versionsNewestFirst(policies: ReadonlyArray<AgentMemoryPolicy>): ReadonlyArray<AgentMemoryPolicy> {
  return [...policies].sort((a, b) => b.revision - a.revision);
}

/** "Aura", "Aura and Money check", "Aura, Money check and Research buddy", "A, B and 3 more". */
export function joinNames(names: ReadonlyArray<string>): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}

/** "Automatic, up to 8 memories, reads Aura and Money check" or "Off". */
export function versionSummary(policy: AgentMemoryPolicy, nameOf: (id: string) => string): string {
  if (policy.recallMode !== 'automatic') return 'Off';
  const parts = [`Automatic, up to ${policy.maxMemories} ${policy.maxMemories === 1 ? 'memory' : 'memories'}`];
  if (policy.fallbackAgentProfileIds.length > 0) parts.push(`reads ${joinNames(policy.fallbackAgentProfileIds.map(nameOf))}`);
  return parts.join(', ');
}

/** "20 Nov", or "20 Nov 2025" outside the current year. */
export function shortDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === now.getFullYear();
  return new Intl.DateTimeFormat('en-GB', sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' }).format(date);
}

/** Case-insensitive name search for the fallback picker. */
export function filterByName<T extends { readonly name: string }>(items: ReadonlyArray<T>, query: string): ReadonlyArray<T> {
  const needle = query.trim().toLocaleLowerCase();
  return needle ? items.filter((item) => item.name.toLocaleLowerCase().includes(needle)) : items;
}
