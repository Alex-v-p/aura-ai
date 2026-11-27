import { ChangeDetectionStrategy, Component, DestroyRef, Input, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { EvaluationRegression } from '@aura/observatory-api-client';
import { ButtonComponent, EmptyStateComponent, LoadMoreComponent, PillComponent } from '@aura/shared/ui';
import { decisionLabel, decisionTone, regressionTitle } from './experiment-labels';
import type { ExperimentWorkspaceStore } from './experiment-workspace.store';
import { formatClockTime } from '../../ui/obs-format';
import { EXPERIMENTS_PAGE_SIZE as LIST_PAGE_SIZE } from './experiments-page-helpers';
import { ObsRegressionDetailViewComponent } from './regression-detail-view.component';

/** Newest comparison first; one row per regression version. */
export function sortRegressions(items: readonly EvaluationRegression[]): EvaluationRegression[] {
  return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** "That's all 4" when everything is loaded. */
export function regressionsEndLabel(count: number): string {
  return count === 1 ? "That's the only one" : `That's all ${count}`;
}

const PHONE_QUERY = '(max-width: 760px)';

/**
 * Regressions master-detail (OBS-Q-27, W2ObsQExpRegression + Phone): the list scrolls in its box on
 * the left and the selected comparison shows on the right; on phones it opens under its row.
 */
@Component({
  selector: 'obs-regressions-view',
  standalone: true,
  imports: [RouterLink, ButtonComponent, EmptyStateComponent, LoadMoreComponent, PillComponent, ObsRegressionDetailViewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!sorted().length) {
      <aura-empty-state icon="history" title="No regressions yet" message="Each time you compare with a baseline, the result is saved here.">
        <a auraButton variant="primary" routerLink="/more/experiments/compare">Compare with baseline</a>
      </aura-empty-state>
    } @else {
      <div class="split" [class.has-detail]="!!selected && !phone()">
        <div class="list-col">
          <ul class="list" aria-label="Comparisons with a baseline">
            @for (item of shown(); track item.regressionId + item.regressionVersion) {
              <li [class.selected]="isSelected(item) && (!phone() || openOnPhone)">
                <a
                  class="row"
                  [routerLink]="['/more/experiments/regressions', item.regressionId]"
                  [attr.aria-current]="isSelected(item) && (!phone() || openOnPhone) ? 'page' : null"
                >
                  <span class="row-title">{{ regressionTitle(item) }}</span>
                  <span class="row-meta">{{ formatClockTime(item.createdAt) }}</span>
                  <aura-pill [tone]="decisionTone(item.decision)">{{ decisionLabel(item.decision) }}</aura-pill>
                </a>
                @if (phone() && openOnPhone && isSelected(item) && selected) {
                  <div class="inline-detail">
                    <obs-regression-detail-view [store]="store" [regression]="selected" />
                  </div>
                }
              </li>
            }
          </ul>
          @if (hasMore()) {
            <aura-load-more
              [shown]="shown().length"
              itemLabel="comparisons"
              [hasMore]="true"
              [loading]="store.loadingMore() === 'regressions'"
              (loadMore)="showMore()"
            />
          } @else {
            <p class="end">{{ endLabel(sorted().length) }}</p>
          }
        </div>
        @if (selected && !phone()) {
          <div class="detail-col">
            <obs-regression-detail-view [store]="store" [regression]="selected" />
          </div>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    ul { list-style: none; margin: 0; padding: 0; }
    .split { display: grid; gap: var(--space-6); grid-template-columns: minmax(0, 1fr); }
    .split.has-detail { grid-template-columns: minmax(15rem, 20rem) minmax(0, 1fr); align-items: start; }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); max-height: 32rem; overflow: auto; }
    .has-detail .list { max-height: 40rem; }
    .list > li + li { border-top: 1px solid var(--border); }
    .row {
      align-items: center; color: var(--text); display: grid; gap: 2px var(--space-3); grid-template-columns: minmax(0, 1fr) auto;
      min-height: 44px; padding: var(--space-3) var(--space-4); text-decoration: none;
    }
    .row:hover { background: var(--surface-subtle); }
    .selected .row { background: var(--accent-subtle); }
    .row-title { font: var(--text-label); grid-column: 1; overflow-wrap: anywhere; }
    .row-meta { color: var(--text-muted); font: var(--text-meta); grid-column: 1; }
    .row aura-pill { grid-column: 2; grid-row: 1 / span 2; }
    .inline-detail { border-top: 1px solid var(--border); padding: var(--space-4); }
    .end { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; }
    .detail-col { min-width: 0; }
    @media (forced-colors: active) { .selected .row { outline: 2px solid CanvasText; } }
  `],
})
export class ObsRegressionsViewComponent {
  @Input({ required: true }) store!: ExperimentWorkspaceStore;
  /** The comparison to show; null shows the list only. */
  @Input() selected: EvaluationRegression | null = null;
  /** On phones, open the selected comparison under its row (off for the plain list page). */
  @Input() openOnPhone = true;

  readonly limit = signal(LIST_PAGE_SIZE);
  readonly phone = signal(false);

  readonly regressionTitle = regressionTitle;
  readonly decisionLabel = decisionLabel;
  readonly decisionTone = decisionTone;
  readonly formatClockTime = formatClockTime;
  readonly endLabel = regressionsEndLabel;

  constructor() {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const media = window.matchMedia(PHONE_QUERY);
      this.phone.set(media.matches);
      const listener = (event: MediaQueryListEvent): void => this.phone.set(event.matches);
      media.addEventListener?.('change', listener);
      inject(DestroyRef).onDestroy(() => media.removeEventListener?.('change', listener));
    }
  }

  sorted(): EvaluationRegression[] { return sortRegressions(this.store.data().regressions?.items ?? []); }
  shown(): EvaluationRegression[] { return this.sorted().slice(0, this.limit()); }
  hasMore(): boolean { return this.sorted().length > this.limit() || Boolean(this.store.data().regressions?.nextCursor); }

  isSelected(item: EvaluationRegression): boolean {
    return Boolean(this.selected && this.selected.regressionId === item.regressionId && this.selected.regressionVersion === item.regressionVersion);
  }

  async showMore(): Promise<void> {
    const next = this.limit() + LIST_PAGE_SIZE;
    if (this.sorted().length < next && this.store.data().regressions?.nextCursor) await this.store.loadMore('regressions');
    this.limit.set(next);
  }
}
