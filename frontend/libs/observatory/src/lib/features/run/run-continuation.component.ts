import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import type { RunDetail } from '@aura/observatory-api-client';
import { PillComponent } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { MAX_CONTINUATION_PREVIEW, continuationPreview, recordValue, recordValueAriaLabel, runContinuation } from './run-records';
import { continuationCountLabel, formatContinuationRange, preciseClock } from './run-details.utils';
import { stepStateTone, stepStateWord } from './run-wording';
import type { PhaseItem } from './run-inspector.utils';

/**
 * Details › Advanced › Background work after the answer (OBS-P-20): correlated records after
 * the run ended. Hidden when there are none and the page is complete.
 */
@Component({
  selector: 'obs-run-continuation',
  standalone: true,
  imports: [PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (summary().count > 0 || summary().partial) {
      <details class="block">
        <summary>
          <span class="block-title">Background work after the answer</span>
          <span class="hint">{{ countLabel() }}</span>
        </summary>
        <p class="muted">Work Aura did after the answer ended. It is not part of the {{ took() }}.</p>
        @if (summary().count > 0) {
          <p class="range">
            <strong>{{ range() }}</strong>
            @if (outcomes()) { <span class="muted"> · outcomes: {{ outcomes() }}</span> }
          </p>
          <details class="preview">
            <summary>Show the first {{ preview().length }} of {{ countLabel() }}</summary>
            <ul class="records" aria-label="Background work after the answer">
              @for (item of preview(); track item.id) {
                <li>
                  <span class="record-name">
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.component }} · <time [attr.datetime]="item.startedAt">{{ clock(item.startedAt) }}</time></small>
                  </span>
                  <span class="record-value"><span aria-hidden="true">{{ value(item) }}</span><span class="sr-only">{{ valueAria(item) }}</span></span>
                  <aura-pill [tone]="tone(item)">{{ word(item) }}</aura-pill>
                </li>
              }
            </ul>
            @if (summary().count > maxPreview || summary().partial) {
              <p class="muted">
                Showing at most the first {{ maxPreview }} records from this page.
                {{ summary().partial ? 'More may exist beyond this page.' : 'The rest stay folded away and are not counted as steps.' }}
              </p>
            }
          </details>
        } @else {
          <p class="muted" role="status">Page incomplete: more records were not loaded, so no count or time range is known.</p>
        }
      </details>
    }
  `,
  styles: [`
    :host { display: block; }
    :host:empty { display: none; }
    .block { border-top: 1px solid var(--border); display: block; padding: var(--space-3) 0; }
    .block > summary, .preview > summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap; gap: var(--space-2); min-height: 32px; }
    .block-title { font: var(--text-label); }
    .block > summary .hint { margin-left: auto; }
    .hint, .muted, small { color: var(--text-muted); font: var(--text-meta); }
    p { margin: var(--space-2) 0 0; }
    .preview { margin-top: var(--space-2); }
    .preview > summary { color: var(--accent-text); font: var(--text-meta); font-weight: 600; }
    .records { display: grid; list-style: none; margin: var(--space-2) 0 0; padding: 0; }
    .records li { align-items: center; display: grid; gap: var(--space-1) var(--space-3); grid-template-columns: minmax(0, 1fr) auto auto; padding: var(--space-2) 0; }
    .records li + li { border-top: 1px solid var(--border); }
    .record-name { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
    .record-name strong { font: var(--text-meta); font-weight: 600; }
    .record-value { font: var(--text-meta); font-variant-numeric: tabular-nums; white-space: nowrap; }
    @media (max-width: 760px) {
      .records li { grid-template-columns: minmax(0, 1fr) auto; }
      .records aura-pill { grid-column: 1; justify-self: start; }
      .block > summary, .preview > summary { min-height: 44px; }
    }
  `],
})
export class ObsRunContinuationComponent {
  // Decorator input (not input()): the vitest JIT setup only sees decorator metadata.
  readonly detailValue = signal<RunDetail | null>(null);
  @Input({ required: true }) set detail(value: RunDetail) { this.detailValue.set(value); }

  protected readonly maxPreview = MAX_CONTINUATION_PREVIEW;
  protected readonly summary = computed(() => runContinuation(this.detailValue()));
  protected readonly preview = computed(() => continuationPreview(this.detailValue()));
  protected readonly countLabel = computed(() => (this.summary().count > 0 ? continuationCountLabel(this.summary()) : 'Page incomplete'));
  protected readonly range = computed(() => formatContinuationRange(this.summary()));
  protected readonly outcomes = computed(() => this.summary().outcomes.map((outcome) => stepStateWord(outcome)).join(', '));
  protected readonly took = computed(() => {
    const duration = this.detailValue()?.durationMs ?? null;
    return duration === null ? 'run time' : formatDurationMs(duration);
  });

  protected readonly clock = preciseClock;
  protected readonly value = recordValue;
  protected readonly valueAria = recordValueAriaLabel;

  protected word(item: PhaseItem): string {
    return stepStateWord(item.outcome);
  }

  protected tone(item: PhaseItem) {
    return stepStateTone(item.outcome);
  }
}
