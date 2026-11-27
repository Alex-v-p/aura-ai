import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationStart, Router, RouterOutlet } from '@angular/router';
import { PageComponent, PageHeaderComponent, type AuraTab } from '@aura/shared/ui';
import { ObsLiveAlertCounts } from '../live-alerts';
import { ObsPeriodService, periodFromQuery, periodToQuery, type ObsPeriod } from '../../ui/obs-period';
import { ProblemsDataService } from './problems-data.service';
import { ObsWhenFilterComponent } from './when-filter.component';

/** Same preset, and for a picked range the same dates. */
export function samePeriod(a: ObsPeriod, b: ObsPeriod): boolean {
  return a.preset === b.preset && (a.preset !== 'custom' || (a.from === b.from && a.to === b.to));
}

/**
 * Problems (OBS-P-01): heading, the When filter, the Failed / Slow / Alerts / Incidents route
 * tabs with counts, and the tab body. The URL query (when, from, to) is the source of truth for
 * the period; ObsPeriodService and ProblemsDataService live here so every tab shares them.
 */
@Component({
  selector: 'obs-problems-page',
  standalone: true,
  imports: [PageComponent, PageHeaderComponent, RouterOutlet, ObsWhenFilterComponent],
  providers: [ObsPeriodService, ProblemsDataService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <aura-page-header
        title="Problems"
        description="Answers that failed or were slow, and alerts that need a look."
        tabsLabel="Kind of problem"
        [tabs]="tabs()"
      >
        <obs-when-filter (periodChange)="choose($event)" />
      </aura-page-header>
      <div class="tab-body">
        <router-outlet />
      </div>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .tab-body { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
  `],
})
export class ObsProblemsPageComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly periods = inject(ObsPeriodService);
  private readonly data = inject(ProblemsDataService);
  private readonly alerts = inject(ObsLiveAlertCounts, { optional: true });
  private lastTrigger: 'imperative' | 'popstate' | 'hashchange' = 'imperative';
  private seenQuery = false;

  readonly tabs = computed<ReadonlyArray<AuraTab>>(() => [
    { id: 'failed', label: 'Failed', route: '/problems', exact: true, count: this.data.failedCount() ?? undefined },
    { id: 'slow', label: 'Slow', route: '/problems/slow', count: this.data.slowCount() ?? undefined },
    { id: 'alerts', label: 'Alerts', route: '/problems/alerts', count: this.alerts?.firing() ?? undefined },
    { id: 'incidents', label: 'Incidents', route: '/problems/incidents', count: this.alerts?.openIncidents() ?? undefined },
  ]);

  constructor() {
    this.alerts?.ensureLoaded();
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) this.lastTrigger = event.navigationTrigger ?? 'imperative';
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((query) => {
      const current = this.periods.period();
      // Route tabs are plain links and drop the query. Moving between tabs keeps the chosen
      // period by writing it back, except on browser Back/Forward.
      if (this.seenQuery && !query.has('when') && current.preset !== 'today' && this.lastTrigger !== 'popstate') {
        void this.writeQuery(current, true);
        return;
      }
      this.seenQuery = true;
      const next = periodFromQuery({ when: query.get('when'), from: query.get('from'), to: query.get('to') });
      if (!samePeriod(next, current)) this.periods.set(next);
    });
  }

  /** A chip or Pick dates: refilter in place and keep the choice in the URL. */
  choose(period: ObsPeriod): void {
    this.periods.set(period);
    void this.writeQuery(period, false);
  }

  private writeQuery(period: ObsPeriod, replaceUrl: boolean): Promise<boolean> {
    return this.router.navigate([], { relativeTo: this.route, queryParams: periodToQuery(period), queryParamsHandling: 'merge', replaceUrl });
  }
}
