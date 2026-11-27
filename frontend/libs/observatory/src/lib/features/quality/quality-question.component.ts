import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ChangedQuestion } from './quality-view';
import { formatScoreValue, outcomePastTense } from './quality-wording';

/**
 * One changed question (OBS-Q-02 examples, OBS-Q-03 list): "Question 3 · Right tool used",
 * Before / Now with the outcome and score, and a link to the check run that produced "Now".
 * Question text is not collected (metadata only), so the question is named by its number.
 */
@Component({
  selector: 'obs-quality-question',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <article class="case">
      <p class="title" [attr.title]="'Key: ' + question.metric"><strong>Question {{ number ?? '?' }} · {{ question.measure }}</strong></p>
      <div class="ba">
        <p class="side" [class.good]="question.before === 'pass'" [class.bad]="question.before === 'fail'">
          <b>Before: {{ question.before ? past(question.before) : 'no result' }}</b>
          <span class="num">Score {{ score(question.beforeValue) }}</span>
        </p>
        <p class="side" [class.good]="question.now === 'pass'" [class.bad]="question.now === 'fail'">
          <b>Now: {{ past(question.now) }}</b>
          <span class="num">Score {{ score(question.nowValue) }}</span>
        </p>
      </div>
      <a class="link" [routerLink]="['/quality/runs', question.resultId]">Open the check run</a>
    </article>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .case { border: 1px solid var(--border); border-radius: var(--r-sm); padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-2); }
    .title { margin: 0; font: var(--text-label); color: var(--text); overflow-wrap: anywhere; }
    .ba { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
    .side { margin: 0; border-radius: var(--r-sm); padding: var(--space-2) var(--space-3); font: var(--text-meta); background: var(--surface-subtle); color: var(--text); display: flex; flex-direction: column; gap: 2px; }
    .side b { font-weight: 650; }
    .side.good { background: var(--success-surface); color: var(--success-text); }
    .side.bad { background: var(--danger-surface); color: var(--danger-text); }
    .link { color: var(--accent-text); font: var(--text-meta); align-self: flex-start; min-height: 24px; display: inline-flex; align-items: center; }
    .num { font-variant-numeric: tabular-nums; }
    @media (max-width: 760px) { .ba { grid-template-columns: minmax(0, 1fr); } .link { min-height: 44px; } }
  `],
})
export class ObsQualityQuestionComponent {
  @Input({ required: true }) question!: ChangedQuestion;
  @Input() number: number | null = null;

  past(outcome: ChangedQuestion['now']): string { return outcomePastTense(outcome); }
  score(value: number | null): string { return formatScoreValue(value); }
}
