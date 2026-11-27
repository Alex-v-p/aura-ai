import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import type { TraceDetail } from '@aura/observatory-api-client';
import { AuraPreferencesService, ButtonComponent, PillComponent } from '@aura/shared/ui';
import { durationAriaLabel, formatDurationMs } from '../../observatory-models';
import { revealBatch, spanLineageLabel } from './run-inspector.utils';
import { DETAIL_BATCH_SIZE, MAX_TRACE_SPANS, boundedBatchSize, isParallelSpan, spanBarOffset, spanBarWidth, traceWindow, type Span } from './run-records';
import { spanAriaLabel } from './run-details.utils';
import { offsetLabel, stepStateTone, stepStateWord } from './run-wording';

/** Details › Advanced › Raw step tree (OBS-P-21): span lineage as a waterfall on the run's time scale. */
@Component({
  selector: 'obs-run-span-tree',
  standalone: true,
  imports: [ButtonComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (traceValue(); as trace) {
      <details class="block">
        <summary>
          <span class="block-title">Raw step tree (spans)</span>
          <span class="hint">{{ trace.spans.length }} {{ trace.spans.length === 1 ? 'span' : 'spans' }} · first {{ firstBatch() }} shown@if (trace.nextCursor) { · more on the server }</span>
        </summary>
        <div class="tree-head">
          <span class="muted">Step tree @if (prefs.showTechnicalDetails()) { <code>{{ trace.traceId }}</code> }</span>
          <aura-pill [tone]="trace.partial ? 'warning' : 'success'">{{ trace.partial ? 'Partial' : 'Complete' }}</aura-pill>
        </div>
        <p class="muted legend">
          Bar = when it ran and how long, on a {{ scale() }} scale. Longest span: {{ longest() }}. Striped = partly recorded.
        </p>
        <ul class="spans" aria-label="Raw step tree">
          @for (span of visible(); track span.spanId) {
            <li
              class="span"
              [class.parallel]="parallel(span)"
              [class.partial]="span.partial"
              [style.--depth]="span.depth"
              [attr.aria-label]="ariaLabel(span)"
            >
              <span class="name">
                <span class="sr-only">Level {{ span.depth + 1 }}. </span>
                <strong>{{ span.operation }}</strong>
                <small>{{ span.componentId }} · {{ lineage(span) }} · starts {{ offset(span.startedAt) }}@if (parallel(span)) { · ran in parallel }</small>
                @if (span.partial) { <span class="badge">partial / missing parent</span> }
              </span>
              <span class="bar" role="img" [attr.aria-label]="'Bar: ' + durationAria(span.durationMs)">
                <span aria-hidden="true" [style.margin-left.%]="barOffset(span)" [style.width.%]="barWidth(span)"></span>
              </span>
              <span class="duration"><span aria-hidden="true">{{ duration(span.durationMs) }}</span><span class="sr-only">{{ durationAria(span.durationMs) }}</span></span>
              <aura-pill [tone]="tone(span)">{{ word(span) }}</aura-pill>
            </li>
          }
        </ul>
        @if (trace.spans.length > limit() && limit() < maxSpans) {
          <button auraButton size="sm" type="button" (click)="showMore()">Show next {{ nextBatch(trace.spans.length, limit()) }} spans</button>
        } @else {
          <p class="muted">{{ trace.spans.length }} {{ trace.spans.length === 1 ? 'span' : 'spans' }} kept. All are shown.</p>
        }
        @if (trace.nextCursor) {
          <p class="muted warn">The Observatory has more spans for this run than this page loaded. "Show next" only reveals what's already loaded.</p>
        }
      </details>
    } @else {
      <div class="block unavailable">
        <p class="block-title">Raw step tree (spans)</p>
        <p class="muted">The step tree hasn't arrived yet, or it's older than the Observatory keeps.</p>
        <button auraButton size="sm" type="button" (click)="retry.emit()">Try again</button>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .block { border-top: 1px solid var(--border); display: block; padding: var(--space-3) 0; }
    .block > summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap; gap: var(--space-2); min-height: 32px; }
    .block-title { font: var(--text-label); margin: 0; }
    .block > summary .hint { margin-left: auto; }
    .hint, .muted, small { color: var(--text-muted); font: var(--text-meta); }
    p { margin: var(--space-2) 0 0; }
    .unavailable { display: grid; gap: var(--space-2); justify-items: start; }
    .unavailable p { margin: 0; }
    .tree-head { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; margin-top: var(--space-2); }
    code { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    .spans { display: grid; list-style: none; margin: var(--space-3) 0; padding: 0; }
    .span {
      align-items: center; display: grid; gap: var(--space-1) var(--space-3);
      grid-template-columns: minmax(0, 1.2fr) minmax(6rem, 1fr) auto auto; padding: var(--space-2) 0;
      padding-left: min(calc(var(--depth, 0) * 16px), 96px);
    }
    .span + .span { border-top: 1px solid var(--border); }
    .span.parallel { background: var(--accent-subtle); }
    .name { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
    .name strong { font: var(--text-meta); font-weight: 600; }
    .badge { background: var(--warning-surface); border-radius: 999px; color: var(--warning-text); font: var(--text-meta); justify-self: start; padding: 0 var(--space-2); }
    .bar { background: var(--surface-subtle); border-radius: 2px; display: block; height: 10px; min-width: 4rem; overflow: hidden; }
    .bar span { background: var(--accent); border-radius: 2px; display: block; height: 100%; min-width: 2px; }
    .span.partial .bar span { background: repeating-linear-gradient(135deg, var(--accent) 0 4px, var(--accent-subtle) 4px 8px); }
    .duration { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .warn { color: var(--warning-text); }
    @media (max-width: 760px) {
      .span { grid-template-columns: minmax(0, 1fr) auto; padding-left: min(calc(var(--depth, 0) * 6px), 24px); }
      .name { grid-column: 1 / -1; }
      .bar { grid-column: 1; }
      .block > summary { min-height: 44px; }
    }
    @media (forced-colors: active) { .bar span { background: Highlight; forced-color-adjust: none; } }
  `],
})
export class ObsRunSpanTreeComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly traceValue = signal<TraceDetail | null>(null);
  readonly runStartedAtValue = signal<string | null>(null);
  readonly resetKeyValue = signal<string | null>(null);
  @Input() set trace(value: TraceDetail | null) { this.traceValue.set(value); }
  @Input() set runStartedAt(value: string | null) { this.runStartedAtValue.set(value); }
  @Input() set resetKey(value: string | null) { this.resetKeyValue.set(value); }
  @Output() readonly retry = new EventEmitter<void>();

  protected readonly prefs = inject(AuraPreferencesService);
  protected readonly maxSpans = MAX_TRACE_SPANS;
  protected readonly limit = signal(DETAIL_BATCH_SIZE);
  private readonly spans = computed(() => this.traceValue()?.spans ?? []);
  protected readonly visible = computed(() => revealBatch(this.spans(), this.limit()));
  protected readonly firstBatch = computed(() => Math.min(this.spans().length, DETAIL_BATCH_SIZE));
  protected readonly scale = computed(() => formatDurationMs(traceWindow(this.spans()).durationMs));
  protected readonly longest = computed(() => formatDurationMs(Math.max(...this.spans().map((span) => span.durationMs), 0)));
  protected readonly nextBatch = boundedBatchSize;

  constructor() {
    effect(() => {
      this.resetKeyValue();
      untracked(() => this.limit.set(DETAIL_BATCH_SIZE));
    });
  }

  protected showMore(): void {
    this.limit.update((limit) => Math.min(MAX_TRACE_SPANS, limit + DETAIL_BATCH_SIZE, this.spans().length));
  }

  protected parallel(span: Span): boolean {
    return isParallelSpan(span, this.visible());
  }

  protected lineage(span: Span): string {
    return span.parentSpanId ? (this.prefs.showTechnicalDetails() ? spanLineageLabel(span.parentSpanId) : 'inside another span') : 'top of the tree';
  }

  protected offset(startedAt: string): string {
    const started = this.runStartedAtValue();
    return started ? offsetLabel(startedAt, started) : 'time unknown';
  }

  protected ariaLabel(span: Span): string {
    return spanAriaLabel(span, this.runStartedAtValue() ?? span.startedAt);
  }

  protected barWidth(span: Span): number {
    return spanBarWidth(span, this.spans());
  }

  protected barOffset(span: Span): number {
    return spanBarOffset(span, this.spans());
  }

  protected duration(durationMs: number): string {
    return formatDurationMs(durationMs);
  }

  protected durationAria(durationMs: number): string {
    return durationAriaLabel(durationMs);
  }

  protected word(span: Span): string {
    return stepStateWord(span.outcome, span.partial);
  }

  protected tone(span: Span) {
    return stepStateTone(span.outcome, span.partial);
  }
}
