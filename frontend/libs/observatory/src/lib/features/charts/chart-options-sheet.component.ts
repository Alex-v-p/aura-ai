import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, signal, untracked } from '@angular/core';
import type { AnalyticsAggregation, AnalyticsBucket, AnalyticsGroupBy, AnalyticsMetricDefinition, AnalyticsMetricName } from '@aura/observatory-api-client';
import { AuraInputDirective, ButtonComponent, DrawerComponent, FieldComponent } from '@aura/shared/ui';
import { BUCKET_OPTIONS, aggregationLabel, bucketLabel, groupLabel, metricLabel, unitNote } from './charts-labels';
import { PERIOD_OPTIONS, browserTimeZone, checkCustomRange, type ChartPeriod, type ChartQueryDraft } from './charts-query';

/**
 * Chart options side sheet (OBS-M-09), opened from "Change". Nothing reloads until Show.
 * Value per point and point size sit under Advanced. A bad date range blocks Show; other choices stay.
 */
@Component({
  selector: 'obs-chart-options-sheet',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, DrawerComponent, FieldComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-drawer [open]="isOpen()" title="Chart options" description="Changes apply when you press Show." width="440px" (closed)="closed.emit()">
      <form id="chart-options-form" class="form" (submit)="submit($event)" novalidate>
        <aura-field label="What to measure" for="chart-metric" [help]="metricHelp()">
          <select auraInput id="chart-metric" name="metric" (change)="setMetric($event)">
            @for (option of metricOptions(); track option.metric) {
              <option [value]="option.metric" [selected]="option.metric === draft().metric">{{ label(option.metric) }}</option>
            }
          </select>
        </aura-field>

        <aura-field label="Split into lines by" for="chart-group">
          <select auraInput id="chart-group" name="groupBy" (change)="setGroup($event)">
            @for (group of groupOptions(); track group) {
              <option [value]="group" [selected]="group === draft().groupBy">{{ groupText(group) }}</option>
            }
          </select>
        </aura-field>

        <fieldset class="period">
          <legend>Period</legend>
          <div class="period-options">
            @for (option of periods; track option.value) {
              <label class="radio">
                <input type="radio" name="period" [value]="option.value" [checked]="option.value === draft().period" (change)="setPeriod(option.value)" />
                <span>{{ option.label }}</span>
              </label>
            }
          </div>
          @if (draft().period === 'custom') {
            <div class="dates">
              <aura-field label="From" for="chart-from">
                <input auraInput id="chart-from" name="from" type="datetime-local" [value]="draft().fromLocal"
                  aria-describedby="chart-range-note" [attr.aria-invalid]="rangeError() ? 'true' : null" (input)="setFrom($event)" />
              </aura-field>
              <aura-field label="To" for="chart-to">
                <input auraInput id="chart-to" name="to" type="datetime-local" [value]="draft().toLocal"
                  aria-describedby="chart-range-note" [attr.aria-invalid]="rangeError() ? 'true' : null" (input)="setTo($event)" />
              </aura-field>
            </div>
            @if (rangeError()) {
              <p id="chart-range-note" class="note error" role="alert">{{ rangeError() }}</p>
            } @else {
              <p id="chart-range-note" class="note">Your time ({{ timeZone }}). Up to 31 days.</p>
            }
          }
        </fieldset>

        <details class="advanced">
          <summary>Advanced</summary>
          <div class="advanced-body">
            <aura-field label="Value per point" for="chart-aggregation">
              <select auraInput id="chart-aggregation" name="aggregation" (change)="setAggregation($event)">
                @for (aggregation of aggregationOptions(); track aggregation) {
                  <option [value]="aggregation" [selected]="aggregation === draft().aggregation">{{ aggregationText(aggregation) }}</option>
                }
              </select>
            </aura-field>
            <aura-field label="One point every" for="chart-bucket">
              <select auraInput id="chart-bucket" name="bucket" (change)="setBucket($event)">
                @for (bucket of buckets; track bucket) {
                  <option [value]="bucket" [selected]="bucket === draft().bucket">{{ bucketText(bucket) }}</option>
                }
              </select>
            </aura-field>
          </div>
        </details>
      </form>
      <div drawerFooter class="footer">
        <button auraButton type="button" variant="ghost" (click)="reset()">Reset</button>
        <button auraButton type="submit" variant="primary" form="chart-options-form">Show</button>
      </div>
    </aura-drawer>
  `,
  styles: [`
    :host { display: contents; }
    .form { display: flex; flex-direction: column; gap: var(--space-6); }
    fieldset { border: 0; margin: 0; min-width: 0; padding: 0; }
    legend { color: var(--text); font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .period-options { display: flex; flex-direction: column; gap: var(--space-1); }
    .radio { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; gap: var(--space-3); min-height: 32px; padding: 0 var(--space-2); }
    .radio:hover { background: var(--surface-subtle); }
    .radio input { accent-color: var(--accent); height: 18px; margin: 0; width: 18px; }
    .dates { display: grid; gap: var(--space-3); grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); margin-top: var(--space-3); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; }
    .note.error { color: var(--danger-text); font-weight: 600; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-4); }
    .advanced summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced-body { display: flex; flex-direction: column; gap: var(--space-4); margin-top: var(--space-4); }
    .footer { display: flex; gap: var(--space-3); justify-content: flex-end; width: 100%; }
    @media (pointer: coarse) { .radio { min-height: 44px; } }
  `],
})
export class ObsChartOptionsSheetComponent {
  // Decorator inputs (not input()) so the JIT test renderer can bind them.
  readonly isOpen = signal(false);
  private readonly valueState = signal<ChartQueryDraft | null>(null);
  private readonly defaultsState = signal<ChartQueryDraft | null>(null);
  readonly metricList = signal<ReadonlyArray<AnalyticsMetricDefinition>>([]);
  @Input() set open(value: boolean) { this.isOpen.set(value); }
  @Input({ required: true }) set value(value: ChartQueryDraft) { this.valueState.set(value); }
  @Input({ required: true }) set defaults(value: ChartQueryDraft) { this.defaultsState.set(value); }
  @Input() set metrics(value: ReadonlyArray<AnalyticsMetricDefinition>) { this.metricList.set(value); }
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly apply = new EventEmitter<ChartQueryDraft>();

  readonly periods = PERIOD_OPTIONS;
  readonly buckets = BUCKET_OPTIONS;
  readonly timeZone = browserTimeZone();
  readonly draft = signal<ChartQueryDraft>({ metric: 'operation_duration_ms', groupBy: 'none', aggregation: 'average', bucket: 'auto', period: 'last_7_days', fromLocal: '', toLocal: '' });
  readonly rangeError = signal<string | null>(null);

  /** The chosen measurement is always listed, even when the catalogue is still loading. */
  readonly metricOptions = computed<ReadonlyArray<Pick<AnalyticsMetricDefinition, 'metric'>>>(() => {
    const list = this.metricList();
    const current = this.draft().metric;
    return list.some((item) => item.metric === current) ? list : [{ metric: current }, ...list];
  });
  private readonly definition = computed(() => this.metricList().find((item) => item.metric === this.draft().metric) ?? null);
  readonly groupOptions = computed<ReadonlyArray<AnalyticsGroupBy>>(() => this.withCurrent(this.definition()?.supportedGroupings, this.draft().groupBy));
  readonly aggregationOptions = computed<ReadonlyArray<AnalyticsAggregation>>(() => this.withCurrent(this.definition()?.supportedAggregations, this.draft().aggregation));
  readonly metricHelp = computed(() => { const unit = this.definition()?.unit; return unit ? unitNote(unit) : null; });

  constructor() {
    // Start from what is on screen each time the sheet opens; later page updates don't wipe edits.
    let wasOpen = false;
    effect(() => {
      const open = this.isOpen();
      if (open && !wasOpen) {
        const value = untracked(this.valueState);
        if (value) this.draft.set(value);
        this.rangeError.set(null);
      }
      wasOpen = open;
    });
  }

  label(metric: AnalyticsMetricName): string { return metricLabel(metric); }
  groupText(group: AnalyticsGroupBy): string { return groupLabel(group); }
  aggregationText(aggregation: AnalyticsAggregation): string { return aggregationLabel(aggregation); }
  bucketText(bucket: AnalyticsBucket): string { return bucketLabel(bucket); }

  setMetric(event: Event): void {
    const metric = (event.target as HTMLSelectElement).value as AnalyticsMetricName;
    const definition = this.metricList().find((item) => item.metric === metric);
    this.draft.update((draft) => ({
      ...draft,
      metric,
      groupBy: definition && !definition.supportedGroupings.includes(draft.groupBy) ? definition.supportedGroupings[0] ?? 'none' : draft.groupBy,
      aggregation: definition && !definition.supportedAggregations.includes(draft.aggregation) ? definition.supportedAggregations[0] ?? 'average' : draft.aggregation,
    }));
  }
  setGroup(event: Event): void { this.patch({ groupBy: (event.target as HTMLSelectElement).value as AnalyticsGroupBy }); }
  setAggregation(event: Event): void { this.patch({ aggregation: (event.target as HTMLSelectElement).value as AnalyticsAggregation }); }
  setBucket(event: Event): void { this.patch({ bucket: (event.target as HTMLSelectElement).value as AnalyticsBucket }); }
  setPeriod(period: ChartPeriod): void { this.patch({ period }); this.rangeError.set(null); }
  setFrom(event: Event): void { this.patch({ fromLocal: (event.target as HTMLInputElement).value }); this.rangeError.set(null); }
  setTo(event: Event): void { this.patch({ toLocal: (event.target as HTMLInputElement).value }); this.rangeError.set(null); }
  reset(): void { const defaults = this.defaultsState(); if (defaults) this.draft.set(defaults); this.rangeError.set(null); }

  submit(event: Event): void {
    event.preventDefault();
    const draft = this.draft();
    if (draft.period === 'custom') {
      const range = checkCustomRange(draft.fromLocal, draft.toLocal);
      if ('error' in range) { this.rangeError.set(range.error); return; }
    }
    this.apply.emit(draft);
  }

  private patch(change: Partial<ChartQueryDraft>): void { this.draft.update((draft) => ({ ...draft, ...change })); }
  private withCurrent<T>(list: ReadonlyArray<T> | undefined, current: T): ReadonlyArray<T> {
    const values = list ?? [];
    return values.includes(current) ? values : [current, ...values];
  }
}
