import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationResult, EvaluationScore } from '@aura/observatory-api-client';
import {
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadMoreComponent,
  PageComponent,
  PageHeaderComponent,
  PillComponent,
  SkeletonComponent,
  StatusMessageComponent,
  TableBoxComponent,
} from '@aura/shared/ui';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsStatTileComponent } from '../../ui/obs-stat-tile.component';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { madeOf, resultHeading, resultSummary, scoreRows } from './check-result-view';
import { QualityApi, QualityNotFoundError } from './quality-api';
import { ObsQualityBreadcrumbComponent } from './quality-breadcrumb.component';
import { resultStatusLabel, resultStatusTone } from './quality-wording';

const PAGE_SIZE = 50;
type Load = 'loading' | 'ready' | 'error' | 'not-found';

/**
 * One check run's results and scores (OBS-Q-05, boards W2ObsQRun, W2ObsQStatesQuality2):
 * summary tiles, the score table (50 at a time) and "How this run was made".
 */
@Component({
  selector: 'obs-check-result-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    LoadMoreComponent,
    PageComponent,
    PageHeaderComponent,
    PillComponent,
    SkeletonComponent,
    StatusMessageComponent,
    TableBoxComponent,
    ObsQualityBreadcrumbComponent,
    ObsStatTileComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-quality-breadcrumb [items]="crumbs()" />
      @if (resultState() === 'not-found') {
        <aura-page-header title="We can't find this check run" description="The link may be wrong or incomplete, or the run was removed by Storage and cleanup.">
        </aura-page-header>
        <div class="acts">
          <a auraButton variant="primary" routerLink="/quality">Back to Quality</a>
          <a auraButton routerLink="/quality/history">Check history</a>
        </div>
      } @else if (resultState() === 'error' && !result()) {
        <aura-page-header title="Check results" />
        <aura-error-state title="Couldn't load this check run" message="The Observatory didn't answer. Nothing was lost." (retry)="reload()" />
      } @else if (result(); as run) {
        <aura-page-header [title]="heading()!.title" [description]="heading()!.description">
          @if (run.status !== 'completed') {
            <aura-pill [tone]="statusTone(run)">{{ statusLabel(run) }}</aura-pill>
          }
        </aura-page-header>

        @if (resultState() === 'error') {
          <aura-status-message tone="danger" title="Couldn't refresh this check run" live="assertive">
            <p class="msg">Below is what was loaded before. It may be out of date.</p>
            <div class="acts"><button auraButton size="sm" type="button" (click)="reload()">Try again</button></div>
          </aura-status-message>
        }
        <section class="tiles" aria-label="Summary">
          @if (scoresState() === 'ready') {
            <obs-stat-tile label="Passed" [value]="summary().passRate" [note]="summary().passNote" [tone]="summary().tone" />
          } @else {
            <obs-stat-tile label="Passed" value="—" [note]="scoresState() === 'loading' ? 'Loading scores…' : 'Scores unavailable'" />
          }
          <obs-stat-tile
            [label]="run.partialEvidence ? 'Some results missing' : 'All results'"
            [value]="run.partialEvidence ? 'Partial' : 'Complete'"
            [note]="run.partialEvidence ? 'Questions without a result count as not sure.' : 'Every question has a score.'"
            [tone]="run.partialEvidence ? 'warning' : 'neutral'"
          />
          <obs-stat-tile
            label="Repeatable"
            [value]="run.reproducible ? 'Yes' : 'No'"
            [note]="run.reproducible ? 'Same settings give the same run.' : 'This run cannot be repeated exactly.'"
          />
          <obs-stat-tile label="Scores" [value]="scoresState() === 'ready' ? summary().questions.toLocaleString('en-GB') + ' questions' : '—'" [note]="scoresState() === 'ready' ? summary().scoresNote : null" />
        </section>

        <p class="note">A link to the matching run in Problems isn't available yet.</p>

        <section class="block" aria-labelledby="result-scores-title">
          <h2 id="result-scores-title">Scores</h2>
          @switch (scoresState()) {
            @case ('loading') {
              <div role="status" aria-busy="true" aria-label="Loading scores"><aura-skeleton variant="row" [count]="6" /></div>
            }
            @case ('error') {
              <aura-error-state compact [headingLevel]="3" title="Couldn't load the scores" message="The summary above is still correct." (retry)="reloadScores()" />
            }
            @default {
              @if (!rows().length) {
                <aura-empty-state icon="list-checks" [headingLevel]="3" title="This run has no scores" message="It finished without marking any answers." />
              } @else {
                <aura-table-box label="Scores" maxHeight="560px">
                  <table class="aura-table">
                    <thead>
                      <tr>
                        <th scope="col">Question</th>
                        <th scope="col">Measure</th>
                        <th scope="col" class="num">Score</th>
                        <th scope="col">Result</th>
                        <th scope="col">Counted as</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (row of shownRows(); track row.scoreId) {
                        <tr>
                          <th scope="row">{{ row.question }}</th>
                          <td [attr.title]="'Key: ' + row.metric">{{ row.measure }}</td>
                          <td class="num">{{ row.value }}</td>
                          <td><aura-pill [tone]="row.resultTone">{{ row.result }}</aura-pill></td>
                          <td>{{ row.countedAs }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </aura-table-box>
                <aura-load-more
                  [shown]="shownRows().length"
                  [total]="rows().length"
                  [hasMore]="shownRows().length < rows().length"
                  itemLabel="scores"
                  (loadMore)="shown.set(shown() + pageSize)"
                />
                @if (scoresPartial()) {
                  <p class="note">This run has more scores than the page reads at once; the first ones are shown.</p>
                }
              }
            }
          }
        </section>

        <details class="made">
          <summary>How this run was made</summary>
          <dl>
            @for (item of made(); track item.label) {
              <dt>{{ item.label }}</dt>
              <dd><code>{{ item.value }}</code></dd>
            }
          </dl>
        </details>
      } @else {
        <aura-page-header title="Check results" />
        <div role="status" aria-busy="true" aria-label="Loading check results">
          <aura-skeleton variant="card" [count]="1" />
          <aura-skeleton variant="row" [count]="6" />
        </div>
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-4); }
    .block { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .block h2 { margin: 0; font: var(--text-section); }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .note { margin: 0; color: var(--text-muted); font: var(--text-meta); }
    .made { border-top: 1px solid var(--border); padding-top: var(--space-3); color: var(--text-muted); font: var(--text-meta); }
    .made summary { cursor: pointer; color: var(--text); font: var(--text-label); min-height: 24px; display: inline-flex; align-items: center; }
    dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: var(--space-1) var(--space-4); margin: var(--space-3) 0 0; }
    dt { color: var(--text); font-weight: 600; }
    dd { margin: 0; }
    code { font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    .msg { margin: 2px 0 0; }
    .acts { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-top: var(--space-2); }
    @media (max-width: 960px) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 760px) { dl { grid-template-columns: minmax(0, 1fr); } }
    @media (max-width: 420px) { .tiles { grid-template-columns: minmax(0, 1fr); } }
  `],
})
export class ObsCheckResultPageComponent {
  /** Route param (withComponentInputBinding). Decorator input: the vitest JIT renderer only binds those. */
  @Input() set resultId(value: string) { this.id.set(value ?? ''); }

  readonly pageSize = PAGE_SIZE;
  private readonly api = inject(QualityApi);
  private readonly refresh = inject(ObsRefreshService);
  /** Connected for check set names (suites); the page itself reads the run through QualityApi. */
  private readonly store = connectEvaluationWorkspace();
  private readonly id = signal('');
  private readonly tick = signal(0);
  private readonly scoresTick = signal(0);
  private controller: AbortController | null = null;
  private scoresController: AbortController | null = null;

  readonly resultState = signal<Load>('loading');
  readonly scoresState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly result = signal<EvaluationResult | null>(null);
  readonly scores = signal<ReadonlyArray<EvaluationScore>>([]);
  readonly scoresPartial = signal(false);
  readonly shown = signal(PAGE_SIZE);

  readonly heading = computed(() => {
    const result = this.result();
    return result ? resultHeading(result, this.store.data().suites?.items) : null;
  });
  readonly summary = computed(() => resultSummary(this.scores()));
  readonly rows = computed(() => scoreRows(this.scores()));
  readonly shownRows = computed(() => this.rows().slice(0, this.shown()));
  readonly made = computed(() => {
    const result = this.result();
    return result ? madeOf(result, this.scores()) : [];
  });
  readonly crumbs = computed(() => [
    { label: 'Quality', link: '/quality' },
    { label: 'Check history', link: '/quality/history' },
    { label: this.heading()?.crumb ?? 'Check results' },
  ]);

  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => { this.controller?.abort(); this.scoresController?.abort(); });
    effect(() => {
      const id = this.id();
      this.refresh.revision();
      this.tick();
      if (id) untracked(() => void this.load(id));
    });
    effect(() => {
      this.scoresTick();
      untracked(() => { if (this.scoresTick() > 0 && this.result()) void this.loadScores(this.id()); });
    });
  }

  statusLabel(run: EvaluationResult): string { return resultStatusLabel(run.status); }
  statusTone(run: EvaluationResult): ReturnType<typeof resultStatusTone> { return resultStatusTone(run.status); }
  reload(): void { this.tick.update((value) => value + 1); }
  reloadScores(): void { this.scoresTick.update((value) => value + 1); }

  private async load(id: string): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    if (this.result()?.resultId !== id) this.result.set(null);
    if (!this.result()) this.resultState.set('loading');
    try {
      const result = await this.api.result(id, controller.signal);
      if (controller.signal.aborted) return;
      this.result.set(result);
      this.resultState.set('ready');
      await this.loadScores(id);
    } catch (cause) {
      if (controller.signal.aborted) return;
      this.resultState.set(cause instanceof QualityNotFoundError ? 'not-found' : 'error');
    } finally {
      if (!controller.signal.aborted) this.refresh.settled();
    }
  }

  private async loadScores(id: string): Promise<void> {
    this.scoresController?.abort();
    const controller = new AbortController();
    this.scoresController = controller;
    this.scoresState.set('loading');
    try {
      const { scores, partial } = await this.api.allScores([id], controller.signal, 10);
      if (controller.signal.aborted) return;
      this.scores.set(scores);
      this.scoresPartial.set(partial);
      this.shown.set(PAGE_SIZE);
      this.scoresState.set('ready');
    } catch {
      if (controller.signal.aborted) return;
      this.scores.set([]);
      this.scoresState.set('error');
    }
  }
}
