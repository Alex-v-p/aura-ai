import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ButtonComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TableBoxComponent } from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import { ObsHealthHistoryComponent } from './health-history.component';
import {
  latencyTriple,
  rejectionReasonLabel,
  selfMonitoringDuration,
  stateLabel,
  stateMessage,
  stateTone,
  type SelfMonitoringState,
} from './health-technical-format';

/**
 * "Show technical details" (OBS-H-19): how the Observatory itself is doing, from the
 * ObservatoryStore snapshot. Holds every metric of the old Overview page.
 */
@Component({
  selector: 'obs-health-technical-details',
  standalone: true,
  imports: [ButtonComponent, PillComponent, SkeletonComponent, StatusMessageComponent, TableBoxComponent, ObsHealthHistoryComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="tech" (toggle)="onToggle($event)">
      <summary>{{ open() ? 'Hide technical details' : 'Show technical details' }}</summary>
      <div class="body">
        @if (snapshot().state === 'loading') {
          <p class="meta" role="status">Loading the Observatory's own health…</p>
          <aura-skeleton variant="card" [count]="2" />
        } @else if (snapshot().state === 'error' || !health()) {
          <aura-status-message tone="warning" title="Self-monitoring is unavailable">
            <p class="msg">
              {{ snapshot().state === 'error' ? 'The Observatory did not send its health snapshot.' : 'The latest overview has no health snapshot yet.' }}
            </p>
            <button auraButton type="button" size="sm" icon="refresh" (click)="store.load()">Retry health snapshot</button>
          </aura-status-message>
        }

        @if (snapshot().state === 'stale' || snapshot().state === 'disconnected') {
          <aura-status-message tone="warning">
            <p class="msg">{{ snapshot().error ?? 'Showing the last known snapshot.' }}</p>
          </aura-status-message>
        }
        @if (snapshot().partial) {
          <aura-status-message tone="info" title="Some numbers couldn't be refreshed">
            <p class="msg">Not refreshed: {{ snapshot().resourceErrors.join(', ') }}.</p>
          </aura-status-message>
        }

        @if (overview(); as overview) {
          <div class="intro">
            <p>
              How the Observatory itself is doing (self-monitoring), not Aura's answers.
              @if (health(); as health) { Snapshot from {{ clock(health.observedAt) }}. }
            </p>
            <p class="state">
              <aura-pill [tone]="tone(systemState())">{{ label(systemState()) }}</aura-pill>
              <span class="meta">{{ message(systemState()) }}</span>
            </p>
          </div>

          <div class="groups">
            @if (health(); as health) {
              <section class="group" aria-labelledby="tech-freshness">
                <h3 id="tech-freshness">Freshness</h3>
                <dl>
                  <div><dt>Intake lag</dt><dd class="num">{{ duration(health.intakeLagMs) }}</dd></div>
                  <div><dt>Query freshness lag</dt><dd class="num">{{ duration(health.queryFreshnessLagMs) }}</dd></div>
                  <div><dt>Visibility watermark</dt><dd class="num">{{ count(health.visibilityWatermark) }} records</dd></div>
                  <div><dt>Visibility lag</dt><dd class="num">{{ count(health.visibilityLagCount) }} records</dd></div>
                </dl>
              </section>
              <section class="group" aria-labelledby="tech-backlog">
                <h3 id="tech-backlog">Backlog</h3>
                <dl>
                  <div><dt>Pending receipts</dt><dd class="num">{{ count(health.backlogCount) }}</dd></div>
                  <div><dt>Oldest pending</dt><dd class="num">{{ health.backlogCount ? duration(health.oldestBacklogAgeMs) : 'None' }}</dd></div>
                  <div><dt>Worker heartbeat age</dt><dd class="num">{{ duration(health.workerHeartbeatAgeMs) }}</dd></div>
                  <div><dt>Last heartbeat</dt><dd class="num">{{ health.workerHeartbeatAt ? clock(health.workerHeartbeatAt) : 'Not reported' }}</dd></div>
                </dl>
              </section>
              <section class="group" aria-labelledby="tech-latency">
                <h3 id="tech-latency">Storage and query speed</h3>
                <dl>
                  <div><dt>Storage latest / P50 / P95</dt><dd class="num">{{ latency(health.storageLatency) }}</dd></div>
                  <div><dt>Query latest / P50 / P95</dt><dd class="num">{{ latency(health.queryLatency) }}</dd></div>
                  <div><dt>Storage samples</dt><dd class="num">{{ count(health.storageLatency.sampleCount) }}</dd></div>
                  <div><dt>Query samples</dt><dd class="num">{{ count(health.queryLatency.sampleCount) }}</dd></div>
                </dl>
              </section>
            }
            <section class="group" aria-labelledby="tech-ingest">
              <h3 id="tech-ingest">Saving incoming data</h3>
              <dl>
                <div>
                  <dt>Intake state</dt>
                  <dd><aura-pill [tone]="tone(overview.ingest.state)">{{ label(overview.ingest.state) }}</aura-pill></dd>
                </div>
                <div><dt>Storage failures, all time</dt><dd class="num">{{ count(overview.ingest.counts.storageFailure) }}</dd></div>
                <div><dt>Accepted, all time</dt><dd class="num">{{ count(overview.ingest.counts.accepted) }}</dd></div>
                <div><dt>Duplicates, all time</dt><dd class="num">{{ count(overview.ingest.counts.duplicate) }}</dd></div>
                <div><dt>Rejected, all time</dt><dd class="num">{{ count(overview.ingest.counts.rejected) }}</dd></div>
                <div><dt>Malformed, all time</dt><dd class="num">{{ count(overview.ingest.counts.malformed) }}</dd></div>
                <div><dt>Observations stored</dt><dd class="num">{{ count(overview.observationCount) }}</dd></div>
                <div><dt>Runs stored</dt><dd class="num">{{ count(overview.runCount) }}</dd></div>
              </dl>
            </section>
          </div>

          <div class="live">
            @if (liveStopped()) {
              <span class="meta">Live updates stopped.</span>
              <button auraButton type="button" size="sm" icon="refresh" (click)="store.reconnectLive()">Reconnect live updates</button>
            } @else {
              <aura-pill tone="success">Live updates on</aura-pill>
              <span class="meta">If live updates stop, a "Reconnect live updates" button shows here.</span>
            }
          </div>

          @if (health(); as health) {
            <details class="sub">
              <summary>Rejection reasons {{ rejectedTotal() }}</summary>
              <div class="sub-body">
                <p class="meta">Messages the Observatory refused in this snapshot. Only the reason is kept, never what the message said.</p>
                <aura-table-box label="Refused messages by reason">
                  <table class="aura-table">
                    <caption class="sr-only">Refused messages by reason</caption>
                    <thead><tr><th scope="col">Reason</th><th scope="col" class="r">Count</th></tr></thead>
                    <tbody>
                      @for (item of health.rejectionReasons; track item.reason) {
                        <tr>
                          <th scope="row">{{ reasonLabel(item.reason) }} <span class="code">{{ item.reason }}</span></th>
                          <td class="num r">{{ count(item.count) }}</td>
                        </tr>
                      } @empty {
                        <tr><td colspan="2">No refused messages in this snapshot.</td></tr>
                      }
                    </tbody>
                  </table>
                </aura-table-box>
              </div>
            </details>
          }
        }

        <obs-health-history />
      </div>
    </details>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tech { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); padding: 4px 20px; }
    .tech > summary { color: var(--text); cursor: pointer; font: var(--text-label); min-height: 44px; display: flex; align-items: center; }
    .body { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; padding: 4px 0 20px; }
    .intro { display: flex; flex-direction: column; gap: var(--space-2); }
    .intro p { margin: 0; }
    .state { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .msg { margin: 0 0 var(--space-2); }
    .groups { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .group { background: var(--surface-subtle); border-radius: var(--r-md); min-width: 0; padding: 14px 16px; }
    h3 { color: var(--text); font: var(--text-label); margin: 0 0 10px; }
    dl { display: grid; gap: 10px 16px; grid-template-columns: repeat(2, minmax(0, 1fr)); margin: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { color: var(--text); font-weight: 600; margin: 2px 0 0; overflow-wrap: anywhere; }
    .live { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .sub > summary { color: var(--text); cursor: pointer; font: var(--text-label); min-height: 24px; padding: 4px 0; width: fit-content; }
    .sub-body { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
    .code { color: var(--text-muted); font-family: var(--font-mono); font-size: 12px; font-weight: 400; margin-left: 6px; }
    @media (max-width: 760px) {
      .tech { padding: 4px 16px; }
      .groups { grid-template-columns: minmax(0, 1fr); }
    }
    @media (pointer: coarse) { .sub > summary { align-items: center; display: flex; min-height: 44px; } }
  `],
})
export class ObsHealthTechnicalDetailsComponent {
  readonly store = inject(ObservatoryStore);
  readonly open = signal(false);

  onToggle(event: Event): void { this.open.set((event.target as HTMLDetailsElement).open); }
  readonly snapshot = this.store.snapshot;
  readonly overview = computed(() => this.snapshot().overview);
  readonly health = computed(() => this.overview()?.health ?? null);
  readonly systemState = computed<SelfMonitoringState>(() => this.health()?.state ?? this.overview()?.systemState ?? 'unavailable');
  readonly liveStopped = computed(() => this.store.liveDisconnected() || this.snapshot().state === 'disconnected');
  readonly rejectedTotal = computed(() => formatCount((this.health()?.rejectionReasons ?? []).reduce((sum, item) => sum + item.count, 0)));

  readonly clock = (iso: string | null) => formatClockTime(iso);
  readonly count = formatCount;
  readonly duration = selfMonitoringDuration;
  readonly latency = latencyTriple;
  readonly label = stateLabel;
  readonly message = stateMessage;
  readonly tone = stateTone;
  readonly reasonLabel = rejectionReasonLabel;
}
