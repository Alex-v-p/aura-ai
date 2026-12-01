import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import { CardComponent, PillComponent, TableBoxComponent } from '@aura/shared/ui';
import type { SeriesView } from './charts-query';

/**
 * One chart line (OBS-M-08): decorative bars, the plain summary and "Show as table" with every point.
 * Empty periods read "No uses", never a zero bar.
 */
@Component({
  selector: 'obs-chart-series-card',
  standalone: true,
  imports: [CardComponent, PillComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = view();
    <aura-card>
      <article class="series" [attr.aria-labelledby]="headingId()">
        <header class="head">
          <div class="title-block">
            @if (s.context) { <p class="context">{{ s.context }}</p> }
            <h3 [id]="headingId()">{{ s.title }}</h3>
            <p class="meta">{{ s.meta }}</p>
          </div>
          <aura-pill [tone]="s.partial ? 'warning' : s.pill === 'Complete' ? 'success' : 'neutral'">{{ s.pill }}</aura-pill>
        </header>

        <div class="chart-wrap">
          <div class="chart" aria-hidden="true">
            @for (bar of s.bars; track bar.key) {
              <span class="bar" [class.empty]="bar.empty" [style.height.%]="bar.empty ? 100 : bar.height"></span>
            }
          </div>
          <p class="scale">
            <span>{{ s.scale }}</span>
            @if (s.hasGaps) { <span>Gaps = no uses</span> }
          </p>
        </div>

        <dl class="stats">
          @for (stat of s.stats; track stat.label) {
            <div><dt>{{ stat.label }}</dt><dd class="num">{{ stat.value }}</dd></div>
          }
        </dl>

        <details class="table">
          <summary>Show as table</summary>
          <p class="table-note">{{ s.rows.length }} rows: start, end, {{ valueLabel() }}, uses, complete or partial. Times are in your time.</p>
          <aura-table-box [label]="'Points for ' + s.title" maxHeight="320px">
            <table class="aura-table">
              <caption class="sr-only">{{ s.title }}: every point in this period</caption>
              <thead>
                <tr><th scope="col">Start</th><th scope="col">End</th><th scope="col" class="r">{{ valueLabel() }}</th><th scope="col" class="r">Uses</th><th scope="col">Data</th></tr>
              </thead>
              <tbody>
                @for (row of s.rows; track row.key) {
                  <tr><th scope="row">{{ row.start }}</th><td>{{ row.end }}</td><td class="num">{{ row.value }}</td><td class="num">{{ row.uses }}</td><td>{{ row.state }}</td></tr>
                } @empty {
                  <tr><td colspan="5">No points in this period.</td></tr>
                }
              </tbody>
            </table>
          </aura-table-box>
        </details>
      </article>
    </aura-card>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .series { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .head { align-items: flex-start; display: flex; gap: var(--space-3); justify-content: space-between; }
    .title-block { min-width: 0; }
    .context { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    h3 { font: var(--text-card-title); margin: 0; overflow-wrap: anywhere; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 2px 0 0; }
    .chart-wrap { min-width: 0; }
    .chart { align-items: flex-end; background: repeating-linear-gradient(to top, transparent 0, transparent calc(25% - 1px), var(--border) 25%); border-bottom: 2px solid var(--control-border); box-sizing: border-box; display: flex; gap: 2px; height: 128px; overflow: hidden; padding-top: var(--space-2); }
    .bar { background: var(--accent); border-radius: 3px 3px 0 0; flex: 1 1 0; min-height: 2px; min-width: 1px; }
    .bar.empty { background: transparent; min-height: 0; }
    .scale { color: var(--text-muted); display: flex; flex-wrap: wrap; font: var(--text-meta); gap: var(--space-1) var(--space-4); justify-content: space-between; margin: var(--space-2) 0 0; }
    .stats { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(5.5rem, 1fr)); margin: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font-weight: 650; margin: 2px 0 0; }
    .table summary { border-radius: var(--r-sm); color: var(--accent-text); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .table-note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0; }
    @media (pointer: coarse) { .table summary { min-height: 44px; display: flex; align-items: center; } }
    @media (forced-colors: active) { .bar { background: CanvasText; } }
  `],
})
export class ObsChartSeriesCardComponent {
  // Decorator inputs (not input()) so the JIT test renderer can bind them.
  private readonly seriesState = signal<SeriesView | null>(null);
  private readonly unitWordState = signal('Value');
  @Input({ required: true }) set series(value: SeriesView) { this.seriesState.set(value); }
  @Input() set unitWord(value: string) { this.unitWordState.set(value); }
  readonly view = computed(() => this.seriesState() as SeriesView);
  readonly headingId = computed(() => `series-${hash(this.view().key)}`);
  readonly valueLabel = computed(() => this.unitWordState());
}

function hash(value: string): string {
  let result = 2166136261;
  for (const character of value) { result ^= character.codePointAt(0) ?? 0; result = Math.imul(result, 16777619); }
  return (result >>> 0).toString(16);
}
