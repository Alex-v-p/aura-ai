import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { EvaluationHistoryEntry } from '@aura/observatory-api-client';
import { AuraPreferencesService, ButtonComponent, EmptyStateComponent, LoadMoreComponent, PillComponent, StatusMessageComponent } from '@aura/shared/ui';
import { formatClockTime } from '../../ui/obs-format';
import { baselineName, experimentTitle, historyStateLabel, historyStateTone } from './experiment-labels';
import { connectExperimentStore } from './experiment-page-data';
import { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { ObsExperimentsLayoutComponent } from './experiments-layout.component';
import {
  candidateSourceLine,
  EXPERIMENTS_PAGE_SIZE as LIST_PAGE_SIZE,
  historySentence,
  sortHistory,
  variantBindingLine,
} from './experiments-page-helpers';
import { experimentPageView, ObsExperimentsStatusComponent } from './experiments-status.component';

/** Experiment history + exact binding details (OBS-Q-28, boards W2ObsQExpHistory, W2ObsQStatesExp5). */
@Component({
  selector: 'obs-experiment-history-page',
  standalone: true,
  imports: [ButtonComponent, EmptyStateComponent, LoadMoreComponent, PillComponent, StatusMessageComponent, ObsExperimentsLayoutComponent, ObsExperimentsStatusComponent],
  providers: [ExperimentWorkspaceStore],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <obs-experiments-layout
      section="history"
      heading="History"
      description="Every experiment, baseline and regression change, newest first."
    >
      @if (partial()) {
        <aura-status-message tone="warning" title="History may be incomplete">
          <p class="banner-text">One source did not answer. The rows below are still correct for the sources that did.</p>
          <button auraButton type="button" size="sm" variant="secondary" icon="refresh" (click)="retry()">Try again</button>
        </aura-status-message>
      } @else {
        <obs-experiments-status [store]="store" what="history" />
      }

      @if (view() === 'ready') {
        @if (entries().length) {
          <ul class="rows" aria-label="History, newest first">
            @for (entry of shown(); track entry.historyId) {
              <li class="row">
                <span class="row-text">
                  {{ sentence(entry) }}
                  @if (technical()) {
                    <code class="tech">{{ entry.resourceType }} {{ entry.resourceId }}{{ entry.resourceVersion ? ' · ' + entry.resourceVersion : '' }} · {{ entry.change }}</code>
                  }
                </span>
                <time class="muted" [attr.datetime]="entry.occurredAt">{{ formatClockTime(entry.occurredAt) }}</time>
                <aura-pill [tone]="historyStateTone(entry.state)">{{ historyStateLabel(entry.state) }}</aura-pill>
              </li>
            }
          </ul>
          <aura-load-more
            [shown]="shown().length"
            itemLabel="changes"
            [hasMore]="hasMore()"
            [loading]="store.loadingMore() === 'history'"
            (loadMore)="showMore()"
          />
        } @else if (partial()) {
          <aura-empty-state icon="history" title="No complete history to show" message="The sources that answered have no history rows. Others did not answer.">
            <button auraButton type="button" variant="secondary" icon="refresh" (click)="retry()">Try again</button>
          </aura-empty-state>
        } @else {
          <aura-empty-state icon="history" title="No history yet" message="Changes to experiments, baselines and regressions appear here." />
        }

        <details class="advanced">
          <summary>Advanced: exact versions per experiment version</summary>
          @for (experiment of experiments(); track experiment.experimentId + experiment.experimentVersion) {
            <section class="exp" [attr.aria-label]="experimentTitle(experiment)">
              <h2 class="exp-title">{{ experimentTitle(experiment) }} <span class="muted">· {{ experiment.experimentVersion }}</span></h2>
              <dl>
                @for (variant of experiment.variants; track variant.variantId; let index = $index) {
                  <div>
                    <dt>Version {{ index + 1 }} · {{ variant.variantId }}</dt>
                    <dd>{{ variantBindingLine(variant) }}</dd>
                  </div>
                }
              </dl>
            </section>
          } @empty {
            <p class="muted">No experiments loaded.</p>
          }
          @if (baselines().length) {
            <section class="exp" aria-label="Candidate source and pass mark">
              <h2 class="exp-title">Candidate source and pass mark</h2>
              <dl>
                @for (item of baselines(); track item.baselineId + item.baselineVersion) {
                  <div>
                    <dt>{{ baselineName(item) }}</dt>
                    <dd [attr.title]="item.sourceResultIds.join(', ')">{{ candidateSourceLine(item) }}</dd>
                  </div>
                }
              </dl>
            </section>
          }
          <section class="exp" aria-label="Raw history rows">
            <h2 class="exp-title">Raw history rows</h2>
            <ul class="raw">
              @for (entry of shown(); track entry.historyId) {
                <li><code>{{ entry.occurredAt }} · {{ entry.resourceType }} {{ entry.resourceId }} {{ entry.resourceVersion ?? '' }} · {{ entry.change }} · {{ entry.state }}</code></li>
              }
            </ul>
          </section>
        </details>
      }
    </obs-experiments-layout>
  `,
  styles: [`
    :host { display: block; }
    ul { list-style: none; margin: 0; padding: 0; }
    .muted { color: var(--text-muted); }
    .banner-text { margin: 0 0 var(--space-2); }
    .rows { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); }
    .row {
      align-items: center; display: grid; gap: var(--space-1) var(--space-4); grid-template-columns: minmax(0, 1fr) auto auto;
      padding: var(--space-3) var(--space-4);
    }
    .row + .row { border-top: 1px solid var(--border); }
    .row-text { min-width: 0; overflow-wrap: anywhere; }
    .tech { color: var(--text-muted); display: block; font-size: .75rem; margin-top: 2px; }
    .advanced summary { cursor: pointer; font: var(--text-label); min-height: 32px; padding: var(--space-1) 0; }
    .exp { margin-top: var(--space-3); }
    .exp-title { font: var(--text-label); margin: 0 0 var(--space-2); }
    dl { display: flex; flex-direction: column; gap: var(--space-2); margin: 0; }
    dt { font: var(--text-meta); font-weight: 600; }
    dd, .raw li { font-family: var(--font-mono); font-size: .8125rem; margin: 2px 0 0; overflow-wrap: anywhere; }
    code { font-family: var(--font-mono); font-size: .8125rem; overflow-wrap: anywhere; }
    @media (max-width: 760px) {
      .row { grid-template-columns: minmax(0, 1fr) auto; }
      .row time { grid-column: 1; grid-row: 2; }
      .row aura-pill { grid-column: 2; grid-row: 1 / span 2; }
    }
  `],
})
export class ObsExperimentHistoryPageComponent {
  readonly store = inject(ExperimentWorkspaceStore);
  private readonly preferences = inject(AuraPreferencesService, { optional: true });
  readonly limit = signal(LIST_PAGE_SIZE);

  readonly view = computed(() => experimentPageView(this.store));
  readonly partial = computed(() => this.store.state() === 'partial');
  readonly technical = computed(() => this.preferences?.showTechnicalDetails() ?? false);
  readonly entries = computed(() => sortHistory(this.store.data().history?.items ?? []));
  readonly shown = computed(() => this.entries().slice(0, this.limit()));
  readonly hasMore = computed(() => this.entries().length > this.limit() || Boolean(this.store.data().history?.nextCursor));
  readonly experiments = computed(() => this.store.data().experiments?.items ?? []);
  readonly baselines = computed(() => this.store.data().baselines?.items ?? []);

  readonly formatClockTime = formatClockTime;
  readonly historyStateLabel = historyStateLabel;
  readonly historyStateTone = historyStateTone;
  readonly experimentTitle = experimentTitle;
  readonly baselineName = baselineName;
  readonly variantBindingLine = variantBindingLine;
  readonly candidateSourceLine = candidateSourceLine;

  constructor() {
    connectExperimentStore(this.store);
  }

  sentence(entry: EvaluationHistoryEntry): string { return historySentence(this.store.data(), entry); }
  retry(): void { void this.store.retry(); }

  async showMore(): Promise<void> {
    const next = this.limit() + LIST_PAGE_SIZE;
    if (this.entries().length < next && this.store.data().history?.nextCursor) await this.store.loadMore('history');
    this.limit.set(next);
  }
}
