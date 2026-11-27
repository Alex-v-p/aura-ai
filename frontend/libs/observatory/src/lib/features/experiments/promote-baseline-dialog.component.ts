import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, signal } from '@angular/core';
import type { EvaluationBaseline, EvaluationRegressionThreshold } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import { PROMOTION_CONFIRMATION, PROMOTION_TYPED_PHRASE, promotionPhraseMatches } from './experiment-contract-guards';
import { baselineName, formatMeasure, formatRunDate, metricLabel, suiteLabel } from './experiment-labels';
import type { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { eventValue } from './experiments-page-helpers';

const AGGREGATION: Readonly<Record<string, string>> = {
  mean: 'averaged', minimum: 'lowest value', maximum: 'highest value', p50: 'median', p95: '95th percentile', p99: '99th percentile', total: 'in total',
};
const MISSING: Readonly<Record<string, string>> = {
  inconclusive: 'missing results count as not sure', regressed: 'missing results count as worse', not_applicable: 'missing results are skipped',
};

/** "Right tool used at least 0.85, averaged, at least 1 question; missing results count as not sure" */
export function passMarkLabel(threshold: EvaluationRegressionThreshold): string {
  const bound = threshold.direction === 'higher_is_better' ? 'at least' : 'at most';
  const relative = threshold.comparisonMode === 'relative' ? ' (compared with the baseline)' : '';
  const sample = `at least ${threshold.minimumSampleSize} ${threshold.minimumSampleSize === 1 ? 'question' : 'questions'}`;
  return `${metricLabel(threshold.metric)} ${bound} ${formatMeasure(threshold.thresholdValue)}${relative}, ${AGGREGATION[threshold.aggregation] ?? threshold.aggregation}, ${sample}; ${MISSING[threshold.missingEvidencePolicy] ?? threshold.missingEvidencePolicy}`;
}

/** "2 runs, Thu 26 Nov 06:00 to Thu 26 Nov 08:15" */
export function sourceRunsLabel(baseline: Pick<EvaluationBaseline, 'sourceResultIds' | 'sourceResultFrom' | 'sourceResultTo'>): string {
  const count = baseline.sourceResultIds.length;
  return `${count} ${count === 1 ? 'run' : 'runs'}, ${formatRunDate(baseline.sourceResultFrom)} to ${formatRunDate(baseline.sourceResultTo)}`;
}

/** Raw repeat settings: "measure tool_call_match · seed 4127 · fixed clock · fixture fx-8 / prompt p-17 / policy pol-9" */
export function repeatSettingsLabel(baseline: Pick<EvaluationBaseline, 'thresholds' | 'reproducibility'>): string {
  const keys = baseline.thresholds.map((item) => item.metric).join(', ');
  const r = baseline.reproducibility;
  return `measure ${keys || 'none'} · seed ${r.seed} · ${r.clockMode} clock · fixture ${r.fixtureRevision} / prompt ${r.promptRevision} / policy ${r.policyRevision}`;
}

/**
 * "Make … the baseline?" (OBS-Q-25, boards W2ObsQExpPromote, W2ObsQStatesExp5). The owner types
 * "make baseline"; the store receives the exact API confirmation. An unknown outcome keeps the
 * dialog open with "Retry safely" (same idempotency key, never a second baseline).
 */
@Component({
  selector: 'obs-promote-baseline-dialog',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DialogComponent, FieldComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog
      [open]="!!target"
      role="alertdialog"
      size="md"
      [title]="target ? 'Make “' + name() + '” the baseline?' : 'Make baseline?'"
      description="New checks will be compared with this version. You can't undo this. Results already saved stay as they are."
      [dismissible]="!busy()"
      (closed)="close()"
    >
      @if (target; as t) {
        <dl class="facts">
          <div><dt>Check suite</dt><dd>{{ suiteLabel(t.suite) }}</dd></div>
          <div><dt>Check runs</dt><dd>{{ sourceRunsLabel(t) }}</dd></div>
          <div>
            <dt>Pass mark</dt>
            <dd>
              @for (threshold of t.thresholds; track threshold.metric + threshold.evaluator.evaluatorId) {
                <span class="line">{{ passMarkLabel(threshold) }}</span>
              } @empty { <span class="line">No pass mark set</span> }
            </dd>
          </div>
          <div><dt>Stored</dt><dd>Until you delete it in Storage and cleanup</dd></div>
          <div><dt>Repeat settings</dt><dd class="mono">{{ repeatSettingsLabel(t) }}</dd></div>
        </dl>
        <details class="exact">
          <summary>Exact details</summary>
          <ul>
            <li>Baseline <code>{{ t.baselineId }}</code> · {{ t.baselineVersion }} · version <code>{{ t.variantId }}</code></li>
            <li>Suite <code>{{ t.suite.resourceId }}</code> · {{ t.suite.resourceVersion }}; experiment <code>{{ t.experiment.resourceId }}</code> · {{ t.experiment.resourceVersion }}</li>
            <li>Source results {{ t.sourceResultFrom }} – {{ t.sourceResultTo }} · {{ t.sourceResultIds.length }} result(s)</li>
            @for (threshold of t.thresholds; track threshold.metric + threshold.evaluator.evaluatorId) {
              <li>
                <code>{{ threshold.metric }}</code> · judge <code>{{ threshold.evaluator.evaluatorId }}</code> {{ threshold.evaluator.evaluatorVersion }}
                · {{ threshold.comparisonMode }} · {{ threshold.direction }} · {{ threshold.thresholdValue }} {{ threshold.unit }}
                · {{ threshold.aggregation }} · minimum {{ threshold.minimumSampleSize }} · missing {{ threshold.missingEvidencePolicy }}
              </li>
            }
            <li>Stored as <code>{{ t.captureClassification }}</code> · retention <code>{{ t.retentionMode }}</code></li>
            <li>Seed {{ t.reproducibility.seed }} · {{ t.reproducibility.clockMode }} clock · {{ t.reproducibility.timeZone }} · {{ t.reproducibility.locale }}</li>
          </ul>
        </details>

        <aura-field label="Type make baseline to continue" for="promote-confirm" help="The button turns on when the words match.">
          <input
            auraInput
            id="promote-confirm"
            autocomplete="off"
            spellcheck="false"
            [value]="typed()"
            [disabled]="busy()"
            (input)="typed.set(value($event))"
          />
        </aura-field>
        <p class="sr-only" role="status" aria-live="polite">{{ matches() ? 'The words match.' : '' }}</p>

        @if (ambiguous()) {
          <aura-status-message tone="warning" title="We're not sure it worked" live="assertive">
            The connection dropped before Aura answered. Retrying is safe: it never creates a second baseline.
          </aura-status-message>
        }
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busy()" (click)="close()">Close</button>
        <button
          auraButton
          type="button"
          variant="danger"
          [busy]="busy()"
          [disabled]="!matches() || busy()"
          (click)="promote()"
        >{{ busy() ? 'Making baseline…' : ambiguous() ? 'Retry safely' : 'Make baseline' }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .facts { display: grid; gap: var(--space-3); margin: 0 0 var(--space-4); }
    .facts div { display: grid; gap: var(--space-1) var(--space-4); grid-template-columns: 9rem minmax(0, 1fr); }
    .facts dt { color: var(--text-muted); font: var(--text-label); }
    .facts dd { margin: 0; overflow-wrap: anywhere; }
    .line { display: block; }
    .mono, code { font-family: var(--font-mono); font-size: .8125rem; }
    .exact { margin-bottom: var(--space-4); }
    .exact summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .exact ul { display: flex; flex-direction: column; gap: var(--space-1); font: var(--text-meta); margin: var(--space-2) 0 0; overflow-wrap: anywhere; padding-left: var(--space-4); }
    aura-status-message { display: block; margin-top: var(--space-3); }
    @media (max-width: 480px) { .facts div { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsPromoteBaselineDialogComponent implements OnChanges {
  readonly value = eventValue;
  @Input({ required: true }) store!: ExperimentWorkspaceStore;
  /** The candidate to promote; null closes the dialog. */
  @Input() target: EvaluationBaseline | null = null;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly promoted = new EventEmitter<EvaluationBaseline>();

  readonly typed = signal('');
  readonly ambiguous = signal(false);
  readonly phrase = PROMOTION_TYPED_PHRASE;

  readonly suiteLabel = suiteLabel;
  readonly sourceRunsLabel = sourceRunsLabel;
  readonly passMarkLabel = passMarkLabel;
  readonly repeatSettingsLabel = repeatSettingsLabel;

  ngOnChanges(): void {
    this.typed.set('');
    this.ambiguous.set(false);
  }

  name(): string { return this.target ? baselineName(this.target) : ''; }
  matches(): boolean { return promotionPhraseMatches(this.typed()); }
  busy(): boolean { return Boolean(this.target && this.store.busyAction() === `promote:${this.target.baselineId}`); }

  close(): void {
    if (this.busy()) return;
    this.closed.emit();
  }

  async promote(): Promise<void> {
    const target = this.target;
    if (!target || !this.matches() || this.busy()) return;
    await this.store.promoteBaseline(target, PROMOTION_CONFIRMATION);
    if (this.store.error()) {
      this.ambiguous.set(true);
      return;
    }
    this.ambiguous.set(false);
    this.promoted.emit(target);
  }
}
