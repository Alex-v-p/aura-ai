import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import type { EvaluationRegression } from '@aura/observatory-api-client';
import { PillComponent, TableBoxComponent } from '@aura/shared/ui';
import { formatChangeUnit, formatMeasureUnit, measureOutcomeLabel, measureOutcomeTone, metricLabel } from './experiment-labels';
import { regressionBindingDetails } from './experiment-requests';
import type { ExperimentWorkspaceData } from './experiment-workspace.store';

/**
 * Measure table plus the "Exact versions used" disclosure for one comparison with a baseline.
 * Used by Compare with baseline (OBS-Q-26) and the regression detail (OBS-Q-27).
 * Measure names are plain; the raw key is the cell tooltip and is listed under Exact versions used.
 */
@Component({
  selector: 'obs-regression-measures',
  standalone: true,
  imports: [PillComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (regression.comparisons.length) {
      <aura-table-box [label]="'Measures for ' + caption" maxHeight="24rem">
        <table class="aura-table">
          <caption class="sr-only">Measures: baseline compared with this version</caption>
          <thead>
            <tr>
              <th scope="col">Measure</th>
              <th scope="col" class="r">Baseline</th>
              <th scope="col" class="r">This version</th>
              <th scope="col" class="r">Change</th>
              <th scope="col">Result</th>
            </tr>
          </thead>
          <tbody>
            @for (item of regression.comparisons; track item.metric + item.evaluator.evaluatorId) {
              <tr>
                <th scope="row" [attr.title]="item.metric">{{ metricLabel(item.metric) }}</th>
                <td class="num">{{ formatMeasureUnit(item.baselineValue, item.unit) }}</td>
                <td class="num">{{ formatMeasureUnit(item.candidateValue, item.unit) }}</td>
                <td class="num">{{ formatChangeUnit(item.difference, item.unit) }}</td>
                <td><aura-pill [tone]="measureOutcomeTone(item.outcome)">{{ measureOutcomeLabel(item.outcome) }}</aura-pill></td>
              </tr>
            }
          </tbody>
        </table>
      </aura-table-box>
    } @else {
      <p class="none">These runs can't be compared: there are no measures with results on both sides.</p>
    }

    <details class="exact">
      <summary>Exact versions used</summary>
      <dl>
        @for (detail of details(); track detail.label) {
          <div>
            <dt>{{ detail.label }}</dt>
            <dd>{{ detail.value }}</dd>
          </div>
        }
      </dl>
    </details>
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    tbody th { font-weight: 600; text-align: left; }
    .none { color: var(--text-muted); margin: 0; }
    .exact summary {
      border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 32px;
      padding: var(--space-1) 0;
    }
    .exact dl { display: grid; gap: var(--space-2) var(--space-6); grid-template-columns: repeat(2, minmax(0, 1fr)); margin: var(--space-2) 0 0; }
    .exact dt { color: var(--text-muted); font: var(--text-meta); }
    .exact dd { font-family: var(--font-mono); font-size: .8125rem; margin: 2px 0 0; overflow-wrap: anywhere; }
    @media (max-width: 760px) { .exact dl { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsRegressionMeasuresComponent {
  // Decorator inputs: the specs render through JIT, which does not register signal inputs.
  @Input({ required: true }) regression!: EvaluationRegression;
  /** Workspace data, used to state the baseline's and experiment's binding states. */
  @Input({ required: true }) data!: ExperimentWorkspaceData;
  /** Region name for the table ("try-qwen3 vs baseline 1.0.0"). */
  @Input() caption = 'this comparison';

  readonly metricLabel = metricLabel;
  readonly formatMeasureUnit = formatMeasureUnit;
  readonly formatChangeUnit = formatChangeUnit;
  readonly measureOutcomeLabel = measureOutcomeLabel;
  readonly measureOutcomeTone = measureOutcomeTone;

  details() { return regressionBindingDetails(this.data, this.regression); }
}
