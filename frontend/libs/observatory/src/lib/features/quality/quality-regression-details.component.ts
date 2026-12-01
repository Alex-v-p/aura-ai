import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationAttribution, EvaluationRegression } from '@aura/observatory-api-client';
import { TableBoxComponent } from '@aura/shared/ui';
import type { GotWorseRow } from './quality-view';
import { regressionDecisionLabel } from './quality-wording';

/**
 * Technical details of one Got worse entry (OBS-Q-02/03): raw ids, the worst measure's raw
 * numbers, every comparison of the decision and the cause candidates, plus the link to the
 * technical view in More › Experiments and baselines › Regressions.
 */
@Component({
  selector: 'obs-quality-regression-details',
  standalone: true,
  imports: [RouterLink, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="tech">
      <summary>Technical details</summary>
      <dl>
        <dt>Regression</dt><dd><code>{{ row.regressionId }}</code>@if (decision) { <span> · version {{ decision.regressionVersion }}</span> }</dd>
        <dt>Experiment</dt><dd><code>{{ row.source.experimentId }}</code></dd>
        <dt>Baseline</dt><dd><code>{{ row.source.baselineId }}</code> · version {{ row.source.baselineVersion }}</dd>
        <dt>Variant</dt><dd><code>{{ row.source.variantId }}</code>@if (row.source.modelId) { <span> · model {{ row.source.modelId }}</span> }</dd>
        @if (row.source.worst; as worst) {
          <dt>Worst measure</dt>
          <dd>
            <code>{{ worst.metric ?? 'unknown' }}</code> ({{ worst.metricClass ?? 'unknown' }}, {{ worst.direction ?? 'unknown' }}):
            {{ worst.baselineValue ?? '—' }} → {{ worst.candidateValue ?? '—' }}, difference {{ worst.difference ?? '—' }}, relative {{ worst.relativeChange ?? '—' }}
          </dd>
        }
        @if (decision) {
          <dt>Decision</dt><dd>{{ decisionLabel(decision.decision) }} (<code>{{ decision.decision }}</code>), evidence {{ decision.evidenceState }}</dd>
          <dt>Check runs</dt><dd>{{ decision.baselineResultIds.length }} before, {{ decision.candidateResultIds.length }} now</dd>
        } @else {
          <dt>Decision</dt><dd>Not found in the regression list.</dd>
        }
      </dl>
      @if (decision && decision.comparisons.length) {
        <aura-table-box label="Comparisons">
          <table class="aura-table">
            <thead>
              <tr>
                <th scope="col">Measure key</th>
                <th scope="col">Outcome</th>
                <th scope="col" class="num">Before</th>
                <th scope="col" class="num">Now</th>
                <th scope="col" class="num">Threshold</th>
                <th scope="col" class="num">Samples</th>
              </tr>
            </thead>
            <tbody>
              @for (item of decision.comparisons; track item.metric + item.evaluator.evaluatorId) {
                <tr>
                  <th scope="row"><code>{{ item.metric }}</code></th>
                  <td>{{ item.outcome }}</td>
                  <td class="num">{{ item.baselineValue }}</td>
                  <td class="num">{{ item.candidateValue }}</td>
                  <td class="num">{{ item.comparisonMode }} {{ item.thresholdValue }}</td>
                  <td class="num">{{ item.baselineSampleSize }} / {{ item.candidateSampleSize }}</td>
                </tr>
              }
            </tbody>
          </table>
        </aura-table-box>
      }
      @if (attribution && attribution.candidates.length) {
        <ul class="causes">
          @for (candidate of attribution.candidates; track candidate.rank) {
            <li>
              {{ candidate.rank }}. <code>{{ candidate.bindingKind }}</code>@if (candidate.componentId) { <span> ({{ candidate.componentId }})</span> }:
              <code>{{ candidate.beforeRevision }}</code> → <code>{{ candidate.afterRevision }}</code>
            </li>
          }
        </ul>
      }
      <a class="link" [routerLink]="['/more/experiments/regressions', row.regressionId]">Open it in Experiments and baselines</a>
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tech { border-top: 1px solid var(--border); padding-top: var(--space-3); font: var(--text-meta); color: var(--text-muted); }
    .tech summary { cursor: pointer; font: var(--text-label); color: var(--text); min-height: 24px; display: inline-flex; align-items: center; }
    dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--space-1) var(--space-3); margin: var(--space-3) 0; }
    dt { font-weight: 600; color: var(--text); }
    dd { margin: 0; overflow-wrap: anywhere; }
    code { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    .causes { margin: var(--space-3) 0; padding-left: var(--space-4); }
    .link { color: var(--accent-text); display: inline-flex; align-items: center; min-height: 24px; margin-top: var(--space-2); }
    @media (max-width: 760px) { dl { grid-template-columns: minmax(0, 1fr); } .link { min-height: 44px; } }
  `],
})
export class ObsQualityRegressionDetailsComponent {
  @Input({ required: true }) row!: GotWorseRow;
  @Input() decision: EvaluationRegression | null = null;
  @Input() attribution: EvaluationAttribution | null = null;

  decisionLabel(decision: EvaluationRegression['decision']): string { return regressionDecisionLabel(decision); }
}
