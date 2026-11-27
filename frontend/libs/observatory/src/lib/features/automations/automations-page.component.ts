import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  IconComponent,
  PageComponent,
  PageHeaderComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { formatClockTime } from '../../ui/obs-format';
import { WorkflowMonitoringStore, type WorkflowMonitoringFilters } from '../workflows/workflow-monitoring.store';
import { ObsAutomationsDetailsComponent } from './automations-details.component';
import { ObsAutomationsOverviewComponent } from './automations-overview.component';
import { ObsAutomationsPeriodComponent } from './automations-period.component';
import { activePreset, filtersSentence, hasMeasurements, incompleteLines, presetFilters, rangeSentence } from './automations-view';

/**
 * More › Automations (OBS-M-06, OBS-M-07): how workflows ran across all of Aura. The page owns
 * its WorkflowMonitoringStore (loaded on open, stopped on leave).
 */
@Component({
  selector: 'obs-automations-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    IconComponent,
    PageComponent,
    PageHeaderComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsAutomationsDetailsComponent,
    ObsAutomationsOverviewComponent,
    ObsAutomationsPeriodComponent,
  ],
  providers: [WorkflowMonitoringStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <a class="back" routerLink="/more"><aura-icon name="arrow-left" [size]="16" />Back to More</a>
      <aura-page-header
        title="Automations"
        description="How workflows ran across all of Aura: steps, waits and failures. Stuck or failed runs also show in Problems."
      />

      <obs-automations-period
        [active]="preset()"
        [filters]="store.filters()"
        [range]="range()"
        [updating]="updating()"
        [status]="statusWord()"
        (apply)="apply($event)"
      />

      @switch (view()) {
        @case ('loading') {
          <div class="loading" role="status" aria-label="Loading automations">
            <div class="tile-skeletons"><aura-skeleton variant="card" [count]="4" /></div>
            <aura-skeleton variant="row" [count]="5" />
          </div>
        }
        @case ('signed-out') {
          <aura-status-message tone="warning" title="Your sign-in ended">
            Sign in again to keep seeing automations. The numbers on this page stay until then.
            <button auraButton type="button" size="sm" variant="ghost" (click)="refreshNow()">Sign in again</button>
          </aura-status-message>
        }
        @case ('error') {
          <aura-error-state
            [title]="errorTitle()"
            [message]="errorMessage()"
            [details]="'Reference code: ' + store.resource().state"
            (retry)="refreshNow()"
          />
        }
        @case ('empty') {
          <aura-empty-state
            icon="workflow"
            title="No workflow runs in this period"
            [message]="emptyMessage()"
          >
            <button auraButton type="button" (click)="showWeek()">Show last 7 days</button>
          </aura-empty-state>
        }
        @default {}
      }

      @if (snapshot(); as snapshot) {
        @if (view() === 'data' || view() === 'signed-out') {
          @if (staleNotice()) {
            <aura-status-message tone="warning" [title]="'Showing numbers from ' + fetchedAt()">
              {{ staleNotice() }}
              <button auraButton type="button" size="sm" variant="ghost" icon="refresh" (click)="refreshNow()">Refresh now</button>
            </aura-status-message>
          }
          @if (failedNotice()) {
            <aura-status-message tone="danger" title="We couldn't refresh automations">
              {{ failedNotice() }}
              <button auraButton type="button" size="sm" variant="ghost" (click)="refreshNow()">Try again</button>
            </aura-status-message>
          }
          @if (incomplete().length) {
            <aura-status-message tone="warning" title="Some numbers are incomplete">
              <ul class="incomplete">
                @for (line of incomplete(); track line) { <li>{{ line }}</li> }
              </ul>
            </aura-status-message>
          }
          <div class="content" [class.dimmed]="updating()" [attr.aria-busy]="updating() ? 'true' : null">
            <obs-automations-overview [snapshot]="snapshot" />
            <obs-automations-details [snapshot]="snapshot" />
          </div>
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .back { align-items: center; align-self: flex-start; color: var(--text-muted); display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 24px; text-decoration: none; }
    .back:hover { color: var(--text); text-decoration: underline; }
    .loading { display: grid; gap: var(--space-4); }
    .tile-skeletons { display: grid; gap: var(--space-3); }
    .content { display: grid; gap: var(--space-8); min-width: 0; transition: opacity 150ms ease-out; }
    .content.dimmed { opacity: .6; }
    .incomplete { margin: 0; padding-left: var(--space-4); }
    @media (prefers-reduced-motion: reduce) { .content { transition: none; } }
  `],
})
export class ObsAutomationsPageComponent {
  readonly store = inject(WorkflowMonitoringStore);
  private readonly refresh = inject(ObsRefreshService);
  private lastRevision: number | null = null;

  readonly snapshot = computed(() => this.store.resource().snapshot);
  readonly state = computed(() => this.store.resource().state);
  readonly preset = computed(() => activePreset(this.store.filters()));
  /** A reload with the earlier numbers still showing ("stale" without an error). */
  readonly updating = computed(() => this.state() === 'stale' && !this.store.resource().error && Boolean(this.snapshot()));
  readonly range = computed(() => {
    const snapshot = this.snapshot();
    return snapshot ? rangeSentence(snapshot) : filtersSentence(this.store.filters());
  });
  readonly statusWord = computed(() => {
    const snapshot = this.snapshot();
    if (!snapshot) return '';
    if (snapshot.freshness.state === 'stale') return 'Source is behind';
    if (snapshot.freshness.state === 'unavailable') return "Can't tell how recent";
    return this.state() === 'ready' || this.state() === 'empty' || this.state() === 'partial' ? 'Up to date' : '';
  });
  readonly view = computed<'loading' | 'signed-out' | 'error' | 'empty' | 'data'>(() => {
    const state = this.state();
    const snapshot = this.snapshot();
    if (state === 'unauthorized') return 'signed-out';
    if (!snapshot) {
      if (state === 'loading') return 'loading';
      if (state === 'stale') return 'loading';
      return 'error';
    }
    if (!hasMeasurements(snapshot)) return 'empty';
    return 'data';
  });
  readonly errorTitle = computed(() => (this.state() === 'malformed' ? 'The Observatory sent something we couldn\'t read' : "We couldn't load automations"));
  readonly errorMessage = computed(() => {
    if (this.state() === 'malformed') return 'Nothing from it was shown. Try again in a moment.';
    if (this.state() === 'error' && this.store.resource().error?.includes('window')) return 'This period could not be used. Pick a period of 31 days or less.';
    return "The Observatory's data service isn't answering. Nothing was lost.";
  });
  readonly fetchedAt = computed(() => formatClockTime(this.store.resource().lastFetchedAt));
  readonly staleNotice = computed(() => {
    const state = this.state();
    if (state === 'disconnected') return 'Live updates are reconnecting. Refresh to get the latest now.';
    if (state === 'stale' && this.store.resource().error) return 'A refresh didn\'t finish. Refresh to get the latest now.';
    return '';
  });
  readonly failedNotice = computed(() => {
    const state = this.state();
    return this.snapshot() && (state === 'unavailable' || state === 'malformed' || state === 'error') ? "The numbers below are from earlier. The Observatory's data service isn't answering." : '';
  });
  readonly incomplete = computed(() => { const snapshot = this.snapshot(); return snapshot ? incompleteLines(snapshot) : []; });
  readonly emptyMessage = computed(() => `Nothing was recorded between ${this.range().split(' · ')[0] || 'these times'}. That doesn't mean zero, just no data. Try a longer period.`);

  constructor() {
    void this.store.load().finally(() => this.refresh.settled());
    inject(DestroyRef).onDestroy(() => this.store.stop());

    // Header Refresh: reload in place, then tell the header.
    effect(() => {
      const revision = this.refresh.revision();
      untracked(() => {
        if (this.lastRevision === null) { this.lastRevision = revision; return; }
        if (revision === this.lastRevision) return;
        this.lastRevision = revision;
        void this.store.load().finally(() => this.refresh.settled());
      });
    });
  }

  apply(filters: WorkflowMonitoringFilters): void {
    this.store.setFilters(filters);
  }

  showWeek(): void {
    this.store.setFilters(presetFilters('week', this.store.filters().bucket));
  }

  refreshNow(): void {
    this.store.refresh();
  }
}
