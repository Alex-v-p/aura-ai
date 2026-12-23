import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import { ButtonComponent, TableBoxComponent } from '@aura/shared/ui';
import { formatCount, formatPercent } from '../obs-format';

/** One bucket of the pass-rate line, oldest first. `passRate` is 0…1 or null (no pass/fail data). */
export interface ObsTrendPoint {
  readonly at: string;
  readonly passRate: number | null;
  readonly passed?: number;
  readonly failed?: number;
  readonly inconclusive?: number;
}

export type ObsTrendBucket = 'day' | 'week';

/** Y domain in ratio units: floor to the 5% step below the minimum (with headroom), top 100%. */
export function trendDomain(points: ReadonlyArray<ObsTrendPoint>): { readonly min: number; readonly max: number } {
  const values = points.map((point) => point.passRate).filter((value): value is number => value !== null && Number.isFinite(value));
  if (!values.length) return { min: 0, max: 1 };
  const lowest = Math.min(...values);
  const min = Math.max(0, Math.floor((lowest * 100 - 5) / 5) * 5) / 100;
  return { min: Math.min(min, 0.95), max: 1 };
}

/** Indices of consecutive non-null points; a null point splits the line (a gap, never a zero). */
export function trendSegments(points: ReadonlyArray<ObsTrendPoint>): ReadonlyArray<ReadonlyArray<number>> {
  const segments: number[][] = [];
  let current: number[] = [];
  points.forEach((point, index) => {
    if (point.passRate === null || !Number.isFinite(point.passRate)) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push(index);
    }
  });
  if (current.length) segments.push(current);
  return segments;
}

export function trendDateLabel(iso: string, bucket: ObsTrendBucket): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return 'Unknown date';
  const day = at.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return bucket === 'week' ? `Week of ${day}` : day;
}

/** "Pass rate, last 8 days: 93, 94, no data, 92 percent. Latest 92%." */
export function trendSummary(label: string, points: ReadonlyArray<ObsTrendPoint>, bucket: ObsTrendBucket): string {
  if (!points.length) return `${label}: no check runs in this period.`;
  const unit = bucket === 'week' ? (points.length === 1 ? 'week' : 'weeks') : points.length === 1 ? 'day' : 'days';
  const values = points.map((point) => (point.passRate === null ? 'no data' : String(Math.round(point.passRate * 100)))).join(', ');
  const latest = [...points].reverse().find((point) => point.passRate !== null);
  const tail = latest ? ` Latest ${formatPercent(latest.passRate)}.` : '';
  return `${label}, last ${points.length} ${unit}: ${values} percent.${tail}`;
}

let nextTrendId = 0;

/**
 * Pass rate over time (Quality, OBS-Q-01): a thin accent line with dots, the latest point labelled,
 * a crosshair tooltip on hover, and a "Show as table" fallback. role="img" carries the full
 * summary for screen readers. Tokens only.
 */
