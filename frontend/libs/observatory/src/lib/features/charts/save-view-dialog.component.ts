import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, effect, inject, signal } from '@angular/core';
import { ButtonComponent, DialogComponent, FieldComponent, AuraInputDirective, StatusMessageComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import {
  SAVED_VIEW_METRICS,
  SAVED_VIEW_NAME_MAX,
  SAVED_VIEW_WINDOWS,
  savedViewDefinition,
  suggestedName,
  validateSavedViewName,
  type SavedViewMetric,
  type SavedViewWindow,
} from './saved-views-model';

/**
 * "Save this view" (OBS-M-10). Offers only what the backend stores: 3 measurements and 4 periods.
 * Saves through the app-wide `OperationsWorkspaceStore`. What you typed is kept on failure.
 */
@Component({
  selector: 'obs-save-view-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, FieldComponent, AuraInputDirective, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="isOpen()" title="Save this view" description="Reuse it later, or add it to a dashboard." size="md" [dismissible]="!busy()" (closed)="cancel()">
      <form id="save-view-form" class="form" (submit)="submit($event)" novalidate>
        @if (failure()) {
          <aura-status-message tone="danger" title="Couldn't save the view" live="assertive">{{ failure() }}</aura-status-message>
        }
        <aura-field label="Name" for="save-view-name" [help]="'Up to ' + maxName + ' characters.'" [error]="nameError()">
          <input auraInput id="save-view-name" name="name" type="text" autocomplete="off" [attr.maxlength]="maxName"
            [value]="name()" [disabled]="busy()" (input)="setName($event)" />
        </aura-field>
        <aura-field label="What to measure" for="save-view-metric">
          <select auraInput id="save-view-metric" name="metric" [value]="metric()" [disabled]="busy()" (change)="setMetric($event)">
            @for (option of metrics; track option.value) {
              <option [value]="option.value" [selected]="option.value === metric()">{{ option.label }}</option>
            }
          </select>
        </aura-field>
        <aura-field label="Period" for="save-view-window">
          <select auraInput id="save-view-window" name="window" [value]="window()" [disabled]="busy()" (change)="setWindow($event)">
            @for (option of windows; track option.value) {
              <option [value]="option.value" [selected]="option.value === window()">{{ option.label }}</option>
            }
          </select>
        </aura-field>
        <p class="note">Saved views keep the measurement and the period. Lines per model service and the area chips aren't saved yet.</p>
      </form>
      <div dialogActions>
        <button auraButton type="button" [disabled]="busy()" (click)="cancel()">Cancel</button>
        <button auraButton variant="primary" type="submit" form="save-view-form" [busy]="busy()" [disabled]="busy()">
          {{ busy() ? 'Saving…' : 'Save view' }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .form { display: flex; flex-direction: column; gap: var(--space-4); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class ObsSaveViewDialogComponent {
  private readonly store = inject(OperationsWorkspaceStore);
  // Decorator inputs (not input()) so the JIT test renderer can bind them.
  readonly isOpen = signal(false);
  private readonly initialMetricState = signal<SavedViewMetric>('operation_duration_ms');
  private readonly initialWindowState = signal<SavedViewWindow>('seven_days');
  @Input() set open(value: boolean) { this.isOpen.set(value); }
  @Input() set initialMetric(value: SavedViewMetric) { this.initialMetricState.set(value); }
  @Input() set initialWindow(value: SavedViewWindow) { this.initialWindowState.set(value); }
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly saved = new EventEmitter<string>();

  readonly metrics = SAVED_VIEW_METRICS;
  readonly windows = SAVED_VIEW_WINDOWS;
  readonly maxName = SAVED_VIEW_NAME_MAX;
  readonly name = signal('');
  readonly metric = signal<SavedViewMetric>('operation_duration_ms');
  readonly window = signal<SavedViewWindow>('seven_days');
  readonly nameError = signal<string | null>(null);
  readonly failure = signal<string | null>(null);
  readonly busy = signal(false);

  constructor() {
    // Each time the dialog opens, start from the chart on screen.
    effect(() => {
      if (!this.isOpen()) return;
      const metric = this.initialMetricState();
      const window = this.initialWindowState();
      this.metric.set(metric);
      this.window.set(window);
      this.name.set(suggestedName(metric, window));
      this.nameError.set(null);
      this.failure.set(null);
    });
  }

  setName(event: Event): void { this.name.set((event.target as HTMLInputElement).value); this.nameError.set(null); }
  setMetric(event: Event): void { this.metric.set((event.target as HTMLSelectElement).value as SavedViewMetric); }
  setWindow(event: Event): void { this.window.set((event.target as HTMLSelectElement).value as SavedViewWindow); }

  cancel(): void { if (!this.busy()) this.closed.emit(); }

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy()) return;
    const error = validateSavedViewName(this.name());
    this.nameError.set(error);
    if (error) return;
    this.busy.set(true);
    this.failure.set(null);
    const name = this.name().trim();
    try {
      await this.store.createSavedQuery(name, savedViewDefinition(this.metric(), this.window()));
      this.busy.set(false);
      this.saved.emit(name);
    } catch {
      this.busy.set(false);
      this.failure.set("The Observatory didn't answer. Try again.");
    }
  }
}
