import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { EvaluationJob } from '@aura/observatory-api-client';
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
import { formatClockTime } from '../../ui/obs-format';
import { ConfirmFlow, retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { scopeStatus } from './eval-setup-wording';
import { jobRow, newlyFinished, type JobRow } from './jobs.utils';
import { RUN_CHECKS_LINK } from './suites.utils';

type JobAction = { readonly kind: 'cancel' | 'delete'; readonly row: JobRow };

/** OBS-Q-11 Check jobs and progress (W2ObsQExpJobs, W2ObsQConfirm, W2ObsQStatesExp2). */
@Component({
  selector: 'obs-jobs-page',
  standalone: true,
  imports: [
    RouterLink, PageComponent, PageHeaderComponent, ButtonComponent, CardComponent, EmptyStateComponent, LoadMoreComponent, PillComponent,
    StatusMessageComponent, ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link />
      <aura-page-header title="Check jobs" [description]="description()">
        <a auraButton variant="primary" icon="play" [routerLink]="runChecks.path" [queryParams]="runChecks.query">Run checks</a>
      </aura-page-header>

      <div class="stack">
        <obs-eval-scope-state [status]="status()" loadingLabel="Loading check jobs" errorTitle="Couldn't load check jobs" (retry)="retry()">
          @if (rows().length) {
            <aura-card padding="none">
              <ul class="rows" aria-label="Check jobs">
                @for (row of rows(); track row.job.jobId) {
                  <li class="row job">
                    <div class="row-main">
                      <p class="row-title">{{ row.label }}</p>
                      <p class="row-meta">{{ row.meta }}</p>
                      @if (row.progress; as progress) {
                        <div class="progress">
                          <progress [attr.max]="progress.total ?? null" [attr.value]="progress.total ? progress.done : null" [attr.aria-label]="row.label + ' progress'"></progress>
                          <span class="row-meta">{{ progress.label }}</span>
                        </div>
                      }
                    </div>
                    <div class="row-side">
                      <aura-pill [tone]="row.pill.tone">{{ row.pill.label }}</aura-pill>
                      @if (row.finishedBadly) {
                        <button auraButton type="button" size="sm" variant="ghost" [attr.aria-expanded]="openCause() === row.job.jobId"
                          [attr.aria-controls]="'cause-' + row.job.jobId" (click)="toggleCause(row.job.jobId)">What happened</button>
                        <button auraButton type="button" size="sm" icon="refresh" [busy]="rerunning() === row.job.jobId" (click)="runAgain(row)">Run again</button>
                      }
                      @if (row.active) {
                        <button auraButton type="button" size="sm" icon="stop" [disabled]="!!store.busyAction()?.startsWith('cancel:')"
                          (click)="ask('cancel', row)">Cancel</button>
                      } @else {
                        <button auraButton type="button" size="sm" variant="ghost" icon="trash" [attr.aria-label]="'Delete check job ' + row.label + ', ' + row.meta"
                          [disabled]="store.busyAction() === 'delete:job'" (click)="ask('delete', row)">Delete</button>
                      }
                    </div>
                    @if (openCause() === row.job.jobId) {
                      <div class="cause" [id]="'cause-' + row.job.jobId">
                        <h2 class="cause-title">Why “{{ row.label }}” {{ row.job.status === 'cancelled' ? 'stopped' : 'failed' }}</h2>
                        <p>{{ row.cause }} Run it again, or look at <a routerLink="/problems/slow">slow answers in Problems</a>.</p>
                      </div>
                    }
                    @if (rerunReason()?.jobId === row.job.jobId) {
                      <aura-status-message class="cause" tone="warning" title="Can't run it again yet">{{ rerunReason()?.reason }}</aura-status-message>
                    }
                  </li>
                }
              </ul>
            </aura-card>
            <aura-load-more [shown]="rows().length" [total]="null" itemLabel="check jobs" [hasMore]="!!store.data().jobs?.nextCursor"
              [loading]="store.busyAction() === 'load-more:jobs'" (loadMore)="store.loadMore('jobs')" />
          } @else {
            <aura-empty-state icon="list-checks" title="No check jobs yet" message="Run checks to see them here while they wait, run and finish.">
              <a auraButton variant="primary" icon="play" [routerLink]="runChecks.path" [queryParams]="runChecks.query">Run checks</a>
            </aura-empty-state>
          }
        </obs-eval-scope-state>

        <details class="tech">
          <summary>Advanced</summary>
          <p>Raw statuses: <code>queued</code>, <code>running</code>, <code>succeeded</code>, <code>failed</code>, <code>cancelled</code>,
            <code>deadline</code> (shown as "Ran out of time").</p>
          <ul>
            @for (row of rows(); track row.job.jobId) {
              <li>{{ row.label }}: job <code>{{ row.job.jobId }}</code> · status <code>{{ row.job.status }}</code> · attempts {{ row.job.attemptCount }}
                · results {{ row.job.resultCount }}@if (row.job.failureCode) { · code <code>{{ row.job.failureCode }}</code> }</li>
            }
          </ul>
        </details>
      </div>

      <obs-eval-confirm [open]="!!confirm.target()" [title]="confirmTitle()" [what]="confirmWhat()" affects="Only this job"
        [consequence]="confirmConsequence()" [confirmLabel]="confirm.target()?.kind === 'cancel' ? 'Stop checks' : 'Delete job'"
        [busy]="confirm.busy()" [error]="confirm.error()" [errorTitle]="confirmErrorTitle()"
        (confirmed)="confirmed()" (closed)="confirm.close()" />
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES, `
    .progress { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); margin-top: var(--space-1); }
    progress { accent-color: var(--accent); flex: 0 1 16rem; height: 8px; min-width: 8rem; }
    .cause { flex-basis: 100%; }
    div.cause { background: var(--surface-subtle); border-radius: var(--r-md); padding: var(--space-3) var(--space-4); }
    .cause-title { font: var(--text-label); margin: 0 0 var(--space-1); }
    .cause p { margin: 0; }
  `],
})
export class ObsJobsPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  readonly runChecks = RUN_CHECKS_LINK;
  readonly confirm = new ConfirmFlow<JobAction>();
  readonly openCause = signal<string | null>(null);
  readonly rerunning = signal<string | null>(null);
  readonly rerunReason = signal<{ readonly jobId: string; readonly reason: string } | null>(null);
  private seenStatus = new Map<string, EvaluationJob['status']>();

  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().jobs));
  readonly rows = computed(() => {
    const data = this.store.data();
    const suites = data.suites?.items ?? [];
    const datasets = data.datasets?.items ?? [];
    return (data.jobs?.items ?? []).map((job) => jobRow(job, suites, datasets));
  });
  readonly description = computed(() => this.store.state() === 'disconnected'
    ? 'Checks waiting, running and finished. Live updates are paused; use Refresh to update.'
    : 'Checks waiting, running and finished. Updates on its own every few seconds.');
  readonly confirmTitle = computed(() => {
    const action = this.confirm.target();
    if (!action) return 'Confirm';
    return action.kind === 'cancel' ? `Stop checks on “${action.row.label}”?` : 'Delete this check job?';
  });
  readonly confirmWhat = computed(() => {
    const action = this.confirm.target();
    if (!action) return '';
    return action.kind === 'cancel'
      ? `${action.row.label} · check job started ${formatClockTime(action.row.job.createdAt)}`
      : `${action.row.label} · check job, ${formatClockTime(action.row.job.createdAt)}`;
  });
  readonly confirmErrorTitle = computed(() => (this.confirm.target()?.kind === 'cancel' ? "Couldn't stop the checks" : "Couldn't delete"));
  readonly confirmConsequence = computed(() => this.confirm.target()?.kind === 'cancel'
    ? 'It stops and shows as cancelled. Results so far are kept.'
    : 'Its results and files are deleted for good. The audit history stays.');

  constructor() {
    // "Checks on … finished" when a job seen waiting or running is done while the page is open.
    effect(() => {
      const rows = this.rows();
      untracked(() => {
        for (const job of newlyFinished(this.seenStatus, rows.map((row) => row.job))) {
          const row = rows.find((item) => item.job.jobId === job.jobId);
          this.toast.show({
            message: `Checks on ${row?.label ?? 'a check suite'} finished.`,
            tone: 'success',
            actionLabel: 'See results',
            action: () => void this.router.navigate(['/quality']),
          });
        }
        this.seenStatus = new Map(rows.map((row) => [row.job.jobId, row.job.status]));
      });
    });
  }

  retry(): void { retryList(this.store, 'jobs'); }
  toggleCause(jobId: string): void { this.openCause.update((open) => (open === jobId ? null : jobId)); }
  ask(kind: JobAction['kind'], row: JobRow): void { this.confirm.open({ kind, row }); }

  async runAgain(row: JobRow): Promise<void> {
    if (this.rerunning()) return;
    this.rerunning.set(row.job.jobId);
    this.rerunReason.set(null);
    const reason = await this.store.prepareRerun(row.job);
    this.rerunning.set(null);
    if (reason) { this.rerunReason.set({ jobId: row.job.jobId, reason }); return; }
    void this.router.navigate([RUN_CHECKS_LINK.path], { queryParams: RUN_CHECKS_LINK.query });
  }

  async confirmed(): Promise<void> {
    const action = this.confirm.target();
    if (!action) return;
    const failure = action.kind === 'cancel'
      ? "The check service didn't answer. The checks are still running."
      : "The check service didn't answer. Nothing was deleted.";
    const done = await this.confirm.run(
      (target) => (target.kind === 'cancel' ? this.store.cancelJob(target.row.job) : this.store.delete('job', target.row.job.jobId)),
      failure,
    );
    if (done) this.toast.show({ message: action.kind === 'cancel' ? 'Checks stopped.' : 'Check job deleted.', tone: 'success' });
  }
}
