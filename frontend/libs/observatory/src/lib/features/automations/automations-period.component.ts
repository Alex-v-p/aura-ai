import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import type { AnalyticsBucket } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, ChipComponent, FieldComponent } from '@aura/shared/ui';
import type { WorkflowMonitoringFilters } from '../workflows/workflow-monitoring.store';
import { BUCKET_CHOICES, PERIOD_ERROR, PERIOD_PRESETS, customFilters, presetFilters, utcToLocalInput, type PeriodPreset } from './automations-view';

/**
 * Automations period (OBS-M-07): preset chips, or "Pick dates…" in the user's own time
 * (31 days at most). The point size sits under Advanced and stays Automatic by default.
 */
@Component({
  selector: 'obs-automations-period',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, ChipComponent, FieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="period">
      <div class="chips" role="group" aria-label="Period">
        <span class="label" aria-hidden="true">Period</span>
        @for (preset of presets; track preset.id) {
          <button auraChip type="button" [selected]="active === preset.id" (click)="choosePreset(preset.id)">{{ preset.label }}</button>
        }
        <button auraChip type="button" icon="calendar" [selected]="active === 'custom' || picking()" [attr.aria-expanded]="picking()" aria-controls="automations-pick-dates" (click)="togglePicker()">Pick dates…</button>
      </div>
      <p class="range" aria-live="polite">
        @if (range) { <span>{{ range }}</span> }
        @if (updating) { <span class="updating">Updating…</span> }
        @else if (status) { <span class="status">{{ status }}</span> }
      </p>
      @if (picking()) {
        <form id="automations-pick-dates" class="picker" aria-label="Pick dates" (submit)="applyCustom($event)" novalidate>
          <div class="fields">
            <aura-field label="From" for="automations-from">
              <input auraInput id="automations-from" type="datetime-local" [value]="fromInput()" (input)="fromInput.set(value($event))" />
            </aura-field>
            <aura-field label="To" for="automations-to" [error]="error()">
              <input auraInput id="automations-to" type="datetime-local" [value]="toInput()" (input)="toInput.set(value($event))" />
            </aura-field>
          </div>
          <details class="advanced">
            <summary>Advanced</summary>
            <aura-field label="One point every" for="automations-bucket">
              <select auraInput id="automations-bucket" [value]="bucketInput()" (change)="bucketInput.set(bucketValue($event))">
                @for (choice of buckets; track choice.value) { <option [value]="choice.value">{{ choice.label }}</option> }
              </select>
            </aura-field>
          </details>
          <div class="actions">
            <button auraButton type="button" variant="ghost" (click)="picking.set(false)">Cancel</button>
            <button auraButton type="submit" variant="primary">Show</button>
          </div>
        </form>
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .period { display: grid; gap: var(--space-2); }
    .chips { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .label { color: var(--text-muted); font: var(--text-label); margin-right: var(--space-1); }
    .range { color: var(--text-muted); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-2) var(--space-3); margin: 0; }
    .updating { color: var(--info-text); font-weight: 600; }
    .status { color: var(--success-text); font-weight: 600; }
    .picker { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: grid; gap: var(--space-4); max-width: 40rem; padding: var(--space-4); }
    .fields { display: grid; gap: var(--space-3); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .advanced summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced aura-field { display: block; margin-top: var(--space-2); max-width: 14rem; }
    .actions { display: flex; gap: var(--space-2); justify-content: flex-end; }
    @media (max-width: 760px) { .fields { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsAutomationsPeriodComponent {
  // Decorator inputs (not input()): the vitest JIT renderer only binds decorator metadata.
  @Input() active: PeriodPreset | 'custom' = 'day';
  @Input() range = '';
  @Input() updating = false;
  @Input() status = '';
  @Input() set filters(value: WorkflowMonitoringFilters | null) {
    if (!value) return;
    this.current = value;
    if (!this.picking()) {
      this.fromInput.set(utcToLocalInput(value.from));
      this.toInput.set(utcToLocalInput(value.to));
      this.bucketInput.set(value.bucket);
    }
  }
  @Output() readonly apply = new EventEmitter<WorkflowMonitoringFilters>();

  readonly presets = PERIOD_PRESETS;
  readonly buckets = BUCKET_CHOICES;
  readonly picking = signal(false);
  readonly fromInput = signal('');
  readonly toInput = signal('');
  readonly bucketInput = signal<AnalyticsBucket>('auto');
  readonly error = signal<string | null>(null);
  private current: WorkflowMonitoringFilters | null = null;

  value(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  bucketValue(event: Event): AnalyticsBucket {
    const value = this.value(event) as AnalyticsBucket;
    return BUCKET_CHOICES.some((choice) => choice.value === value) ? value : 'auto';
  }

  choosePreset(preset: PeriodPreset): void {
    this.picking.set(false);
    this.error.set(null);
    this.apply.emit(presetFilters(preset, this.current?.bucket ?? this.bucketInput()));
  }

  togglePicker(): void {
    this.error.set(null);
    this.picking.update((open) => !open);
  }

  applyCustom(event: Event): void {
    event.preventDefault();
    const filters = customFilters(this.fromInput(), this.toInput(), this.bucketInput());
    if (!filters) {
      this.error.set(PERIOD_ERROR);
      return;
    }
    this.error.set(null);
    this.picking.set(false);
    this.apply.emit(filters);
  }
}
