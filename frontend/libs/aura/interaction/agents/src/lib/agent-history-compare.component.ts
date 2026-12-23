import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, afterNextRender, computed, signal,
} from '@angular/core';
import { ButtonComponent, AuraInputDirective, FieldComponent, PillComponent } from '@aura/shared/ui';
import type { AgentRevision } from './agent-models';
import { diffSides } from '@aura/aura/interaction/personas';
import { compareNote, formatVersionDay } from './agent-history-summary';

/**
 * Compare two versions (ASST-21): two pickers, the instructions side by side with the changes
 * marked (`<del>`/`<ins>`, colour plus strike-through/underline and a legend in words), and a note
 * about the other fields. Purely client-side. Close (or Escape) hands control back to the list.
 */
@Component({
  selector: 'aura-agent-history-compare',
  standalone: true,
  imports: [ButtonComponent, AuraInputDirective, FieldComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.escape)': 'closed.emit()' },
  template: `
    <section class="compare" aria-labelledby="history-compare-heading">
      <div class="head">
        <h2 id="history-compare-heading" tabindex="-1" #heading>Compare versions</h2>
        <button auraButton type="button" variant="ghost" size="sm" icon="x" (click)="closed.emit()">Close</button>
      </div>

      <div class="pickers">
        <aura-field label="Compare" for="history-compare-from">
          <select auraInput id="history-compare-from" [value]="fromValue()" (change)="pickFrom(selectValue($event))">
            <option value="">Pick a version</option>
            @for (revision of revisionList(); track revision.revisionId) {
              <option [value]="revision.revisionId" [selected]="revision.revisionId === fromValue()">{{ optionLabel(revision) }}</option>
            }
          </select>
        </aura-field>
        <aura-field label="with" for="history-compare-to" [error]="sameVersion() ? sameVersionMessage : null">
          <select auraInput id="history-compare-to" [value]="toValue()" (change)="pickTo(selectValue($event))">
            <option value="">Pick a version</option>
            @for (revision of revisionList(); track revision.revisionId) {
              <option [value]="revision.revisionId" [selected]="revision.revisionId === toValue()">{{ optionLabel(revision) }}</option>
            }
          </select>
        </aura-field>
      </div>

      <p class="sr-only" aria-live="polite" aria-atomic="true">{{ liveSummary() }}</p>

      <div class="result">
        @if (pair(); as p) {
          <div class="diff">
            @for (column of columns(); track column.key) {
              <section class="col" tabindex="0" [attr.aria-labelledby]="'history-compare-col-' + column.key">
                <h3 class="col-title" [id]="'history-compare-col-' + column.key">
                  Version {{ column.revision.revision }} · Instructions
                  @if (column.revision.revisionId === currentId()) { <aura-pill tone="accent" [dot]="false">Current</aura-pill> }
                </h3>
                <p class="text">@for (segment of column.segments; track $index) {@switch (segment.kind) {@case ('removed') {<del><span class="sr-only">[removed: </span>{{ segment.text }}<span class="sr-only">]</span></del>}@case ('added') {<ins><span class="sr-only">[added: </span>{{ segment.text }}<span class="sr-only">]</span></ins>}@default {{{ segment.text }}}}}</p>
                @if (!column.revision.behavioralInstructions.trim()) { <p class="meta">No instructions in this version.</p> }
              </section>
            }
          </div>
          <p class="legend">
            @if (p.changed) {
              <span class="mark-added">Underlined green</span> was added, <span class="mark-removed">struck-through red</span> was removed.
            } @else {
              The instructions are the same in both versions.
            }
            {{ p.note }}
          </p>
        } @else if (!sameVersion()) {
          <p class="meta">Pick two versions to compare.</p>
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .compare { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-4); padding: var(--space-6); }
    .head { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    h2 { font: var(--text-section); margin: 0; }
    h2:focus { outline: none; }
    h2:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .pickers { display: grid; gap: var(--space-3) var(--space-4); grid-template-columns: repeat(2, minmax(0, 18rem)); }
    .result { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .diff { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .col { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); max-height: 20rem; min-width: 0; overflow: auto; overscroll-behavior: contain; padding: var(--space-3) var(--space-4); }
    .col:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .col-title { align-items: center; display: flex; flex-wrap: wrap; font: var(--text-label); gap: var(--space-2); margin: 0 0 var(--space-2); }
    .text { font: var(--text-body); line-height: 1.6; margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    del, .mark-removed { background: var(--danger-surface); border-radius: 3px; color: var(--danger-text); padding: 0 2px; text-decoration: line-through; }
    ins, .mark-added { background: var(--success-surface); border-radius: 3px; color: var(--success-text); padding: 0 2px; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; }
    .legend, .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (max-width: 760px) {
      .compare { padding: var(--space-4); }
      .pickers, .diff { grid-template-columns: minmax(0, 1fr); }
    }
    @media (forced-colors: active) { del, ins, .mark-added, .mark-removed { border: 1px solid CanvasText; } }
  `],
})
export class AgentHistoryCompareComponent {
  readonly revisionList = signal<ReadonlyArray<AgentRevision>>([]);
  readonly currentId = signal('');
  readonly fromValue = signal('');
  readonly toValue = signal('');
  readonly sameVersionMessage = 'Pick two different versions.';

