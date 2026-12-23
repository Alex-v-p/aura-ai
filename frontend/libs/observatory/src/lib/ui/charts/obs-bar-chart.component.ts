import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  Input,
  computed,
  inject,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { TableBoxComponent } from '@aura/shared/ui';
import { formatCompactCount, formatCount } from '../obs-format';

/** One bar: a category label and its value. `highlight` paints it in the accent (e.g. today). */
export interface ObsBarDatum {
  readonly label: string;
  readonly value: number;
  readonly highlight?: boolean;
}

export type ObsBarChartTable = 'none' | 'toggle' | 'visible';

export interface ObsBarGeometry {
  readonly label: string;
  readonly valueText: string;
  readonly highlight: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly center: number;
}

const VALUE_ROOM = 20;
const LABEL_ROOM = 22;
const MAX_BAR_WIDTH = 24;
const FALLBACK_WIDTH = 560;

/** Pure layout: one slot per datum, bars capped at 24px, grown from a single baseline. */
export function layoutBars(
  data: readonly ObsBarDatum[],
  width: number,
  height: number,
  format: (value: number) => string,
): ObsBarGeometry[] {
  if (!data.length || width <= 0) return [];
  const plot = Math.max(1, height - VALUE_ROOM - LABEL_ROOM);
  const max = Math.max(1, ...data.map((item) => (Number.isFinite(item.value) ? item.value : 0)));
  const slot = width / data.length;
  const barWidth = Math.max(4, Math.min(MAX_BAR_WIDTH, slot * 0.6));
  return data.map((item, index) => {
    const value = Number.isFinite(item.value) ? Math.max(0, item.value) : 0;
    const barHeight = value === 0 ? 0 : Math.max(2, (value / max) * plot);
    const center = slot * index + slot / 2;
    return {
      label: item.label,
      valueText: format(value),
      highlight: item.highlight === true,
      x: center - barWidth / 2,
      y: VALUE_ROOM + plot - barHeight,
      width: barWidth,
      height: barHeight,
      center,
    };
  });
}

/** "Words per day: Fri 5.1k, Sat 3.2k, Today 8.6k" — the chart's accessible name. */
export function barChartSummary(label: string, data: readonly ObsBarDatum[], format: (value: number) => string): string {
  if (!data.length) return `${label}: no data`;
  return `${label}: ${data.map((item) => `${item.label} ${format(item.value)}`).join(', ')}`;
}

/**
 * Small generic column chart (labels + values) for the Observatory. One series, one hue:
 * accent-subtle bars with the highlighted bar in the accent. The SVG is one image with a
 * summary name; `table` adds an accessible table (always shown or behind "Show as table").
 */
