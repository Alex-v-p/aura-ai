import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, afterNextRender, computed, inject, signal } from '@angular/core';
import type { ActiveResearchDetail, ResearchBudget } from '@aura/aura-api-client';
import { AuraToastService, ButtonComponent, AuraInputDirective, FieldComponent, IconComponent, LoadingStateComponent, StatusMessageComponent } from '@aura/shared/ui';
import { RESEARCH_DRAWER_STYLES } from './research-sources.component';
import { ResearchStore } from './research-store';
import {
  BUDGET_FIELDS, budgetErrors, budgetMinimum, budgetStep, extensionChoices, formatDisplay, fromDisplay, toDisplay, type BudgetField, type ExtensionChoice,
} from './research-view';

const sameBudget = (a: ResearchBudget, b: ResearchBudget) => BUDGET_FIELDS.every(({ key }) => a[key] === b[key]);

/**
 * RES-11 "Keep going once": three plain choices worked out as new cumulative limits, or exact
 * totals under Advanced. Emits `closed(true)` after the research resumed, `closed(false)` for
 * "Keep current limit".
 */
@Component({
  selector: 'aura-research-extend-panel',
  standalone: true,
  imports: [ButtonComponent, FieldComponent, AuraInputDirective, IconComponent, LoadingStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" [attr.aria-labelledby]="ids + '-h'">
      <div>
        <h3 class="panel-title" [id]="ids + '-h'" tabindex="-1">Keep going once</h3>
        <p class="note">Give Aura a bit more room to finish. You can do this once for each research.</p>
      </div>
      @if (!maximumValue()) {
        <aura-loading-state skeleton="row" [count]="3" />
      } @else {
        @if (choices().length) {
          <fieldset class="opts">
            <legend class="sr-only">How much more</legend>
            @for (choice of choices(); track choice.id) {
              <label class="opt" [class.on]="selectedId() === choice.id">
                <input type="radio" [name]="ids + '-more'" [value]="choice.id" [checked]="selectedId() === choice.id" (change)="choose(choice)" />
                <span class="opt-text"><b>{{ choice.label }}</b><span>{{ choice.description }}</span></span>
              </label>
            }
          </fieldset>
        }
        <details class="details" [open]="advancedOpen()" (toggle)="onToggle($event)">
          <summary><aura-icon class="chev" name="chevron-right" [size]="16" />Advanced <span class="hint">Set exact limits</span></summary>
          <div class="db">
            <div class="adv-grid">
              @for (field of fields; track field.key) {
                <aura-field [label]="field.total" [for]="ids + '-' + field.key" [error]="shownError(field.key)">
                  <input auraInput class="num" type="number" inputmode="decimal" [id]="ids + '-' + field.key"
                    [value]="text(field.key)" [attr.min]="minFor(field.key)" [attr.max]="maxFor(field.key)" [attr.step]="stepFor(field.key)"
                    (input)="edit(field.key, $event)" />
                </aura-field>
              }
            </div>
            <p class="tiny">Totals for the whole research, including what was already used.</p>
          </div>
        </details>
      }
      @if (store.errorFor('action'); as message) {
        <aura-status-message tone="danger" live="assertive">{{ message }}</aura-status-message>
      }
      @if (store.errorFor('settings'); as message) {
        @if (!maximumValue()) { <aura-status-message tone="danger">{{ message }}</aura-status-message> }
      }
      <div class="actions">
        <button auraButton type="button" variant="primary" [busy]="store.saving()" [disabled]="store.saving() || !maximumValue()" (click)="submit()">{{ store.saving() ? 'Keeping going…' : 'Keep going' }}</button>
        <button auraButton type="button" variant="ghost" (click)="closed.emit(false)">Keep current limit</button>
      </div>
    </section>
  `,
  styles: [RESEARCH_DRAWER_STYLES, `
    .panel { background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; padding: var(--space-4); }
    .panel-title { font: var(--text-card-title); font-size: .9375rem; margin: 0; }
    .panel-title:focus { outline: none; }
    .panel-title:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .opts { border: 0; display: flex; flex-direction: column; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    .opt { align-items: flex-start; border: 1px solid var(--control-border); border-radius: var(--r-sm); cursor: pointer; display: flex; font: var(--text-body); font-size: .875rem; gap: 10px; min-height: 44px; padding: 10px 12px; }
    .opt.on { background: var(--accent-subtle); border: 2px solid var(--accent); padding: 9px 11px; }
    .opt input { accent-color: var(--accent); flex: 0 0 auto; height: 18px; margin: 1px 0 0; width: 18px; }
    .opt:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }
    .opt-text { min-width: 0; }
    .opt-text b { display: block; font-weight: 600; }
    .opt-text span { color: var(--text-muted); display: block; font: var(--text-meta); }
    .adv-grid { display: grid; gap: var(--space-3); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .tiny { color: var(--text-muted); font-size: .75rem; margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    @media (max-width: 760px) { .adv-grid { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ResearchExtendPanelComponent implements OnChanges {
  readonly store = inject(ResearchStore);
  private readonly toast = inject(AuraToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private static nextId = 0;

  @Input({ required: true }) detail!: ActiveResearchDetail;
  /** The server's maximum for this research's depth (settings presets); null while loading. */
  @Input() maximum: ResearchBudget | null = null;
  /** true when the research resumed. */
  @Output() readonly closed = new EventEmitter<boolean>();

  readonly ids = `research-extend-${ResearchExtendPanelComponent.nextId++}`;
  readonly fields = BUDGET_FIELDS;
  private readonly detailValue = signal<ActiveResearchDetail | null>(null);
  readonly maximumValue = signal<ResearchBudget | null>(null);
  readonly draft = signal<ResearchBudget | null>(null);
  private readonly texts = signal<Partial<Record<BudgetField, string>>>({});
  readonly submitted = signal(false);
  readonly advancedOpen = signal(false);

  readonly choices = computed<ExtensionChoice[]>(() => {
    const detail = this.detailValue();
    const maximum = this.maximumValue();
    return detail && maximum ? extensionChoices(detail.admittedBudget, maximum) : [];
  });
  readonly selectedId = computed(() => { const draft = this.draft(); return draft ? this.choices().find((choice) => sameBudget(choice.budget, draft))?.id ?? null : null; });
  readonly errors = computed<Partial<Record<BudgetField, string>>>(() => {
    const detail = this.detailValue();
    const maximum = this.maximumValue();
    const draft = this.draft();
    if (!detail || !maximum || !draft) return {};
    const errors = budgetErrors(draft, maximum, detail.mode, detail.admittedBudget);
    const grows = BUDGET_FIELDS.some(({ key }) => draft[key] > detail.admittedBudget[key]);
    if (!grows && !errors.fetchedSources) errors.fetchedSources = `Needs to be more than the ${formatDisplay('fetchedSources', detail.admittedBudget.fetchedSources)} already used.`;
    return errors;
  });

  constructor() {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>('.panel-title')?.focus());
  }

  ngOnChanges(changes: SimpleChanges): void {
    const previous = this.detailValue();
    if (changes['detail']) this.detailValue.set(this.detail);
    if (changes['maximum']) this.maximumValue.set(this.maximum);
    const reset = !this.draft() || (changes['detail'] && previous?.id !== this.detail.id);
    if (reset && this.maximumValue()) {
      const choices = this.choices();
      const initial = choices.find((choice) => choice.recommended) ?? choices[0];
      this.setDraft(initial ? initial.budget : { ...this.detail.admittedBudget });
      this.submitted.set(false);
    }
  }

  choose(choice: ExtensionChoice): void { this.setDraft(choice.budget); }

  edit(field: BudgetField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.texts.update((all) => ({ ...all, [field]: value }));
    this.draft.update((draft) => draft ? { ...draft, [field]: fromDisplay(field, value) } : draft);
  }

  text(field: BudgetField): string { return this.texts()[field] ?? ''; }
  shownError(field: BudgetField): string | null { return this.submitted() ? this.errors()[field] ?? null : null; }
  minFor(field: BudgetField): number { return toDisplay(field, Math.max(budgetMinimum(field), this.detail?.admittedBudget[field] ?? 0)); }
  maxFor(field: BudgetField): number | null { const maximum = this.maximumValue(); return maximum ? toDisplay(field, maximum[field]) : null; }
  stepFor(field: BudgetField): number { return budgetStep(field); }
  onToggle(event: Event): void { this.advancedOpen.set((event.target as HTMLDetailsElement).open); }

  async submit(): Promise<void> {
    const draft = this.draft();
    if (!draft || this.store.saving()) return;
    this.submitted.set(true);
    const invalid = BUDGET_FIELDS.find(({ key }) => this.errors()[key]);
    if (invalid) {
      this.advancedOpen.set(true);
      queueMicrotask(() => this.host.nativeElement.querySelector<HTMLElement>(`#${this.ids}-${invalid.key}`)?.focus());
      return;
    }
    const ok = await this.store.extend(draft);
    if (!ok) return;
    this.toast.show({ message: 'Aura is keeping going.', tone: 'success' });
    this.closed.emit(true);
  }

  private setDraft(budget: ResearchBudget): void {
    this.draft.set({ ...budget });
    this.texts.set(Object.fromEntries(BUDGET_FIELDS.map(({ key }) => [key, formatDisplay(key, budget[key])])) as Partial<Record<BudgetField, string>>);
  }
}
