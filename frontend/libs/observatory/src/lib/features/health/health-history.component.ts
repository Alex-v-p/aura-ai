import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { ButtonComponent, PillComponent, SkeletonComponent, TableBoxComponent } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { ObsBarChartComponent } from '../../ui/charts/obs-bar-chart.component';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import { historyTrend, historyTrendBars, selfMonitoringDuration, stateLabel, stateTone } from './health-technical-format';

/** "Health history, recent snapshots" (OBS-H-20): backlog trend plus the snapshot table. */
@Component({
  selector: 'obs-health-history',
  standalone: true,
  imports: [ButtonComponent, PillComponent, SkeletonComponent, TableBoxComponent, ObsBarChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="history">
      <summary>Health history, recent snapshots</summary>
      <div class="body">
        <div class="bar">
          <p class="meta">Each row is one health snapshot the Observatory took of itself.</p>
          <button
            auraButton
            type="button"
            size="sm"
            icon="refresh"
            [busy]="history().state === 'loading'"
            [disabled]="history().state === 'loading'"
            (click)="store.refreshHealthHistory()"
          >Refresh history</button>
        </div>

        @switch (history().state) {
          @case ('loading') {
            <p class="meta" role="status">Loading recent health snapshots…</p>
            <aura-skeleton variant="row" [count]="3" />
          }
          @case ('error') {
            <p class="notice" role="alert">
              Health history is unavailable.
              <button auraButton type="button" size="sm" (click)="store.refreshHealthHistory()">Retry history</button>
            </p>
          }
          @case ('stale') {
            <p class="notice" role="status">
              Showing the last known health history while the service catches up.
              <button auraButton type="button" size="sm" (click)="store.refreshHealthHistory()">Retry</button>
            </p>
          }
          @case ('empty') {
            <p class="empty" role="status">No health snapshots have been recorded yet.</p>
          }
        }

        @if (history().page; as page) {
          @if (page.items.length) {
            <div class="trend">
              <div class="row">
                <h4>Backlog trend</h4>
                <span class="meta">Latest {{ latestBacklog() }} waiting</span>
              </div>
              <p class="meta">Newest on the left. One bar per snapshot.</p>
              <obs-bar-chart
                [data]="trendBars()"
                label="Waiting receipts per health snapshot, newest first"
                [height]="110"
                [labelEvery]="3"
                [showValues]="false"
                categoryHeader="Snapshot"
                valueHeader="Waiting"
              />
            </div>

            <aura-table-box label="Recent health snapshots">
              <table class="aura-table">
                <caption class="sr-only">Observatory health snapshots, newest first</caption>
                <thead>
                  <tr>
                    <th scope="col">Observed</th>
                    <th scope="col">State</th>
                    <th scope="col" class="r">Intake lag</th>
                    <th scope="col" class="r">Backlog</th>
                    <th scope="col" class="r">Heartbeat age</th>
                    <th scope="col" class="r">Visibility lag</th>
                  </tr>
                </thead>
                <tbody>
                  @for (item of page.items; track item.snapshotId) {
                    <tr>
                      <th scope="row" class="num">{{ clock(item.observedAt) }}</th>
                      <td><aura-pill [tone]="tone(item.state)">{{ label(item.state) }}</aura-pill></td>
                      <td class="num r">{{ duration(item.intakeLagMs) }}</td>
                      <td class="num r">{{ count(item.backlogCount) }}</td>
                      <td class="num r">{{ duration(item.workerHeartbeatAgeMs) }}</td>
                      <td class="num r">{{ count(item.visibilityLagCount) }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </aura-table-box>
          }
          <p class="meta footnote">
            Showing {{ count(page.items.length) }} recent snapshots, newest first.
            Updated {{ clock(page.snapshotAt) }}. Only timings and counts are stored.
          </p>
        }
      </div>
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .history > summary { color: var(--text); cursor: pointer; font: var(--text-label); min-height: 24px; padding: 4px 0; width: fit-content; }
    .body { display: flex; flex-direction: column; gap: var(--space-3); margin-top: var(--space-3); min-width: 0; }
    .bar, .row { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    h4 { color: var(--text); font: var(--text-label); margin: 0; }
    .trend { display: flex; flex-direction: column; gap: var(--space-2); min-width: 0; }
    .notice { align-items: center; background: var(--warning-surface); border-radius: var(--r-sm); color: var(--warning-text); display: flex; flex-wrap: wrap; gap: var(--space-2); margin: 0; padding: 10px 12px; }
    .empty { background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text-muted); margin: 0; padding: 10px 12px; }
    @media (pointer: coarse) { .history > summary { align-items: center; display: flex; min-height: 44px; } }
  `],
})
export class ObsHealthHistoryComponent {
  readonly store = inject(ObservatoryStore);
  readonly history = this.store.healthHistory;
  readonly trend = computed(() => historyTrend(this.history().page));
  readonly trendBars = computed(() => historyTrendBars(this.history().page));
  readonly latestBacklog = computed(() => formatCount(this.trend()[0]?.backlogCount ?? 0));

  readonly clock = (iso: string | null) => formatClockTime(iso);
  readonly count = formatCount;
  readonly duration = selfMonitoringDuration;
  readonly label = stateLabel;
  readonly tone = stateTone;
}
