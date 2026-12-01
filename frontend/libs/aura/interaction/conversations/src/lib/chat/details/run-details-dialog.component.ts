import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, booleanAttribute, computed, inject, signal,
} from '@angular/core';
import type { Run } from '@aura/aura-api-client';
import {
  AuraPreferencesService, ButtonComponent, CardComponent, DialogComponent, IconComponent, LoadingStateComponent, PillComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';
import {
  RETRYABLE_RUN_STATUSES, isActiveRun, runStatusLabel, runStatusTone, runTimingLine, runWhatHappened, safeErrorCode, safeTrace, sortRunsNewestFirst,
  toolActivityRows, type RunTone, type ToolActivityRow,
} from './run-details-format';

/** Tool lists longer than this collapse behind "Show N more tools". */
export const VISIBLE_TOOL_ROWS = 5;

interface RunCardView {
  readonly run: Run;
  readonly status: string;
  readonly tone: RunTone;
  readonly timing: string;
  readonly assistant: string | null;
  readonly personality: string | null;
  readonly model: string;
  readonly whatHappened: string | null;
  readonly canRetryLabel: string | null;
  readonly tools: ReadonlyArray<ToolActivityRow>;
  readonly canStop: boolean;
  readonly canRetry: boolean;
  readonly errorCode: string | null;
  readonly trace: string | null;
}

/**
 * CHAT-21 "Details (advanced)": how each answer in the current chat was made, newest first.
 * This whole dialog is the advanced view, so the model name shows; ids, revisions, provider and
 * trace sit under "Technical details" and only when Settings > Advanced > "Show technical details" is on.
 *
 * The design's "Open in Observatory" link is deliberately left out: ADR_REQUIRED. ADR-0017 and
 * docs/architecture/module-boundaries.md forbid any Observatory link or label in Aura Web; it
 * needs an ADR amendment or Alex's explicit decision first.
 */
@Component({
  selector: 'aura-run-details-dialog',
  standalone: true,
  imports: [DialogComponent, ButtonComponent, CardComponent, PillComponent, IconComponent, LoadingStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="open" size="lg" title="Details (advanced)" description="How answers in this chat were made" (closed)="close()">
      @if (archived()) {
        <aura-status-message tone="info" live="off">This chat is archived, so answers can't be stopped or retried.</aura-status-message>
      }
      @if (loading()) {
        <aura-loading-state label="Loading answer details" skeleton="card" [count]="2" />
      } @else if (cards().length === 0) {
        <p class="empty">No answers have been recorded for this chat yet.</p>
      } @else {
        <ol class="runs" aria-label="Answers, newest first">
          @for (card of cards(); track card.run.id) {
            <li [attr.data-run-id]="card.run.id" [class.focused]="card.run.id === runId" [attr.aria-current]="card.run.id === runId ? 'true' : null">
              <aura-card variant="flat" padding="md">
                <div class="run-head">
                  <aura-pill [tone]="card.tone">{{ card.status }}</aura-pill>
                  @if (card.timing) { <span class="meta">{{ card.timing }}</span> }
                </div>
                <dl class="facts">
                  @if (card.assistant) { <div><dt>Assistant</dt><dd>{{ card.assistant }}</dd></div> }
                  @if (card.personality) { <div><dt>Personality</dt><dd>{{ card.personality }}</dd></div> }
                  <div><dt>Model</dt><dd class="wrap">{{ card.model }}</dd></div>
                  @if (card.whatHappened) { <div><dt>What happened</dt><dd>{{ card.whatHappened }}</dd></div> }
                  @if (card.canRetryLabel) { <div><dt>Can retry</dt><dd>{{ card.canRetryLabel }}</dd></div> }
                </dl>
                @if (card.tools.length) {
                  <section class="tools" [attr.aria-labelledby]="'tools-' + card.run.id">
                    <h3 class="tools-title" [id]="'tools-' + card.run.id">Tool activity</h3>
                    <ul>
                      @for (tool of visibleTools(card); track tool.callId) {
                        <li>
                          <aura-icon [name]="tool.icon" [size]="16" />
                          <span class="tool-name">{{ tool.name }}</span>
                          <span class="meta">· {{ tool.status }}@if (tool.detail) { · {{ tool.detail }} }</span>
                        </li>
                      }
                    </ul>
                    @if (hiddenToolCount(card) > 0) {
                      <button auraButton type="button" variant="ghost" size="sm" icon="chevron-down" (click)="expandTools(card.run.id)">
                        Show {{ hiddenToolCount(card) }} more {{ hiddenToolCount(card) === 1 ? 'tool' : 'tools' }}
                      </button>
                    }
                  </section>
                }
                @if (card.canStop || card.canRetry) {
                  <div class="run-actions">
                    @if (card.canStop) {
                      <button auraButton type="button" variant="secondary" size="sm" icon="stop" (click)="stop(card.run)">Stop this answer</button>
                    }
                    @if (card.canRetry) {
                      <button auraButton type="button" variant="secondary" size="sm" icon="refresh" (click)="retry(card.run)">Try again</button>
                    }
                  </div>
                }
                @if (showTechnical()) {
                  <details class="technical">
                    <summary>Technical details</summary>
                    <dl class="facts mono">
                      <div><dt>Run</dt><dd>{{ card.run.id }}</dd></div>
                      <div><dt>Provider</dt><dd>{{ card.run.provider }}</dd></div>
                      <div><dt>Agent revision</dt><dd>{{ card.run.agentRevisionId }}</dd></div>
                      @if (card.run.personaRevisionId) { <div><dt>Persona revision</dt><dd>{{ card.run.personaRevisionId }}</dd></div> }
                      @if (card.run.retryOfRunId) { <div><dt>Retry of</dt><dd>{{ card.run.retryOfRunId }}</dd></div> }
                      @if (card.errorCode) { <div><dt>Error code</dt><dd>{{ card.errorCode }}</dd></div> }
                      @if (card.trace) { <div><dt>Trace</dt><dd>{{ card.trace }}</dd></div> }
                    </dl>
                  </details>
                }
              </aura-card>
            </li>
          }
        </ol>
      }
      <!-- "Open in Observatory" from the design is intentionally absent: ADR_REQUIRED (ADR-0017). -->
      <div dialogActions>
        <button auraButton type="button" variant="secondary" (click)="close()">Close</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .empty { color: var(--text-muted); margin: 0; }
    .runs { display: flex; flex-direction: column; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .runs > li { border-radius: var(--r-md); scroll-margin: var(--space-4); }
    .runs > li.focused { outline: 2px solid var(--accent); outline-offset: 2px; }
    .run-head { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); margin-bottom: var(--space-3); }
    .meta { color: var(--text-muted); font: var(--text-meta); }
    .facts { display: grid; gap: var(--space-2); margin: 0; }
    .facts > div { display: grid; gap: var(--space-3); grid-template-columns: minmax(96px, 140px) minmax(0, 1fr); }
    dt { color: var(--text-muted); font: var(--text-meta); padding-top: 1px; }
    dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .mono dd { font-family: var(--font-mono); font-size: 0.8125rem; }
    .tools { margin-top: var(--space-4); }
    .tools-title { font: var(--text-label); margin: 0 0 var(--space-2); }
    .tools ul { display: flex; flex-direction: column; gap: var(--space-2); list-style: none; margin: 0 0 var(--space-2); padding: 0; }
    .tools li { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); min-width: 0; }
    .tools aura-icon { color: var(--text-muted); }
    .tool-name { font-weight: 600; overflow-wrap: anywhere; }
    .run-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-4); }
    .technical { border-top: 1px solid var(--border); margin-top: var(--space-4); padding-top: var(--space-3); }
    .technical summary { border-radius: var(--r-sm); color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; padding: var(--space-1) 0; }
    .technical[open] summary { margin-bottom: var(--space-2); }
    @media (max-width: 480px) { .facts > div { gap: var(--space-1); grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class RunDetailsDialogComponent implements OnChanges {
  private readonly store = inject(ConversationStore);
  private readonly preferences = inject(AuraPreferencesService);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly destroyRef = inject(DestroyRef);

  /** The answer to bring into view; null shows the list from the top. */
  @Input() runId: string | null = null;
  @Input({ transform: booleanAttribute }) open = false;
  @Output() readonly closed = new EventEmitter<void>();

  private readonly expanded = signal<ReadonlySet<string>>(new Set());
  private readonly now = signal(Date.now());
  private ticker: ReturnType<typeof setInterval> | null = null;

  readonly showTechnical = computed(() => this.preferences.showTechnicalDetails());
  readonly archived = computed(() => Boolean(this.store.selected().archivedAt));
  readonly loading = computed(() => this.store.loading() && this.store.selected().runs.length === 0);
  readonly cards = computed<ReadonlyArray<RunCardView>>(() => {
    const conversation = this.store.selected();
    const archived = Boolean(conversation.archivedAt);
    const now = this.now();
    const models = this.store.models();
    const agents = new Map<string, { readonly displayName: string; readonly revision: number }>();
    for (const assignment of conversation.assignments) agents.set(assignment.agent.revisionId, assignment.agent);
    if (conversation.agent) agents.set(conversation.agent.revisionId, conversation.agent);
    const personas = new Map<string, string>();
    for (const assignment of conversation.personaAssignments) personas.set(assignment.persona.revisionId, assignment.persona.displayName);
    if (conversation.persona) personas.set(conversation.persona.revisionId, conversation.persona.displayName);
    return sortRunsNewestFirst(conversation.runs).map((run) => {
      const agent = agents.get(run.agentRevisionId);
      const model = models.find((item) => item.id === run.modelId);
      return {
        run,
        status: runStatusLabel(run.status),
        tone: runStatusTone(run.status),
        timing: runTimingLine(run, now),
        assistant: agent ? `${agent.displayName} (version ${agent.revision})` : null,
        personality: run.personaRevisionId ? personas.get(run.personaRevisionId) ?? null : null,
        model: model?.displayName || run.modelId,
        whatHappened: runWhatHappened(run),
        canRetryLabel: run.error ? (run.error.retryable ? 'Yes' : 'No') : null,
        tools: toolActivityRows(this.store.toolActivitiesForRun(run.id)),
        canStop: !archived && conversation.currentRun?.id === run.id && isActiveRun(run),
        canRetry: !archived && RETRYABLE_RUN_STATUSES.has(run.status) && (run.error ? run.error.retryable : true),
        errorCode: safeErrorCode(run),
        trace: safeTrace(run),
      };
    });
  });

  constructor() {
    this.destroyRef.onDestroy(() => this.stopTicker());
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['open']) {
      if (this.open) {
        this.now.set(Date.now());
        this.startTicker();
      } else {
        this.stopTicker();
        this.expanded.set(new Set());
      }
    }
    if (this.open && (changes['open'] || changes['runId']) && this.runId) {
      const runId = this.runId;
      queueMicrotask(() => {
        const target = [...(this.host.nativeElement as HTMLElement).querySelectorAll('[data-run-id]')]
          .find((element) => element.getAttribute('data-run-id') === runId);
        if (target instanceof HTMLElement && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest' });
      });
    }
  }

  visibleTools(card: RunCardView): ReadonlyArray<ToolActivityRow> {
    return this.expanded().has(card.run.id) ? card.tools : card.tools.slice(0, VISIBLE_TOOL_ROWS);
  }
  hiddenToolCount(card: RunCardView): number {
    return this.expanded().has(card.run.id) ? 0 : Math.max(0, card.tools.length - VISIBLE_TOOL_ROWS);
  }
  expandTools(runId: string): void { this.expanded.update((ids) => new Set([...ids, runId])); }

  stop(run: Run): void { this.store.cancelRunById(this.store.selectedId(), run.id); }
  retry(run: Run): void { this.store.retryRunById(this.store.selectedId(), run.id); }
  close(): void { this.closed.emit(); }

  /** "6 s so far" keeps counting while an answer is being written. */
  private startTicker(): void {
    if (this.ticker !== null) return;
    this.ticker = setInterval(() => {
      if (this.store.selected().runs.some((run) => isActiveRun(run))) this.now.set(Date.now());
    }, 1000);
  }
  private stopTicker(): void {
    if (this.ticker !== null) clearInterval(this.ticker);
    this.ticker = null;
  }
}
