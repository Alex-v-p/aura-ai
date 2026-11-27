import { Injectable, computed, signal } from '@angular/core';
import type { ResearchBudget, ResearchMode } from '@aura/aura-api-client';
import { LET_AURA_DECIDE_MODE, RECOMMENDED_MODE } from './research-view';

export interface ResearchDraftPrefill {
  readonly question: string;
  readonly mode: ResearchMode;
  /** Cumulative limits to start from (API units). Null = the depth's saved defaults. */
  readonly budget?: ResearchBudget | null;
  readonly domains?: ReadonlyArray<string>;
  readonly seeds?: ReadonlyArray<string>;
}

/**
 * The start-research draft. It lives outside the page component so it survives opening a report
 * drawer (/research → /research/:id recreates the routed component) and "Try again" prefills.
 * It stays in memory only; the page resets it when leaving Research or when the session resets.
 */
@Injectable({ providedIn: 'root' })
export class ResearchDraftStore {
  readonly question = signal('');
  /** Selected depth: quick | auto (Standard) | deep. */
  readonly mode = signal<ResearchMode>(RECOMMENDED_MODE);
  /** "Let Aura decide how far to go": sends mode agent_led and hides the limit fields. */
  readonly letAuraDecide = signal(false);
  /** Comma separated sites, as typed. */
  readonly domains = signal('');
  /** Starting links, as typed (whitespace or comma separated). */
  readonly seeds = signal('');
  /** Limits for this run (API units). Null = the selected depth's saved defaults. */
  readonly budget = signal<ResearchBudget | null>(null);
  readonly advancedOpen = signal(false);
  /** Increments when something asks the start box to take focus (header "New research", Try again). */
  readonly focusRequest = signal(0);

  /** The API mode the draft will be sent with. */
  readonly effectiveMode = computed<ResearchMode>(() => (this.letAuraDecide() ? LET_AURA_DECIDE_MODE : this.mode()));
  readonly isEmpty = computed(() => !this.question().trim() && !this.domains().trim() && !this.seeds().trim() && this.budget() === null && !this.letAuraDecide() && this.mode() === RECOMMENDED_MODE);

  /** Picks a depth and drops limits typed for another depth. */
  selectMode(mode: ResearchMode): void {
    this.mode.set(mode);
    this.budget.set(null);
  }

  reset(): void {
    this.question.set('');
    this.mode.set(RECOMMENDED_MODE);
    this.letAuraDecide.set(false);
    this.domains.set('');
    this.seeds.set('');
    this.budget.set(null);
    this.advancedOpen.set(false);
  }

  /** "Try again": a new research with the same question and settings (there is no retry endpoint). */
  prefill(value: ResearchDraftPrefill): void {
    this.reset();
    this.question.set(value.question);
    if (value.mode === LET_AURA_DECIDE_MODE) this.letAuraDecide.set(true);
    else this.mode.set(value.mode);
    this.budget.set(value.budget ? { ...value.budget } : null);
    if (value.domains?.length) this.domains.set(value.domains.join(', '));
    if (value.seeds?.length) this.seeds.set(value.seeds.join('\n'));
    if (value.domains?.length || value.seeds?.length || value.budget) this.advancedOpen.set(true);
  }

  requestFocus(): void { this.focusRequest.update((value) => value + 1); }
}
