import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import type { MemoryCandidateDetail, MemoryCandidateEdit } from '@aura/aura-api-client';
import { ButtonComponent, IconButtonComponent, IconComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import { MemoryReviewEditFormComponent, type ReviewAgentOption } from './memory-review-edit-form.component';
import { actionLabel, confidenceLabel, isIncompleteSuggestion, keepEffect, kindLabel, memoryScopeQuery, relativeTime, sensitivityLabel, suggestionPills, suggestionText } from './memory-review-labels';
import { MemoryReviewRejectFormComponent } from './memory-review-reject-form.component';
import type { RelatedMemoryView } from './memory-review-service';

const EMPTY_CANDIDATE: MemoryCandidateDetail = {
  id: '', jobId: '', runId: '', version: 0, action: 'create', state: 'review', content: null, kind: null, scope: null, confidence: 0, importance: null,
  halfLifeDays: null, validTo: null, sensitivity: 'ordinary', relatedMemoryId: null, memoryId: null, decisionReason: null, createdAt: '', decidedAt: null, groundedMessageIds: [],
};

export type ReviewMode = 'view' | 'edit' | 'reject';
export interface ReviewActionError { readonly kind: 'keep' | 'edit' | 'reject'; readonly message: string }

/** Plain reason for an incomplete suggestion (MEM-23), shown under Advanced. */
export function incompleteReason(decisionReason: string | null): string {
  const reason = decisionReason?.toLowerCase() ?? '';
  if (reason.includes('missing_content') || reason.includes('empty_content')) return "Aura's answer had no text.";
  if (reason.includes('invalid_provider_output') || reason.includes('malformed') || reason.includes('incomplete')) return "Aura's answer was cut off or unreadable.";
  return 'Some details are missing: the text, its type or who can use it.';
}

/** Suggestion details beside the list (MEM-19) with Edit and keep (MEM-20), Don't keep (MEM-21) and the incomplete state (MEM-23). */
@Component({
  selector: 'aura-memory-review-detail',
  standalone: true,
  imports: [ButtonComponent, DatePipe, IconButtonComponent, IconComponent, MemoryReviewEditFormComponent, MemoryReviewRejectFormComponent, PillComponent, RouterLink, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cand(); as c) {
    <div class="detail">
      <div class="top">
        <button auraButton type="button" variant="ghost" size="sm" icon="arrow-left" class="back" (click)="closed.emit()">Back to To review</button>
        <p class="panel-label">Suggestion</p>
        <button auraIconButton type="button" class="close" icon="x" size="sm" aria-label="Close details" (click)="closed.emit()"></button>
      </div>
      <div class="head">
        @if (position) { <p class="meta">{{ position }}</p> }
        <h2 class="text" tabindex="-1">{{ text() }}</h2>
        <div class="tags">
          @for (pill of pills(); track pill.label) { <aura-pill [tone]="pill.tone">{{ pill.label }}</aura-pill> }
          <span class="meta">Noticed {{ noticed() }}</span>
        </div>
      </div>

      @if (incomplete()) {
        <aura-status-message tone="warning" title="This suggestion is incomplete">
          <p class="banner-text">Aura couldn't finish reading it, so it can't be kept or edited. You can let it go or skip it for now.</p>
        </aura-status-message>
        @if (error?.kind === 'reject') {
          <aura-status-message tone="danger" live="assertive" title="Couldn't remove this suggestion"><p class="banner-text">{{ error.message }} It's still in To review.</p></aura-status-message>
        }
        <div class="actions">
          <button auraButton type="button" variant="secondary" [busy]="saving" [disabled]="saving" (click)="rejected.emit('Incomplete suggestion')">{{ saving ? 'Removing…' : "Don't keep" }}</button>
          <button auraButton type="button" variant="ghost" icon="chevron-right" [disabled]="saving" (click)="skipped.emit()">Skip</button>
        </div>
      } @else {
        @switch (mode()) {
          @case ('edit') {
            <aura-memory-review-edit-form [candidate]="c" [agentOptions]="agentOptions" [relatedText]="related?.text ?? null" [saving]="saving"
              [error]="error?.kind === 'edit' ? error.message : null" (kept)="kept.emit($event)" (cancelled)="mode.set('view')" />
          }
          @case ('reject') {
            <aura-memory-review-reject-form [saving]="saving" [error]="error?.kind === 'reject' ? error.message : null"
              (confirmed)="rejected.emit($event)" (cancelled)="mode.set('view')" />
          }
          @default {
            @if (error?.kind === 'keep') {
              <aura-status-message tone="danger" live="assertive" title="Couldn't keep this"><p class="banner-text">{{ error.message }} Nothing was saved. Try again.</p></aura-status-message>
            }
            <div class="actions">
              <button auraButton type="button" variant="primary" icon="check" [busy]="saving" [disabled]="saving" (click)="kept.emit(undefined)">{{ saving ? 'Keeping…' : 'Keep' }}</button>
              <button auraButton type="button" variant="secondary" icon="pencil" [disabled]="saving" (click)="mode.set('edit')">Edit and keep</button>
              <button auraButton type="button" variant="ghost" [disabled]="saving" (click)="mode.set('reject')">Don't keep</button>
            </div>
          }
        }
      }

      <section class="sec" aria-labelledby="review-source-h">
        <h3 id="review-source-h">Aura noticed this in a chat</h3>
        <div class="source">
          <p class="source-line"><aura-icon name="message-circle" [size]="16" /> {{ sourceText() }}</p>
          <p class="meta">{{ c.createdAt | date: 'd MMM y, HH:mm' }}</p>
        </div>
      </section>

      @if (!incomplete()) {
        <section class="sec" aria-labelledby="review-effect-h">
          <h3 id="review-effect-h">If you keep it</h3>
          <p class="small">
            @if (c.relatedMemoryId) {
              {{ effect() }} <a [routerLink]="['/memory', c.relatedMemoryId]" [queryParams]="relatedQuery()">{{ related?.text ? '"' + related.text + '"' : 'an existing memory' }}</a>.
            } @else { {{ effect() }} }
            {{ whoText }} can use it.
          </p>
        </section>
      }

      <details class="advanced">
        <summary><aura-icon name="sliders" [size]="16" /> Advanced</summary>
        <dl class="kv">
          @if (incomplete()) { <dt>Why</dt><dd>{{ whyIncomplete() }}</dd> }
          <dt>How sure</dt><dd>{{ confidence() }}</dd>
          <dt>Sensitivity</dt><dd>{{ sensitivity() }}</dd>
          <dt>Based on</dt><dd>{{ basedOn() }}@for (id of c.groundedMessageIds; track id) { <span class="mono">{{ id }}</span> }</dd>
          <dt>Suggestion type</dt><dd>{{ suggestionType() }}</dd>
          @if (!incomplete()) {
            <dt>Type</dt><dd>{{ kind() }}</dd>
            <dt>Importance</dt><dd>{{ importance() }}</dd>
            <dt>Stays fresh for</dt><dd>{{ c.halfLifeDays ?? 30 }} days</dd>
          }
          <dt>Valid until</dt><dd>{{ c.validTo ? (c.validTo | date: 'd MMM y') : 'No end date' }}</dd>
          <dt>Suggestion ID</dt><dd class="mono">{{ c.id }}</dd>
          @if (c.relatedMemoryId) { <dt>Related memory ID</dt><dd class="mono">{{ c.relatedMemoryId }}</dd> }
        </dl>
      </details>
    </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .detail { display: flex; flex-direction: column; gap: calc(var(--space-4) + var(--space-1)); }
    .top { align-items: center; display: flex; gap: var(--space-2); justify-content: space-between; }
    .panel-label { color: var(--text-muted); font: var(--text-label); margin: 0; }
    .back { display: none; margin-left: calc(-1 * var(--space-2)); }
    @media (max-width: 760px) { .back { display: inline-flex; } .panel-label, .close { display: none; } }
    .head { display: flex; flex-direction: column; gap: var(--space-2); }
    .text { font: var(--text-section); font-size: 1.1875rem; line-height: 1.35; margin: 0; overflow-wrap: anywhere; }
    .text:focus { outline: none; }
    .tags { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .small { font: var(--text-meta); font-size: .875rem; margin: 0; overflow-wrap: anywhere; }
    .banner-text { margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .sec { display: flex; flex-direction: column; gap: var(--space-2); }
    .sec h3 { font: var(--text-label); margin: 0; }
    .source { background: var(--surface-subtle); border-radius: var(--r-sm); display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-3); }
    .source-line { align-items: center; display: flex; font: var(--text-meta); font-size: .875rem; gap: var(--space-2); margin: 0; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: inline-flex; font: var(--text-label); gap: var(--space-2); min-height: 32px; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .kv { display: grid; font: var(--text-meta); gap: var(--space-2) var(--space-4); grid-template-columns: max-content minmax(0, 1fr); margin: var(--space-3) 0 0; }
    .kv dt { color: var(--text-muted); }
    .kv dd { margin: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); font-size: .75rem; margin-left: var(--space-1); }
    dd.mono { margin-left: 0; }
  `],
})
export class MemoryReviewDetailComponent {
  /** Signal copy of the input so the labels below stay computed. */
  readonly cand = signal<MemoryCandidateDetail | null>(null);
  @Input({ required: true }) set candidate(value: MemoryCandidateDetail) {
    // A new suggestion always opens in the plain details view.
    if (value.id !== this.cand()?.id) this.mode.set('view');
    this.cand.set(value);
  }
  @Input() position = '';
  @Input() saving = false;
  @Input() error: ReviewActionError | null = null;
  @Input() related: RelatedMemoryView | null = null;
  @Input() agentOptions: ReadonlyArray<ReviewAgentOption> = [];
  @Input() whoText = 'All my assistants';
  @Output() readonly kept = new EventEmitter<MemoryCandidateEdit | undefined>();
  @Output() readonly rejected = new EventEmitter<string>();
  @Output() readonly skipped = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  readonly mode = signal<ReviewMode>('view');
  private readonly current = computed(() => this.cand() ?? EMPTY_CANDIDATE);
  readonly text = computed(() => suggestionText(this.current()));
  readonly pills = computed(() => suggestionPills(this.current()));
  readonly incomplete = computed(() => isIncompleteSuggestion(this.current()));
  readonly noticed = computed(() => relativeTime(this.current().createdAt).toLowerCase() || 'recently');
  readonly confidence = computed(() => confidenceLabel(this.current().confidence));
  readonly sensitivity = computed(() => sensitivityLabel(this.current().sensitivity));
  readonly suggestionType = computed(() => actionLabel(this.current().action));
  readonly kind = computed(() => kindLabel(this.current().kind));
  readonly importance = computed(() => `${Math.round((this.current().importance ?? 0.5) * 100)}%`);
  readonly effect = computed(() => keepEffect(this.current().action, Boolean(this.current().relatedMemoryId)));
  readonly relatedQuery = computed(() => memoryScopeQuery(this.current().scope));
  readonly whyIncomplete = computed(() => incompleteReason(this.current().decisionReason));
  readonly basedOn = computed(() => { const n = this.current().groundedMessageIds.length; return n === 0 ? 'No message recorded' : `${n} ${n === 1 ? 'message' : 'messages'}`; });
  /** Core doesn't return the chat title or a message link for a suggestion yet. */
  readonly sourceText = computed(() => { const n = this.current().groundedMessageIds.length; return n > 1 ? `Based on ${n} messages in one of your chats.` : 'Based on a message in one of your chats.'; });
}
