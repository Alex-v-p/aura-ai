import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import type { IncidentImpact, OperationalSeverity } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, SegmentedComponent } from '@aura/shared/ui';
import { OperationsWorkspaceStore } from '../operations/operations-workspace.store';
import {
  IMPACT_OPTIONS,
  SEVERITY_OPTIONS,
  firingAlertOptions,
  severityLabel,
  validateNewIncident,
} from './live-alerts.view-model';

/**
 * "Open an incident" form dialog (OBS-P-08, OBS-M-16). Needs a title and at least one firing alert,
 * like the store. Opened from Incidents, or from an alert row with that alert already ticked.
 */
@Component({
  selector: 'obs-new-incident-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, FieldComponent, AuraInputDirective, SegmentedComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog
      [open]="isOpen()"
      title="Open an incident"
      description="Write down that something is broken, so you can track it until it's fixed."
      [dismissible]="!busy()"
      (closed)="cancel()"
    >
      <form id="obs-new-incident-form" class="form" novalidate (submit)="$event.preventDefault(); create()">
        <aura-field label="Title" for="obs-incident-title" [error]="submitted() ? errors().title : null">
          <input
            auraInput
            id="obs-incident-title"
            name="title"
            maxlength="160"
            autocomplete="off"
            [value]="title()"
            [disabled]="busy()"
            (input)="onTitle($event)"
          />
        </aura-field>

        <aura-segmented
          label="How serious"
          name="obs-incident-severity"
          [options]="severityOptions"
          [value]="severity()"
          (valueChange)="setSeverity($event)"
        />

        <aura-field label="Impact" for="obs-incident-impact">
          <select auraInput id="obs-incident-impact" name="impact" [disabled]="busy()" (change)="onImpact($event)">
            @for (option of impactOptions; track option.value) {
              <option [value]="option.value" [selected]="option.value === impact()">{{ option.label }}</option>
            }
          </select>
        </aura-field>

        <fieldset class="alerts" [disabled]="busy()" aria-describedby="obs-incident-alerts-note">
          <legend>Related alerts (firing now)</legend>
          @if (firing().length) {
            <div class="alert-list">
              @for (option of firing(); track option.id) {
                <label class="alert-option">
                  <input type="checkbox" [checked]="picked().has(option.id)" (change)="toggle(option.id)" />
                  <span class="alert-name">{{ option.name }}</span>
                  <span class="alert-severity">{{ option.severity }}</span>
                </label>
              }
            </div>
            <p id="obs-incident-alerts-note" class="note" [class.invalid]="submitted() && !!errors().alerts">
              {{ submitted() && errors().alerts ? errors().alerts : 'Pick at least one.' }}
            </p>
          } @else {
            <p id="obs-incident-alerts-note" class="empty">
              No alerts are firing right now. An incident needs at least one firing alert, so you can't open one yet.
            </p>
          }
        </fieldset>

        @if (error(); as message) {
          <p class="error" role="alert">{{ message }}</p>
        }
      </form>
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busy()" (click)="cancel()">Cancel</button>
        <button
          auraButton
          type="submit"
          form="obs-new-incident-form"
          variant="primary"
          [busy]="busy()"
          [disabled]="busy() || !firing().length"
        >
          {{ busy() ? 'Creating…' : 'Create incident' }}
        </button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .form { display: grid; gap: var(--space-4); min-width: 0; }
    .alerts { border: 0; margin: 0; min-width: 0; padding: 0; }
    legend { font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .alert-list {
      border: 1px solid var(--border); border-radius: var(--r-sm); display: grid; max-height: 150px; overflow-y: auto;
    }
    .alert-option {
      align-items: center; border-top: 1px solid var(--border); cursor: pointer; display: flex; gap: var(--space-3);
      min-height: 44px; padding: 0 var(--space-3);
    }
    .alert-option:first-child { border-top: 0; }
    .alert-option:focus-within { outline: 2px solid var(--focus); outline-offset: -2px; }
    .alert-option input { accent-color: var(--accent); flex: 0 0 18px; height: 18px; margin: 0; width: 18px; }
    .alert-name { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .alert-severity { color: var(--text-muted); font: var(--text-meta); }
    .note, .empty { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; }
    .note.invalid { color: var(--danger-text); }
    .empty { background: var(--surface-subtle); border: 1px dashed var(--control-border); border-radius: var(--r-sm); margin: 0; padding: var(--space-3); }
    .error { background: var(--danger-surface); border-radius: var(--r-sm); color: var(--danger-text); font: var(--text-meta); margin: 0; padding: var(--space-2) var(--space-3); }
  `],
})
export class ObsNewIncidentDialogComponent {
  private readonly store = inject(OperationsWorkspaceStore);

  // Decorator inputs/outputs (not input()/output()): the vitest JIT setup only sees decorator metadata.
  readonly isOpen = signal(false);
  /** Alert to tick when the dialog opens (from an alert row's "Open incident"). */
  readonly preselected = signal<string | null>(null);
  @Input() set open(value: boolean) { this.isOpen.set(value); }
  @Input() set preselect(value: string | null) { this.preselected.set(value); }
  @Output() readonly closed = new EventEmitter<void>();
  /** Emits the created incident's title once the store has reloaded. */
  @Output() readonly created = new EventEmitter<string>();

  readonly severityOptions = SEVERITY_OPTIONS.map((value) => ({ value, label: severityLabel(value) }));
  readonly impactOptions = IMPACT_OPTIONS;

  readonly title = signal('');
  readonly severity = signal<OperationalSeverity>('warning');
  readonly impact = signal<IncidentImpact>('degraded');
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly submitted = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  readonly firing = computed(() => firingAlertOptions(this.store.data().instances?.items ?? [], this.store.data().rules?.items ?? []));
  readonly errors = computed(() => validateNewIncident(
    { title: this.title(), severity: this.severity(), impact: this.impact(), alertIds: this.picked() },
    this.firing(),
  ));

  constructor() {
    // A fresh form each time it opens; a preselected alert also sets "How serious" to match it.
    effect(() => {
      if (!this.isOpen()) return;
      const preselect = this.preselected();
      untracked(() => {
        const instance = preselect ? this.store.data().instances?.items.find((item) => item.instanceId === preselect) : undefined;
        this.title.set('');
        this.severity.set(instance?.severity ?? 'warning');
        this.impact.set('degraded');
        this.picked.set(instance ? new Set([instance.instanceId]) : new Set());
        this.submitted.set(false);
        this.busy.set(false);
        this.error.set(null);
      });
    });
  }

  onTitle(event: Event): void {
    this.title.set((event.target as HTMLInputElement | null)?.value ?? '');
  }

  onImpact(event: Event): void {
    this.setImpact((event.target as HTMLSelectElement | null)?.value ?? '');
  }

  setSeverity(value: string): void {
    if ((SEVERITY_OPTIONS as ReadonlyArray<string>).includes(value)) this.severity.set(value as OperationalSeverity);
  }

  setImpact(value: string): void {
    if (IMPACT_OPTIONS.some((option) => option.value === value)) this.impact.set(value as IncidentImpact);
  }

  toggle(id: string): void {
    this.picked.update((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  cancel(): void {
    if (!this.busy()) this.closed.emit();
  }

  async create(): Promise<void> {
    if (this.busy()) return;
    this.submitted.set(true);
    const errors = this.errors();
    if (errors.title || errors.alerts || !this.firing().length) {
      if (errors.title) document.getElementById('obs-incident-title')?.focus();
      return;
    }
    if (this.store.busyAction()) {
      this.error.set('Another change is still saving. Try again in a moment.');
      return;
    }
    // Only alerts that are still firing are sent; the store rejects an empty selection.
    const ids = new Set(this.firing().filter((option) => this.picked().has(option.id)).map((option) => option.id));
    const title = this.title().trim();
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.store.createIncident(title, this.severity(), this.impact(), ids);
      this.busy.set(false);
      this.created.emit(title);
    } catch {
      this.busy.set(false);
      this.error.set("Couldn't create the incident. The Observatory didn't answer, or one of the alerts recovered meanwhile. Your text is kept; try again.");
    }
  }
}
