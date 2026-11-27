import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, EventEmitter, inject, Input, Output, signal, untracked } from '@angular/core';
import type { MemoryDetail, MemorySummary } from '@aura/aura-api-client';
import {
  AuraInputDirective, ButtonComponent, DialogComponent, ErrorStateComponent, FieldComponent, LoadingStateComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { MemoryDetailActions } from './memory-detail-actions.service';
import { scopeWord, shortDate, shortText, type MemoryLinkKind } from './memory-detail-words';

export interface MemoryLinkChoice { readonly kind: MemoryLinkKind; readonly target: MemorySummary }

const SEARCH_DELAY_MS = 250;

/** Required decorator inputs are set before the first render. */
function unset<T>(): T { return undefined as unknown as T; }

/** MEM-14: search picker that replaces typing a memory ID. Replaces = supersede, Contradicts = dispute. */
@Component({
  selector: 'aura-memory-detail-link-dialog',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, ErrorStateComponent, FieldComponent, LoadingStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="openValue()" title="Link to another memory" [dismissible]="!savingValue()" (closed)="cancelled.emit()">
      <p class="lead">"{{ short() }}"…</p>
      <fieldset class="kinds">
        <legend class="sr-only">How are they linked?</legend>
        <label class="kind" [class.on]="kind() === 'superseded'">
          <input type="radio" name="memory-link-kind" value="superseded" [checked]="kind() === 'superseded'" (change)="kind.set('superseded')" />
          <span><b>Replaces</b><small>The other one is out of date</small></span>
        </label>
        <label class="kind" [class.on]="kind() === 'disputed'">
          <input type="radio" name="memory-link-kind" value="disputed" [checked]="kind() === 'disputed'" (change)="kind.set('disputed')" />
          <span><b>Contradicts</b><small>They can't both be true</small></span>
        </label>
      </fieldset>
      <aura-field label="Which memory?" for="memory-link-search">
        <input auraInput id="memory-link-search" type="search" maxlength="200" placeholder="Search your memories" autocomplete="off" [value]="query()" (input)="onQuery($event)" />
      </aura-field>
      <p class="sr-only" role="status">{{ resultsAnnouncement() }}</p>
      <div class="results" [attr.aria-busy]="searching()">
        @if (searching()) {
          <aura-loading-state label="Searching" skeleton="row" [count]="3" />
        } @else if (searchFailed()) {
          <aura-error-state compact [headingLevel]="3" title="Couldn't search your memories" message="Nothing was changed." (retry)="runSearch()" />
        } @else {
          <fieldset class="list">
            <legend class="sr-only">Results</legend>
            @for (item of results(); track item.id) {
              <label class="item" [class.on]="target()?.id === item.id">
                <input type="radio" name="memory-link-target" [value]="item.id" [checked]="target()?.id === item.id" (change)="target.set(item)" />
                <span class="text"><span class="aura-clamp-2">{{ item.currentRevision.content }}</span><small>{{ meta(item) }}</small></span>
              </label>
            } @empty {
              <p class="empty">{{ query().trim() ? 'No memories match "' + query().trim() + '". Try another word.' : 'There are no other memories to link yet.' }}</p>
            }
          </fieldset>
        }
      </div>
      @if (errorValue()) {
        <aura-status-message tone="danger" title="Couldn't link these memories" live="assertive">Your choice is kept. Try again.</aura-status-message>
      }
      <div dialogActions>
        <button auraButton type="button" [disabled]="savingValue()" (click)="cancelled.emit()">Cancel</button>
        <button auraButton variant="primary" type="button" [busy]="savingValue()" [disabled]="savingValue() || !target()" (click)="submit()">{{ savingValue() ? 'Linking…' : errorValue() ? 'Try again' : 'Link' }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .lead { color: var(--text-muted); font: var(--text-meta); margin: 0 0 var(--space-3); overflow-wrap: anywhere; }
    fieldset { border: 0; margin: 0; min-width: 0; padding: 0; }
    .kinds { display: grid; gap: var(--space-2); grid-template-columns: 1fr 1fr; margin-bottom: var(--space-4); }
    .kind, .item { align-items: flex-start; border: 1px solid var(--border); border-radius: var(--r-sm); cursor: pointer; display: flex; gap: var(--space-2); padding: var(--space-3); }
    .kind.on, .item.on { background: var(--accent-subtle); border-color: var(--accent); }
    .kind input, .item input { accent-color: var(--accent); margin: 3px 0 0; min-height: 16px; min-width: 16px; }
    .kind span, .text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .kind b { font: var(--text-label); }
    small { color: var(--text-muted); font: var(--text-meta); }
    .results { margin-top: var(--space-3); }
    .list { display: flex; flex-direction: column; gap: var(--space-2); max-height: 360px; overflow: auto; padding: 2px; }
    .text { font: var(--text-body); font-size: .875rem; overflow-wrap: anywhere; }
    .empty { color: var(--text-muted); font: var(--text-meta); margin: 0; padding: var(--space-3) 0; }
    aura-status-message { display: block; margin-top: var(--space-3); }
    @media (max-width: 480px) { .kinds { grid-template-columns: 1fr; } }
  `],
})
export class MemoryDetailLinkDialogComponent {
  private readonly actions = inject(MemoryDetailActions);
  readonly openValue = signal<boolean>(false);
  @Input() set open(value: boolean) { this.openValue.set(value); }
  readonly detailValue = signal<MemoryDetail>(unset<MemoryDetail>());
  @Input({ required: true }) set detail(value: MemoryDetail) { this.detailValue.set(value); }
  readonly agentNameValue = signal<string | null>(null);
  @Input() set agentName(value: string | null) { this.agentNameValue.set(value); }
  readonly savingValue = signal<boolean>(false);
  @Input() set saving(value: boolean) { this.savingValue.set(value); }
  readonly errorValue = signal<boolean>(false);
  @Input() set error(value: boolean) { this.errorValue.set(value); }
  @Output() readonly link = new EventEmitter<MemoryLinkChoice>();
  @Output() readonly cancelled = new EventEmitter<void>();

  readonly kind = signal<MemoryLinkKind>('superseded');
  readonly query = signal('');
  readonly results = signal<ReadonlyArray<MemorySummary>>([]);
  readonly target = signal<MemorySummary | null>(null);
  readonly searching = signal(false);
  readonly searchFailed = signal(false);
  readonly resultsAnnouncement = computed(() => {
    if (this.searching()) return 'Searching';
    if (this.searchFailed()) return "Couldn't search your memories";
    const count = this.results().length;
    return count === 0 ? 'No matching memories' : `${count} ${count === 1 ? 'memory' : 'memories'} found`;
  });
  readonly short = computed(() => shortText(this.detailValue().currentRevision.content, 80));
  private generation = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    effect(() => {
      if (!this.openValue()) return;
      untracked(() => { this.kind.set('superseded'); this.query.set(''); this.target.set(null); this.runSearch(); });
    });
    inject(DestroyRef).onDestroy(() => { if (this.timer) clearTimeout(this.timer); ++this.generation; });
  }

  onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.runSearch(), SEARCH_DELAY_MS);
  }

  async runSearch(): Promise<void> {
    const generation = ++this.generation;
    const detail = this.detailValue();
    this.searching.set(true);
    this.searchFailed.set(false);
    try {
      const items = await this.actions.search(this.query(), detail.scope, detail.id);
      if (generation !== this.generation) return;
      this.results.set(items);
      // Keep the choice when it is still in the results; a search must not silently swap it.
      const chosen = this.target();
      if (chosen && !items.some((item) => item.id === chosen.id)) this.results.set([chosen, ...items]);
    } catch {
      if (generation === this.generation) this.searchFailed.set(true);
    } finally {
      if (generation === this.generation) this.searching.set(false);
    }
  }

  submit(): void { const target = this.target(); if (target && !this.savingValue()) this.link.emit({ kind: this.kind(), target }); }

  meta(item: MemorySummary): string { return `${scopeWord(item.scope, this.agentNameValue())} · Updated ${shortDate(item.updatedAt)}`; }

}
