import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MemoryCandidateSummary } from '@aura/aura-api-client';
import { ButtonComponent, PillComponent } from '@aura/shared/ui';
import { sourceLine, suggestionPills, suggestionText, type ReviewPill } from './memory-review-labels';

interface ReviewRow { readonly id: string; readonly text: string; readonly source: string; readonly pills: ReadonlyArray<ReviewPill> }

/** Suggestion rows with a checkbox each (MEM-18, MEM-22). Opening a row sets `?selected=:id`. */
@Component({
  selector: 'aura-memory-review-list',
  standalone: true,
  imports: [ButtonComponent, PillComponent, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="intro">
      <p class="lede">{{ introText() }}</p>
      @if (rows().length > 1) {
        <button auraButton type="button" variant="ghost" size="sm" [disabled]="disabled" (click)="allSelected() ? clearAll.emit() : selectAll.emit()">
          {{ allSelected() ? 'Clear selection' : 'Select all shown' }}
        </button>
      }
    </div>
    @if (allSelected() && hasMoreSig()) {
      <p class="lede">Only the suggestions shown are selected. Load more to add the rest.</p>
    }
    <ul class="list" aria-label="Suggestions">
      @for (row of rows(); track row.id) {
        <li class="row" [class.sel]="row.id === selectedId" [class.checked]="selectionSig().has(row.id)">
          <label class="hit">
            <input type="checkbox" class="cb" [id]="'review-cb-' + row.id" [checked]="selectionSig().has(row.id)" [disabled]="disabled"
              [attr.aria-label]="'Select: ' + row.text" #cb (change)="toggled.emit({ id: row.id, on: cb.checked })" />
          </label>
          <div class="body">
            <a class="title" [routerLink]="[]" [queryParams]="{ selected: row.id, candidateId: null }" queryParamsHandling="merge"
              [attr.aria-current]="row.id === selectedId ? 'true' : null">{{ row.text }}</a>
            <p class="source">{{ row.source }}</p>
          </div>
          @if (row.pills.length) {
            <span class="pills">@for (pill of row.pills; track pill.label) { <aura-pill [tone]="pill.tone">{{ pill.label }}</aura-pill> }</span>
          }
        </li>
      }
    </ul>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .intro { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .lede { color: var(--text-muted); font: var(--text-meta); font-size: .875rem; margin: 0; }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); list-style: none; margin: 0; overflow: hidden; padding: 0; }
    .row { align-items: flex-start; border-top: 1px solid var(--border); display: flex; gap: var(--space-3); padding: var(--space-3) var(--space-4); position: relative; transition: background-color .15s; }
    .row:first-child { border-top: 0; }
    .row:hover { background: var(--surface-subtle); }
    .row.sel { background: var(--accent-subtle); box-shadow: inset 3px 0 0 var(--accent); }
    /* 32px hit area around the 20px box, above the row link's click overlay. */
    .hit { align-items: center; cursor: pointer; display: inline-flex; flex: 0 0 32px; height: 32px; justify-content: center; margin: -4px -6px 0; position: relative; width: 32px; z-index: 1; }
    .cb { accent-color: var(--accent); cursor: pointer; height: 20px; margin: 0; width: 20px; }
    .body { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .title { -webkit-box-orient: vertical; -webkit-line-clamp: 2; color: var(--text); display: -webkit-box; font: var(--text-label); font-size: .9375rem; line-height: 1.4; overflow: hidden; overflow-wrap: anywhere; text-decoration: none; }
    .title::after { content: ''; inset: 0; position: absolute; }
    .title:hover { text-decoration: underline; }
    .title:focus-visible { outline: none; }
    .row:has(.title:focus-visible) { outline: 2px solid var(--focus); outline-offset: -2px; }
    .source { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .pills { display: flex; flex: 0 0 auto; flex-wrap: wrap; gap: var(--space-1); justify-content: flex-end; max-width: 45%; }
    @media (max-width: 480px) { .row { flex-wrap: wrap; } .pills { justify-content: flex-start; margin-left: calc(20px + var(--space-3)); max-width: none; } }
    @media (prefers-reduced-motion: reduce) { .row { transition: none; } }
  `],
})
export class MemoryReviewListComponent {
  readonly itemsSig = signal<ReadonlyArray<MemoryCandidateSummary>>([]);
  readonly selectionSig = signal<ReadonlySet<string>>(new Set());
  readonly hasMoreSig = signal(false);
  @Input() set items(value: ReadonlyArray<MemoryCandidateSummary>) { this.itemsSig.set(value); }
  @Input() set selection(value: ReadonlySet<string>) { this.selectionSig.set(value); }
  @Input() set hasMore(value: boolean) { this.hasMoreSig.set(value); }
  @Input() selectedId: string | null = null;
  @Input() disabled = false;
  @Output() readonly toggled = new EventEmitter<{ readonly id: string; readonly on: boolean }>();
  @Output() readonly selectAll = new EventEmitter<void>();
  @Output() readonly clearAll = new EventEmitter<void>();

  readonly rows = computed<ReadonlyArray<ReviewRow>>(() => {
    const now = new Date();
    return this.itemsSig().map((item) => ({ id: item.id, text: suggestionText(item), source: sourceLine(item, now), pills: suggestionPills(item) }));
  });
  readonly allSelected = computed(() => this.rows().length > 0 && this.rows().every((row) => this.selectionSig().has(row.id)));
  readonly introText = computed(() => {
    const n = this.rows().length;
    const count = this.hasMoreSig() ? `${n}+` : String(n);
    return `${count} ${n === 1 ? 'suggestion' : 'suggestions'} from your chats. Keep the ones that are right, or tick several to decide at once.`;
  });
}
