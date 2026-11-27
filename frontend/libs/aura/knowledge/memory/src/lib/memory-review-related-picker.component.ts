import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, ViewChild, inject, signal } from '@angular/core';
import type { MemorySummary } from '@aura/aura-api-client';
import { AuraInputDirective, ButtonComponent, FieldComponent, IconButtonComponent } from '@aura/shared/ui';
import { MemoryReviewService } from './memory-review-service';

export interface RelatedMemoryChoice { readonly id: string; readonly text: string | null }

let nextPickerId = 0;

/** Related memory chip with Remove and a "Change…" text search over saved memories (MEM-20 Advanced). */
@Component({
  selector: 'aura-memory-review-related-picker',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, FieldComponent, IconButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="picker" role="group" [attr.aria-labelledby]="labelId" [attr.aria-describedby]="error ? labelId + '-error' : null">
      <p class="label" [id]="labelId">Related memory @if (!required) { <span class="muted">(optional)</span> }</p>
      <div class="current">
        @if (value; as chosen) {
          <span class="chosen"><span class="chosen-text">{{ chosen.text || 'An existing memory' }}</span>
            <button auraIconButton type="button" size="sm" icon="x" aria-label="Remove related memory" (click)="remove()"></button></span>
        } @else { <span class="muted">None</span> }
        <button auraButton type="button" variant="ghost" size="sm" #changeButton [attr.aria-expanded]="searching()" [attr.aria-controls]="searchId" (click)="toggleSearch()">Change…</button>
      </div>
      @if (error) { <p class="error" [id]="labelId + '-error'">{{ error }}</p> }
      <p class="sr-only" aria-live="polite">{{ searching() ? status() : '' }}</p>
      @if (searching()) {
        <div class="search" [id]="searchId">
          <aura-field label="Find a memory" [for]="searchId + '-q'" help="Type a few words from it.">
            <input auraInput type="search" [id]="searchId + '-q'" #q autocomplete="off" (input)="search(q.value)" />
          </aura-field>
          @if (results().length) {
            <ul class="results">
              @for (memory of results(); track memory.id) {
                <li><button type="button" class="result" (click)="choose(memory)">{{ memory.currentRevision.content }}</button></li>
              }
            </ul>
          } @else if (status()) { <p class="muted small" aria-hidden="true">{{ status() }}</p> }
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .picker { display: flex; flex-direction: column; gap: var(--space-2); }
    .label { font: var(--text-label); margin: 0; }
    .muted { color: var(--text-muted); font-weight: 400; }
    .small { font: var(--text-meta); margin: 0; }
    .current { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); min-width: 0; }
    .chosen { align-items: center; background: var(--surface-sunken); border-radius: 999px; display: inline-flex; font: var(--text-meta); font-weight: 600; gap: var(--space-1); max-width: 100%; min-height: 32px; min-width: 0; padding: 0 var(--space-1) 0 var(--space-3); }
    .chosen-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .error { color: var(--danger-text); font: var(--text-meta); margin: 0; }
    .search { display: flex; flex-direction: column; gap: var(--space-2); }
    .results { border: 1px solid var(--border); border-radius: var(--r-sm); list-style: none; margin: 0; max-height: 240px; overflow: auto; padding: var(--space-1); }
    .result { background: none; border: 0; border-radius: var(--r-sm); color: var(--text); cursor: pointer; display: block; font: var(--text-body); min-height: 36px; padding: var(--space-2); text-align: left; width: 100%; }
    .result:hover { background: var(--surface-subtle); }
    .result:focus-visible { outline: 2px solid var(--focus); outline-offset: 0; }
  `],
})
export class MemoryReviewRelatedPickerComponent {
  private readonly service = inject(MemoryReviewService);
  @Input() value: RelatedMemoryChoice | null = null;
  @Input() required = false;
  @Input() error: string | null = null;
  @Output() readonly changed = new EventEmitter<RelatedMemoryChoice | null>();

  readonly labelId = `memory-related-${nextPickerId++}`;
  readonly searchId = `${this.labelId}-search`;
  readonly searching = signal(false);
  readonly results = signal<ReadonlyArray<MemorySummary>>([]);
  readonly status = signal('');
  @ViewChild('changeButton', { read: ElementRef }) private changeButton?: ElementRef<HTMLButtonElement>;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;

  constructor() { inject(DestroyRef).onDestroy(() => { if (this.timer) clearTimeout(this.timer); }); }

  toggleSearch(): void {
    const open = !this.searching();
    this.searching.set(open);
    if (open) this.search('');
  }

  search(query: string): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.runSearch(query), 250);
  }

  choose(memory: MemorySummary): void {
    this.changed.emit({ id: memory.id, text: memory.currentRevision.content });
    this.searching.set(false);
    this.results.set([]);
    this.focusChange();
  }

  remove(): void { this.changed.emit(null); this.focusChange(); }

  /** The pressed control disappears, so focus goes back to "Change…". */
  private focusChange(): void { setTimeout(() => this.changeButton?.nativeElement.focus(), 0); }

  private async runSearch(query: string): Promise<void> {
    const generation = ++this.generation;
    this.status.set('Searching…');
    try {
      const items = await this.service.searchMemories(query);
      if (generation !== this.generation) return;
      this.results.set(items);
      this.status.set(items.length ? `${items.length} ${items.length === 1 ? 'memory' : 'memories'} found` : 'No saved memory matches.');
    } catch {
      if (generation !== this.generation) return;
      this.results.set([]);
      this.status.set("Couldn't search your memories. Try again.");
    }
  }
}
