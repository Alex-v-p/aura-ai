import { ChangeDetectionStrategy, Component, Input, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { WorkflowMonitoringSnapshot } from '@aura/observatory-api-client';
import { PillComponent, TableBoxComponent } from '@aura/shared/ui';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import { componentWord, failureRows, outcomeTone, outcomeWord, seriesView, stepWord } from './automations-view';

/**
 * Automations detail sections (OBS-M-06): Over time, Failed steps, Recent assistant runs (links
 * to the run and its steps), the honest gaps, and technical details.
 */
@Component({
  selector: 'obs-automations-details',
  standalone: true,
  imports: [RouterLink, PillComponent, TableBoxComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="block" aria-labelledby="automations-trends-title">
      <h2 id="automations-trends-title">Over time</h2>
      <div class="series-grid">
        @for (series of series(); track series.key) {
          <article class="series" [attr.aria-label]="series.name">
            <div class="series-head"><h3>{{ series.name }}</h3><span class="sub">{{ series.unit }}</span></div>
            <div class="chart" role="img" [attr.aria-label]="series.summary">
              @for (bar of series.bars; track bar.key) {
                <span class="bar" [class.missing]="bar.missing" [style.height.%]="bar.missing ? 100 : bar.percent"></span>
              } @empty {
                <span class="sub none">No points</span>
              }
            </div>
            @if (series.bars.length) {
              <div class="axis sub" aria-hidden="true"><span>{{ series.firstLabel }}</span><span>{{ series.lastLabel }}</span></div>
            }
            <details class="as-table">
              <summary>Show as table</summary>
              <aura-table-box [label]="series.name + ' over time'" maxHeight="320px">
                <table class="aura-table">
                  <thead><tr><th scope="col">Start</th><th scope="col">End</th><th scope="col" class="r">Value</th><th scope="col" class="r">Steps</th><th scope="col">Recorded</th></tr></thead>
                  <tbody>
                    @for (row of series.rows; track row.key) {
                      <tr><th scope="row">{{ row.start }}</th><td>{{ row.end }}</td><td class="r num">{{ row.value }}</td><td class="r num">{{ row.count }}</td><td>{{ row.state }}</td></tr>
                    } @empty {
                      <tr><td colspan="5" class="sub">No points are available.</td></tr>
                    }
                  </tbody>
                </table>
              </aura-table-box>
            </details>
          </article>
        } @empty {
          <p class="sub">No numbers over time were reported for this period.</p>
        }
      </div>
    </section>

    <section class="block" aria-labelledby="automations-failures-title">
      <div class="head"><h2 id="automations-failures-title">Failed steps</h2><span class="sub">{{ failureTotal() }} in this period</span></div>
      <aura-table-box class="wide-only" label="Failed steps" maxHeight="360px">
        <table class="aura-table">
          <thead><tr><th scope="col">Part of Aura</th><th scope="col">Step</th><th scope="col">Kind of error</th><th scope="col" class="r">Count</th></tr></thead>
          <tbody>
            @for (row of failures(); track row.key) {
              <tr><th scope="row">{{ row.part }}</th><td>{{ row.step }}</td><td>{{ row.error }}</td><td class="r num">{{ row.count }}</td></tr>
            } @empty {
              <tr><td colspan="4" class="sub">No failed steps in this period.</td></tr>
            }
          </tbody>
        </table>
      </aura-table-box>
      <ul class="cards phone-only" aria-label="Failed steps">
        @for (row of failures(); track row.key) {
          <li><strong>{{ row.part }} · {{ row.step }}</strong><span class="sub">{{ row.error }} · {{ row.count }}</span></li>
        } @empty {
          <li class="sub">No failed steps in this period.</li>
        }
      </ul>
      <p class="gap"><strong>Error messages</strong> <aura-pill tone="neutral" [dot]="false">Not collected yet</aura-pill> <span class="sub">Only the kind of error is recorded, not what the error said.</span></p>
    </section>

    <section class="block" aria-labelledby="automations-runs-title">
      <h2 id="automations-runs-title">Recent assistant runs</h2>
      <p class="sub">Open one to see what happened, step by step</p>
      <aura-table-box class="wide-only" label="Recent assistant runs">
        <table class="aura-table">
          <thead><tr><th scope="col">When</th><th scope="col">Step</th><th scope="col">Result</th><th scope="col">Open</th></tr></thead>
          <tbody>
            @for (run of runs(); track run.runId + run.traceId) {
              <tr>
                <th scope="row">{{ when(run.observedAt) }}</th>
                <td>{{ componentWord(run.component) }} · {{ stepWord(run.operation) }}</td>
                <td><aura-pill [tone]="outcomeTone(run.outcome)">{{ outcomeWord(run.outcome) }}</aura-pill></td>
                <td>
                  <a [routerLink]="['/problems', run.runId]">Open run</a> ·
                  <a [routerLink]="['/problems', run.runId, 'steps']">Open steps</a>
                </td>
              </tr>
            } @empty {
              <tr><td colspan="4" class="sub">No runs you can open in this period.</td></tr>
            }
          </tbody>
        </table>
      </aura-table-box>
      <ul class="cards phone-only" aria-label="Recent assistant runs">
        @for (run of runs(); track run.runId + run.traceId) {
          <li>
            <span class="card-row"><strong>{{ when(run.observedAt) }} · {{ componentWord(run.component) }}</strong><aura-pill [tone]="outcomeTone(run.outcome)">{{ outcomeWord(run.outcome) }}</aura-pill></span>
            <span><a [routerLink]="['/problems', run.runId]">Open run</a> · <a [routerLink]="['/problems', run.runId, 'steps']">Open steps</a></span>
          </li>
        } @empty {
          <li class="sub">No runs you can open in this period.</li>
        }
      </ul>
      <p class="gap">
        <strong>Which workflow a run belongs to</strong> <aura-pill tone="neutral" [dot]="false">Not tracked yet</aura-pill>
        <span class="sub">The Observatory doesn't record workflow names. To see one workflow's run history, open it in Aura's Workflows page.</span>
      </p>
    </section>

    <details class="technical">
      <summary>Show technical details</summary>
      <ul>
        <li>Snapshot {{ utc(snapshotState()?.snapshotAt) }} · newest record {{ utc(snapshotState()?.freshness?.latestObservedAt) }}{{ lag() }}</li>
        <li>Looked through {{ count(snapshotState()?.limits?.scannedRows) }} of at most {{ count(snapshotState()?.limits?.maximumScannedRows) }} records · {{ count(snapshotState()?.limits?.returnedSeries) }} lines and {{ count(snapshotState()?.limits?.returnedPoints) }} points returned.</li>
        <li>Source data: {{ snapshotState()?.freshness?.state }} · capture policy <code>{{ snapshotState()?.capturePolicy }}</code></li>
        @if (snapshotState()?.partialReasons?.length) { <li>Partial reasons: <code>{{ snapshotState()?.partialReasons?.join(', ') }}</code></li> }
        @if (snapshotState()?.unavailableSignals?.length) { <li>Unavailable signals: <code>{{ snapshotState()?.unavailableSignals?.join(', ') }}</code></li> }
        <li>Raw measurements: <code>{{ rawMetrics() }}</code></li>
        @for (run of runs(); track run.runId + run.traceId) {
          <li>Run <code>{{ run.runId }}</code> · trace <code>{{ run.traceId }}</code>@if (run.errorClass) { · <code>{{ run.errorClass }}</code> }</li>
        }
      </ul>
    </details>
  `,
  styles: [`
    :host { display: grid; gap: var(--space-8); min-width: 0; }
    .block { display: grid; gap: var(--space-3); min-width: 0; }
    .head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
    h2 { font: var(--text-card-title); margin: 0; }
    h3 { font: var(--text-label); margin: 0; }
    .sub { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .series-grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr)); }
    .series { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: grid; gap: var(--space-2); min-width: 0; padding: var(--space-4); }
    .series-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    .chart { align-items: end; border-bottom: 1px solid var(--control-border); display: flex; gap: 2px; height: 96px; overflow: hidden; }
    .bar { background: var(--accent); border-radius: 2px 2px 0 0; flex: 1; min-width: 2px; }
    .bar.missing { background: repeating-linear-gradient(135deg, var(--surface-subtle) 0 4px, transparent 4px 8px); }
    .none { margin: auto; }
    .axis { display: flex; justify-content: space-between; }
    .as-table summary, .technical summary { color: var(--text-muted); cursor: pointer; font: var(--text-label); min-height: 24px; }
    .as-table aura-table-box { margin-top: var(--space-2); }
    .cards { display: none; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .cards li { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); display: grid; gap: var(--space-1); padding: var(--space-3); }
    .card-row { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); justify-content: space-between; }
    .gap { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; }
    .gap .sub { flex-basis: 100%; }
    a { color: var(--accent-text, var(--accent)); display: inline-block; min-height: 24px; padding: 2px 0; }
    .technical { color: var(--text-muted); font: var(--text-meta); }
    .technical ul { display: grid; gap: var(--space-1); margin: var(--space-2) 0 0; padding-left: var(--space-4); }
    code { font-family: var(--font-mono); overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .wide-only { display: none; }
      .cards.phone-only { display: grid; }
    }
  `],
})
export class ObsAutomationsDetailsComponent {
  /** Decorator input (not `input()`): the vitest JIT renderer only binds decorator metadata. */
  @Input({ required: true }) set snapshot(value: WorkflowMonitoringSnapshot) { this.snapshotState.set(value); }
  readonly snapshotState = signal<WorkflowMonitoringSnapshot | null>(null);

  readonly series = computed(() => (this.snapshotState()?.series ?? []).map(seriesView));
  readonly failures = computed(() => failureRows(this.snapshotState()?.failureBreakdowns ?? []));
  readonly failureTotal = computed(() => formatCount((this.snapshotState()?.failureBreakdowns ?? []).reduce((sum, item) => sum + item.count, 0)));
  readonly runs = computed(() => this.snapshotState()?.recentCorrelations ?? []);
  readonly rawMetrics = computed(() => {
    const snapshot = this.snapshotState();
    if (!snapshot) return '';
    return [...new Set([...snapshot.lifecycleCounts.map((i) => i.metric), ...snapshot.latencySummaries.map((i) => i.metric), ...snapshot.series.map((i) => i.metric)])].join(', ');
  });
  readonly lag = computed(() => {
    const lag = this.snapshotState()?.freshness.lagMs ?? null;
    return lag === null ? '' : ` (${Math.round(lag / 1000)} s behind)`;
  });

  readonly componentWord = componentWord;
  readonly stepWord = stepWord;
  readonly outcomeWord = outcomeWord;
  readonly outcomeTone = outcomeTone;

  when(iso: string): string {
    return formatClockTime(iso);
  }

  count(value: number | null | undefined): string {
    return formatCount(value);
  }

  utc(iso: string | null | undefined): string {
    if (!iso) return 'not known';
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? 'not known' : `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
  }
}
