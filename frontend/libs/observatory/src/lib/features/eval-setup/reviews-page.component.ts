import { ChangeDetectionStrategy, Component, computed } from '@angular/core';
import type { EvaluationCalibration } from '@aura/observatory-api-client';
import { CardComponent, EmptyStateComponent, LoadMoreComponent, PageComponent, PageHeaderComponent, PillComponent } from '@aura/shared/ui';
import { connectEvaluationWorkspace } from '../evaluation/evaluation-workspace.store';
import { formatPercent } from '../../ui/obs-format';
import { retryList } from './eval-setup-confirm';
import { EVAL_SETUP_STYLES } from './eval-setup-styles';
import { ObsEvalBackLinkComponent, ObsEvalScopeStateComponent } from './eval-setup-ui.components';
import { calibrationEligibilityPill, reviewLabelPill, scopeStatus } from './eval-setup-wording';
import { ObsReviewsFormComponent } from './reviews-form.component';
import { reviewMeta, reviewTitle } from './reviews.utils';

/** "120 of your labels · judge agreed 91% of the time" (+ "needs more agreement" when not trusted yet). */
export function calibrationLine(calibration: EvaluationCalibration): string {
  const labels = `${calibration.sampleCount} of your ${calibration.sampleCount === 1 ? 'label' : 'labels'}`;
  const line = `${labels} · judge agreed ${formatPercent(calibration.agreementRate)} of the time`;
  return calibration.eligibility === 'eligible' ? line : `${line} · needs more agreement`;
}

/** OBS-Q-13 Human reviews and calibration (W2ObsQExpReviews, W2ObsQStatesExp3). */
@Component({
  selector: 'obs-reviews-page',
  standalone: true,
  imports: [
    PageComponent, PageHeaderComponent, CardComponent, EmptyStateComponent, LoadMoreComponent, PillComponent, ObsEvalBackLinkComponent,
    ObsEvalScopeStateComponent, ObsReviewsFormComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <obs-eval-back-link />
      <aura-page-header title="Human reviews" description="Mark a judge's score yourself. Your labels decide whether an AI judge can be trusted." />

      <div class="stack">
        <obs-eval-scope-state [status]="status()" loadingLabel="Loading human reviews" errorTitle="Couldn't load human reviews" (retry)="retry()">
          <obs-reviews-form />

          <section class="section" aria-labelledby="reviews-title">
            <div class="section-head">
              <h2 class="section-title" id="reviews-title">Your reviews</h2>
              <span class="note">{{ reviews().length }} {{ reviews().length === 1 ? 'review' : 'reviews' }}{{ store.data().reviews?.nextCursor ? ' shown' : '' }}</span>
            </div>
            @if (reviews().length) {
              <aura-card padding="none">
                <ul class="rows" aria-labelledby="reviews-title">
                  @for (review of reviews(); track review.reviewId) {
                    <li class="row">
                      <div class="row-main">
                        <p class="row-title">{{ title(review) }}</p>
                        <p class="row-meta">{{ meta(review) }}</p>
                      </div>
                      <div class="row-side">
                        <aura-pill [tone]="labelPill(review).tone">{{ labelPill(review).label }}</aura-pill>
                      </div>
                    </li>
                  }
                </ul>
              </aura-card>
              <aura-load-more [shown]="reviews().length" [total]="null" itemLabel="reviews" [hasMore]="!!store.data().reviews?.nextCursor"
                [loading]="store.busyAction() === 'load-more:reviews'" (loadMore)="store.loadMore('reviews')" />
            } @else {
              <aura-empty-state icon="users" title="No human reviews yet" message="Pick a score above and say whether the judge got it right." [headingLevel]="3" />
            }
          </section>

          <section class="section" aria-labelledby="calibration-title">
            <h2 class="section-title" id="calibration-title">Calibration results</h2>
            @if (calibrations().length) {
              <div class="cards">
                @for (calibration of calibrations(); track calibration.calibrationId + calibration.calibrationVersion) {
                  <aura-card>
                    <div class="calibration">
                      <p class="row-title">{{ calibration.calibrationId }}</p>
                      <aura-pill [tone]="eligibility(calibration).tone">{{ eligibility(calibration).label }}</aura-pill>
                      <p class="row-meta">{{ line(calibration) }}</p>
                    </div>
                  </aura-card>
                }
              </div>
            } @else {
              <p class="note">No calibration results yet. They appear once you have reviewed enough scores of a judge.</p>
            }
          </section>
        </obs-eval-scope-state>

        <details class="tech">
          <summary>Advanced</summary>
          <p>Raw verdicts: <code>accepted</code>, <code>rejected</code>, <code>needs_review</code>.</p>
          <ul>
            @for (score of store.data().scores?.items ?? []; track score.scoreId) {
              <li>Score <code>{{ score.scoreId }}</code> · measure key <code>{{ score.metric }}</code> · disposition <code>{{ score.scoreDisposition }}</code></li>
            }
            @for (review of reviews(); track review.reviewId) {
              <li>Review <code>{{ review.reviewId }}</code> · verdict <code>{{ review.reviewLabel }}</code> · outcome <code>{{ review.reviewOutcome }}</code>
                · disagreement <code>{{ review.disagreement }}</code> · calibration <code>{{ review.calibration.resourceId }}</code></li>
            }
          </ul>
        </details>
      </div>
    </aura-page>
  `,
  styles: [EVAL_SETUP_STYLES, `
    .cards { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr)); }
    .calibration { display: grid; gap: var(--space-2); justify-items: start; }
  `],
})
export class ObsReviewsPageComponent {
  readonly store = connectEvaluationWorkspace();

  readonly status = computed(() => scopeStatus(this.store.state(), this.store.data().reviews));
  readonly reviews = computed(() => this.store.data().reviews?.items ?? []);
  readonly calibrations = computed(() => this.store.data().calibrations?.items ?? []);

  title(review: Parameters<typeof reviewTitle>[0]): string {
    const data = this.store.data();
    return reviewTitle(review, data.scores?.items ?? [], data.results?.items ?? [], data.suites?.items ?? [], data.datasets?.items ?? []);
  }
  meta(review: Parameters<typeof reviewMeta>[0]): string { return reviewMeta(review); }
  labelPill(review: Parameters<typeof reviewMeta>[0]) { return reviewLabelPill(review.reviewLabel); }
  eligibility(calibration: EvaluationCalibration) { return calibrationEligibilityPill(calibration.eligibility); }
  line(calibration: EvaluationCalibration): string { return calibrationLine(calibration); }
  retry(): void { retryList(this.store, 'reviews'); }
}
