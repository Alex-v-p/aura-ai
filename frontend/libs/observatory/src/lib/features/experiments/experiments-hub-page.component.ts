import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { blankInput, OBSERVATORY_GATEWAY, type ObservatoryGatewayPort } from '../../observatory-gateway';
import { formatClockTime } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { historyChangeLabel, historyStateLabel, historyStateTone } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';
import { HUB_EXTRA_LABELS, HUB_EXTRA_SOURCES, hubCards, runningJobsBadge, type HubExtraData } from './experiments-hub-summary';

const emptyExtra = (): HubExtraData => ({ datasets: null, jobs: null, reviews: null, qualifications: null });

/**
 * More › Experiments and baselines (OBS-Q-19, boards W2ObsQExp, W2ObsQExpPhone, W2ObsQStatesExp):
 * group cards with counts from the list endpoints, recent activity, links to every section.
 */
@Component({
  selector: 'obs-experiments-hub-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    CardComponent,
    EmptyStateComponent,
    PillComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsExperimentsLayoutComponent,
    ObsExperimentsStatusComponent,
  ],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="overview"
      heading="Experiments and baselines"
      description="Test a change against a known-good version, and manage the test questions and judges behind Quality."
      [badges]="badges()"
    >
      <a pageActions auraButton variant="primary" icon="plus" routerLink="/more/experiments/new">New experiment</a>

      <div class="intro">
        <h2>Overview</h2>
        <p class="muted">What is set up, what is running and what changed.</p>
      </div>

      <obs-experiments-status [store]="store" what="experiments and baselines" skeleton="card" />
      @if (extraFailed().length && view() === 'ready' && store.state() !== 'partial') {
        <aura-status-message tone="warning" [title]="'Some sources are unavailable: ' + extraFailed().join(', ')">
          <p class="banner-text">Experiments and baselines below are correct. Some counts may be missing.</p>
          <button auraButton type="button" size="sm" variant="secondary" icon="refresh" (click)="loadExtra()">Retry sources</button>
        </aura-status-message>
      }

      @if (view() === 'ready') {
        @if (store.state() === 'empty') {
          <aura-empty-state
            icon="list-checks"
            title="No experiments yet"
            message="Experiments compare two versions of Aura on the same test questions. Start with a test question set, then a check suite."
          >
            <a auraButton variant="primary" routerLink="/more/experiments/new">New experiment</a>
            <a auraButton variant="secondary" routerLink="/more/experiments/datasets">Test question sets</a>
          </aura-empty-state>
        }

        <ul class="cards" aria-label="Sections">
          @for (card of cards(); track card.group.id) {
            <li>
              <aura-card>
                <h3 class="card-title" [id]="'hub-card-' + card.group.id">{{ card.group.label }}</h3>
                <p class="muted card-text">{{ card.group.description }}</p>
                <ul class="facts">
                  @for (item of card.facts; track $index) {
                    <li [class]="'fact tone-' + item.tone">{{ item.text }}</li>
                  }
                </ul>
                <ul class="links" [attr.aria-labelledby]="'hub-card-' + card.group.id">
                  @for (section of card.group.sections; track section.id) {
                    <li><a [routerLink]="section.route">{{ section.label }}</a></li>
                  }
                </ul>
              </aura-card>
            </li>
          }
        </ul>

        <section class="activity" aria-labelledby="hub-activity">
          <div class="activity-head">
            <h2 id="hub-activity">Recent activity</h2>
            <a routerLink="/more/experiments/history">See all history</a>
          </div>
          @if (recent().length) {
            <ul class="activity-list">
              @for (entry of recent(); track entry.historyId) {
                <li>
                  <span class="activity-text">{{ historyChangeLabel(entry) }}</span>
                  <time class="muted" [attr.datetime]="entry.occurredAt">{{ formatClockTime(entry.occurredAt) }}</time>
                  <aura-pill [tone]="historyStateTone(entry.state)">{{ historyStateLabel(entry.state) }}</aura-pill>
                </li>
              }
            </ul>
          } @else if (store.data().history) {
            <p class="muted">Nothing has changed yet. New experiments, baselines and comparisons show up here.</p>
          } @else {
            <p class="muted">History isn't available right now.</p>
          }
        </section>
      } @else if (view() === 'loading') {
        <div class="cards-skeleton" aria-hidden="true">
          <aura-skeleton variant="card" [count]="4" />
        </div>
      }
    </obs-experiments-layout>
  `,
  styles: [`
    :host { display: block; }
    h2 { font: var(--text-section); margin: 0; }
    .intro p { margin: var(--space-1) 0 0; }
    .muted { color: var(--text-muted); }
    .banner-text { margin: 0 0 var(--space-2); }
    ul { list-style: none; margin: 0; padding: 0; }
    .cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .cards > li { display: flex; min-width: 0; }
    .cards aura-card { flex: 1; }
    .card-title { font: var(--text-card-title); margin: 0; }
    .card-text { margin: var(--space-1) 0 var(--space-3); }
    .facts { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); margin-bottom: var(--space-3); }
    .fact { font: var(--text-label); }
    .fact.tone-info { color: var(--info-text); }
    .fact.tone-warning { color: var(--warning-text); }
    .fact.tone-danger { color: var(--danger-text); }
    .links { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-4); }
    .links a, .activity-head a { align-items: center; color: var(--accent-text); display: inline-flex; min-height: 32px; }
    .activity { display: flex; flex-direction: column; gap: var(--space-3); }
    .activity-head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .activity-list { border: 1px solid var(--border); border-radius: var(--r-md); }
    .activity-list li {
      align-items: center; display: grid; gap: var(--space-1) var(--space-4); grid-template-columns: minmax(0, 1fr) auto auto;
      padding: var(--space-3) var(--space-4);
    }
    .activity-list li + li { border-top: 1px solid var(--border); }
    .activity-text { min-width: 0; overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .cards { grid-template-columns: minmax(0, 1fr); }
      .activity-list li { grid-template-columns: minmax(0, 1fr) auto; }
      .activity-list time { grid-column: 1; grid-row: 2; }
      .activity-list aura-pill { grid-column: 2; grid-row: 1 / span 2; }
    }
    @media (pointer: coarse) { .links a, .activity-head a { min-height: 44px; } }
  `],
})
export class ObsExperimentsHubPageComponent {
  readonly store = inject(ExperimentWorkspaceStore);
  private readonly gateway = inject(OBSERVATORY_GATEWAY) as ObservatoryGatewayPort;
  private readonly refresh = inject(ObsRefreshService);
  private abort: AbortController | null = null;

  readonly extra = signal<HubExtraData>(emptyExtra());
  readonly extraFailed = signal<readonly string[]>([]);

  readonly view = computed(() => experimentPageView(this.store));
  readonly cards = computed(() => hubCards(this.store.data(), this.extra()));
  readonly badges = computed(() => {
    const running = runningJobsBadge(this.extra().jobs);
    return running ? { jobs: running } : {};
  });
  readonly recent = computed(() =>
    [...(this.store.data().history?.items ?? [])].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, 3),
  );

  readonly historyChangeLabel = historyChangeLabel;
  readonly historyStateLabel = historyStateLabel;
  readonly historyStateTone = historyStateTone;
  readonly formatClockTime = formatClockTime;

  constructor() {
    connectExperimentStore(this.store);
    effect(() => {
      this.refresh.revision();
      untracked(() => void this.loadExtra());
    });
    inject(DestroyRef).onDestroy(() => this.abort?.abort());
  }

  /** Counts for the setup, jobs and judge cards (the store covers suites, judges and experiments). */
  async loadExtra(): Promise<void> {
    this.abort?.abort();
    const abort = new AbortController();
    this.abort = abort;
    const query = { page_size: 100 } as const;
    const results = await Promise.allSettled([
      this.gateway.execute('listEvaluationDatasets', { ...blankInput('listEvaluationDatasets'), query }, abort.signal),
      this.gateway.execute('listEvaluationJobs', { ...blankInput('listEvaluationJobs'), query }, abort.signal),
      this.gateway.execute('listEvaluationReviews', { ...blankInput('listEvaluationReviews'), query }, abort.signal),
      this.gateway.execute('listEvaluationQualifications', { ...blankInput('listEvaluationQualifications'), query }, abort.signal),
    ]);
    if (abort.signal.aborted) return;
    const previous = this.extra();
    const value = <T>(index: number, fallback: T | null): T | null => (results[index].status === 'fulfilled' ? (results[index] as PromiseFulfilledResult<T>).value : fallback);
    this.extra.set({
      datasets: value(0, previous.datasets),
      jobs: value(1, previous.jobs),
      reviews: value(2, previous.reviews),
      qualifications: value(3, previous.qualifications),
    });
    this.extraFailed.set(HUB_EXTRA_SOURCES.filter((_, index) => results[index].status === 'rejected').map((source) => HUB_EXTRA_LABELS[source]));
  }
}
