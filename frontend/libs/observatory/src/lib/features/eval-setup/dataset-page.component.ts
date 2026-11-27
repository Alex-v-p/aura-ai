import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EvaluationDataset } from '@aura/observatory-api-client';
import {
  AuraToastService,
  ButtonComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  LoadingStateComponent,
  LoadMoreComponent,
  PageComponent,
  PageHeaderComponent,
  StatePanelComponent,
  TableBoxComponent,
} from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { DATASETS_ROUTE, datasetUsageLine } from './datasets-page.component';
import { ConfirmFlow, retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { datasetLabel, definitionStatePill, scopeStatus, shortId, suiteLabel } from './eval-setup-wording';

type CasesState = 'idle' | 'loading' | 'error' | 'ready';

/** OBS-Q-08 one test question set and its questions (W2ObsQExpSetCases, W2ObsQStatesExp). */
@Component({
  selector: 'obs-dataset-page',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent,
    LoadMoreComponent, StatePanelComponent, TableBoxComponent, ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent,
    ObsEvalScopeStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link [to]="datasetsRoute" label="Back to Test question sets" />
      @if (notFound()) {
        <aura-page-header title="Test question set" />
        <aura-state-panel icon="circle-help" title="We can't find this test question set"
          message="It may have been deleted, or the link is wrong." layout="centered" border="solid">
          <a auraButton variant="primary" [routerLink]="datasetsRoute">Back to Test question sets</a>
        </aura-state-panel>
      } @else {
        <aura-page-header [title]="title()" [description]="summary()">
          @if (dataset()) {
            <button auraButton type="button" variant="danger" icon="trash" [disabled]="store.busyAction() === 'delete:dataset'"
              (click)="confirm.open(dataset()!)">Delete set</button>
          }
        </aura-page-header>

        <obs-eval-scope-state [status]="listStatus()" loadingLabel="Loading the question set" errorTitle="Couldn't load the questions"
          (retry)="retryList()">
          <p class="note">
            Question text is stored privately and is not shown here. You see each question's ID, version and how many files belong to it.
          </p>
          @switch (casesState()) {
            @case ('error') {
              <aura-error-state title="Couldn't load the questions" message="Try again in a moment." [compact]="true" (retry)="loadCases(true)" />
            }
            @case ('ready') {
              @if (cases().length) {
                <aura-table-box label="Questions in this set">
                  <table class="aura-table">
                    <thead>
                      <tr><th scope="col">Question</th><th scope="col">Question ID</th><th scope="col">Version</th><th scope="col" class="num">Files</th></tr>
                    </thead>
                    <tbody>
                      @for (item of cases(); track item.caseId; let index = $index) {
                        <tr>
                          <th scope="row">Question {{ index + 1 }}</th>
                          <td><span class="mono" [attr.title]="item.caseId">{{ short(item.caseId) }}</span></td>
                          <td>{{ item.caseVersion }}</td>
                          <td class="num">{{ item.artifactIds.length }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </aura-table-box>
                <aura-load-more [shown]="cases().length" [total]="dataset()?.caseCount ?? null" itemLabel="questions"
                  [hasMore]="!!store.data().cases?.nextCursor" [loading]="store.busyAction() === 'load-more:cases'" (loadMore)="store.loadMore('cases')" />
              } @else {
                <aura-empty-state icon="list-checks" title="No questions in this set" message="This set has no questions loaded, so checks can't use it yet." [headingLevel]="2" />
              }
            }
            @default {
              <aura-loading-state label="Loading the questions" skeleton="row" [count]="6" />
            }
          }
          <details class="tech">
            <summary>Technical details</summary>
            @if (dataset(); as item) {
              <ul>
                <li>Set ID <code>{{ item.datasetId }}</code> · version <code>{{ item.datasetVersion }}</code></li>
                <li>State <code>{{ item.state }}</code> · source <code>{{ item.sourceKind }}</code> · captureClassification <code>{{ item.captureClassification }}</code></li>
                <li>Retention <code>{{ item.retentionMode }}</code> · created by <code>{{ item.provenance.createdByComponent }} {{ item.provenance.createdByVersion }}</code></li>
              </ul>
            }
          </details>
        </obs-eval-scope-state>
      }

      <obs-eval-confirm [open]="!!confirm.target()" [title]="confirmTitle()" [what]="confirmWhat()" affects="This set and its results"
        consequence="Its results and files are deleted for good. Setup and the audit history stay." confirmLabel="Delete set"
        [busy]="confirm.busy()" [error]="confirm.error()" errorTitle="Couldn't delete" (confirmed)="deleteConfirmed()" (closed)="confirm.close()" />
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES],
})
export class ObsDatasetPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  readonly datasetsRoute = DATASETS_ROUTE;
  readonly confirm = new ConfirmFlow<EvaluationDataset>();
  private readonly datasetIdState = signal('');
  readonly casesState = signal<CasesState>('idle');
  private requestedKey = '';

  /** Route param `:datasetId`. */
  @Input() set datasetId(value: string) { this.datasetIdState.set(value ?? ''); }

  readonly listStatus = computed(() => scopeStatus(this.store.state(), this.store.data().datasets));
  readonly dataset = computed<EvaluationDataset | null>(() => {
    const id = this.datasetIdState();
    const selected = this.store.selectedDataset();
    if (selected?.datasetId === id) return selected;
    return this.store.data().datasets?.items.find((item) => item.datasetId === id) ?? null;
  });
  readonly notFound = computed(() => this.listStatus().view === 'ready' && !this.dataset());
  readonly cases = computed(() => {
    const dataset = this.dataset();
    const selected = this.store.selectedDataset();
    if (!dataset || selected?.datasetId !== dataset.datasetId || selected.datasetVersion !== dataset.datasetVersion) return [];
    return this.store.data().cases?.items ?? [];
  });
  readonly title = computed(() => {
    const dataset = this.dataset();
    return dataset ? `${datasetLabel(dataset)} · version ${dataset.datasetVersion}` : 'Test question set';
  });
  readonly summary = computed(() => {
    const dataset = this.dataset();
    if (!dataset) return '';
    const datasets = this.store.data().datasets?.items ?? [];
    const usedBy = (this.store.data().suites?.items ?? [])
      .filter((suite) => suite.dataset.resourceId === dataset.datasetId && suite.dataset.resourceVersion === dataset.datasetVersion)
      .map((suite) => suiteLabel(suite, datasets));
    return `${datasetUsageLine(dataset, [...new Set(usedBy)], false)} · ${definitionStatePill(dataset.state).label.toLowerCase()}`;
  });
  readonly confirmTitle = computed(() => {
    const target = this.confirm.target();
    return target ? `Delete “${datasetLabel(target)}”?` : 'Delete this set?';
  });
  readonly confirmWhat = computed(() => {
    const target = this.confirm.target();
    return target ? `${datasetLabel(target)} · version ${target.datasetVersion}` : '';
  });

  constructor() {
    // Load the questions once the set is known and the list load finished (every store request
    // aborts the one before it, so never start while the list is still loading).
    effect(() => {
      const dataset = this.dataset();
      const listLoading = this.store.state() === 'loading';
      if (!dataset || listLoading) return;
      const key = `${dataset.datasetId}@${dataset.datasetVersion}`;
      if (key === this.requestedKey) return;
      untracked(() => {
        const selected = this.store.selectedDataset();
        if (selected?.datasetId === dataset.datasetId && selected.datasetVersion === dataset.datasetVersion && this.store.data().cases) {
          this.requestedKey = key;
          this.casesState.set('ready');
          return;
        }
        void this.loadCases(false);
      });
    });
  }

  short(id: string): string { return shortId(id); }
  retryList(): void { retryList(this.store, 'datasets'); }

  async loadCases(force: boolean): Promise<void> {
    const dataset = this.dataset();
    if (!dataset) return;
    const key = `${dataset.datasetId}@${dataset.datasetVersion}`;
    if (!force && key === this.requestedKey) return;
    this.requestedKey = key;
    this.casesState.set('loading');
    const loaded = await this.store.inspectDataset(dataset);
    this.casesState.set(loaded ? 'ready' : 'error');
  }

  async deleteConfirmed(): Promise<void> {
    const done = await this.confirm.run(
      (dataset) => this.store.delete('dataset', dataset.datasetId),
      "The check service didn't answer. Nothing was deleted.",
    );
    if (!done) return;
    this.toast.show({ message: 'Test question set deleted.', tone: 'success' });
    void this.router.navigate([DATASETS_ROUTE]);
  }
}
