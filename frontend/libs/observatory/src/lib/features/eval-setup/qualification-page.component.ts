import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { EvaluationQualification } from '@aura/observatory-api-client';
import {
  AuraToastService,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  LoadMoreComponent,
  PageComponent,
  PageHeaderComponent,
  PillComponent,
} from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { ConfirmFlow, retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { newUuid, qualificationStatePill, scopeStatus } from './eval-setup-wording';
import { ObsQualificationFormComponent } from './qualification-form.component';
import {
  approvalReason,
  buildQualifyRequest,
  emptyQualificationDraft,
  qualificationMeta,
  qualifiedJudgeLabel,
  type QualificationDraft,
} from './qualification.utils';

type QualificationAction =
  | { readonly kind: 'qualify'; readonly judge: string; readonly calibration: string }
  | { readonly kind: 'revoke'; readonly qualification: EvaluationQualification; readonly judge: string };

/** OBS-Q-14 Judge qualification (W2ObsQExpQualify, W2ObsQConfirmRevoke, W2ObsQStatesExp3). */
@Component({
  selector: 'obs-qualification-page',
  standalone: true,
  imports: [
    PageComponent, PageHeaderComponent, ButtonComponent, CardComponent, EmptyStateComponent, LoadMoreComponent, PillComponent,
    ObsEvalBackLinkComponent, ObsEvalConfirmDialogComponent, ObsEvalScopeStateComponent, ObsQualificationFormComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link />
      <aura-page-header title="Judge qualification" description="Decide which AI judges count towards Quality." />

      <div class="stack">
        <obs-eval-scope-state [status]="status()" loadingLabel="Loading judge qualification" errorTitle="Couldn't load judge qualification" (retry)="retry()">
          <obs-qualification-form [draft]="draft" [busy]="store.busyAction() === 'qualify'" (qualify)="askQualify()" />

          <section class="section" aria-labelledby="qualification-history-title">
            <h2 class="section-title" id="qualification-history-title">Qualification history</h2>
            @if (history().length) {
              <aura-card padding="none">
                <ul class="rows" aria-labelledby="qualification-history-title">
                  @for (item of history(); track item.qualificationId) {
                    <li class="row">
                      <div class="row-main">
                        <p class="row-title">{{ judge(item) }}</p>
                        <p class="row-meta">{{ meta(item) }}</p>
                      </div>
                      <div class="row-side">
                        <aura-pill [tone]="pill(item).tone">{{ pill(item).label }}</aura-pill>
                        @if (item.state === 'qualified') {
                          <button auraButton type="button" size="sm" [busy]="store.busyAction() === 'revoke:' + item.qualificationId"
                            [attr.aria-disabled]="revokeReason() ? 'true' : null" [attr.aria-describedby]="revokeReason() ? 'revoke-reason' : null"
                            (click)="askRevoke(item)">{{ store.busyAction() === 'revoke:' + item.qualificationId ? 'Revoking…' : 'Revoke' }}</button>
                        }
                      </div>
                    </li>
                  }
                </ul>
              </aura-card>
              @if (revokeReason() && hasTrusted()) { <p class="note" id="revoke-reason">{{ revokeReason() }}</p> }
              <aura-load-more [shown]="history().length" [total]="null" itemLabel="qualifications" [hasMore]="!!store.data().qualifications?.nextCursor"
                [loading]="store.busyAction() === 'load-more:qualifications'" (loadMore)="store.loadMore('qualifications')" />
            } @else {
              <aura-empty-state icon="shield-check" title="No qualification history"
                message="No AI judge has been qualified yet. Until then, AI judge scores are advice only." [headingLevel]="3" />
            }
          </section>
        </obs-eval-scope-state>

        <details class="tech">
          <summary>Technical details</summary>
          <ul>
            @for (item of history(); track item.qualificationId) {
              <li>Qualification <code>{{ item.qualificationId }}</code> · state <code>{{ item.state }}</code> · disposition <code>{{ item.scoreDisposition }}</code>
                · judge <code>{{ item.evaluator.evaluatorId }} {{ item.evaluator.evaluatorVersion }}</code> · calibration <code>{{ item.calibration.resourceId }}</code></li>
            } @empty {
              <li>No qualifications loaded.</li>
            }
          </ul>
        </details>
      </div>

      <obs-eval-confirm [open]="!!confirm.target()" [title]="confirmTitle()" [what]="confirmWhat()" [affects]="confirmAffects()"
        [consequence]="confirmConsequence()" [confirmLabel]="confirm.target()?.kind === 'revoke' ? 'Revoke' : 'Qualify judge'"
        [busy]="confirm.busy()" [error]="confirm.error()" [errorTitle]="confirmErrorTitle()" (confirmed)="confirmed()" (closed)="confirm.close()" />
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES],
})
export class ObsQualificationPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly toast = inject(AuraToastService);
  readonly draft = signal<QualificationDraft>(emptyQualificationDraft());
  readonly confirm = new ConfirmFlow<QualificationAction>();
  private qualificationId = newUuid('00000000-0000-4000-8000-000000000105');

  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().qualifications));
  readonly history = computed(() => this.store.data().qualifications?.items ?? []);
  readonly hasTrusted = computed(() => this.history().some((item) => item.state === 'qualified'));
  readonly revokeReason = computed(() => approvalReason(this.draft().approvalId));
  readonly confirmTitle = computed(() => (this.confirm.target()?.kind === 'revoke' ? 'Stop trusting this judge?' : 'Trust this AI judge?'));
  readonly confirmWhat = computed(() => {
    const action = this.confirm.target();
    if (!action) return '';
    return action.kind === 'revoke' ? action.judge : `${action.judge} · ${action.calibration}`;
  });
  readonly confirmAffects = computed(() => (this.confirm.target()?.kind === 'revoke' ? 'This qualification only' : 'Quality scores from this judge'));
  readonly confirmConsequence = computed(() => this.confirm.target()?.kind === 'revoke'
    ? 'Its scores become advice only and stop counting on Quality. History stays.'
    : 'Its scores start counting on Quality for the exact setup picked in this form.');
  readonly confirmErrorTitle = computed(() => (this.confirm.target()?.kind === 'revoke' ? "Couldn't revoke the judge" : "Couldn't qualify the judge"));

  judge(item: EvaluationQualification): string {
    return qualifiedJudgeLabel(item, this.store.data().evaluators?.items ?? []);
  }
  meta(item: EvaluationQualification): string { return qualificationMeta(item); }
  pill(item: EvaluationQualification) { return qualificationStatePill(item.state); }
  retry(): void { retryList(this.store, 'qualifications'); }

  askQualify(): void {
    const calibration = this.store.data().calibrations?.items.find((item) => item.calibrationId === this.draft().calibrationId);
    if (!calibration) return;
    const judge = qualifiedJudgeLabel(calibration, this.store.data().evaluators?.items ?? []);
    this.confirm.open({ kind: 'qualify', judge, calibration: calibration.calibrationId });
  }

  askRevoke(item: EvaluationQualification): void {
    if (this.revokeReason()) {
      document.getElementById('qualify-approval')?.focus();
      return;
    }
    this.confirm.open({ kind: 'revoke', qualification: item, judge: this.judge(item) });
  }

  async confirmed(): Promise<void> {
    const action = this.confirm.target();
    if (!action) return;
    if (action.kind === 'revoke') {
      const approval = this.draft().approvalId.trim();
      const done = await this.confirm.run(
        () => this.store.revokeQualification(action.qualification.qualificationId, { action: 'revoke', authorizationRecordId: approval, revokedAt: new Date().toISOString() }),
        "The check service didn't answer. The judge is still trusted.",
      );
      if (done) this.toast.show({ message: `${action.judge} is no longer trusted.`, tone: 'success' });
      return;
    }
    const data = this.store.data();
    const request = buildQualifyRequest(this.draft(), {
      calibrations: data.calibrations?.items ?? [], artifacts: data.artifacts?.items ?? [], datasets: data.datasets?.items ?? [],
    }, this.qualificationId);
    if (!request) { this.confirm.close(); return; }
    const done = await this.confirm.run(
      () => this.store.qualifyJudge(request),
      'The calibration may no longer be trusted, or the check service didn\'t answer. Pick another calibration or try again.',
    );
    if (!done) return;
    this.qualificationId = newUuid('00000000-0000-4000-8000-000000000108');
    this.toast.show({ message: `${action.judge} is now trusted.`, tone: 'success' });
  }
}
