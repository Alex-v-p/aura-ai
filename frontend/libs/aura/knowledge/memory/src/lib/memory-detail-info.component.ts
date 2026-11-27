import { ChangeDetectionStrategy, Component, computed, Input, signal } from '@angular/core';
import type { MemoryDetail } from '@aura/aura-api-client';
import { IconComponent } from '@aura/shared/ui';
import { longDate, provenanceIcon, provenanceNote, provenanceTitle, shortDate } from './memory-detail-words';

const FOLD_AFTER = 2;

/** Required decorator inputs are set before the first render. */
function unset<T>(): T { return undefined as unknown as T; }

/** MEM-05 body: who can use it, why Aura knows this, and the content history. */
@Component({
  selector: 'aura-memory-detail-info',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl class="kv">
      <dt>Who can use it</dt><dd>{{ scopeLabelValue() }}</dd>
      <dt>Saved</dt><dd>{{ saved() }}</dd>
      @if (detailValue().pinned) { <dt>Pinned</dt><dd>Kept until you unpin it</dd> }
    </dl>

    <section class="sec" aria-labelledby="memory-why-heading">
      <h4 id="memory-why-heading">Why Aura knows this</h4>
      @for (source of shownSources(); track source.id) {
        <div class="src">
          <p class="hd"><aura-icon [name]="icon(source.type)" [size]="16" />{{ title(source.type) }}</p>
          @if (source.evidence) { <p class="q">"{{ source.evidence }}"</p> }
          @else { <p class="muted">The exact words weren't kept.</p> }
          <p class="muted">{{ date(source.observedAt ?? source.createdAt) }}@if (note(source.type); as text) { · {{ text }} }</p>
        </div>
      } @empty {
        <p class="muted">Aura has no record of where this came from.</p>
      }
      @if (hiddenSources() > 0) {
        <button class="more" type="button" (click)="allSources.set(true)">Show {{ hiddenSources() }} more {{ hiddenSources() === 1 ? 'source' : 'sources' }}</button>
      }
    </section>

    <section class="sec" aria-labelledby="memory-history-heading">
      <h4 id="memory-history-heading">History</h4>
      <ol class="hist">
        @for (revision of shownRevisions(); track revision.id; let first = $first) {
          <li [class.now]="first">
            <div>
              <b>{{ revision.revision === 1 ? 'Saved' : 'Corrected by you' }} · {{ date(revision.createdAt) }}</b>
              @if (revision.correctionReason) { <p class="muted">Why: "{{ revision.correctionReason }}"</p> }
              @if (!first) { <p class="muted old">"{{ revision.content }}"</p> }
            </div>
          </li>
        }
      </ol>
      @if (hiddenRevisions() > 0) {
        <button class="more" type="button" (click)="allRevisions.set(true)">Show {{ hiddenRevisions() }} earlier {{ hiddenRevisions() === 1 ? 'change' : 'changes' }}</button>
      }
    </section>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-6); min-width: 0; }
    .kv { display: grid; gap: var(--space-2) var(--space-4); grid-template-columns: minmax(110px, auto) 1fr; margin: 0; }
    .kv dt { color: var(--text-muted); font: var(--text-meta); }
    .kv dd { font: var(--text-body); font-size: .875rem; margin: 0; overflow-wrap: anywhere; }
    .sec { display: flex; flex-direction: column; gap: var(--space-2); }
    h4 { font: var(--text-label); margin: 0; }
    .src { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-sm); display: flex; flex-direction: column; gap: 6px; padding: var(--space-3); }
    .src p { margin: 0; overflow-wrap: anywhere; }
    .hd { align-items: center; display: flex; font: var(--text-label); gap: var(--space-2); }
    .hd aura-icon { color: var(--text-muted); }
    .q { font: var(--text-body); font-size: .875rem; white-space: pre-line; }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .old { white-space: pre-line; }
    .hist { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .hist li { display: grid; font: var(--text-meta); gap: 10px; grid-template-columns: 12px 1fr; overflow-wrap: anywhere; padding: 6px 0; }
    .hist li::before { background: var(--control-border); border-radius: 999px; content: ''; height: 8px; margin-top: 6px; width: 8px; }
    .hist li.now::before { background: var(--accent); }
    .hist b { color: var(--text); font-weight: 600; }
    .hist p { margin: 2px 0 0; }
    .more { align-self: flex-start; background: none; border: 0; border-radius: var(--r-sm); color: var(--accent-text); cursor: pointer; font: var(--text-label); min-height: 32px; padding: 0 4px; text-decoration: underline; text-underline-offset: 3px; }
    .more:hover { color: var(--accent-hover); }
  `],
})
export class MemoryDetailInfoComponent {
  readonly detailValue = signal<MemoryDetail>(unset<MemoryDetail>());
  @Input({ required: true }) set detail(value: MemoryDetail) { this.detailValue.set(value); }
  readonly scopeLabelValue = signal<string>(unset<string>());
  @Input({ required: true }) set scopeLabel(value: string) { this.scopeLabelValue.set(value); }
  readonly allSources = signal(false);
  readonly allRevisions = signal(false);

  readonly saved = computed(() => longDate(this.detailValue().createdAt));
  readonly revisions = computed(() => [...this.detailValue().revisions].sort((a, b) => b.revision - a.revision));
  readonly shownSources = computed(() => this.allSources() ? this.detailValue().provenance : this.detailValue().provenance.slice(0, FOLD_AFTER));
  readonly hiddenSources = computed(() => this.detailValue().provenance.length - this.shownSources().length);
  readonly shownRevisions = computed(() => this.allRevisions() ? this.revisions() : this.revisions().slice(0, FOLD_AFTER));
  readonly hiddenRevisions = computed(() => this.revisions().length - this.shownRevisions().length);

  readonly title = provenanceTitle;
  readonly icon = provenanceIcon;
  readonly note = provenanceNote;
  date(value: string | null): string { return shortDate(value); }
}
