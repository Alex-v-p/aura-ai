import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import type { MemoryCollectionScopeType, MemoryKind, MemoryProvenanceType } from '@aura/aura-api-client';
import { AuraInputDirective, ButtonComponent, FieldComponent, IconButtonComponent } from '@aura/shared/ui';
import { memoryAgentFilterChange, memoryScopeFilterChange, normalizeMemoryFilters, type MemoryFilters } from './memory-models';
import { MEMORY_AUDIENCE_CHOICES, MEMORY_CONFIDENCE_CHOICES, MEMORY_KIND_CHOICES, MEMORY_SOURCE_CHOICES, memoryAudience, moreFiltersCount } from './memory-saved-filters';

export interface MemoryAssistantOption { readonly id: string; readonly name: string }

/**
 * "More filters" panel under the Saved toolbar (MEM-04): assistant, who can use it, type,
 * where it came from, saved between, how sure, and the replaced/contradicted toggle.
 * Every change is emitted at once; the page reloads the list. Esc or the close button folds it.
 */
@Component({
  selector: 'aura-memory-saved-filter-panel',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent, IconButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'onEscape($event)' },
  template: `
    <section class="aura-card panel" [id]="panelId" aria-labelledby="memory-more-filters-heading">
      <div class="head">
        <h2 id="memory-more-filters-heading">More filters</h2>
        <button auraIconButton type="button" icon="x" size="sm" aria-label="Close filters" (click)="closed.emit()"></button>
      </div>
      <div class="grid">
        <aura-field label="Assistant" for="memory-filter-assistant">
          <select auraInput id="memory-filter-assistant" (change)="setAgent(valueOf($event))">
            <option value="" [selected]="!filters.agentProfileId">Any assistant</option>
            @for (assistant of assistants; track assistant.id) { <option [value]="assistant.id" [selected]="assistant.id === filters.agentProfileId">{{ assistant.name }}</option> }
          </select>
        </aura-field>
        <aura-field label="Who can use it" for="memory-filter-audience">
          <select auraInput id="memory-filter-audience" (change)="setAudience(valueOf($event))">
            @for (choice of audienceChoices; track choice.value) { <option [value]="choice.value" [selected]="choice.value === audience">{{ choice.label }}</option> }
          </select>
        </aura-field>
        <aura-field label="Type" for="memory-filter-kind">
          <select auraInput id="memory-filter-kind" (change)="patch({ kind: kindOf(valueOf($event)) })">
            <option value="" [selected]="!filters.kind">Any type</option>
            @for (choice of kindChoices; track choice.value) { <option [value]="choice.value" [selected]="choice.value === filters.kind">{{ choice.label }}</option> }
          </select>
        </aura-field>
        <aura-field label="Where it came from" for="memory-filter-source">
          <select auraInput id="memory-filter-source" (change)="patch({ provenanceType: sourceOf(valueOf($event)) })">
            <option value="" [selected]="!filters.provenanceType">Anywhere</option>
            @for (choice of sourceChoices; track choice.value) { <option [value]="choice.value" [selected]="choice.value === filters.provenanceType">{{ choice.label }}</option> }
          </select>
        </aura-field>
        <fieldset class="dates">
          <legend>Saved between</legend>
          <div class="date-row">
            <label class="sr-only" for="memory-filter-from">From</label>
            <input auraInput id="memory-filter-from" type="date" [value]="filters.createdFrom ?? ''" (change)="patch({ createdFrom: valueOf($event) || undefined })" />
            <span class="to" aria-hidden="true">to</span>
            <label class="sr-only" for="memory-filter-to">To</label>
            <input auraInput id="memory-filter-to" type="date" [value]="filters.createdTo ?? ''" (change)="patch({ createdTo: valueOf($event) || undefined })" />
          </div>
        </fieldset>
        <aura-field label="At least this sure" for="memory-filter-confidence">
          <select auraInput id="memory-filter-confidence" (change)="patch({ confidenceMin: confidenceOf(valueOf($event)) })">
            <option value="" [selected]="confidenceValue === ''">Any</option>
            @if (customConfidence !== null) { <option [value]="confidenceValue" selected>At least {{ customConfidence }}% sure</option> }
            @for (choice of confidenceChoices; track choice.value) { <option [value]="'' + choice.value" [selected]="'' + choice.value === confidenceValue">{{ choice.label }}</option> }
          </select>
        </aura-field>
      </div>
      <label class="check"><input type="checkbox" [checked]="!!filters.includeHistorical" (change)="patch({ includeHistorical: checkedOf($event) || undefined })" />Also show replaced and contradicted memories</label>
      <div class="foot">
        <p class="hint" aria-live="polite">{{ count === 0 ? 'No filters on' : count === 1 ? '1 filter on' : count + ' filters on' }} · the list updates as you change them</p>
        @if (count > 0) { <button auraButton type="button" variant="ghost" size="sm" (click)="clear.emit()">Clear filters</button> }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .panel { display: flex; flex-direction: column; gap: 16px; }
    .head { align-items: center; display: flex; gap: 12px; justify-content: space-between; }
    h2 { font: var(--text-card-title); margin: 0; }
    .grid { display: grid; gap: 14px; grid-template-columns: repeat(3, minmax(0, 1fr)); }
    .dates { border: 0; display: flex; flex-direction: column; gap: 6px; margin: 0; min-width: 0; padding: 0; }
    legend { color: var(--text); font: var(--text-label); margin-bottom: 6px; padding: 0; }
    .date-row { align-items: center; display: flex; gap: 8px; min-width: 0; }
    .date-row input { flex: 1 1 0; min-width: 0; padding-inline: 8px; }
    .to { color: var(--text-muted); font: var(--text-meta); }
    .check { align-items: center; color: var(--text); display: flex; font: var(--text-body); font-size: .875rem; gap: 10px; min-height: 24px; }
    .check input { accent-color: var(--accent); height: 18px; margin: 0; width: 18px; }
    .foot { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
    .hint { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 1000px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 760px) { .grid { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class MemorySavedFilterPanelComponent {
  @Input({ required: true }) filters!: MemoryFilters;
  @Input() assistants: ReadonlyArray<MemoryAssistantOption> = [];
  @Input() panelId = 'memory-more-filters';
  @Output() readonly filtersChange = new EventEmitter<MemoryFilters>();
  @Output() readonly clear = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  readonly audienceChoices = MEMORY_AUDIENCE_CHOICES;
  readonly kindChoices = MEMORY_KIND_CHOICES;
  readonly sourceChoices = MEMORY_SOURCE_CHOICES;
  readonly confidenceChoices = MEMORY_CONFIDENCE_CHOICES;

  get audience(): MemoryCollectionScopeType { return memoryAudience(this.filters); }
  get count(): number { return moreFiltersCount(this.filters); }
  get confidenceValue(): string { return this.filters.confidenceMin === undefined ? '' : String(this.filters.confidenceMin); }
  /** A minimum set elsewhere (older links) that is not one of the two choices, in percent. */
  get customConfidence(): number | null {
    const value = this.filters.confidenceMin;
    return value === undefined || MEMORY_CONFIDENCE_CHOICES.some((choice) => choice.value === value) ? null : Math.round(value * 100);
  }

  setAgent(agentProfileId: string): void { this.filtersChange.emit(memoryAgentFilterChange(this.filters, agentProfileId)); }
  setAudience(value: string): void {
    const scope: MemoryCollectionScopeType = value === 'user' || value === 'agent' ? value : 'all';
    this.filtersChange.emit(memoryScopeFilterChange(this.filters, scope));
  }
  patch(change: Partial<MemoryFilters>): void { this.filtersChange.emit(normalizeMemoryFilters({ ...this.filters, ...change })); }

  onEscape(event: Event): void { event.preventDefault(); event.stopPropagation(); this.closed.emit(); }

  valueOf(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement | null)?.value ?? ''; }
  checkedOf(event: Event): boolean { return (event.target as HTMLInputElement | null)?.checked ?? false; }
  kindOf(value: string): MemoryKind | undefined { return MEMORY_KIND_CHOICES.find((choice) => choice.value === value)?.value; }
  sourceOf(value: string): MemoryProvenanceType | undefined { return MEMORY_SOURCE_CHOICES.find((choice) => choice.value === value)?.value; }
  confidenceOf(value: string): number | undefined { const parsed = Number(value); return value === '' || !Number.isFinite(parsed) ? undefined : parsed; }
}
