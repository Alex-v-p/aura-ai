import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationArtifact, EvaluationDataset, EvaluationJob, EvaluationSuite } from '@aura/observatory-api-client';
import { EmptyStateComponent, LoadMoreComponent, PageComponent, PageHeaderComponent, PillComponent, TableBoxComponent } from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { formatClockTime } from '../../ui/obs-format';
import { retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { artifactPurposeLabel, artifactStatusPill, formatBytes, mediaTypeLabel, scopeStatus, shortDigest, suiteLabel } from './eval-setup-wording';
import { suiteOfJob } from './jobs.utils';

/** "Belongs to": judge files belong to the judge setup; others to the check job that made them. */
export function artifactBelongsTo(
  artifact: EvaluationArtifact,
  jobs: ReadonlyArray<EvaluationJob>,
  suites: ReadonlyArray<EvaluationSuite>,
  datasets: ReadonlyArray<EvaluationDataset>,
): string {
  if (artifact.purpose === 'judge_prompt' || artifact.purpose === 'judge_rubric') return 'Judge setup';
  const job = artifact.jobId ? jobs.find((item) => item.jobId === artifact.jobId) : undefined;
  if (!job) return 'Not linked';
  const suite = suiteOfJob(job, suites);
  return `${suite ? suiteLabel(suite, datasets) : 'Check job'} · ${formatClockTime(job.createdAt)}`;
}

/** OBS-Q-12 Check files (W2ObsQExpFiles, W2ObsQStatesExp2). Read only. */
@Component({
  selector: 'obs-eval-artifacts-page',
  standalone: true,
  imports: [RouterLink, PageComponent, PageHeaderComponent, EmptyStateComponent, LoadMoreComponent, PillComponent, TableBoxComponent, ObsEvalBackLinkComponent, ObsEvalScopeStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <obs-eval-back-link />
      <aura-page-header title="Check files" description="Files that checks use and produce. Only their details are shown, never their content." />

      <div class="stack">
        <obs-eval-scope-state [status]="status()" loadingLabel="Loading check files" errorTitle="Couldn't load check files" (retry)="retry()">
          @if (rows().length) {
            <aura-table-box label="Check files">
              <table class="aura-table">
                <thead>
                  <tr>
                    <th scope="col">File</th><th scope="col">Belongs to</th><th scope="col">Type</th>
                    <th scope="col" class="num">Size</th><th scope="col">Fingerprint</th><th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  @for (row of rows(); track row.artifact.artifactId + row.artifact.artifactVersion) {
                    <tr>
                      <th scope="row">{{ row.purpose }}</th>
                      <td>{{ row.belongsTo }}</td>
                      <td>{{ row.type }}</td>
                      <td class="num">{{ row.size }}</td>
                      <td><span class="mono" [attr.title]="row.artifact.digest">{{ row.fingerprint }}</span></td>
                      <td><aura-pill [tone]="row.status.tone">{{ row.status.label }}</aura-pill></td>
                    </tr>
                  }
                </tbody>
              </table>
            </aura-table-box>
            <aura-load-more [shown]="rows().length" [total]="null" itemLabel="files" [hasMore]="!!store.data().artifacts?.nextCursor"
              [loading]="store.busyAction() === 'load-more:artifacts'" (loadMore)="store.loadMore('artifacts')" />
          } @else {
            <aura-empty-state icon="file-text" title="No check files yet"
              message="Files appear when checks run with judges that save their instructions, answers or evidence." />
          }
        </obs-eval-scope-state>

        <p class="note">To delete check files, use <a routerLink="/more/storage">Storage and cleanup</a>.</p>

        <details class="tech">
          <summary>Advanced</summary>
          <p>Raw purposes: <code>judge_prompt</code>, <code>judge_rubric</code>, <code>expected_output</code>, <code>actual_output</code>,
            <code>evidence</code>, <code>review_comment</code>. Fingerprint = sha256 digest. Kept = <code>manual_only</code> retention.</p>
          <ul>
            @for (row of rows(); track row.artifact.artifactId + row.artifact.artifactVersion) {
              <li>{{ row.purpose }}: <code>{{ row.artifact.artifactId }}</code> {{ row.artifact.artifactVersion }} · purpose <code>{{ row.artifact.purpose }}</code>
                · <code>{{ row.artifact.mediaType }}</code> · {{ row.artifact.byteCount }} bytes · status <code>{{ row.artifact.deletionStatus }}</code>
                · digest <code>{{ row.artifact.digest }}</code></li>
            }
          </ul>
        </details>
      </div>
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES],
})
export class ObsEvalArtifactsPageComponent {
  readonly store = connectEvaluationWorkspace();

  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().artifacts));
  readonly rows = computed(() => {
    const data = this.store.data();
    const jobs = data.jobs?.items ?? [];
    const suites = data.suites?.items ?? [];
    const datasets = data.datasets?.items ?? [];
    return (data.artifacts?.items ?? []).map((artifact) => ({
      artifact,
      purpose: artifactPurposeLabel(artifact.purpose),
      belongsTo: artifactBelongsTo(artifact, jobs, suites, datasets),
      type: mediaTypeLabel(artifact.mediaType),
      size: formatBytes(artifact.byteCount),
      fingerprint: shortDigest(artifact.digest),
      status: artifactStatusPill(artifact.deletionStatus),
    }));
  });

  retry(): void { retryList(this.store, 'artifacts'); }
}
