import { ChangeDetectionStrategy, Component, Input, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationSuite } from '@aura/observatory-api-client';
import {
  AuraToastService,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  LoadMoreComponent,
  PageComponent,
  PageHeaderComponent,
  PillComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { ConfirmFlow, retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { definitionStatePill, scopeStatus, suiteLabel } from './eval-setup-wording';
import { createdSuiteFacts, lastCreatedSuite, NEW_SUITE_ROUTE, RUN_CHECKS_LINK, suiteMetaLine, suiteTechnicalLine } from './suites.utils';

/** OBS-Q-09 Check suites (W2ObsQExpSuites, W2ObsQConfirmSuite, W2ObsQStatesExp2). */
@Component({
  selector: 'obs-suites-page',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, CardComponent, EmptyStateComponent, LoadMoreComponent, PillComponent,
    StatusMessageComponent, ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link />
      <aura-page-header title="Check suites" description="A suite is a question set, a judge and a pass mark. Quality shows one line per suite.">
        <a auraButton variant="primary" icon="plus" [routerLink]="newSuiteRoute">New suite</a>
      </aura-page-header>

      <div class="stack">
        @if (createdSuite(); as suite) {
          <aura-status-message tone="success" [title]="'Suite created: ' + label(suite) + ' ' + suite.suiteVersion">
            <p class="created-lead">It is selected, so the next check run uses it.</p>
            <dl class="created-facts">
              @for (fact of createdFacts().facts; track fact.label) {
                <div><dt>{{ fact.label }}</dt><dd>{{ fact.value }}</dd></div>
              }
            </dl>
            <details class="tech">
              <summary>Exact versions</summary>
              <p class="mono">{{ createdFacts().exact }}</p>
            </details>
            <a auraButton size="sm" variant="primary" [routerLink]="runChecks.path" [queryParams]="runChecks.query">Run checks with it</a>
          </aura-status-message>
        }

        <obs-eval-scope-state [status]="status()" loadingLabel="Loading check suites" errorTitle="Couldn't load check suites" (retry)="retry()">
          @if (suites().length) {
            <aura-card padding="none">
              <ul class="rows" aria-label="Check suites">
                @for (suite of suites(); track suite.suiteId + suite.suiteVersion) {
                  <li class="row" [class.selected]="isSelected(suite)">
                    <div class="row-main">
                      <p class="row-title">{{ label(suite) }}<span class="version">version {{ suite.suiteVersion }}</span></p>
                      <p class="row-meta">{{ meta(suite) }}</p>
                    </div>
                    <div class="row-side">
                      <aura-pill [tone]="statePill(suite).tone">{{ statePill(suite).label }}</aura-pill>
                      <button auraButton type="button" size="sm" [attr.aria-pressed]="isSelected(suite)" [busy]="selecting() === suite.suiteId"
                        (click)="use(suite)">{{ isSelected(suite) ? 'In use for the next run' : 'Use this version' }}</button>
                      <button auraButton type="button" size="sm" variant="ghost" icon="trash"
                        [attr.aria-label]="'Delete ' + label(suite) + ' version ' + suite.suiteVersion"
                        [disabled]="store.busyAction() === 'delete:suite'" (click)="confirm.open(suite)">Delete</button>
                    </div>
                  </li>
                }
              </ul>
            </aura-card>
            <aura-load-more [shown]="suites().length" [total]="null" itemLabel="suites" [hasMore]="!!store.data().suites?.nextCursor"
              [loading]="store.busyAction() === 'load-more:suites'" (loadMore)="store.loadMore('suites')" />
          } @else {
            <aura-empty-state icon="list-checks" title="No suites yet"
              message="A suite joins a question set, a judge and a pass mark. Quality shows one line per suite.">
              <a auraButton variant="primary" icon="plus" [routerLink]="newSuiteRoute">New suite</a>
            </aura-empty-state>
          }
        </obs-eval-scope-state>

        <details class="tech">
          <summary>Technical details</summary>
          <ul>
            @for (suite of suites(); track suite.suiteId + suite.suiteVersion) { <li class="mono">{{ technical(suite) }}</li> }
            @empty { <li>No suites loaded.</li> }
          </ul>
        </details>
      </div>

      <obs-eval-confirm [open]="!!confirm.target()" title="Delete this check suite?" [what]="confirmWhat()" affects="This suite and its results"
        consequence="Its results and files are deleted for good. The saved suite definition stays and is never re-created." confirmLabel="Delete suite"
        [busy]="confirm.busy()" [error]="confirm.error()" errorTitle="Couldn't delete" (confirmed)="deleteConfirmed()" (closed)="confirm.close()" />
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES, `
    .created-lead { margin: 0 0 var(--space-3); }
    .created-facts { display: grid; gap: var(--space-2); margin: 0 0 var(--space-3); }
    .created-facts div { display: grid; gap: var(--space-1) var(--space-4); grid-template-columns: minmax(6rem, 9rem) minmax(0, 1fr); }
    .created-facts dt { font: var(--text-label); }
    .created-facts dd { margin: 0; overflow-wrap: anywhere; }
    @media (max-width: 480px) { .created-facts div { grid-template-columns: 1fr; } }
  `],
})
export class ObsSuitesPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly toast = inject(AuraToastService);
  readonly newSuiteRoute = NEW_SUITE_ROUTE;
  readonly runChecks = RUN_CHECKS_LINK;
  readonly confirm = new ConfirmFlow<EvaluationSuite>();
  readonly selecting = signal<string | null>(null);
  private readonly createdId = signal<string | null>(null);

  /** Query param `created` (set by the new suite form after it saved). */
  @Input() set created(value: string | null | undefined) { this.createdId.set(value || null); }

  readonly suites = computed(() => this.store.data().suites?.items ?? []);
  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().suites));
  readonly createdSuite = computed(() => {
    const id = this.createdId();
    const selected = this.store.selectedSuite();
    return id && selected?.suiteId === id ? selected : null;
  });
  readonly createdFacts = computed(() => {
    const suite = this.createdSuite();
    const data = this.store.data();
    return suite
      ? createdSuiteFacts(suite, lastCreatedSuite(), data.datasets?.items ?? [], data.evaluators?.items ?? [])
      : { facts: [], exact: '' };
  });
  readonly confirmWhat = computed(() => {
    const suite = this.confirm.target();
    return suite ? `${this.label(suite)} · version ${suite.suiteVersion} · ${suite.suiteId}` : '';
  });

  label(suite: EvaluationSuite): string { return suiteLabel(suite, this.store.data().datasets?.items ?? []); }
  meta(suite: EvaluationSuite): string {
    const data = this.store.data();
    return suiteMetaLine(suite, data.datasets?.items ?? [], data.evaluators?.items ?? []);
  }
  statePill(suite: EvaluationSuite) { return definitionStatePill(suite.state); }
  technical(suite: EvaluationSuite): string { return suiteTechnicalLine(suite); }
  isSelected(suite: EvaluationSuite): boolean {
    const selected = this.store.selectedSuite();
    return selected?.suiteId === suite.suiteId && selected.suiteVersion === suite.suiteVersion;
  }
  retry(): void { retryList(this.store, 'suites'); }

  /** Selects the suite for the next check run and loads its question set so the run can start. */
  async use(suite: EvaluationSuite): Promise<void> {
    if (this.selecting()) return;
    this.store.selectSuite(suite);
    const dataset = this.store.data().datasets?.items.find(
      (item) => item.datasetId === suite.dataset.resourceId && item.datasetVersion === suite.dataset.resourceVersion,
    );
    const selectedDataset = this.store.selectedDataset();
    if (dataset && (selectedDataset?.datasetId !== dataset.datasetId || selectedDataset.datasetVersion !== dataset.datasetVersion)) {
      this.selecting.set(suite.suiteId);
      await this.store.inspectDataset(dataset);
      this.selecting.set(null);
    }
    this.toast.show({ message: `${this.label(suite)} ${suite.suiteVersion} selected for the next check run.`, tone: 'success' });
  }

  async deleteConfirmed(): Promise<void> {
    const done = await this.confirm.run(
      (suite) => this.store.delete('suite', suite.suiteId),
      "The check service didn't answer. Nothing was deleted.",
    );
    if (done) this.toast.show({ message: 'Check suite deleted.', tone: 'success' });
  }
}
