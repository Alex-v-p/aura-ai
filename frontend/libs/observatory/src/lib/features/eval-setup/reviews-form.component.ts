import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import type { EvaluationReviewLabel, EvaluationReviewOutcome } from '@aura/observatory-api-client';
import { AuraInputDirective, AuraToastService, ButtonComponent, CardComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';
import { newUuid } from './eval-setup-wording';
import {
  buildReviewRequest,
  emptyReviewDraft,
  resultOptionLabel,
  reviewDisabledReason,
  scoreOptionLabel,
  type ReviewContext,
  type ReviewDraft,
} from './reviews.utils';

/** The "Mark a judge's score yourself" form of OBS-Q-13 (W2ObsQExpReviews, W2ObsQStatesExp3). */
@Component({
  selector: 'obs-reviews-form',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <form class="form" novalidate aria-label="Record a human review" (submit)="submit($event)">
        @if (failed()) {
          <aura-status-message tone="danger" title="Couldn't record your review" live="assertive">
            Check the owner approval ID and try again. Your answers are kept.
          </aura-status-message>
        }
        <div class="grid">
          <aura-field label="Check run" for="review-result" help="Pick a finished check run to see its scores.">
            <select auraInput id="review-result" [disabled]="busy()" (change)="pickResult($event)">
              <option value="" [selected]="!draft().resultId">Pick a check run</option>
              @for (result of results(); track result.resultId) {
                <option [value]="result.resultId" [selected]="result.resultId === draft().resultId">{{ resultLabel(result) }}</option>
              }
            </select>
          </aura-field>
          <aura-field label="Score to review" for="review-score-pick">
            <select auraInput id="review-score-pick" [disabled]="busy() || !scores().length" (change)="set('scoreId', $event)">
              <option value="" [selected]="!draft().scoreId">Pick a score</option>
              @for (score of scores(); track score.scoreId) {
                <option [value]="score.scoreId" [selected]="score.scoreId === draft().scoreId">{{ scoreLabel(score) }}</option>
              }
            </select>
          </aura-field>
          <aura-field label="Calibration set" for="review-calibration">
            <select auraInput id="review-calibration" [disabled]="busy()" (change)="set('calibrationId', $event)">
              <option value="" [selected]="!draft().calibrationId">Pick a calibration set</option>
              @for (calibration of calibrations(); track calibration.calibrationId) {
                <option [value]="calibration.calibrationId" [selected]="calibration.calibrationId === draft().calibrationId">
                  {{ calibration.calibrationId }} · version {{ calibration.calibrationVersion }}
                </option>
              }
            </select>
          </aura-field>
          <aura-field label="Your score (0 to 1)" for="review-value">
            <input auraInput id="review-value" inputmode="decimal" [disabled]="busy()" [value]="draft().reviewScore" (input)="set('reviewScore', $event)" />
          </aura-field>
          <aura-field label="Was the answer right?" for="review-outcome">
            <select auraInput id="review-outcome" [disabled]="busy()" (change)="setOutcome($event)">
              @for (option of outcomes; track option.value) {
                <option [value]="option.value" [selected]="option.value === draft().outcome">{{ option.label }}</option>
              }
            </select>
          </aura-field>
          <aura-field label="Your verdict on the judge" for="review-label">
            <select auraInput id="review-label" [disabled]="busy()" (change)="setLabel($event)">
              @for (option of labels; track option.value) {
                <option [value]="option.value" [selected]="option.value === draft().label">{{ option.label }}</option>
              }
            </select>
          </aura-field>
          <aura-field label="Owner approval ID" for="review-approval" help="Proves the owner allowed this review. Shown in Settings › Advanced in Aura.">
            <input auraInput id="review-approval" autocomplete="off" spellcheck="false" [disabled]="busy()" [value]="draft().approvalId" (input)="set('approvalId', $event)" />
          </aura-field>
        </div>
        <div class="actions">
          @if (reason(); as why) { <p class="reason" id="review-reason">{{ why }}</p> }
          <button auraButton type="submit" variant="primary" [busy]="busy()" [attr.aria-disabled]="reason() ? 'true' : null"
            [attr.aria-describedby]="reason() ? 'review-reason' : null">{{ busy() ? 'Recording…' : 'Record review' }}</button>
        </div>
      </form>
    </aura-card>
  `,
  styles: [`
    :host { display: block; }
    .form { display: grid; gap: var(--space-4); }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; }
    .reason { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class ObsReviewsFormComponent {
  readonly store = inject(EvaluationWorkspaceStore);
  private readonly toast = inject(AuraToastService);
  readonly draft = signal<ReviewDraft>(emptyReviewDraft());
  readonly failed = signal(false);
  private reviewId = newUuid('00000000-0000-4000-8000-000000000104');
  readonly outcomes: ReadonlyArray<{ readonly value: EvaluationReviewOutcome; readonly label: string }> = [
    { value: 'pass', label: 'Pass' }, { value: 'fail', label: 'Fail' }, { value: 'inconclusive', label: 'Not sure' },
  ];
  readonly labels: ReadonlyArray<{ readonly value: EvaluationReviewLabel; readonly label: string }> = [
    { value: 'accepted', label: 'Accepted' }, { value: 'rejected', label: 'Rejected' }, { value: 'needs_review', label: 'Needs another look' },
  ];

  readonly results = computed(() => this.store.data().results?.items ?? []);
  readonly calibrations = computed(() => this.store.data().calibrations?.items ?? []);
  readonly scores = computed(() => (this.store.selectedResult()?.resultId === this.draft().resultId ? this.store.data().scores?.items ?? [] : []));
  readonly busy = computed(() => this.store.busyAction() === 'review');
  private readonly context = computed<ReviewContext>(() => {
    const data = this.store.data();
    const selected = this.store.selectedResult();
    return {
      results: this.results(),
      scores: selected && data.scores ? data.scores.items : null,
      selectedResultId: selected?.resultId ?? null,
      calibrations: this.calibrations(),
      datasets: data.datasets?.items ?? [],
      fallbackDataset: this.store.selectedDataset(),
    };
  });
  readonly reason = computed(() => reviewDisabledReason(this.draft(), this.context()));

  resultLabel(result: Parameters<typeof resultOptionLabel>[0]): string {
    const data = this.store.data();
    return resultOptionLabel(result, data.suites?.items ?? [], data.datasets?.items ?? []);
  }
  scoreLabel(score: Parameters<typeof scoreOptionLabel>[0]): string { return scoreOptionLabel(score); }

  set(field: 'scoreId' | 'calibrationId' | 'reviewScore' | 'approvalId', event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
    this.draft.update((draft) => ({ ...draft, [field]: value }));
    this.failed.set(false);
  }
  setOutcome(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as EvaluationReviewOutcome;
    this.draft.update((draft) => ({ ...draft, outcome: value }));
  }
  setLabel(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as EvaluationReviewLabel;
    this.draft.update((draft) => ({ ...draft, label: value }));
  }

  /** Picking a run loads its scores (store.inspectResult). */
  pickResult(event: Event): void {
    const resultId = (event.target as HTMLSelectElement).value;
    this.draft.update((draft) => ({ ...draft, resultId, scoreId: '' }));
    this.failed.set(false);
    if (resultId) void this.store.inspectResult(resultId);
  }

  async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.busy() || this.reason()) return;
    const request = buildReviewRequest(this.draft(), this.context(), this.reviewId);
    if (!request) return;
    this.failed.set(false);
    const recorded = await this.store.submitReview(request);
    if (!recorded) { this.failed.set(true); return; }
    this.toast.show({ message: 'Review recorded.', tone: 'success' });
    this.reviewId = newUuid('00000000-0000-4000-8000-000000000107');
    this.draft.update((draft) => ({ ...emptyReviewDraft(), resultId: draft.resultId, calibrationId: draft.calibrationId, approvalId: draft.approvalId }));
  }
}
