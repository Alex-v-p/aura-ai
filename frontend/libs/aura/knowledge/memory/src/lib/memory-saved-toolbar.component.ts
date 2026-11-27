import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, signal } from '@angular/core';
import { AuraInputDirective, BadgeComponent, ButtonComponent, ChipComponent, IconComponent, MenuComponent, MenuItemComponent, MenuTriggerDirective } from '@aura/shared/ui';
import type { MemoryFilters } from './memory-models';
import { MemorySavedFilterPanelComponent, type MemoryAssistantOption } from './memory-saved-filter-panel.component';
import { MEMORY_STATUS_CHOICES, hasSavedFilters, memoryStatusChoice, memoryStatusLabel, moreFiltersCount, moreFiltersSummary, type MemoryStatusChoice } from './memory-saved-filters';

const SEARCH_MAX = 200;

/**
 * Saved list toolbar (MEM-03/04): search (max 200 characters; the page debounces), the Status
 * menu, the Pinned chip, the More filters toggle with a count badge, Clear filters, and the folded summary line.
 * Status counts are not shown: the list API has no per-status totals.
 */
@Component({
  selector: 'aura-memory-saved-toolbar',
  standalone: true,
  imports: [AuraInputDirective, BadgeComponent, ButtonComponent, ChipComponent, IconComponent, MemorySavedFilterPanelComponent, MenuComponent, MenuItemComponent, MenuTriggerDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="tool" role="search" aria-label="Find memories">
      <div class="search">
        <aura-icon name="search" [size]="16" />
        <label class="sr-only" for="memory-search">Search memory</label>
        <input #searchInput auraInput id="memory-search" type="search" placeholder="Search memory" autocomplete="off" [attr.maxlength]="searchMax"
          [attr.aria-describedby]="atLimit() ? 'memory-search-limit' : null" [value]="text()" (input)="onInput($event)" />
      </div>
      <button auraButton type="button" iconEnd="chevron-down" class="status" [auraMenuTriggerFor]="statusMenu">Status: {{ statusLabel }}</button>
      <ng-template #statusMenu>
        <aura-menu aria-label="Status">
          @for (choice of statusChoices; track choice.value) {
            <button auraMenuItem [icon]="choice.value === status ? 'check' : undefined" [class.unmarked]="choice.value !== status" (triggered)="statusChange.emit(choice.value)">
              {{ choice.label }}@if (choice.value === status) { <span class="sr-only">, selected</span> }
            </button>
          }
        </aura-menu>
      </ng-template>
      <button auraChip type="button" icon="pin" class="pinned" [selected]="pinnedOnly" (click)="togglePinned()">Pinned</button>
      <button #moreToggle auraButton type="button" icon="sliders" [attr.aria-expanded]="panelOpen" aria-controls="memory-more-filters" (click)="panelToggle.emit()">
        More filters@if (moreCount > 0) { <aura-badge [count]="moreCount" [label]="moreCount === 1 ? '1 filter on' : moreCount + ' filters on'" /> }
      </button>
      @if (filtered) { <button auraButton type="button" variant="ghost" size="sm" (click)="clear.emit()">Clear filters</button> }
    </div>
    @if (atLimit()) { <p class="limit" id="memory-search-limit" aria-live="polite">Searches can be up to 200 characters.</p> }
    @if (panelOpen) {
      <aura-memory-saved-filter-panel [filters]="filters" [assistants]="assistants" (filtersChange)="filtersChange.emit($event)" (clear)="clear.emit()" (closed)="closePanel()" />
    } @else if (summary) {
      <p class="summary"><aura-icon name="filter" [size]="14" />{{ summary }}</p>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .tool { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    /* The input is the shared auraInput, so it gets the shared border and focus ring at every width;
       the icon sits inside it. */
    .search { align-items: center; color: var(--text-muted); display: flex; flex: 1 1 240px; min-width: 0; position: relative; }
    .search aura-icon { left: 12px; pointer-events: none; position: absolute; }
    .search input { padding-left: 36px; }
    .status { white-space: nowrap; }
    /* The shared chip, at the height of the Status and More filters buttons next to it. */
    .pinned { height: var(--control-height); }
    .unmarked { padding-left: 36px; }
    .limit, .summary { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .summary { align-items: center; display: flex; gap: 6px; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 760px) { .search { flex-basis: 100%; } }
    @media (max-width: 760px), (pointer: coarse) { .pinned { height: 44px; } }
  `],
})
export class MemorySavedToolbarComponent {
  @ViewChild('moreToggle', { read: ElementRef }) private readonly moreToggle?: ElementRef<HTMLButtonElement>;
  @Input({ required: true }) set filters(value: MemoryFilters) {
    this.current = value;
    // Keep what the user is typing (spaces included) unless the search changed elsewhere.
    if ((value.q ?? '') !== this.text().trim().slice(0, SEARCH_MAX)) this.text.set(value.q ?? '');
  }
  get filters(): MemoryFilters { return this.current; }
  @Input() assistants: ReadonlyArray<MemoryAssistantOption> = [];
  @Input() panelOpen = false;
  @Input() agentName: (id: string) => string | null = () => null;
  @Output() readonly searchChange = new EventEmitter<string>();
  @Output() readonly statusChange = new EventEmitter<MemoryStatusChoice>();
  @Output() readonly filtersChange = new EventEmitter<MemoryFilters>();
  @Output() readonly panelToggle = new EventEmitter<void>();
  @Output() readonly clear = new EventEmitter<void>();

  readonly statusChoices = MEMORY_STATUS_CHOICES;
  readonly searchMax = SEARCH_MAX;
  readonly text = signal('');
  readonly atLimit = signal(false);
  private current: MemoryFilters = {};

  get status(): MemoryStatusChoice | null { const status = this.current.status; return status === 'disputed' || status === 'superseded' ? null : memoryStatusChoice(this.current); }
  get statusLabel(): string { return memoryStatusLabel(this.current); }
  get moreCount(): number { return moreFiltersCount(this.current); }
  get filtered(): boolean { return hasSavedFilters(this.current); }
  get pinnedOnly(): boolean { return this.current.pinned === true; }
  get summary(): string { return moreFiltersSummary(this.current, this.agentName); }

  onInput(event: Event): void {
    const value = (event.target as HTMLInputElement | null)?.value ?? '';
    this.text.set(value);
    this.atLimit.set(value.length >= SEARCH_MAX);
    this.searchChange.emit(value);
  }

  togglePinned(): void { this.filtersChange.emit({ ...this.current, pinned: this.current.pinned ? undefined : true }); }

  closePanel(): void {
    this.panelToggle.emit();
    queueMicrotask(() => this.moreToggle?.nativeElement.focus());
  }
}
