import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { ObsTrendChartComponent } from '../../ui/charts/obs-trend-chart.component';
import type { QualityBucket, ScoreCard, TrendPoint } from './quality-view';

/** The pass-rate headline ("92% passing", what it was before, counts) next to the trend line. */
@Component({
  selector: 'obs-quality-score',
  standalone: true,
  imports: [ObsTrendChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="score">
      <div class="figure">
        <p class="big num" [class]="'tone-' + (stale ? 'neutral' : card.tone)">
          {{ card.value }} <span class="word">passing</span>
        </p>
        @if (stale) {
          <p class="was">Last good result: {{ card.at ? day(card.at) : 'earlier' }} · May be out of date</p>
        } @else if (card.comparison) {
          <p class="was">{{ card.comparison }}</p>
        }
        <p class="counts">
          {{ card.counts }}@if (card.at) { <span> on {{ day(card.at) }}</span> }@if (card.inconclusive) { <span> · {{ card.inconclusive }}</span> }
        </p>
      </div>
      <div class="trend">
        <obs-trend-chart [points]="trend" [bucket]="bucket" label="Pass rate" />
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .score { display: flex; gap: var(--space-8); align-items: center; flex-wrap: wrap; }
    .figure { flex: 0 1 260px; min-width: 0; }
    .big { margin: 0; font-size: 44px; font-weight: 700; line-height: 1; letter-spacing: -0.02em; color: var(--text); }
    .big .word { font-size: 20px; font-weight: 600; letter-spacing: 0; }
    .tone-success { color: var(--success-text); }
    .tone-warning { color: var(--warning-text); }
    .was { margin: var(--space-2) 0 0; color: var(--text-muted); font-size: 15px; }
    .counts { margin: var(--space-1) 0 0; color: var(--text-muted); font: var(--text-meta); }
    .trend { flex: 1 1 420px; min-width: 0; }
    .num { font-variant-numeric: tabular-nums; }
    @media (max-width: 760px) { .big { font-size: 36px; } .trend { flex-basis: 100%; } }
  `],
})
export class ObsQualityScoreComponent {
  @Input({ required: true }) card!: ScoreCard;
  @Input() trend: ReadonlyArray<TrendPoint> = [];
  @Input() bucket: QualityBucket = 'day';
  @Input() stale = false;

  day(iso: string): string {
    const at = new Date(iso);
    if (Number.isNaN(at.getTime())) return 'an unknown day';
    const date = at.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    return this.bucket === 'week' ? `the week of ${date}` : date;
  }
}
