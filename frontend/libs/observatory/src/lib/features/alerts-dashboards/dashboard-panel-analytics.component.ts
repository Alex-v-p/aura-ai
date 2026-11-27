import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import type { DashboardVisualization, OperationalAnalyticsSnapshot } from '@aura/observatory-api-client';
import { TableBoxComponent } from '@aura/shared/ui';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import {
  chartAriaLabel, chartGeometry, formatMeasure, pointWindow, seriesLabel, snapshotHasNoData, statTiles,
} from './dashboard-view-models';

const EMPTY_SNAPSHOT = { series: [], breakdowns: [], query: { unit: 'count' } } as unknown as OperationalAnalyticsSnapshot;

/**
 * Analytics panel body (OBS-M-13): line / area / bar charts with their numbers, summary numbers,
 * a summary table, and the "Results by group" breakdown. Missing data is a gap, never a zero.
 */
@Component({
  selector: 'obs-dashboard-panel-analytics',
  standalone: true,
  imports: [TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (noData()) {
      <div class="no-data" role="status">
        <strong>No data in this period</strong>
        <span>Nothing was recorded. That isn't the same as zero.</span>
      </div>
    } @else {
      @for (item of series(); track item.key) {
        @if (isChart()) {
          <figure class="chart-block">
            @if (series().length > 1) { <figcaption class="series-name">{{ item.label }}</figcaption> }
            <svg class="chart" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" [attr.aria-label]="item.aria">
              <line class="axis" x1="0" y1="40" x2="100" y2="40" vector-effect="non-scaling-stroke" />
              @if (visualizationState() === 'bar') {
                @for (bar of item.geometry.bars; track $index) {
                  @if (bar) { <rect class="bar" [attr.x]="bar.x" [attr.y]="40 - bar.height" [attr.width]="bar.width" [attr.height]="bar.height" /> }
                }
              } @else {
                @if (visualizationState() === 'area') {
                  @for (area of item.geometry.areas; track $index) { <polygon class="area" [attr.points]="area" /> }
                }
                @for (segment of item.geometry.segments; track $index) {
                  <polyline class="line" [attr.points]="segment" fill="none" vector-effect="non-scaling-stroke" />
                }
              }
            </svg>
            <div class="axis-labels" aria-hidden="true">
              <span>{{ item.from }}</span>
              <span>{{ item.range }}</span>
              <span>{{ item.to }}</span>
            </div>
            <details class="numbers">
              <summary>Show the numbers</summary>
              <aura-table-box [label]="titleState() + ' numbers, ' + item.label">
                <table class="aura-table">
                  <thead><tr><th scope="col">When</th><th scope="col" class="r">Value</th><th scope="col">Complete?</th></tr></thead>
                  <tbody>
                    @for (point of item.points; track point.key) {
                      <tr><th scope="row">{{ point.when }}</th><td class="num r">{{ point.value }}</td><td>{{ point.complete }}</td></tr>
                    }
                  </tbody>
                </table>
              </aura-table-box>
            </details>
          </figure>
        } @else if (visualizationState() === 'stat') {
          <div class="stat-block">
            @if (series().length > 1) { <p class="series-name">{{ item.label }}</p> }
            <dl class="tiles">
              @for (tile of item.tiles; track tile.label) {
                <div class="tile"><dt>{{ tile.label }}</dt><dd class="num">{{ tile.value }}</dd></div>
              }
            </dl>
          </div>
        }
      }
      @if (!isChart() && visualizationState() !== 'stat') {
        <aura-table-box [label]="titleState() + ' summary'">
          <table class="aura-table">
            <thead>
              <tr><th scope="col">Group</th><th scope="col" class="r">Uses</th><th scope="col" class="r">Typical</th><th scope="col" class="r">Slow end</th></tr>
            </thead>
            <tbody>
              @for (item of series(); track item.key) {
                <tr><th scope="row">{{ item.label }}</th><td class="num r">{{ item.uses }}</td><td class="num r">{{ item.typical }}</td><td class="num r">{{ item.slowEnd }}</td></tr>
              }
            </tbody>
          </table>
        </aura-table-box>
      }
    }
    @if (breakdowns().length) {
      <details class="groups" open>
        <summary>Results by group ({{ breakdowns().length }})</summary>
        <aura-table-box [label]="titleState() + ' results by group'">
          <table class="aura-table">
            <thead><tr><th scope="col">Group</th><th scope="col">Value</th><th scope="col" class="r">Count</th><th scope="col">Complete?</th></tr></thead>
            <tbody>
              @for (row of breakdowns(); track row.key) {
                <tr><th scope="row">{{ row.group }}</th><td>{{ row.value }}</td><td class="num r">{{ row.count }}</td><td>{{ row.complete }}</td></tr>
              }
            </tbody>
          </table>
        </aura-table-box>
      </details>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .no-data { background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text-muted); display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-4); }
    .no-data strong { color: var(--text); font: var(--text-label); }
    .chart-block { margin: 0; min-width: 0; }
    .series-name { font: var(--text-label); margin: 0 0 var(--space-1); }
    .chart { background: var(--surface-subtle); border-radius: var(--r-sm); display: block; height: 7rem; width: 100%; }
    .axis { stroke: var(--control-border); stroke-width: 1; }
    .line { stroke: var(--accent); stroke-linejoin: round; stroke-width: 2; }
    .area { fill: var(--accent); fill-opacity: .22; }
    .bar { fill: var(--accent); }
    .axis-labels { color: var(--text-muted); display: flex; font: var(--text-meta); gap: var(--space-2); justify-content: space-between; margin-top: var(--space-1); }
    .numbers, .groups { margin-top: var(--space-2); }
    summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .groups summary { color: var(--text); }
    .tiles { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr)); margin: 0; }
    .tile { background: var(--surface-subtle); border-radius: var(--r-sm); display: flex; flex-direction: column-reverse; gap: var(--space-1); padding: var(--space-3); }
    .tile dt { color: var(--text-muted); font: var(--text-meta); }
    .tile dd { font: var(--text-section); margin: 0; }
    @media (prefers-contrast: more) { .area { fill-opacity: .4; } }
    @media (forced-colors: active) { .line { stroke: CanvasText; } .bar, .area { fill: CanvasText; } }
  `],
})
export class ObsDashboardPanelAnalyticsComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly snapshotState = signal<OperationalAnalyticsSnapshot>(EMPTY_SNAPSHOT);
  readonly visualizationState = signal<DashboardVisualization>('table');
  readonly titleState = signal('');
  @Input({ required: true }) set snapshot(value: OperationalAnalyticsSnapshot) { this.snapshotState.set(value); }
  @Input({ required: true }) set visualization(value: DashboardVisualization) { this.visualizationState.set(value); }
  @Input({ required: true }) set title(value: string) { this.titleState.set(value); }

  readonly isChart = computed(() => ['line', 'area', 'bar'].includes(this.visualizationState()));
  readonly noData = computed(() => snapshotHasNoData(this.snapshotState()));
  readonly series = computed(() => {
    const snapshot = this.snapshotState();
    const unit = snapshot.query.unit;
    return snapshot.series.map((series) => {
      const geometry = chartGeometry(series);
      return {
        key: series.seriesKey,
        label: seriesLabel(series),
        geometry,
        aria: chartAriaLabel(this.titleState(), this.visualizationState(), series, unit),
        from: series.points.length ? formatClockTime(series.points[0].startAt) : '',
        to: series.points.length ? formatClockTime(series.points[series.points.length - 1].endAt) : '',
        range: geometry.min === null || geometry.max === null ? 'No data' : `${formatMeasure(geometry.min, unit)} – ${formatMeasure(geometry.max, unit)}`,
        points: series.points.map((point) => ({
          key: `${point.startAt}|${point.endAt}`,
          when: pointWindow(point.startAt, point.endAt),
          value: point.value === null ? (point.availability === 'unavailable' ? 'Unavailable' : 'No data') : formatMeasure(point.value, unit),
          complete: point.partial ? 'Partial' : 'Complete',
        })),
        tiles: statTiles(series, unit),
        uses: formatCount(series.summary.sampleCount),
        typical: formatMeasure(series.summary.p50, unit),
        slowEnd: formatMeasure(series.summary.p95, unit),
      };
    });
  });
  readonly breakdowns = computed(() => this.snapshotState().breakdowns.map((breakdown) => ({
    key: `${breakdown.groupBy}|${breakdown.value}`,
    group: breakdown.groupBy.replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase()),
    value: breakdown.value,
    count: formatCount(breakdown.count),
    complete: breakdown.partial ? 'Partial' : 'Complete',
  })));
}