  /** Newest first. */
  @Input({ required: true }) set revisions(value: ReadonlyArray<AgentRevision>) { this.revisionList.set(value ?? []); }
  get revisions(): ReadonlyArray<AgentRevision> { return this.revisionList(); }
  @Input() set currentRevisionId(value: string) { this.currentId.set(value ?? ''); }
  get currentRevisionId(): string { return this.currentId(); }
  @Input() set fromId(value: string) { this.fromValue.set(value ?? ''); }
  get fromId(): string { return this.fromValue(); }
  @Input() set toId(value: string) { this.toValue.set(value ?? ''); }
  get toId(): string { return this.toValue(); }
  @Output() readonly fromIdChange = new EventEmitter<string>();
  @Output() readonly toIdChange = new EventEmitter<string>();
  @Output() readonly closed = new EventEmitter<void>();

  @ViewChild('heading') private heading?: ElementRef<HTMLElement>;

  readonly from = computed(() => this.revisionList().find((revision) => revision.revisionId === this.fromValue()));
  readonly to = computed(() => this.revisionList().find((revision) => revision.revisionId === this.toValue()));
  readonly sameVersion = computed(() => !!this.from() && this.from() === this.to());

  readonly pair = computed(() => {
    const from = this.from();
    const to = this.to();
    if (!from || !to || from === to) return null;
    const sides = diffSides(from.behavioralInstructions, to.behavioralInstructions);
    return { from, to, sides, changed: sides.changed, note: compareNote(from, to) };
  });

  /** Short announcement for screen readers; the columns themselves are not live. */
  readonly liveSummary = computed(() => {
    if (this.sameVersion()) return this.sameVersionMessage;
    const p = this.pair();
    if (!p) return '';
    const what = p.changed ? 'Instructions changed.' : 'Instructions are the same.';
    return `Comparing version ${p.from.revision} with version ${p.to.revision}. ${what}`;
  });

  readonly columns = computed(() => {
    const p = this.pair();
    if (!p) return [];
    return [
      { key: 'from', revision: p.from, segments: p.sides.before },
      { key: 'to', revision: p.to, segments: p.sides.after },
    ];
  });

  constructor() {
    afterNextRender(() => this.focusHeading());
  }

  focusHeading(): void {
    this.heading?.nativeElement.focus();
  }

  pickFrom(id: string): void { this.fromValue.set(id); this.fromIdChange.emit(id); }
  pickTo(id: string): void { this.toValue.set(id); this.toIdChange.emit(id); }

  optionLabel(revision: AgentRevision): string {
    const current = revision.revisionId === this.currentId() ? ' (current)' : '';
    return `Version ${revision.revision} · ${formatVersionDay(revision.createdAt)}${current}`;
  }

  selectValue(event: Event): string {
    return (event.target as HTMLSelectElement).value;
  }
}
