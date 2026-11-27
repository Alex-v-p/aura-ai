import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { EvaluationEvaluator, EvaluationQualification, EvaluationSuite } from '@aura/observatory-api-client';
import {
  AuraToastService,
  ButtonComponent,
  CardComponent,
  EmptyStateComponent,
  LoadMoreComponent,
  PageComponent,
  PageHeaderComponent,
} from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { formatClockTime } from '../../ui/obs-format';
import { retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { judgeKindLabel, judgeLabel, measureLabel, scopeStatus } from './eval-setup-wording';

/** "Rule-based · measures Right tool used · 1 part of Aura · In use by 2 suites". */
export function judgeMetaLine(
  evaluator: EvaluationEvaluator,
  suites: ReadonlyArray<EvaluationSuite>,
  qualifications: ReadonlyArray<EvaluationQualification>,
): string {
  const parts = evaluator.componentIds.length;
  const using = suites.filter((suite) => suite.evaluators.some((ref) => ref.evaluatorId === evaluator.evaluatorId && ref.evaluatorVersion === evaluator.evaluatorVersion)).length;
  const usage = using ? `In use by ${using} ${using === 1 ? 'suite' : 'suites'}` : 'Not used by a suite yet';
  const line = [judgeKindLabel(evaluator.kind), `measures ${measureLabel(evaluator.metric)}`, `${parts} ${parts === 1 ? 'part' : 'parts'} of Aura`, usage];
  if (evaluator.kind === 'local_judge') {
    const trusted = qualifications.find((item) => item.state === 'qualified' && item.evaluator.evaluatorId === evaluator.evaluatorId && item.evaluator.evaluatorVersion === evaluator.evaluatorVersion);
    line.push(trusted ? `Trusted since ${formatClockTime(trusted.createdAt)}` : 'Not trusted yet, advice only');
  }
  return line.join(' · ');
}

/** OBS-Q-10 Judges (W2ObsQExpJudges, W2ObsQStatesExp2). */
@Component({
  selector: 'obs-judges-page',
  standalone: true,
  imports: [PageComponent, PageHeaderComponent, ButtonComponent, CardComponent, EmptyStateComponent, LoadMoreComponent, ObsEvalBackLinkComponent, ObsEvalScopeStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link />
      <aura-page-header title="Judges" description="Who marks each answer: a rule, an AI judge, or you." />

      <div class="stack">
        <obs-eval-scope-state [status]="status()" loadingLabel="Loading judges" errorTitle="Couldn't load judges" (retry)="retry()">
          @if (judges().length) {
            <aura-card padding="none">
              <ul class="rows" aria-label="Judges">
                @for (judge of judges(); track judge.evaluatorId + judge.evaluatorVersion) {
                  <li class="row" [class.selected]="isSelected(judge)">
                    <div class="row-main">
                      <p class="row-title">{{ label(judge) }}<span class="version">version {{ judge.evaluatorVersion }}</span></p>
                      <p class="row-meta">{{ meta(judge) }}</p>
                    </div>
                    <div class="row-side">
                      <button auraButton type="button" size="sm" [attr.aria-pressed]="isSelected(judge)" (click)="use(judge)">
                        {{ isSelected(judge) ? 'In use for new suites' : 'Use this version' }}
                      </button>
                    </div>
                  </li>
                }
              </ul>
            </aura-card>
            <aura-load-more [shown]="judges().length" [total]="null" itemLabel="judges" [hasMore]="!!store.data().evaluators?.nextCursor"
              [loading]="store.busyAction() === 'load-more:evaluators'" (loadMore)="store.loadMore('evaluators')" />
          } @else {
            <aura-empty-state icon="users" title="No judges yet" message="Judges are added when Aura's check service is set up. Nothing to do here." />
          }
        </obs-eval-scope-state>

        <p class="note">"Use this version" selects the judge for the next new suite and check run.</p>

        <details class="tech">
          <summary>Advanced</summary>
          <ul>
            @for (judge of judges(); track judge.evaluatorId + judge.evaluatorVersion) {
              <li>{{ label(judge) }}: kind <code>{{ judge.kind }}</code> · judge ID <code>{{ judge.evaluatorId }}</code> · measure key <code>{{ judge.metric }}</code></li>
            } @empty {
              <li>No judges loaded.</li>
            }
          </ul>
        </details>
      </div>
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES],
})
export class ObsJudgesPageComponent {
  readonly store = connectEvaluationWorkspace();
  private readonly toast = inject(AuraToastService);

  readonly judges = computed(() => this.store.data().evaluators?.items ?? []);
  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().evaluators));

  label(judge: EvaluationEvaluator): string { return judgeLabel(judge); }
  meta(judge: EvaluationEvaluator): string {
    const data = this.store.data();
    return judgeMetaLine(judge, data.suites?.items ?? [], data.qualifications?.items ?? []);
  }
  isSelected(judge: EvaluationEvaluator): boolean {
    const selected = this.store.selectedEvaluator();
    return selected?.evaluatorId === judge.evaluatorId && selected.evaluatorVersion === judge.evaluatorVersion;
  }
  retry(): void { retryList(this.store, 'evaluators'); }

  use(judge: EvaluationEvaluator): void {
    this.store.selectEvaluator(judge);
    this.toast.show({ message: `${judgeLabel(judge)} ${judge.evaluatorVersion} selected for new suites and check runs.`, tone: 'success' });
  }
}
