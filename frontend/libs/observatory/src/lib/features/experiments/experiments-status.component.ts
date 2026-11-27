import { ChangeDetectionStrategy, Component, Input } from '@angular/core';
import { ButtonComponent, ErrorStateComponent, LoadingStateComponent, StatusMessageComponent } from '@aura/shared/ui';
import { formatClockTime } from '../../ui/obs-format';
import { failedSourcesLabel } from './experiment-labels';
import type { ExperimentWorkspaceStore } from './experiment-workspace.store';

/** What a page should render for the store's current state. */
export type ExperimentPageView = 'loading' | 'error' | 'ready';

/**
 * - `loading`: first load, nothing to show yet (skeleton);
 * - `error`: the load failed and there is no data (full error with Try again);
 * - `ready`: data is there (possibly partial or stale; the status banner explains).
 */
export function experimentPageView(store: Pick<ExperimentWorkspaceStore, 'state' | 'data'>): ExperimentPageView {
  const state = store.state();
  const hasData = Boolean(store.data().experiments || store.data().baselines || store.data().regressions || store.data().history);
  if (hasData) return 'ready';
  if (state === 'loading') return 'loading';
  if (state === 'unavailable' || state === 'error' || state === 'unauthorized' || state === 'disconnected' || state === 'stale') return 'error';
  return 'ready';
}

/**
 * One status area per Experiments page (W2ObsQStatesExp: "one banner instead of the stacked
 * warnings"): first-load skeleton, full error with Try again, or a single banner over loaded data
 * (some sources unavailable, live updates paused, a failed action). Pages render their content
 * only when `experimentPageView(store) === 'ready'`.
 */
@Component({
  selector: 'obs-experiments-status',
  standalone: true,
  imports: [ButtonComponent, ErrorStateComponent, LoadingStateComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @switch (view()) {
      @case ('loading') {
        <aura-loading-state [label]="'Loading ' + what" [skeleton]="skeleton" [count]="4" />
      }
      @case ('error') {
        <aura-error-state
          [title]="errorTitle()"
          message="The Observatory didn't answer. Nothing was lost."
          (retry)="retry()"
        />
      }
      @default {
        @if (banner(); as b) {
          <aura-status-message [tone]="b.tone" [title]="b.title" [live]="b.tone === 'danger' ? 'assertive' : 'polite'">
            <p class="banner-text">{{ b.message }}</p>
            @if (b.retry) {
              <button auraButton type="button" size="sm" variant="secondary" icon="refresh" [disabled]="busy()" (click)="retry()">
                {{ b.retry }}
              </button>
            }
          </aura-status-message>
        }
      }
    }
  `,
  styles: [`
    :host { display: block; }
    :host:empty { display: none; }
    .banner-text { margin: 0 0 var(--space-2); }
  `],
})
export class ObsExperimentsStatusComponent {
  // Decorator inputs: the specs render through JIT, which does not register signal inputs.
  @Input({ required: true }) store!: ExperimentWorkspaceStore;
  /** "experiments and baselines", "baselines", … */
  @Input() what = 'experiments and baselines';
  @Input() skeleton: 'row' | 'card' | 'text' = 'row';
  /** Hide the store's last action error here (a page shows it next to its own form instead). */
  @Input() showActionErrors = true;

  view(): ExperimentPageView { return experimentPageView(this.store); }
  errorTitle(): string { return `Couldn't load ${this.what}`; }
  busy(): boolean { return Boolean(this.store.busyAction()) || this.store.state() === 'loading'; }

  banner(): { tone: 'info' | 'warning' | 'danger'; title: string; message: string; retry: string | null } | null {
    const store = this.store;
    const state = store.state();
    const updated = store.lastUpdatedAt();
    if (state === 'partial') {
      const sources = failedSourcesLabel(store.failedSources());
      return {
        tone: 'warning',
        title: sources ? `Some sources are unavailable: ${sources}` : 'Some sources are unavailable',
        message: 'Experiments and baselines below are correct. Comparisons may be missing.',
        retry: 'Retry sources',
      };
    }
    if (state === 'disconnected') {
      return { tone: 'info', title: 'Live updates paused', message: `Showing what was loaded at ${formatClockTime(updated)}. Refresh to check again.`, retry: 'Retry live updates' };
    }
    if (state === 'stale' && store.error()) {
      return { tone: 'warning', title: 'Showing the last good data', message: `Loaded at ${formatClockTime(updated)}. The last request didn't finish.`, retry: 'Try again' };
    }
    if ((state === 'unavailable' || state === 'error') && store.data().experiments) {
      return { tone: 'danger', title: "Couldn't refresh", message: `Showing what was loaded at ${formatClockTime(updated)}. Nothing was lost.`, retry: 'Try again' };
    }
    if (this.showActionErrors && state === 'rejected' && store.error()) {
      return { tone: 'danger', title: "That didn't work", message: store.error() ?? '', retry: null };
    }
    return null;
  }

  retry(): void {
    void this.store.retry();
  }
}