@Component({
  selector: 'obs-bar-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      class="chart"
      role="img"
      [attr.aria-label]="summary()"
      [attr.width]="plotWidth()"
      [attr.height]="heightState()"
      [attr.viewBox]="'0 0 ' + plotWidth() + ' ' + heightState()"
    >
      <line
        class="baseline"
        x1="0"
        [attr.x2]="plotWidth()"
        [attr.y1]="baselineY()"
        [attr.y2]="baselineY()"
      />
      @for (bar of bars(); track $index) {
        <g [class.highlight]="bar.highlight">
          <title>{{ bar.label }}: {{ bar.valueText }}</title>
          <rect
            class="hit"
            [attr.x]="bar.center - slotHalf()"
            y="0"
            [attr.width]="slotHalf() * 2"
            [attr.height]="heightState()"
          />
          @if (bar.height > 0) {
            <rect
              class="bar"
              [attr.x]="bar.x"
              [attr.y]="bar.y"
              [attr.width]="bar.width"
              [attr.height]="bar.height"
              [attr.rx]="bar.height >= 4 ? 4 : 1"
            />
            @if (bar.height > 4) {
              <rect
                class="bar"
                [attr.x]="bar.x"
                [attr.y]="baselineY() - 4"
                [attr.width]="bar.width"
                height="4"
              />
            }
          }
          @if (showValuesState()) {
            <text class="value" [attr.x]="bar.center" [attr.y]="bar.y - 6">{{ bar.valueText }}</text>
          }
          @if ($index % labelEveryState() === 0) {
            <text class="category" [attr.x]="bar.center" [attr.y]="heightState() - 6">{{ bar.label }}</text>
          }
        </g>
      }
    </svg>

    @if (tableState() === 'visible') {
      <ng-container *ngTemplateOutlet="tableTpl" />
    } @else if (tableState() === 'toggle') {
      <details class="table-toggle">
        <summary>{{ tableToggleLabelState() }}</summary>
        <ng-container *ngTemplateOutlet="tableTpl" />
      </details>
    }

    <ng-template #tableTpl>
      <aura-table-box class="table-wrap" [label]="labelState() + ', table'">
        <table class="aura-table">
          <caption class="sr-only">{{ labelState() }}</caption>
          <thead>
            <tr>
              <th scope="col">{{ categoryHeaderState() }}</th>
              <th scope="col" class="num r">{{ valueHeaderState() }}</th>
            </tr>
          </thead>
          <tbody>
            @for (item of dataState(); track $index) {
              <tr>
                <th scope="row">{{ item.label }}</th>
                <td class="num r">{{ formatTableValueState()(item.value) }}</td>
              </tr>
            } @empty {
              <tr><td colspan="2">No data</td></tr>
            }
          </tbody>
        </table>
      </aura-table-box>
    </ng-template>
  `,
  imports: [NgTemplateOutlet, TableBoxComponent],
  styles: [`
    :host { display: block; min-width: 0; }
    .chart { display: block; max-width: 100%; overflow: visible; }
    .baseline { stroke: var(--border); stroke-width: 1; }
    .bar { fill: var(--accent-subtle); }
    .highlight .bar { fill: var(--accent); }
    g:hover .bar { fill: var(--accent-hover); }
    .hit { fill: transparent; }
    .value { fill: var(--text); font: 600 12px var(--font-sans); font-variant-numeric: tabular-nums; text-anchor: middle; }
    .category { fill: var(--text-muted); font: 400 12px var(--font-sans); text-anchor: middle; }
    .table-toggle { margin-top: var(--space-2); }
    .table-toggle > summary { color: var(--accent-text); cursor: pointer; font: var(--text-label); min-height: 24px; padding: 2px 0; width: fit-content; }
    .table-wrap { display: block; margin-top: var(--space-2); max-width: 100%; }
    .table-wrap table { width: 100%; }
    @media (pointer: coarse) { .table-toggle > summary { align-items: center; display: flex; min-height: 44px; } }
    @media (forced-colors: active) {
      .bar, .highlight .bar { fill: CanvasText; }
      .value, .category { fill: CanvasText; }
      .baseline { stroke: CanvasText; }
    }
  `],
})
export class ObsBarChartComponent {
  // Decorator inputs mirrored into signals: vitest renders through JIT, which does not
  // recognise signal inputs (input()) without the Angular compiler transform.
  readonly dataState = signal<readonly ObsBarDatum[]>([]);
  readonly labelState = signal('');
  readonly formatValueState = signal<(value: number) => string>(formatCompactCount);
  readonly formatTableValueState = signal<(value: number) => string>(formatCount);
  readonly showValuesState = signal(true);
  readonly tableState = signal<ObsBarChartTable>('none');
  readonly tableToggleLabelState = signal('Show as table');
  readonly categoryHeaderState = signal('Label');
  readonly valueHeaderState = signal('Value');
  readonly heightState = signal(140);
  /** Show every nth category label (1 = all) when many bars share a narrow chart. */
  readonly labelEveryState = signal(1);

  @Input({ required: true }) set data(value: readonly ObsBarDatum[] | null | undefined) { this.dataState.set(value ?? []); }
  /** Chart name, used as the accessible name prefix and the table caption. */
  @Input({ required: true }) set label(value: string) { this.labelState.set(value); }
  @Input() set formatValue(value: (value: number) => string) { this.formatValueState.set(value); }
  @Input() set formatTableValue(value: (value: number) => string) { this.formatTableValueState.set(value); }
  @Input() set showValues(value: boolean) { this.showValuesState.set(value); }
  @Input() set table(value: ObsBarChartTable) { this.tableState.set(value); }
  @Input() set tableToggleLabel(value: string) { this.tableToggleLabelState.set(value); }
  @Input() set categoryHeader(value: string) { this.categoryHeaderState.set(value); }
  @Input() set valueHeader(value: string) { this.valueHeaderState.set(value); }
  @Input() set height(value: number) { this.heightState.set(value); }
  @Input() set labelEvery(value: number) { this.labelEveryState.set(Math.max(1, Math.round(value) || 1)); }

  private readonly measuredWidth = signal(0);
  readonly plotWidth = computed(() => Math.round(this.measuredWidth() || FALLBACK_WIDTH));
  readonly bars = computed(() => layoutBars(this.dataState(), this.plotWidth(), this.heightState(), this.formatValueState()));
  readonly slotHalf = computed(() => (this.dataState().length ? this.plotWidth() / this.dataState().length / 2 : 0));
  readonly baselineY = computed(() => this.heightState() - LABEL_ROOM);
  readonly summary = computed(() => barChartSummary(this.labelState(), this.dataState(), this.formatValueState()));

  constructor() {
    const host = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width ?? 0;
        if (width > 0) this.measuredWidth.set(width);
      });
      observer.observe(host);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }
}
