import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EvaluationDataset } from '@aura/observatory-api-client';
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
import { datasetLabel, datasetSourceNote, definitionStatePill, sampleDatasetRequest, scopeStatus, suiteLabel } from './eval-setup-wording';

export const DATASETS_ROUTE = '/more/experiments/datasets';

/** "100 questions · Used by Tool questions checks" / "… · not used yet". */
export function datasetUsageLine(dataset: EvaluationDataset, usedBy: ReadonlyArray<string>, sample: boolean): string {
  const questions = `${dataset.caseCount} ${dataset.caseCount === 1 ? 'question' : 'questions'}`;
  const usage = usedBy.length ? `Used by ${usedBy.join(', ')}` : 'not used yet';
  return sample ? `${questions} · ${datasetSourceNote(dataset)} · ${usage}` : `${questions} · ${usage}`;
}

/** OBS-Q-07 Test question sets (W2ObsQExpSets, W2ObsQConfirmSet, W2ObsQStatesExp). */
@Component({
  selector: 'obs-datasets-page',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, CardComponent, EmptyStateComponent, LoadMoreComponent,
    PillComponent, StatusMessageComponent, ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link />
      <aura-page-header title="Test question sets" description="Questions with known good answers. Check suites pick one set each.">
        <button auraButton type="button" variant="primary" icon="plus" [busy]="creating()" (click)="createSample()">
          {{ creating() ? 'Creating…' : 'Create sample set' }}
        </button>
      </aura-page-header>

      <div class="stack">
        @if (createError()) {
          <aura-status-message tone="danger" title="Couldn't create the sample set" [dismissible]="true" (dismissed)="createError.set(null)">
            The check service didn't answer. Nothing was added. Try again in a moment.
          </aura-status-message>
        }

        <obs-eval-scope-state [status]="status()" loadingLabel="Loading test question sets" errorTitle="Couldn't load test question sets"
          errorMessage="Try again in a moment." (retry)="retry()">
          @if (datasets().length) {
            <aura-card padding="none">
              <ul class="rows" aria-label="Test question sets">
                @for (dataset of datasets(); track dataset.datasetId + dataset.datasetVersion) {
                  <li class="row">
                    <div class="row-main">
                      <p class="row-title">{{ label(dataset) }}<span class="version">version {{ dataset.datasetVersion }}</span></p>
                      <p class="row-meta">{{ usage(dataset) }}</p>
                    </div>
                    <div class="row-side">
                      <aura-pill [tone]="statePill(dataset).tone">{{ statePill(dataset).label }}</aura-pill>
                      <a auraButton size="sm" [routerLink]="[datasetsRoute, dataset.datasetId]">See questions</a>
                      <button auraButton type="button" size="sm" variant="ghost" icon="trash" [attr.aria-label]="'Delete ' + label(dataset) + ' version ' + dataset.datasetVersion"
                        [disabled]="deleting()" (click)="confirm.open(dataset)">Delete</button>
                    </div>
                  </li>
                }
              </ul>
            </aura-card>
            <aura-load-more [shown]="datasets().length" [total]="null" itemLabel="sets" [hasMore]="!!store.data().datasets?.nextCursor"
              [loading]="store.busyAction() === 'load-more:datasets'" (loadMore)="store.loadMore('datasets')" />
          } @else {
            <aura-empty-state icon="list-checks" title="No test question sets yet"
              message="A sample set lets you try checks right away. Aura makes up a sample question with no real data.">
              <button auraButton type="button" variant="primary" icon="plus" [busy]="creating()" (click)="createSample()">
                {{ creating() ? 'Creating…' : 'Create sample set' }}
              </button>
            </aura-empty-state>
          }
        </obs-eval-scope-state>

        <p class="note">A sample set is made up by Aura, so you can try checks without real data.</p>

        <details class="tech">
          <summary>Advanced</summary>
          <p>Each set is stored as metadata only. Raw values per set:</p>
          <ul>
            @for (dataset of datasets(); track dataset.datasetId + dataset.datasetVersion) {
              <li>
                <code>{{ dataset.datasetId }}</code> {{ dataset.datasetVersion }} · state <code>{{ dataset.state }}</code>
                · captureClassification <code>{{ dataset.captureClassification }}</code> · source <code>{{ dataset.sourceKind }}</code>
              </li>
            } @empty {
              <li>No sets loaded.</li>
            }
          </ul>
        </details>
      </div>

      <obs-eval-confirm [open]="!!confirm.target()" [title]="confirmTitle()" [what]="confirmWhat()" affects="This set and its results"
        consequence="Its results and files are deleted for good. Setup and the audit history stay." confirmLabel="Delete set"
        [busy]="confirm.busy()" [error]="confirm.error()" errorTitle="Couldn't delete" (confirmed)="deleteConfirmed()" (closed)="confirm.close()" />
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES],
})
export class ObsDatasetsPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  readonly datasetsRoute = DATASETS_ROUTE;
  readonly confirm = new ConfirmFlow<EvaluationDataset>();
  readonly createError = signal<string | null>(null);

  readonly datasets = computed(() => this.store.data().datasets?.items ?? []);
  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().datasets));
  readonly creating = computed(() => this.store.busyAction() === 'create-dataset');
  readonly deleting = computed(() => this.store.busyAction() === 'delete:dataset');
  readonly confirmTitle = computed(() => {
    const target = this.confirm.target();
    return target ? `Delete “${datasetLabel(target)}”?` : 'Delete this set?';
  });
  readonly confirmWhat = computed(() => {
    const target = this.confirm.target();
    return target ? `${datasetLabel(target)} · version ${target.datasetVersion}` : '';
  });

  label(dataset: EvaluationDataset): string { return datasetLabel(dataset); }
  statePill(dataset: EvaluationDataset) { return definitionStatePill(dataset.state); }

  usage(dataset: EvaluationDataset): string {
    const all = this.datasets();
    const usedBy = (this.store.data().suites?.items ?? [])
      .filter((suite) => suite.dataset.resourceId === dataset.datasetId && suite.dataset.resourceVersion === dataset.datasetVersion)
      .map((suite) => suiteLabel(suite, all));
    return datasetUsageLine(dataset, [...new Set(usedBy)], dataset.sourceKind === 'synthetic');
  }

  retry(): void { retryList(this.store, 'datasets'); }

  async createSample(): Promise<void> {
    if (this.creating()) return;
    this.createError.set(null);
    const request = sampleDatasetRequest();
    const created = await this.store.createDataset(request);
    if (!created) { this.createError.set('failed'); return; }
    const count = request.cases.length;
    this.toast.show({
      message: `Sample set created · ${count} ${count === 1 ? 'question' : 'questions'}.`,
      tone: 'success',
      actionLabel: 'See questions',
      action: () => void this.router.navigate([DATASETS_ROUTE, request.datasetId]),
    });
  }

  async deleteConfirmed(): Promise<void> {
    const done = await this.confirm.run(
      (dataset) => this.store.delete('dataset', dataset.datasetId),
      "The check service didn't answer. Nothing was deleted.",
    );
    if (done) this.toast.show({ message: 'Test question set deleted.', tone: 'success' });
  }
}
