import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import type { RunSummary } from '@aura/observatory-api-client';
import {
  ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { ObsPeriodService } from '../../ui/obs-period';
import { formatClockTime, formatCount } from '../../ui/obs-format';
import { ProblemsDataService } from './problems-data.service';
import { ObsProblemRowComponent } from './problem-row.component';
import { SLOW_PAGE_SIZE, periodPhrase, partOfRun, runMeta, runTitle } from './problems-view';

interface SlowRow {
  readonly runId: string;
  readonly title: string;
  readonly meta: string;
  readonly durationMs: number | null;
}

function slowRow(run: RunSummary): SlowRow {
  const part = partOfRun(run.componentIds);
  return { runId: run.runId, title: runTitle(part, run.status), meta: runMeta(run.startedAt, part.label, run.model), durationMs: run.durationMs };
}

/**
 * Problems › Slow (OBS-P-04): finished answers that took longer than 20 s in the period,
 * slowest first, 50 at a time. Data comes from the runs list (ProblemsDataService).
 */
@Component({
  selector: 'obs-slow-tab',
  standalone: true,
  imports: [ButtonComponent, EmptyStateComponent, ErrorStateComponent, LoadingStateComponent, StatusMessageComponent, ObsProblemRowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-status-message tone="info" live="off">
      <strong>Slow means it took longer than 20 seconds.</strong>
      Slowest first. Long jobs like research and workflows aren't counted, and failed answers are under Failed.
      <span class="bar-note">The line on each bar marks 20 s.</span>
    </aura-status-message>

    @switch (slow().state) {
      @case ('loading') {
        <aura-loading-state label="Loading slow runs" skeleton="row" [count]="4" />
      }
      @case ('error') {
        <aura-error-state
          title="Slow runs are unavailable"
          message="The Observatory couldn't load recent runs. Nothing was lost."
          (retry)="data.retry()"
        />
      }
      @default {
        @if (slow().state === 'stale') {
          <aura-status-message tone="warning" live="polite">
            Couldn't refresh slow runs. Showing what we had at {{ loadedAt() }}. The Observatory may be restarting.
            <button auraButton type="button" size="sm" variant="secondary" class="inline-action" (click)="data.retry()">Try again</button>
          </aura-status-message>
        }
        @if (rows().length === 0) {
          <aura-empty-state
            icon="circle-check"
            title="Nothing was slow"
            [message]="'No answer took longer than 20 seconds ' + phrase() + '.'"
          />
        } @else {
          <section class="slow" aria-label="Slow answers" [attr.aria-busy]="slow().state === 'refreshing' ? 'true' : null">
            <div class="list">
              @for (row of visible(); track row.runId) {
                <obs-problem-row
                  [runId]="row.runId"
                  [title]="row.title"
                  [meta]="row.meta"
                  [durationMs]="row.durationMs"
                  statusLabel="Slow"
                  tone="warning"
                  [showBar]="true"
                />
              }
            </div>
            <div class="footer">
              <span class="count" aria-live="polite">{{ countText() }}</span>
              @if (hasMore()) {
                <button auraButton type="button" variant="secondary" size="sm" (click)="showMore()">Load 50 more</button>
              }
            </div>
            @if (slow().partial) {
              <p class="note">
                Only the {{ scanned() }} most recent finished runs in this period were checked. Pick a shorter period to look at older ones.
              </p>
            }
          </section>
        }
      }
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .slow { display: flex; flex-direction: column; gap: var(--space-2); }
    .list { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); overflow: hidden; }
    .list > obs-problem-row:first-child ::ng-deep .row { border-top: 0; }
    .footer { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; padding: var(--space-2) 0; }
    .count, .note { color: var(--text-muted); font: var(--text-meta); }
    .note { margin: 0; }
    .inline-action { margin-left: var(--space-2); }
    @media (max-width: 760px) { .bar-note { display: none; } }
  `],
})
export class ObsSlowTabComponent {
  protected readonly data = inject(ProblemsDataService);
  private readonly periods = inject(ObsPeriodService);

  readonly slow = this.data.slow;
  readonly pages = signal(1);
  readonly rows = computed(() => this.slow().runs.map(slowRow));
  readonly visible = computed(() => this.rows().slice(0, this.pages() * SLOW_PAGE_SIZE));
  readonly hasMore = computed(() => this.visible().length < this.rows().length);
  readonly phrase = computed(() => periodPhrase(this.periods.period()));
  readonly loadedAt = computed(() => formatClockTime(this.slow().loadedAt));
  readonly scanned = computed(() => formatCount(this.slow().scanned));
  readonly countText = computed(() => {
    const shown = formatCount(this.visible().length);
    const total = `${formatCount(this.rows().length)}${this.slow().partial ? '+' : ''}`;
    return `Showing ${shown} of ${total} ${this.phrase()}`;
  });

  constructor() {
    // A new period starts again at the first 50.
    effect(() => {
      this.periods.period();
      untracked(() => this.pages.set(1));
    });
  }

  showMore(): void {
    this.pages.update((pages) => pages + 1);
  }
}
