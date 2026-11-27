import { ChangeDetectionStrategy, Component, EventEmitter, Output, computed, inject, signal } from '@angular/core';
import { ButtonComponent, ChipComponent, DialogComponent, FieldComponent, AuraInputDirective } from '@aura/shared/ui';
import { ObsPeriodService, resolvePeriod, type ObsPeriod } from '../../ui/obs-period';
import { localTimeZoneName, pickDatesDraftFor, rangeLabel, validatePickDates, type PickDatesDraft } from './problems-view';

type PresetId = 'today' | '7d' | '30d';

/**
 * Problems "When" filter (OBS-P-01) and the Pick dates dialog (OBS-P-02). Reads the current
 * period from ObsPeriodService and emits the chosen one; the page writes it to the URL.
 */
@Component({
  selector: 'obs-when-filter',
  standalone: true,
  imports: [ChipComponent, DialogComponent, FieldComponent, AuraInputDirective, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="when" role="group" aria-labelledby="obs-when-label">
      <span class="label" id="obs-when-label">When</span>
      @for (chip of presets; track chip.id) {
        <button auraChip [selected]="preset() === chip.id" (click)="choosePreset(chip.id)">{{ chip.label }}</button>
      }
      <button auraChip icon="calendar" aria-haspopup="dialog" [selected]="preset() === 'custom'" (click)="openDates()">
        {{ customLabel() }}
      </button>
    </div>

    <aura-dialog [open]="datesOpen()" title="Pick dates" size="sm" (closed)="cancel()">
      <form class="dates" id="obs-pick-dates-form" novalidate (submit)="$event.preventDefault(); apply()">
        <aura-field label="From" for="obs-dates-from" [error]="error()?.field === 'from' ? error()?.message : null">
          <input auraInput id="obs-dates-from" type="date" [value]="draft().fromDate" (input)="patch('fromDate', $event)" />
        </aura-field>
        <aura-field label="From time" for="obs-dates-from-time">
          <input auraInput id="obs-dates-from-time" type="time" [value]="draft().fromTime" (input)="patch('fromTime', $event)" />
        </aura-field>
        <aura-field label="To" for="obs-dates-to" [error]="error()?.field === 'to' ? error()?.message : null">
          <input auraInput id="obs-dates-to" type="date" [value]="draft().toDate" (input)="patch('toDate', $event)" />
        </aura-field>
        <aura-field label="To time" for="obs-dates-to-time">
          <input auraInput id="obs-dates-to-time" type="time" [value]="draft().toTime" (input)="patch('toTime', $event)" />
        </aura-field>
        <p class="zone">Times are in your time zone ({{ timeZone }}).</p>
      </form>
      <div dialogActions class="actions">
        <button auraButton type="button" variant="ghost" size="sm" class="clear" (click)="clear()">Clear</button>
        <button auraButton type="button" variant="secondary" size="sm" (click)="cancel()">Cancel</button>
        <button auraButton type="submit" form="obs-pick-dates-form" variant="primary" size="sm">Apply</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; max-width: 100%; min-width: 0; }
    .when { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .label { color: var(--text-muted); font: var(--text-meta); font-weight: 600; margin-right: 2px; }
    .dates { display: grid; gap: var(--space-4); grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr); }
    .zone { color: var(--text-muted); font: var(--text-meta); grid-column: 1 / -1; margin: 0; }
    .actions .clear { margin-right: auto; }
    @media (max-width: 760px) {
      :host { width: 100%; }
      .when { flex-wrap: nowrap; max-width: calc(100vw - 2 * var(--gutter)); overflow-x: auto; padding: 6px 2px; scrollbar-width: thin; }
      .when [auraChip] { min-height: 44px; }
    }
  `],
})
export class ObsWhenFilterComponent {
  private readonly periods = inject(ObsPeriodService);

  /** The period the owner chose. */
  @Output() readonly periodChange = new EventEmitter<ObsPeriod>();

  readonly presets: ReadonlyArray<{ readonly id: PresetId; readonly label: string }> = [
    { id: 'today', label: 'Today' },
    { id: '7d', label: 'Last 7 days' },
    { id: '30d', label: 'Last 30 days' },
  ];
  readonly timeZone = localTimeZoneName();
  readonly preset = computed(() => this.periods.period().preset);
  readonly customLabel = computed(() => {
    const period = this.periods.period();
    return period.preset === 'custom' ? rangeLabel(period.from, period.to) : 'Pick dates';
  });

  readonly datesOpen = signal(false);
  readonly draft = signal<PickDatesDraft>({ fromDate: '', fromTime: '00:00', toDate: '', toTime: '23:59' });
  readonly error = signal<{ readonly field: 'from' | 'to'; readonly message: string } | null>(null);

  choosePreset(preset: PresetId): void {
    this.periodChange.emit(resolvePeriod(preset));
  }

  openDates(): void {
    this.draft.set(pickDatesDraftFor(this.periods.period()));
    this.error.set(null);
    this.datesOpen.set(true);
  }

  patch(field: keyof PickDatesDraft, event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.draft.update((draft) => ({ ...draft, [field]: value }));
  }

  /** Re-checks every time; nothing refilters until the range is valid. */
  apply(): void {
    const result = validatePickDates(this.draft());
    if (!result.ok) {
      this.error.set({ field: result.field, message: result.message });
      return;
    }
    this.error.set(null);
    this.datesOpen.set(false);
    this.periodChange.emit({ preset: 'custom', from: result.from, to: result.to });
  }

  cancel(): void {
    this.datesOpen.set(false);
    this.error.set(null);
  }

  /** Clear goes back to Today. */
  clear(): void {
    this.cancel();
    this.periodChange.emit(resolvePeriod('today'));
  }
}
