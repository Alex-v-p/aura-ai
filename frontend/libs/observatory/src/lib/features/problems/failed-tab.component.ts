import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  AuraPreferencesService, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { Wrench } from 'lucide';
import { ObsPeriodService, periodToQuery, resolvePeriod } from '../../ui/obs-period';
import { formatClockTime } from '../../ui/obs-format';
import { ObsLiveAlertCounts } from '../live-alerts';
import { ProblemsDataService } from './problems-data.service';
import { ObsProblemRowComponent } from './problem-row.component';
import { ObsSeeAllRunsComponent } from './see-all-runs.component';
import { FAILED_GROUP_PREVIEW, periodPhrase, rangeLabel, widerPreset } from './problems-view';

/**
 * Problems › Failed (OBS-P-03): failed runs in the period, grouped by kind of error, each row
 * opening the run page. `listFailedRuns` covers at most 7 days and 50 runs, so longer periods
 * show their last 7 days with a plain note and a link to All runs for the rest.
 */
@Component({
  selector: 'obs-failed-tab',
  standalone: true,
  imports: [
    RouterLink, ButtonComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, StatusMessageComponent,
    ObsProblemRowComponent, ObsSeeAllRunsComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (view()) {
      @case ('loading') {
        <aura-loading-state label="Loading failed runs" skeleton="row" [count]="4" />
      }
      @case ('error') {
        <aura-error-state
          title="Recent runs are unavailable"
          message="The Observatory couldn't load failed runs. Nothing was lost."
          (retry)="data.retry()"
        />
      }
      @default {
        @if (failed().state === 'stale') {
          <aura-status-message tone="warning" live="polite">
            Couldn't refresh the problems list. Showing what we had at {{ loadedAt() }}. The Observatory may be restarting.
            <button auraButton type="button" size="sm" variant="secondary" class="inline-action" (click)="data.retry()">Try again</button>
          </aura-status-message>
        }
        @if (failed().window?.clamped) {
          <aura-status-message tone="info" live="off">
            Failed runs can be listed 7 days at a time, so this shows {{ windowLabel() }}.
            <a class="inline-link" routerLink="/problems/all" [queryParams]="allFailedQuery()">See every failed run in this period</a>
          </aura-status-message>
        }

        @if (groups().length === 0) {
          @if (nothingAtAll()) {
            <aura-empty-state
              icon="circle-check"
              title="No problems in this period"
              [message]="nothingMessage()"
            >
              @if (wider(); as next) {
                <button auraButton type="button" variant="secondary" (click)="widen(next.preset)">{{ next.label }}</button>
              }
            </aura-empty-state>
          } @else {
            <aura-empty-state
              icon="circle-check"
              [title]="'Nothing failed ' + listedPhrase()"
              message="Every answer and job finished. Slow ones, if any, are under Slow."
            >
              <a auraButton variant="secondary" routerLink="/problems/all">See all runs</a>
            </aura-empty-state>
          }
        } @else {
          <section class="failed" aria-label="Failed answers" [attr.aria-busy]="failed().state === 'refreshing' ? 'true' : null">
            <div class="list">
              @for (group of groups(); track group.key) {
                <div class="group-head">
                  <span class="group-icon" aria-hidden="true">
                    @if (group.icon === 'wrench') { <aura-icon [icon]="wrench" [size]="16" /> }
                    @else { <aura-icon [name]="group.icon" [size]="16" /> }
                  </span>
                  <h2 class="group-title">{{ group.title }}</h2>
                  @if (technical()) { <code class="code">{{ group.key }}</code> }
                  <span class="group-count num">{{ countLabel(group.count) }}</span>
                </div>
                @for (row of visibleRows(group.key, group.rows); track row.runId) {
                  <obs-problem-row [runId]="row.runId" [title]="row.title" [meta]="row.meta" [durationMs]="row.durationMs" />
                }
                @if (group.rows.length > preview && !expanded().has(group.key)) {
                  <div class="more">
                    <button auraButton type="button" variant="ghost" size="sm" (click)="expand(group.key)">
                      Show all {{ group.count }}<span class="sr-only"> for {{ group.title }}</span>
                    </button>
                  </div>
                }
              }
            </div>
            @if (truncated(); as total) {
              <p class="note">
                Showing the {{ shownCount() }} most recent of {{ total }}.
                <a routerLink="/problems/all" [queryParams]="allFailedQuery()">See them all in All runs</a>
              </p>
            }
            <p class="note">Grouped by kind of error. The technical name of each group is under Details › Advanced on the run.</p>
          </section>
        }
      }
    }
    <obs-see-all-runs />
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .failed { display: flex; flex-direction: column; gap: var(--space-3); }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
    .group-head { align-items: center; background: var(--surface-subtle); border-top: 1px solid var(--border); display: flex; gap: 10px; padding: var(--space-3) var(--space-4); }
    .list > .group-head:first-child { border-top: 0; }
    .group-icon { align-items: center; background: var(--danger-surface); border-radius: 999px; color: var(--danger-text); display: inline-flex; flex: 0 0 28px; height: 28px; justify-content: center; }
    .group-title { flex: 1 1 auto; font: var(--text-label); margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .group-count { color: var(--text-muted); flex: 0 0 auto; font: var(--text-meta); }
    .code { color: var(--text-muted); font-family: var(--font-mono); font-size: .75rem; }
    .more { border-top: 1px solid var(--border); padding: var(--space-2) var(--space-4); }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .inline-action { margin-left: var(--space-2); }
    .inline-link { margin-left: var(--space-1); }
    @media (max-width: 760px) { .group-head, .more { padding-inline: var(--space-3); } }
  `],
})
export class ObsFailedTabComponent {
  protected readonly data = inject(ProblemsDataService);
  private readonly periods = inject(ObsPeriodService);
  private readonly router = inject(Router);
  private readonly preferences = inject(AuraPreferencesService);
  private readonly alerts = inject(ObsLiveAlertCounts, { optional: true });

  readonly wrench = Wrench;
  readonly preview = FAILED_GROUP_PREVIEW;
  readonly failed = this.data.failed;
  readonly groups = this.data.failedGroups;
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  readonly technical = computed(() => this.preferences.showTechnicalDetails());

  readonly view = computed<'loading' | 'error' | 'list'>(() => {
    const state = this.failed().state;
    if (state === 'loading') return 'loading';
    if (state === 'error') return 'error';
    return 'list';
  });
  readonly phrase = computed(() => periodPhrase(this.periods.period()));
  /** The words for what was actually listed: the period, or its last 7 days when clamped. */
  readonly listedPhrase = computed(() => {
    const window = this.failed().window;
    return window?.clamped ? periodPhrase({ preset: 'custom', from: window.from, to: window.to }) : this.phrase();
  });
  readonly wider = computed(() => widerPreset(this.periods.period().preset));
  readonly loadedAt = computed(() => formatClockTime(this.failed().loadedAt));
  readonly windowLabel = computed(() => {
    const window = this.failed().window;
    return window ? rangeLabel(window.from, window.to) : '';
  });
  /** No failures, no slow runs and no firing alerts (when the alert count is known). */
  readonly nothingAtAll = computed(() => !this.failed().window?.clamped && this.data.slowCount() === 0 && (this.alerts?.firing() ?? 0) === 0);
  readonly nothingMessage = computed(() => {
    const alertsKnown = this.alerts?.firing() === 0;
    const alertsClause = alertsKnown ? ', and no alerts are open' : '';
    return `Nothing failed or was slow ${this.phrase()}${alertsClause}. Try a longer period to look further back.`;
  });
  readonly shownCount = computed(() => this.failed().list?.items.length ?? 0);
  readonly truncated = computed(() => {
    const list = this.failed().list;
    return list && list.totalFailed > list.items.length ? list.totalFailed : null;
  });
  /** All runs, Failed filter, the whole period. Presets stay open-ended so new failures show. */
  readonly allFailedQuery = computed(() => {
    const period = this.periods.period();
    return period.preset === 'custom' ? { status: 'failed', from: period.from, to: period.to } : { status: 'failed', from: period.from };
  });

  countLabel(count: number): string {
    return `${count} ${this.listedPhrase()}`;
  }

  visibleRows<T>(key: string, rows: ReadonlyArray<T>): ReadonlyArray<T> {
    return this.expanded().has(key) ? rows : rows.slice(0, FAILED_GROUP_PREVIEW);
  }

  expand(key: string): void {
    this.expanded.update((keys) => new Set(keys).add(key));
  }

  /** "Show last 7 days" on an empty period widens the When filter. */
  widen(preset: '7d' | '30d'): void {
    void this.router.navigate(['/problems'], { queryParams: periodToQuery(resolvePeriod(preset)) });
  }

}
