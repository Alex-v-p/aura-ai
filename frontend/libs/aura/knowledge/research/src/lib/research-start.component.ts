import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { CreateResearchRequest, ResearchBudget, ResearchMode, ResearchModeEnvelope } from '@aura/aura-api-client';
import {
  AuraInputDirective, ButtonComponent, FieldComponent, SkeletonComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { ResearchDefaultsComponent } from './research-defaults.component';
import { ResearchDraftStore } from './research-draft';
import { ResearchStore } from './research-store';
import {
  BUDGET_FIELDS, DEPTH_MODES, LET_AURA_DECIDE_MODE, budgetError, budgetMinimum, budgetStep, depthDescription, depthLabel, formatDisplay, fromDisplay,
  isAllowedSeedUrl, plural, toDisplay, type BudgetField,
} from './research-view';

export const QUESTION_MAX = 2000;
const COUNTER_FROM = 1800;
const MAX_DOMAINS = 20;
const MAX_SEEDS = 10;
/** "N sites" replaces the help text once the list is this long. */
const MANY_SITES = 4;
const NUMBER = new Intl.NumberFormat('en-US');

export function splitDomains(value: string): string[] { return value.split(',').map((item) => item.trim()).filter(Boolean); }
export function splitSeeds(value: string): string[] { return value.split(/[\s,]+/u).map((item) => item.trim()).filter(Boolean); }

/**
 * Library › Research start box (RES-01 start box, RES-02 form, RES-03 Advanced, RES-04 via
 * "Edit my defaults", RES-16 web research turned off). The draft lives in ResearchDraftStore so it
 * survives opening a report drawer.
 */
@Component({
  selector: 'aura-research-start',
  standalone: true,
  imports: [RouterLink, ButtonComponent, FieldComponent, AuraInputDirective, SkeletonComponent, StatusMessageComponent, ResearchDefaultsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (webOff()) {
      <aura-status-message class="web-off" tone="warning" title="Web research is turned off">
        Your last research couldn't use the web because web research is turned off. New research may fail until the person who runs your Aura server turns it on. Your past research is still here.
        <div class="banner-actions"><a auraButton size="sm" routerLink="/settings/advanced">Open Settings › Advanced</a></div>
      </aura-status-message>
    }

    @if (settings()) {
      <section #card class="aura-card start" id="start-research" tabindex="-1" aria-labelledby="start-research-heading">
        <div class="intro">
          <h2 id="start-research-heading">Start research</h2>
          <p class="muted">Aura searches the web, reads the best sources and writes you a report with links.</p>
        </div>

        <aura-field label="What do you want to know?" for="research-question">
          <textarea #question auraInput id="research-question" class="question" rows="3" [attr.maxlength]="questionMax"
            placeholder="e.g. Which e-bikes under €2,000 are best for a 15 km commute?"
            [value]="draft.question()" (input)="draft.question.set(text($event))"></textarea>
          @if (draft.question().length >= counterFrom) {
            <p class="count" [class.full]="draft.question().length >= questionMax">{{ count() }}</p>
          }
        </aura-field>

        @if (depths().length) {
          <fieldset class="depths">
            <legend>How thorough?</legend>
            @for (depth of depths(); track depth.mode) {
              <label class="depth" [class.on]="draft.mode() === depth.mode">
                <input type="radio" name="research-depth" [value]="depth.mode" [checked]="draft.mode() === depth.mode" (change)="selectMode(depth.mode)" />
                <b>{{ depth.label }}</b>
                <span>{{ depth.description }}</span>
              </label>
            }
          </fieldset>
        }

        <details class="advanced" [open]="draft.advancedOpen()" (toggle)="onToggle($event)">
          <summary>Advanced <span class="summary-hint">Sites, starting links and limits</span></summary>
          <div class="advanced-body">
            @if (hasLetAuraDecide()) {
              <label class="check">
                <input type="checkbox" [checked]="draft.letAuraDecide()" (change)="setLetAuraDecide($event)" />
                Let Aura decide how far to go (it stops when it has enough)
              </label>
            }
            <div class="adv-grid">
              <aura-field class="full" label="Only search these sites" for="research-domains" [help]="domainsHelp()">
                <textarea auraInput id="research-domains" class="compact" [rows]="domainCount() >= manySites ? 3 : 1"
                  placeholder="e.g. energysaver.example, consumertest.example"
                  [value]="draft.domains()" (input)="draft.domains.set(text($event))"></textarea>
              </aura-field>
              <aura-field class="full" label="Start from these links" for="research-seeds" help="Public web pages only (starting with https)." [error]="seedError()">
                <textarea auraInput id="research-seeds" class="compact" [rows]="seedCount() > 1 ? 3 : 1" placeholder="https://…"
                  [value]="draft.seeds()" (input)="draft.seeds.set(text($event))"></textarea>
              </aura-field>

              @if (draft.letAuraDecide()) {
                <p class="muted full">Limits are hidden; Aura stays within your saved defaults.</p>
              } @else {
                @for (field of fields; track field.key) {
                  <aura-field [label]="field.label" [for]="'research-limit-' + field.key" [error]="limitErrors()[field.key] ?? null">
                    <input auraInput class="num" type="number" inputmode="decimal" [id]="'research-limit-' + field.key"
                      [attr.min]="min(field.key)" [attr.max]="max(field.key)" [attr.step]="step(field.key)"
                      [value]="limitText(field.key)" (input)="setLimit(field.key, $event)" />
                  </aura-field>
                }
              }
              <div class="defaults-link" [class.full]="draft.letAuraDecide()">
                <button #defaultsButton type="button" class="linkbtn" aria-controls="research-defaults" [attr.aria-expanded]="defaultsOpen()" (click)="defaultsOpen.set(!defaultsOpen())">Edit my defaults</button>
              </div>
            </div>
            @if (defaultsOpen()) { <aura-research-defaults (hide)="hideDefaults()" /> }
          </div>
        </details>

        @if (createError()) {
          <aura-status-message tone="danger" live="assertive" title="Aura couldn't start this research">Your question and settings are kept. Try again in a moment.</aura-status-message>
        }

        <div class="actions">
          <button auraButton type="button" variant="primary" icon="search" [busy]="starting()" [disabled]="!canStart()"
            [attr.aria-describedby]="reason() ? 'research-start-reason' : null" (click)="submit()">{{ starting() ? 'Starting…' : 'Start research' }}</button>
          <button auraButton type="button" variant="ghost" [disabled]="draft.isEmpty() || starting()" (click)="discard()">Discard draft</button>
          @if (reason(); as why) { <span id="research-start-reason" class="reason" [class.bad]="errorCount() > 0">{{ why }}</span> }
        </div>
      </section>
    } @else if (settingsError() && !store.settingsLoading()) {
      <aura-status-message tone="danger" live="assertive" title="Research options didn't load">
        Aura can't show the start box right now. Your past research is still below.
        <div class="banner-actions"><button auraButton type="button" size="sm" (click)="retrySettings()">Try again</button></div>
      </aura-status-message>
    } @else {
      <div class="aura-card start" aria-busy="true">
        <span class="sr-only" role="status">Loading research settings</span>
        <aura-skeleton width="30%" height="16px" />
        <aura-skeleton variant="block" height="72px" />
        <div class="sk-depths">
          <aura-skeleton variant="block" height="64px" /><aura-skeleton variant="block" height="64px" /><aura-skeleton variant="block" height="64px" />
        </div>
      </div>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .start { display: flex; flex-direction: column; gap: 18px; min-width: 0; scroll-margin-top: var(--space-6); }
    .start:focus { outline: none; }
    .intro { display: flex; flex-direction: column; gap: 2px; }
    h2 { color: var(--text); font: var(--text-section); margin: 0; }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    textarea.question { field-sizing: content; max-height: calc(8lh + 20px); min-height: calc(3lh + 20px); overflow-y: auto; }
    textarea.compact { field-sizing: content; min-height: var(--control-height); max-height: calc(3lh + 20px); resize: vertical; }
    .count { color: var(--text-muted); font: var(--text-meta); font-size: .75rem; font-variant-numeric: tabular-nums; margin: 0; text-align: right; }
    .count.full { color: var(--danger-text); font-weight: 600; }

    .depths { border: 0; display: grid; gap: 10px; grid-template-columns: repeat(3, minmax(0, 1fr)); margin: 0; min-width: 0; padding: 0; }
    .depths legend { color: var(--text); font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .depth { background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-md); box-sizing: border-box; cursor: pointer; display: flex; flex-direction: column; gap: 2px; min-height: 72px; min-width: 0; padding: 12px 14px; position: relative; }
    .depth:hover { border-color: var(--text-muted); }
    .depth input { height: 1px; margin: 0; opacity: 0; position: absolute; width: 1px; }
    .depth b { color: var(--text); font: var(--text-label); }
    .depth span { color: var(--text-muted); font: var(--text-meta); }
    .depth.on { background: var(--accent-subtle); border: 2px solid var(--accent); padding: 11px 13px; }
    .depth.on span { color: var(--accent-text); }
    .depth:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }

    .advanced { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); min-width: 0; }
    .advanced summary { align-items: center; border-radius: var(--r-md); color: var(--text); cursor: pointer; display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); min-height: 24px; padding: 12px 16px; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .summary-hint { color: var(--text-muted); font: var(--text-meta); }
    .advanced-body { color: var(--text); display: flex; flex-direction: column; gap: 14px; padding: 0 16px 16px; }
    .check { align-items: center; cursor: pointer; display: flex; font: var(--text-meta); font-size: .875rem; gap: var(--space-2); min-height: 24px; }
    .check input { accent-color: var(--accent); flex: 0 0 auto; height: 18px; margin: 0; width: 18px; }
    .adv-grid { display: grid; gap: 14px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .adv-grid .full { grid-column: 1 / -1; }
    .defaults-link { align-items: flex-end; display: flex; }
    .linkbtn { background: none; border: 0; border-radius: 4px; color: var(--accent-text); cursor: pointer; font: var(--text-meta); font-weight: 600; min-height: 24px; padding: 0; text-decoration: underline; }
    .linkbtn:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }

    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .reason { color: var(--text-muted); font: var(--text-meta); }
    .reason.bad { color: var(--danger-text); font-weight: 600; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    .sk-depths { display: grid; gap: 10px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) {
      .depths, .adv-grid, .sk-depths { grid-template-columns: minmax(0, 1fr); }
      .depth { min-height: 56px; }
    }
  `],
})
export class ResearchStartComponent implements OnDestroy {
  readonly store = inject(ResearchStore);
  readonly draft = inject(ResearchDraftStore);
  private readonly router = inject(Router);

  @ViewChild('card') private card?: ElementRef<HTMLElement>;
  @ViewChild('question') private questionInput?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('defaultsButton') private defaultsButton?: ElementRef<HTMLButtonElement>;

  readonly fields = BUDGET_FIELDS;
  readonly questionMax = QUESTION_MAX;
  readonly counterFrom = COUNTER_FROM;
  readonly manySites = MANY_SITES;
  readonly starting = signal(false);
  readonly defaultsOpen = signal(false);
  /** Limit fields as typed, so a half-typed number isn't rewritten while typing. */
  private readonly typedLimits = signal<Partial<Record<BudgetField, string>>>({});

  readonly settings = computed(() => this.store.settings());
  readonly settingsError = computed(() => this.store.errorFor('settings'));
  readonly createError = computed(() => this.store.errorFor('create'));
  readonly envelope = computed<ResearchModeEnvelope | null>(() => this.settings()?.presets.find((item) => item.mode === this.draft.effectiveMode()) ?? null);
  readonly depths = computed(() => {
    const presets = this.settings()?.presets ?? [];
    return DEPTH_MODES.flatMap((mode) => {
      const preset = presets.find((item) => item.mode === mode);
      return preset ? [{ mode, label: depthLabel(mode), description: depthDescription(mode, preset.defaults) }] : [];
    });
  });
  readonly hasLetAuraDecide = computed(() => !!this.settings()?.presets.some((item) => item.mode === LET_AURA_DECIDE_MODE));
  /** The limits this run will use (API units). */
  readonly budget = computed<ResearchBudget | null>(() => this.draft.budget() ?? this.envelope()?.defaults ?? null);

  /**
   * RES-16: the API has no "web research is off" setting, only the per-task failure class. The
   * banner shows when the newest research failed for that reason. The start box stays usable, so
   * the page isn't locked once web research is back on.
   */
  readonly webOff = computed(() => {
    const newest = this.store.page().items[0];
    return !!newest && this.store.rowDetails()[newest.id]?.failureClass === 'provider_disabled';
  });

  readonly domainCount = computed(() => splitDomains(this.draft.domains()).length);
  readonly seedCount = computed(() => splitSeeds(this.draft.seeds()).length);
  readonly domainsHelp = computed(() => (this.domainCount() >= MANY_SITES ? plural(this.domainCount(), 'site') : 'Separate with commas. Leave empty to search the whole web.'));
  readonly seedError = computed(() => (splitSeeds(this.draft.seeds()).every(isAllowedSeedUrl) ? null : 'Use a public link that starts with https://'));
  readonly limitErrors = computed<Partial<Record<BudgetField, string>>>(() => {
    const envelope = this.envelope();
    const budget = this.draft.budget();
    if (!envelope || !budget || this.draft.letAuraDecide()) return {};
    const errors: Partial<Record<BudgetField, string>> = {};
    for (const { key } of BUDGET_FIELDS) {
      const message = budgetError(key, budget[key], envelope.maximum[key], this.draft.effectiveMode());
      if (message) errors[key] = message;
    }
    return errors;
  });
  readonly errorCount = computed(() => Object.keys(this.limitErrors()).length + (this.seedError() ? 1 : 0));
  readonly reason = computed<string | null>(() => {
    if (this.starting()) return null;
    if (!this.draft.question().trim()) return 'Type a question to start.';
    const count = this.errorCount();
    if (count > 0) return `Fix ${plural(count, 'field')} in Advanced to start.`;
    return null;
  });
  readonly canStart = computed(() => !this.starting() && !!this.envelope() && !!this.draft.question().trim() && this.errorCount() === 0);
  readonly count = computed(() => `${NUMBER.format(this.draft.question().length)} / ${NUMBER.format(QUESTION_MAX)}`);

  /** Header "New research" / Try again: scroll the box into view and focus the question. */
  private readonly initialFocusRequest = this.draft.focusRequest();
  private readonly focusEffect = effect(() => {
    const request = this.draft.focusRequest();
    if (request === this.initialFocusRequest) return;
    untracked(() => setTimeout(() => this.focusQuestion(), 0));
  });
  /** Typed limit text belongs to the current limits; drop it when they reset. */
  private readonly limitsEffect = effect(() => {
    this.draft.effectiveMode();
    if (this.draft.budget() === null) untracked(() => this.typedLimits.set({}));
  });

  text(event: Event): string { return (event.target as HTMLInputElement | HTMLTextAreaElement).value; }
  min(field: BudgetField): number { return toDisplay(field, budgetMinimum(field)); }
  max(field: BudgetField): number | null { const envelope = this.envelope(); return envelope ? toDisplay(field, envelope.maximum[field]) : null; }
  step(field: BudgetField): number { return budgetStep(field); }
  limitText(field: BudgetField): string {
    const typed = this.typedLimits()[field];
    if (typed !== undefined) return typed;
    const budget = this.budget();
    return budget && Number.isFinite(budget[field]) ? formatDisplay(field, budget[field]) : '';
  }

  selectMode(mode: ResearchMode): void {
    this.draft.selectMode(mode);
    this.typedLimits.set({});
  }

  setLetAuraDecide(event: Event): void {
    this.draft.letAuraDecide.set((event.target as HTMLInputElement).checked);
    this.draft.budget.set(null);
    this.typedLimits.set({});
  }

  setLimit(field: BudgetField, event: Event): void {
    const base = this.budget();
    if (!base) return;
    const value = this.text(event);
    this.typedLimits.update((all) => ({ ...all, [field]: value }));
    this.draft.budget.set({ ...base, [field]: fromDisplay(field, value) });
  }

  onToggle(event: Event): void {
    const open = (event.target as HTMLDetailsElement).open;
    if (open !== this.draft.advancedOpen()) this.draft.advancedOpen.set(open);
  }

  hideDefaults(): void {
    this.defaultsOpen.set(false);
    setTimeout(() => this.defaultsButton?.nativeElement.focus(), 0);
  }

  discard(): void {
    this.draft.reset();
    this.typedLimits.set({});
    this.defaultsOpen.set(false);
    this.store.clearError('create');
  }

  retrySettings(): void { void this.store.loadSettings(); }

  async submit(): Promise<void> {
    const question = this.draft.question().trim();
    const envelope = this.envelope();
    if (!this.canStart() || !envelope) return;
    const domains = splitDomains(this.draft.domains()).slice(0, MAX_DOMAINS);
    const seedUrls = splitSeeds(this.draft.seeds()).slice(0, MAX_SEEDS);
    const body: CreateResearchRequest = {
      question,
      mode: this.draft.effectiveMode(),
      budget: this.draft.budget() ?? envelope.defaults,
      ...(domains.length ? { domains } : {}),
      ...(seedUrls.length ? { seedUrls } : {}),
    };
    this.starting.set(true);
    try {
      const id = await this.store.create(body);
      if (id) {
        this.draft.reset();
        this.typedLimits.set({});
        this.defaultsOpen.set(false);
        void this.router.navigate(['/research', id]);
      }
    } finally {
      this.starting.set(false);
    }
  }

  private focusQuestion(): void {
    const card = this.card?.nativeElement;
    if (!card) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
    const textarea = this.questionInput?.nativeElement;
    if (textarea) textarea.focus({ preventScroll: true }); else card.focus({ preventScroll: true });
  }

  ngOnDestroy(): void {
    this.focusEffect.destroy();
    this.limitsEffect.destroy();
  }
}
