import { ChangeDetectionStrategy, Component, EventEmitter, OnDestroy, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import type { ResearchBudget, ResearchMode, ResearchModeEnvelope } from '@aura/aura-api-client';
import { AuraInputDirective, ButtonComponent, FieldComponent, IconComponent, StatusMessageComponent, TableBoxComponent } from '@aura/shared/ui';
import { RESEARCH_MODES } from './research-models';
import { ResearchStore } from './research-store';
import { BUDGET_FIELDS, budgetError, budgetMinimum, budgetStep, depthLabel, formatDisplay, fromDisplay, toDisplay, type BudgetField } from './research-view';

/** One editable row of the defaults table: the server's maximum and the typed values. */
interface DefaultsRow {
  readonly mode: ResearchMode;
  readonly maximum: ResearchBudget;
  /** Values as typed (display units: minutes for time). */
  readonly values: Readonly<Record<BudgetField, string>>;
}

const SAVED_VISIBLE_MS = 4000;

function rowsFrom(presets: ReadonlyArray<ResearchModeEnvelope>): DefaultsRow[] {
  const order = (mode: ResearchMode) => { const index = RESEARCH_MODES.indexOf(mode); return index < 0 ? RESEARCH_MODES.length : index; };
  return [...presets]
    .sort((a, b) => order(a.mode) - order(b.mode))
    .map((preset) => ({
      mode: preset.mode,
      maximum: preset.maximum,
      values: Object.fromEntries(BUDGET_FIELDS.map(({ key }) => [key, formatDisplay(key, preset.defaults[key])])) as Record<BudgetField, string>,
    }));
}

/**
 * RES-04 "Your defaults": the saved limits per depth, opened from "Edit my defaults" in the start
 * box's Advanced section. Every preset the server returns is a row; each cell may go down to the
 * minimum and up to the server's maximum, never higher.
 */
@Component({
  selector: 'aura-research-defaults',
  standalone: true,
  imports: [ButtonComponent, FieldComponent, AuraInputDirective, IconComponent, StatusMessageComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel" id="research-defaults" aria-labelledby="research-defaults-heading">
      <div class="intro">
        <h3 id="research-defaults-heading">Your defaults</h3>
        <p class="muted">Used every time you pick Quick, Standard or Deep. You can go lower than the maximum your Aura allows, not higher.</p>
      </div>

      @if (rows().length) {
        <aura-table-box label="Your defaults">
          <table class="aura-table defaults">
            <thead>
              <tr>
                <th scope="col"><span class="sr-only">Depth</span></th>
                @for (field of fields; track field.key) { <th scope="col">{{ field.column }}</th> }
              </tr>
            </thead>
            <tbody>
              @for (row of rows(); track row.mode) {
                <tr>
                  <th scope="row" class="depth">{{ label(row.mode) }}</th>
                  @for (field of fields; track field.key) {
                    <td>
                      <aura-field [label]="label(row.mode) + ': ' + field.short" [for]="cellId(row.mode, field.key)" hideLabel
                        [help]="'max ' + max(row, field.key)" [error]="errorFor(row, field.key)">
                        <input auraInput class="num cell" type="number" inputmode="decimal" [id]="cellId(row.mode, field.key)"
                          [attr.min]="min(field.key)" [attr.max]="max(row, field.key)" [attr.step]="step(field.key)"
                          [value]="row.values[field.key]" [disabled]="saving()" (input)="update(row.mode, field.key, $event)" />
                      </aura-field>
                    </td>
                  }
                </tr>
              }
            </tbody>
          </table>
        </aura-table-box>
      }

      @if (attempted() && hasErrors()) {
        <p class="form-error" role="alert"><aura-icon name="circle-alert" [size]="16" />Fix the highlighted fields before saving.</p>
      }
      @if (saveError()) {
        <aura-status-message tone="danger" live="assertive" title="Your defaults couldn't be saved">
          Nothing changed. Try again.
          <div class="banner-actions"><button auraButton type="button" size="sm" [disabled]="saving()" (click)="save()">Try again</button></div>
        </aura-status-message>
      }

      <div class="actions">
        <button auraButton type="button" size="sm" [busy]="saving()" [disabled]="saving() || !rows().length" (click)="save()">{{ saving() ? 'Saving…' : 'Save defaults' }}</button>
        <button auraButton type="button" variant="ghost" size="sm" [disabled]="saving()" (click)="hide.emit()">Hide</button>
        <span class="saved" role="status">@if (saved()) { <aura-icon name="check" [size]="16" />Saved }</span>
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .panel { background: var(--surface); border: 1px solid var(--control-border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; padding: var(--space-4); }
    .intro { display: flex; flex-direction: column; gap: var(--space-1); }
    h3 { color: var(--text); font: var(--text-card-title); margin: 0; }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; max-width: 68ch; }
    .defaults th, .defaults td { padding: var(--space-2) var(--space-2); vertical-align: top; }
    .defaults th.depth { background: transparent; color: var(--text); font: var(--text-label); padding-top: 18px; position: static; white-space: nowrap; }
    .defaults td aura-field { gap: var(--space-1); width: 96px; }
    .cell { min-height: 36px; width: 96px; }
    .form-error { align-items: flex-start; color: var(--danger-text); display: flex; font: var(--text-meta); font-weight: 600; gap: 6px; margin: 0; }
    .form-error aura-icon { margin-top: 1px; }
    .banner-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .saved { align-items: center; color: var(--success-text); display: inline-flex; font: var(--text-meta); font-weight: 600; gap: 6px; }
    .saved:empty { display: none; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { .panel { padding: var(--space-3); } }
  `],
})
export class ResearchDefaultsComponent implements OnDestroy {
  readonly store = inject(ResearchStore);
  /** "Hide": the parent collapses the panel and returns focus to "Edit my defaults". */
  @Output() readonly hide = new EventEmitter<void>();

  readonly fields = BUDGET_FIELDS;
  private loadedVersion: number | null = this.store.settings()?.version ?? null;
  readonly rows = signal<ReadonlyArray<DefaultsRow>>(rowsFrom(this.store.settings()?.presets ?? []));
  readonly attempted = signal(false);
  readonly saving = signal(false);
  readonly saved = signal(false);
  readonly saveError = computed(() => this.store.errorFor('saveSettings'));
  readonly errors = computed<Readonly<Record<string, string>>>(() => {
    const all: Record<string, string> = {};
    for (const row of this.rows()) {
      for (const { key } of BUDGET_FIELDS) {
        const message = budgetError(key, fromDisplay(key, row.values[key]), row.maximum[key], row.mode);
        if (message) all[this.cellId(row.mode, key)] = message;
      }
    }
    return all;
  });
  readonly hasErrors = computed(() => Object.keys(this.errors()).length > 0);
  /** Fields the user changed since opening; only these show their error before the first save. */
  private readonly touched = signal<ReadonlySet<string>>(new Set());
  private savedTimer: ReturnType<typeof setTimeout> | null = null;

  /** Fills the table from the server and refills it after a save (a new settings version). */
  private readonly sync = effect(() => {
    const settings = this.store.settings();
    untracked(() => {
      if (!settings || settings.version === this.loadedVersion) return;
      this.loadedVersion = settings.version;
      this.rows.set(rowsFrom(settings.presets));
      this.touched.set(new Set());
      this.attempted.set(false);
    });
  });

  label(mode: ResearchMode): string { return depthLabel(mode); }
  cellId(mode: ResearchMode, field: BudgetField): string { return `research-default-${mode}-${field}`; }
  min(field: BudgetField): number { return toDisplay(field, budgetMinimum(field)); }
  max(row: DefaultsRow, field: BudgetField): string { return formatDisplay(field, row.maximum[field]); }
  step(field: BudgetField): number { return budgetStep(field); }
  errorFor(row: DefaultsRow, field: BudgetField): string | null {
    const id = this.cellId(row.mode, field);
    if (!this.attempted() && !this.touched().has(id)) return null;
    return this.errors()[id] ?? null;
  }

  update(mode: ResearchMode, field: BudgetField, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.rows.update((rows) => rows.map((row) => (row.mode === mode ? { ...row, values: { ...row.values, [field]: value } } : row)));
    this.touched.update((set) => new Set(set).add(this.cellId(mode, field)));
    this.saved.set(false);
  }

  async save(): Promise<void> {
    const settings = this.store.settings();
    if (!settings || this.saving() || !this.rows().length) return;
    this.attempted.set(true);
    if (this.hasErrors()) return;
    this.saving.set(true);
    this.saved.set(false);
    const presets = this.rows().map((row) => ({
      mode: row.mode,
      defaults: Object.fromEntries(BUDGET_FIELDS.map(({ key }) => [key, fromDisplay(key, row.values[key])])) as unknown as ResearchBudget,
    }));
    try {
      const ok = await this.store.saveSettings({ expectedVersion: settings.version, presets });
      if (ok) this.showSaved();
    } finally {
      this.saving.set(false);
    }
  }

  private showSaved(): void {
    this.saved.set(true);
    if (this.savedTimer) clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => { this.saved.set(false); this.savedTimer = null; }, SAVED_VISIBLE_MS);
  }

  ngOnDestroy(): void {
    this.sync.destroy();
    if (this.savedTimer) clearTimeout(this.savedTimer);
  }
}