@Component({
  selector: 'obs-trend-chart',
  standalone: true,
  imports: [ButtonComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!pointList().length) {
      <p class="empty">No check runs in this period.</p>
    } @else {
      <div class="chart">
        <div
          class="plot"
          role="img"
          [attr.aria-label]="summary()"
          [attr.aria-describedby]="describedBy()"
          (pointermove)="onPointer($event)"
          (pointerleave)="hover.set(null)"
        >
          <svg class="lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
            <line class="grid" x1="0" x2="100" y1="0" y2="0" />
            <line class="grid" x1="0" x2="100" y1="100" y2="100" />
            @for (path of paths(); track $index) {
              <polyline class="line" [attr.points]="path" />
            }
            @if (hoverPoint(); as point) {
              <line class="cross" [attr.x1]="point.x" [attr.x2]="point.x" y1="0" y2="100" />
            }
          </svg>
          @for (point of plotted(); track point.index) {
            @if (point.y !== null) {
              <span
                class="dot"
                aria-hidden="true"
                [class.latest]="point.latest"
                [class.on]="hover() === point.index"
                [style.left.%]="point.x"
                [style.top.%]="point.y"
              ></span>
            }
          }
          @if (latestPoint(); as latest) {
            <span class="value-label num" aria-hidden="true" [style.top.%]="latest.y" [class.below]="(latest.y ?? 0) < 25">
              {{ latest.value }}
            </span>
          }
          @if (hoverPoint(); as point) {
            <span class="tip" aria-hidden="true" [style.left.%]="point.x" [class.flip]="point.x > 50">
              <b class="num">{{ point.value }}</b>
              <span>{{ point.date }}</span>
              @if (point.counts) { <span class="num">{{ point.counts }}</span> }
            </span>
          }
        </div>
        <div class="axis" aria-hidden="true">
          <span>{{ firstLabel() }}</span>
          <span>Latest</span>
        </div>
        <div class="foot">
          <span class="scale">Scale {{ scaleText() }}</span>
          <button
            auraButton
            variant="ghost"
            size="sm"
            type="button"
            [attr.aria-expanded]="showTable()"
            [attr.aria-controls]="tableId"
            (click)="showTable.set(!showTable())"
          >
            {{ showTable() ? 'Hide table' : 'Show as table' }}
          </button>
        </div>
        @if (showTable()) {
          <div [id]="tableId">
            <aura-table-box [label]="labelText()">
              <table class="aura-table">
                <caption class="sr-only">{{ labelText() }} by {{ bucketKind() === 'week' ? 'week' : 'day' }}</caption>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col" class="num">Pass rate</th>
                    @if (hasCounts()) {
                      <th scope="col" class="num">Passed</th>
                      <th scope="col" class="num">Failed</th>
                      <th scope="col" class="num">Not sure</th>
                    }
                  </tr>
                </thead>
                <tbody>
                  @for (row of rows(); track row.at) {
                    <tr>
                      <th scope="row">{{ row.date }}</th>
                      <td class="num">{{ row.value }}</td>
                      @if (hasCounts()) {
                        <td class="num">{{ row.passed }}</td>
                        <td class="num">{{ row.failed }}</td>
                        <td class="num">{{ row.inconclusive }}</td>
                      }
                    </tr>
                  }
                </tbody>
              </table>
            </aura-table-box>
          </div>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .empty { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .chart { display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .plot { position: relative; height: 120px; margin: 8px 40px 8px 6px; touch-action: pan-y; }
    .lines { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
    .grid { stroke: var(--border); stroke-width: 1; vector-effect: non-scaling-stroke; }
    .line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
    .cross { stroke: var(--text-muted); stroke-width: 1; stroke-dasharray: 2 3; vector-effect: non-scaling-stroke; }
    .dot { position: absolute; width: 8px; height: 8px; margin: -4px 0 0 -4px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 0 2px var(--surface); pointer-events: none; }
    .dot.latest { width: 12px; height: 12px; margin: -6px 0 0 -6px; }
    .dot.on { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
    .value-label { position: absolute; right: -40px; transform: translateY(-130%); font: var(--text-label); color: var(--text); width: 36px; text-align: right; pointer-events: none; }
    .value-label.below { transform: translateY(30%); }
    .tip { position: absolute; top: 0; transform: translate(8px, -4px); z-index: 1; display: flex; flex-direction: column; gap: 2px; padding: 6px 8px; background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--r-sm); box-shadow: var(--shadow-md); font: var(--text-meta); color: var(--text-muted); white-space: nowrap; max-width: min(200px, 70vw); overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
    .tip.flip { transform: translate(calc(-100% - 8px), -4px); }
    .tip b { color: var(--text); font: var(--text-label); }
    .axis, .foot { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); color: var(--text-muted); font: var(--text-meta); }
    .axis { margin: 0 40px 0 6px; }
    .foot { flex-wrap: wrap; }
    .num { font-variant-numeric: tabular-nums; }
  `],
})
export class ObsTrendChartComponent {
  /** Decorator inputs backed by signals: the vitest JIT renderer only binds decorator inputs. */
  @Input({ required: true }) set points(value: ReadonlyArray<ObsTrendPoint>) { this.pointsState.set(value ?? []); }
  get points(): ReadonlyArray<ObsTrendPoint> { return this.pointsState(); }
  @Input() set label(value: string) { this.labelState.set(value || 'Pass rate'); }
  get label(): string { return this.labelState(); }
  @Input() set bucket(value: ObsTrendBucket) { this.bucketState.set(value ?? 'day'); }
  get bucket(): ObsTrendBucket { return this.bucketState(); }
  @Input() set headingId(value: string | null) { this.headingIdState.set(value ?? null); }
  get headingId(): string | null { return this.headingIdState(); }

  private readonly pointsState = signal<ReadonlyArray<ObsTrendPoint>>([]);
  private readonly labelState = signal('Pass rate');
  private readonly bucketState = signal<ObsTrendBucket>('day');
  private readonly headingIdState = signal<string | null>(null);
  readonly pointList = this.pointsState.asReadonly();
  readonly labelText = this.labelState.asReadonly();
  readonly bucketKind = this.bucketState.asReadonly();
  readonly describedBy = this.headingIdState.asReadonly();

  readonly showTable = signal(false);
  readonly hover = signal<number | null>(null);
  readonly tableId = `obs-trend-table-${nextTrendId++}`;

  readonly domain = computed(() => trendDomain(this.pointList()));
  readonly summary = computed(() => trendSummary(this.labelText(), this.pointList(), this.bucketKind()));
  readonly scaleText = computed(() => `${Math.round(this.domain().min * 100)}–${Math.round(this.domain().max * 100)}%`);

  readonly plotted = computed(() => {
    const points = this.pointList();
    const { min, max } = this.domain();
    const span = max - min || 1;
    const lastScored = points.map((point) => point.passRate !== null).lastIndexOf(true);
    return points.map((point, index) => {
      const x = points.length === 1 ? 50 : (index / (points.length - 1)) * 100;
      const y = point.passRate === null ? null : (1 - (Math.min(max, Math.max(min, point.passRate)) - min) / span) * 100;
      const hasCounts = point.passed !== undefined || point.failed !== undefined;
      return {
        index,
        x,
        y,
        latest: index === lastScored,
        value: point.passRate === null ? 'No data' : formatPercent(point.passRate),
        date: trendDateLabel(point.at, this.bucketKind()),
        counts: hasCounts ? `${formatCount(point.passed ?? 0)} passed · ${formatCount(point.failed ?? 0)} failed` : null,
      };
    });
  });

  readonly paths = computed(() => {
    const plotted = this.plotted();
    return trendSegments(this.pointList())
      .filter((segment) => segment.length > 1)
      .map((segment) => segment.map((index) => `${plotted[index].x},${plotted[index].y}`).join(' '));
  });

  readonly latestPoint = computed(() => this.plotted().find((point) => point.latest) ?? null);
  readonly hoverPoint = computed(() => {
    const index = this.hover();
    return index === null ? null : this.plotted()[index] ?? null;
  });

  readonly firstLabel = computed(() => {
    const count = this.pointList().length;
    if (count <= 1) return trendDateLabel(this.pointList()[0]?.at ?? '', this.bucketKind());
    const unit = this.bucketKind() === 'week' ? 'weeks' : 'days';
    return `${count - 1} ${count - 1 === 1 ? unit.slice(0, -1) : unit} before`;
  });

  readonly hasCounts = computed(() => this.pointList().some((point) => point.passed !== undefined || point.failed !== undefined));
  readonly rows = computed(() => [...this.pointList()].reverse().map((point) => ({
    at: point.at,
    date: trendDateLabel(point.at, this.bucketKind()),
    value: point.passRate === null ? 'No data' : formatPercent(point.passRate),
    passed: formatCount(point.passed ?? null),
    failed: formatCount(point.failed ?? null),
    inconclusive: formatCount(point.inconclusive ?? null),
  })));

  onPointer(event: PointerEvent): void {
    const target = event.currentTarget as HTMLElement | null;
    const count = this.pointList().length;
    if (!target || count === 0) return;
    const box = target.getBoundingClientRect();
    if (box.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    this.hover.set(count === 1 ? 0 : Math.round(ratio * (count - 1)));
  }
}
