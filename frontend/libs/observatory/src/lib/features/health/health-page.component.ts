import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import {
  ButtonComponent,
  PageComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { ownerLoginHref } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsDataBannerComponent, type ObsDataBannerKind } from '../../ui/obs-data-banner.component';
import { formatClockTime } from '../../ui/obs-format';
import { ObsHealthNeedsLookComponent } from './health-needs-look.component';
import { HealthSummaryStore } from './health-summary.store';
import { ObsHealthTechnicalDetailsComponent } from './health-technical-details.component';
import { ObsHealthTodayComponent } from './health-today.component';
import { ObsHealthUsageComponent } from './health-usage.component';
import { ObsHealthVerdictComponent } from './health-verdict.component';
import {
  backgroundTile,
  checksView,
  costView,
  isStale,
  lastNumbersAt,
  needsLookView,
  speedTile,
  todayStripView,
  usageView,
  verdictView,
  waitingTile,
  type HealthContext,
} from './health-view-model';

const CLOCK_TICK_MS = 30_000;
/** Reopening Health reloads numbers older than this. */
const REVISIT_REFRESH_MS = 60_000;

/** Health landing page (/health): "Is Aura working?" (OBS-H-13..20, OBS-H-22). */
@Component({
  selector: 'obs-health-page',
  standalone: true,
  imports: [
    ButtonComponent,
    PageComponent,
    PageHeaderComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsDataBannerComponent,
    ObsHealthVerdictComponent,
    ObsHealthTodayComponent,
    ObsHealthNeedsLookComponent,
    ObsHealthUsageComponent,
    ObsHealthTechnicalDetailsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      @if (view(); as view) {
        <obs-data-banner
          [kind]="bannerKind()"
          [lastGoodAt]="lastGoodAt()"
          [retrying]="store.refreshing()"
          (retry)="reload()"
          (reconnect)="observatory.reconnectLive()"
        />
        @if (view.partial) {
          <aura-status-message tone="info" title="Some numbers couldn't be refreshed">
            <p class="banner-text">The Observatory had too much to read at once, so a few numbers below may be low.</p>
          </aura-status-message>
        }

        <obs-health-verdict
          [verdict]="view.verdict"
          [checks]="view.checks"
          [today]="view.today"
          [sessionEnded]="sessionEnded()"
          [signInHref]="signInHref()"
          [busy]="store.refreshing()"
          (retry)="reload()"
        />
        <obs-health-today [tiles]="view.tiles" />
        <obs-health-needs-look [view]="view.needsLook" [asOf]="view.verdict.asOf" />
        <obs-health-usage
          [usage]="view.usage"
          [cost]="view.cost"
          [asOf]="view.verdict.asOf"
          [daysLoading]="store.usageLoad() === 'loading' && !store.usage()"
          [daysFailed]="store.usageLoad() === 'error'"
          [daysUpdatedAt]="usageUpdatedAt()"
          (retry)="reload()"
        />
        <obs-health-technical-details />
      } @else if (store.state() === 'error') {
        <section class="first-error" aria-labelledby="health-verdict">
          @if (sessionEnded()) {
            <aura-page-header
              headingId="health-verdict"
              title="Sign in again to load the Observatory"
              description="Your owner session ended while the page was loading, so the Observatory couldn't share any numbers."
            />
            <div class="actions">
              <a auraButton variant="primary" [href]="signInHref()">Sign in as owner</a>
              <button auraButton type="button" icon="refresh" [busy]="store.refreshing()" (click)="reload()">Try again</button>
            </div>
          } @else {
            <aura-page-header
              headingId="health-verdict"
              title="The Observatory isn't answering"
              description="We couldn't get any numbers yet, so we can't tell you whether Aura is working. This doesn't mean Aura is down: chats keep working without the Observatory."
            />
            <div class="actions">
              <button auraButton type="button" variant="primary" icon="refresh" [busy]="store.refreshing()" [disabled]="store.refreshing()" (click)="reload()">
                Try again
              </button>
            </div>
            @if (store.error(); as error) {
              <details class="tech-ref">
                <summary>Technical details</summary>
                <p class="mono">{{ error }}</p>
              </details>
            }
          }
        </section>
        <obs-health-technical-details />
      } @else {
        <section class="loading" aria-labelledby="health-verdict" aria-busy="true">
          <aura-page-header headingId="health-verdict" title="Checking how Aura is doing…" />
          <p class="loading-note" role="status">{{ slow() ? 'Still checking… the Observatory is slow to answer.' : 'Loading the latest numbers.' }}</p>
          <aura-skeleton variant="block" height="96px" />
          <div class="tile-skeletons">
            <aura-skeleton variant="card" />
            <aura-skeleton variant="card" />
            <aura-skeleton variant="card" />
          </div>
          <aura-skeleton variant="row" [count]="3" />
        </section>
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .banner-text { margin: 0 0 var(--space-2); }
    .first-error, .loading { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-4); padding: 28px; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .tech-ref > summary { color: var(--text-muted); cursor: pointer; font: var(--text-meta); min-height: 24px; width: fit-content; }
    .tech-ref .mono { color: var(--text-muted); font-family: var(--font-mono); font-size: 13px; margin: var(--space-2) 0 0; overflow-wrap: anywhere; }
    .loading-note { color: var(--text-muted); margin: 0; }
    .tile-skeletons { display: grid; gap: var(--space-4); grid-template-columns: repeat(3, minmax(0, 1fr)); }
    @media (max-width: 760px) {
      .first-error, .loading { padding: 20px; }
      .tile-skeletons { grid-template-columns: minmax(0, 1fr); }
    }
  `],
})
export class ObsHealthPageComponent {
  readonly store = inject(HealthSummaryStore);
  readonly observatory = inject(ObservatoryStore);
  private readonly now = signal(Date.now());
  readonly slow = signal(false);

  readonly sessionEnded = computed(() => this.store.state() === 'error' && this.store.errorKind() === 'session');
  readonly signInHref = computed(() => ownerLoginHref('', typeof location === 'undefined' ? '/health' : location.pathname + location.search));

  private readonly context = computed<HealthContext>(() => ({
    now: this.now(),
    loadFailed: this.store.state() === 'error',
    sessionEnded: this.sessionEnded(),
  }));

  readonly view = computed(() => {
    const summary = this.store.summary();
    if (!summary) return null;
    const context = this.context();
    const verdict = verdictView(summary, context);
    const usage = summary.usageLast7Days;
    return {
      verdict,
      checks: checksView(summary, context),
      today: todayStripView(summary, verdict),
      tiles: [speedTile(summary, verdict), waitingTile(summary, verdict), backgroundTile(summary, verdict, context.now)],
      needsLook: needsLookView(summary),
      usage: usageView(summary, this.store.usage(), context.now),
      cost: costView(usage.totals, usage.models, usage.currency),
      partial: summary.partial && !usage.partial,
      summary,
    };
  });

  /** Stale / failed-reload banner (OBS-H-21): "Showing the last known numbers, from 10:12". */
  readonly bannerKind = computed<ObsDataBannerKind | null>(() => {
    const view = this.view();
    if (!view) return null;
    if (this.observatory.liveDisconnected()) return 'disconnected';
    const context = this.context();
    return context.loadFailed || isStale(view.summary, context.now) ? 'stale' : null;
  });
  readonly lastGoodAt = computed(() => {
    if (this.bannerKind() === 'disconnected') return this.observatory.snapshot().lastUpdatedAt ?? this.store.loadedAt();
    const summary = this.store.summary();
    return summary ? lastNumbersAt(summary) : null;
  });

  readonly usageUpdatedAt = computed(() => {
    const at = this.store.usageLoadedAt();
    return at ? formatClockTime(at, this.now()) : null;
  });

  constructor() {
    this.store.refreshIfOlderThan(REVISIT_REFRESH_MS);
    const tick = setInterval(() => this.now.set(Date.now()), CLOCK_TICK_MS);
    const slowTimer = setTimeout(() => this.slow.set(true), 8000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      clearTimeout(slowTimer);
    });
  }

  reload(): void {
    void this.store.refresh();
  }
}
