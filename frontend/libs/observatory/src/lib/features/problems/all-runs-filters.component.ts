import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, computed, signal,
} from '@angular/core';
import type { Deployment, RunStatus } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, ChipComponent, DrawerComponent, FieldComponent } from '@aura/shared/ui';
import type { RunFilters } from '../../observatory-models';
import {
  EMPTY_DRAFT, RUN_STATUSES, componentOptionGroups, deploymentOptionLabel, draftFromFilters, filtersFromDraft, type RunFilterDraft,
} from './all-runs-filters';
import { RUN_STATUS_LABELS, localTimeZoneName } from './problems-view';

/** Show a search box above the part picker once the list gets long. */
const SEARCH_AFTER = 12;

/**
 * "Filter runs" panel on All runs (OBS-P-11): status chips, part of Aura, and under More filters
 * model, deployment, from and to. Close or Escape leaves the filters as they were.
 */
@Component({
  selector: 'obs-all-runs-filters',
  standalone: true,
  imports: [DrawerComponent, ChipComponent, FieldComponent, AuraInputDirective, ButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-drawer [open]="open" title="Filter runs" width="560px" (closed)="closed.emit()">
      <form class="filters" id="obs-run-filters" novalidate (submit)="$event.preventDefault(); submit()">
        <fieldset class="group">
          <legend class="legend">Status</legend>
          <div class="chips">
            <button auraChip [selected]="draft().status === null" (click)="setStatus(null)">All</button>
            @for (status of statuses; track status) {
              <button auraChip [selected]="draft().status === status" (click)="setStatus(status)">{{ statusLabels[status] }}</button>
            }
          </div>
        </fieldset>

        @if (componentIds.length > searchAfter) {
          <aura-field label="Find a part" for="obs-rf-part-search" help="Type to shorten the list below.">
            <input auraInput id="obs-rf-part-search" type="search" [value]="search()" (input)="search.set(value($event))" />
          </aura-field>
        }
        <aura-field label="Part of Aura" for="obs-rf-part">
          <select auraInput id="obs-rf-part" (change)="patch('component', value($event))">
            <option value="" [selected]="!draft().component">All parts</option>
            @for (group of componentGroups(); track group.label) {
              <optgroup [label]="group.label">
                @for (option of group.options; track option.id) {
                  <option [value]="option.id" [selected]="option.id === draft().component">{{ option.label }}</option>
                }
              </optgroup>
            }
          </select>
        </aura-field>

        <details #more class="more" [open]="moreOpen">
          <summary>More filters</summary>
          <div class="grid">
            <aura-field label="Model" for="obs-rf-model" help="Pick one or type its name. Empty means any model.">
              <input auraInput id="obs-rf-model" type="text" list="obs-rf-models" autocomplete="off" spellcheck="false"
                [value]="draft().model" (input)="patch('model', value($event))" />
              <datalist id="obs-rf-models">
                @for (model of modelOptions(); track model) { <option [value]="model"></option> }
              </datalist>
            </aura-field>
            <aura-field label="Deployment" for="obs-rf-deployment">
              <select auraInput id="obs-rf-deployment" (change)="patch('deployment', value($event))">
                <option value="" [selected]="!draft().deployment">Any deployment</option>
                @for (deployment of deployments; track deployment.deploymentId) {
                  <option [value]="deployment.deploymentId" [selected]="deployment.deploymentId === draft().deployment">
                    {{ deploymentName(deployment) }}
                  </option>
                }
              </select>
            </aura-field>
            <aura-field label="From" for="obs-rf-from" [error]="error()?.field === 'from' ? error()?.message : null">
              <input auraInput id="obs-rf-from" type="datetime-local" [value]="draft().from" (input)="patchDate('from', $event)" />
            </aura-field>
            <aura-field label="To" for="obs-rf-to" [error]="error()?.field === 'to' ? error()?.message : null">
              <input auraInput id="obs-rf-to" type="datetime-local" [value]="draft().to" (input)="patchDate('to', $event)" />
            </aura-field>
          </div>
          <p class="zone">Times are in your time zone ({{ timeZone }}).</p>
        </details>
      </form>
      <div drawerFooter class="footer">
        <button auraButton type="button" variant="ghost" size="sm" class="clear" (click)="clearAll()">Clear filters</button>
        <button auraButton type="submit" form="obs-run-filters" variant="primary" size="sm" [busy]="busy">
          {{ busy ? 'Applying…' : 'Apply filters' }}
        </button>
      </div>
    </aura-drawer>
  `,
  styles: [`
    :host { display: contents; }
    .filters { display: flex; flex-direction: column; gap: var(--space-6); }
    .group { border: 0; margin: 0; min-width: 0; padding: 0; }
    .legend { font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .more summary { align-items: center; color: var(--accent-text); cursor: pointer; display: flex; font: var(--text-label); min-height: var(--control-height-sm); }
    .more summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: var(--r-sm); }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); margin-top: var(--space-3); }
    .zone { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; }
    .footer { align-items: center; display: flex; gap: var(--space-3); width: 100%; }
    .footer .clear { margin-right: auto; }
    @media (max-width: 760px) {
      .grid { grid-template-columns: minmax(0, 1fr); }
      .chips [auraChip] { min-height: 44px; }
    }
  `],
})
export class ObsAllRunsFiltersComponent implements OnChanges {
  @Input() open = false;
  /** The filters in use now; the panel starts from them each time it opens. */
  @Input() filters: RunFilters = {};
  @Input() componentIds: ReadonlyArray<string> = [];
  @Input() models: ReadonlyArray<string> = [];
  @Input() deployments: ReadonlyArray<Deployment> = [];
  @Input() busy = false;
  @Input() technical = false;
  @Output() readonly apply = new EventEmitter<RunFilters>();
  @Output() readonly clear = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  readonly statuses = RUN_STATUSES;
  readonly statusLabels = RUN_STATUS_LABELS;
  readonly searchAfter = SEARCH_AFTER;
  readonly timeZone = localTimeZoneName();
  readonly draft = signal<RunFilterDraft>(EMPTY_DRAFT);
  readonly error = signal<{ readonly field: 'from' | 'to'; readonly message: string } | null>(null);
  readonly search = signal('');
  private readonly ids = signal<ReadonlyArray<string>>([]);
  private readonly technicalOn = signal(false);
  private readonly knownModels = signal<ReadonlyArray<string>>([]);
  moreOpen = false;
  /** Date fields the browser holds half-typed (their value reads empty). */
  private readonly partial = new Set<'from' | 'to'>();
  @ViewChild('more') private more?: ElementRef<HTMLDetailsElement>;

  readonly componentGroups = computed(() => {
    const groups = componentOptionGroups(this.ids(), this.search(), this.technicalOn());
    const current = this.draft().component;
    // Keep the chosen part visible even when the search or the catalogue doesn't list it.
    if (current && !groups.some((group) => group.options.some((option) => option.id === current))) {
      return [{ label: 'Chosen', options: [{ id: current, label: current }] }, ...groups];
    }
    return groups;
  });
  readonly modelOptions = computed(() => {
    const current = this.draft().model;
    const models = new Set(this.knownModels());
    if (current) models.add(current);
    return [...models].sort();
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['componentIds']) this.ids.set(this.componentIds);
    if (changes['technical']) this.technicalOn.set(this.technical);
    if (changes['models']) this.knownModels.set(this.models);
    if (changes['open'] && this.open) this.reset();
  }

  value(event: Event): string {
    return (event.target as HTMLInputElement | HTMLSelectElement).value;
  }

  setStatus(status: RunStatus | null): void {
    this.draft.update((draft) => ({ ...draft, status }));
  }

  patch(field: 'component' | 'model' | 'deployment' | 'from' | 'to', value: string): void {
    this.draft.update((draft) => ({ ...draft, [field]: value }));
  }

  patchDate(field: 'from' | 'to', event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.validity?.badInput) this.partial.add(field);
    else this.partial.delete(field);
    this.patch(field, input.value);
  }

  deploymentName(deployment: Deployment): string {
    return deploymentOptionLabel(deployment);
  }

  submit(): void {
    const half = (['from', 'to'] as const).find((field) => this.partial.has(field));
    const result = half ? { ok: false as const, field: half, message: 'Enter a full date and time.' } : filtersFromDraft(this.draft());
    if (!result.ok) {
      this.error.set({ field: result.field, message: result.message });
      this.showField(result.field);
      return;
    }
    this.error.set(null);
    this.apply.emit(result.filters);
  }

  clearAll(): void {
    this.draft.set(EMPTY_DRAFT);
    this.partial.clear();
    this.error.set(null);
    this.search.set('');
    this.clear.emit();
  }

  /** Opens More filters and moves focus to the field that needs fixing. */
  private showField(field: 'from' | 'to'): void {
    this.moreOpen = true;
    if (this.more) this.more.nativeElement.open = true;
    queueMicrotask(() => document.getElementById(field === 'from' ? 'obs-rf-from' : 'obs-rf-to')?.focus());
  }

  private reset(): void {
    this.partial.clear();
    const draft = draftFromFilters(this.filters);
    this.draft.set(draft);
    this.error.set(null);
    this.search.set('');
    this.moreOpen = Boolean(draft.model || draft.deployment || draft.from || draft.to);
  }
}
