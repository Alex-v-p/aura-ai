import { ChangeDetectionStrategy, Component, computed, EventEmitter, Input, Output, signal } from '@angular/core';
import type { MemoryDetail, MemoryRelation } from '@aura/aura-api-client';
import { IconComponent } from '@aura/shared/ui';
import {
  confidenceWord, fadeWord, importanceWord, kindWord, longDate, percent, relationWord, searchIndexWord, shortDate, shortText, validWord,
} from './memory-detail-words';

const FOLD_AFTER = 2;

/** Required decorator inputs are set before the first render. */
function unset<T>(): T { return undefined as unknown as T; }

/** MEM-06: the folded Advanced section with the technical values in plain labels. */
@Component({
  selector: 'aura-memory-detail-advanced',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="advanced" [open]="openValue()" (toggle)="onToggle($event)">
      <summary><aura-icon name="chevron-right" [size]="16" />Advanced</summary>
      <div class="body">
        <dl class="kv">
          <dt>Type</dt><dd>{{ kind() }}</dd>
          <dt>How sure</dt><dd>{{ confidence() }}</dd>
          <dt>Importance</dt><dd>{{ importance() }}</dd>
          <dt>Fades after</dt><dd>{{ fade() }}</dd>
          @if (relevance(); as value) { <dt>Current relevance</dt><dd>{{ value }}</dd> }
          <dt>Valid</dt><dd>{{ valid() }}</dd>
          @if (detailValue().currentRevision.observedAt; as observed) { <dt>Noticed on</dt><dd>{{ long(observed) }}</dd> }
        </dl>

        <div class="group">
          <p class="label">Linked memories</p>
          @for (relation of detailValue().relations; track relation.type + relation.memoryId) {
            <p>{{ relationLabel(relation) }}
              <button class="link" type="button" (click)="navigate.emit(relation.memoryId)">{{ linkedText(relation) }}</button>
            </p>
          } @empty { <p class="muted">No linked memories.</p> }
        </div>

        <div class="group">
          <p class="label">Versions</p>
          <p>{{ versionsText() }}</p>
          @if (hiddenRevisions() > 0) { <button class="more" type="button" (click)="allRevisions.set(true)">Show all {{ revisions().length }} versions</button> }
        </div>

        <div class="group">
          <p class="label">Search index</p>
          @for (generation of shownGenerations(); track generation.id) {
            <p>Version {{ generation.generation }} · {{ generation.modelId }} · {{ generation.dimension.toLocaleString('en-GB') }} dimensions · {{ indexWord(generation.status) }}</p>
          } @empty { <p class="muted">No search index details yet. They appear once memory search is set up.</p> }
          @if (hiddenGenerations() > 0) { <button class="more" type="button" (click)="allGenerations.set(true)">Show {{ hiddenGenerations() }} older</button> }
        </div>

        <dl class="kv">
          <dt>Memory ID</dt><dd class="mono">{{ detailValue().id }}</dd>
          <dt>Change number</dt><dd class="mono">{{ detailValue().version }}</dd>
          @if (detailValue().scope.type === 'agent') { <dt>Assistant ID</dt><dd class="mono">{{ agentId() }}</dd> }
          @if (sourceIds(); as ids) { <dt>Source IDs</dt><dd class="mono">{{ ids }}</dd> }
        </dl>
      </div>
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: inline-flex; font: var(--text-label); gap: var(--space-1); list-style: none; min-height: 32px; }
    summary::-webkit-details-marker { display: none; }
    details[open] summary aura-icon { transform: rotate(90deg); }
    .body { display: flex; flex-direction: column; gap: var(--space-4); padding-top: var(--space-3); }
    .kv { display: grid; gap: var(--space-2) var(--space-4); grid-template-columns: 130px 1fr; margin: 0; }
    .kv dt, .label { color: var(--text-muted); font: var(--text-meta); }
    .label { color: var(--text); font-weight: 600; margin: 0; }
    .kv dd { font: var(--text-body); font-size: .875rem; margin: 0; overflow-wrap: anywhere; }
    .group { display: flex; flex-direction: column; gap: 6px; }
    .group p { font: var(--text-body); font-size: .875rem; margin: 0; overflow-wrap: anywhere; }
    .muted, .group p.muted { color: var(--text-muted); font: var(--text-meta); }
    .mono { font-family: var(--font-mono); font-size: .8125rem; }
    .link, .more { background: none; border: 0; border-radius: var(--r-sm); color: var(--accent-text); cursor: pointer; font: inherit; min-height: 24px; padding: 0 2px; text-align: left; text-decoration: underline; text-underline-offset: 3px; }
    .more { align-self: flex-start; font: var(--text-label); }
    .link:hover, .more:hover { color: var(--accent-hover); }
    @media (max-width: 480px) { .kv { grid-template-columns: 1fr; } .kv dd { margin-bottom: var(--space-1); } }
  `],
})
export class MemoryDetailAdvancedComponent {
  readonly detailValue = signal<MemoryDetail>(unset<MemoryDetail>());
  @Input({ required: true }) set detail(value: MemoryDetail) { this.detailValue.set(value); }
  /** Texts of memories the page already knows, keyed by id, so links read as words instead of ids. */
  readonly knownTextsValue = signal<ReadonlyMap<string, string>>(new Map());
  @Input() set knownTexts(value: ReadonlyMap<string, string>) { this.knownTextsValue.set(value); }
  /** Follows the user's own toggling, so a re-render never folds it while they read it. */
  readonly openValue = signal<boolean>(false);
  @Input() set open(value: boolean) { if (value) this.openValue.set(true); }
  @Output() readonly navigate = new EventEmitter<string>();
  readonly allRevisions = signal(false);
  readonly allGenerations = signal(false);

  private readonly revision = computed(() => this.detailValue().currentRevision);
  readonly kind = computed(() => kindWord(this.revision().kind));
  readonly confidence = computed(() => `${confidenceWord(this.revision().confidence)} (${percent(this.revision().confidence)})`);
  readonly importance = computed(() => `${importanceWord(this.revision().importance)} (${this.revision().importance.toFixed(2)})`);
  readonly fade = computed(() => {
    const words = fadeWord(this.revision().halfLifeDays);
    return this.detailValue().pinned ? `Never while pinned (otherwise ${words.charAt(0).toLowerCase()}${words.slice(1)})` : words;
  });
  readonly relevance = computed(() => this.detailValue().currentRelevance === undefined ? null : percent(this.detailValue().currentRelevance ?? 0));
  readonly valid = computed(() => validWord(this.revision().validFrom, this.revision().validTo));
  readonly revisions = computed(() => [...this.detailValue().revisions].sort((a, b) => b.revision - a.revision));
  readonly shownRevisions = computed(() => this.allRevisions() ? this.revisions() : this.revisions().slice(0, FOLD_AFTER + 1));
  readonly versionsText = computed(() => this.shownRevisions().map((revision) => revision.revision === this.revision().revision ? `Version ${revision.revision} (current)` : `Version ${revision.revision}, ${shortDate(revision.createdAt)}`).join(' · '));
  readonly hiddenRevisions = computed(() => this.revisions().length - this.shownRevisions().length);
  readonly generations = computed(() => [...this.detailValue().embeddingGenerations].sort((a, b) => b.generation - a.generation));
  readonly shownGenerations = computed(() => this.allGenerations() ? this.generations() : this.generations().slice(0, FOLD_AFTER));
  readonly hiddenGenerations = computed(() => this.generations().length - this.shownGenerations().length);
  readonly agentId = computed(() => { const scope = this.detailValue().scope; return scope.type === 'agent' ? scope.agentProfileId : ''; });
  readonly sourceIds = computed(() => this.detailValue().provenance.map((source) => source.sourceId).filter((id): id is string => !!id).join(' · '));

  relationLabel(relation: MemoryRelation): string { return relationWord(relation, this.detailValue()); }
  linkedText(relation: MemoryRelation): string { const text = this.knownTextsValue().get(relation.memoryId); return text ? `"${shortText(text, 48)}"` : 'Open the linked memory'; }
  indexWord = searchIndexWord;
  onToggle(event: Event): void { this.openValue.set((event.target as HTMLDetailsElement).open); }
  long(value: string): string { return longDate(value); }
}
