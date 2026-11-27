import { ChangeDetectionStrategy, Component, DestroyRef, Input, OnInit, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  ButtonComponent,
  EmptyStateComponent,
  IconComponent,
  LoadingStateComponent,
  PageComponent,
  PageHeaderComponent,
  StatusMessageComponent,
} from '@aura/shared/ui';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { ObsCompareResultComponent } from './compare-result.component';
import { PICK_ERROR_TEXT, compareNotices, pickError, runOption, type PickError } from './compare-view';
import { ObsRunPickerComponent } from './run-picker.component';

/**
 * More › Compare two runs (OBS-P-24, OBS-P-25). Picks live in this page only: they are prefilled
 * from `?left=&right=` (the run page's "Compare with a good run") but never written to the URL.
 */
@Component({
  selector: 'obs-compare-page',
  standalone: true,
  imports: [
    RouterLink,
    ButtonComponent,
    EmptyStateComponent,
    IconComponent,
    LoadingStateComponent,
    PageComponent,
    PageHeaderComponent,
    StatusMessageComponent,
    ObsCompareResultComponent,
    ObsRunPickerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="wide">
      <a class="back" routerLink="/more"><aura-icon name="arrow-left" [size]="16" />Back to More</a>
      <aura-page-header
        title="Compare two runs"
        description="Put two runs side by side to see which step was slower or different."
      />

      @if (runsEmpty()) {
        <aura-empty-state
          icon="history"
          title="No runs are available to compare yet"
          message="Runs appear a few seconds after a chat or job."
        >
          <button auraButton type="button" icon="refresh" (click)="retryRuns()">Retry runs</button>
        </aura-empty-state>
      } @else {
        @if (runsStale()) {
          <aura-status-message tone="warning" title="The run list couldn't refresh.">
            The newest runs may be missing from the pickers.
            <button auraButton type="button" size="sm" variant="ghost" (click)="retryRuns()">Retry runs</button>
          </aura-status-message>
        }

        <section class="picks" aria-labelledby="compare-picks-title">
          <div class="picks-head">
            <h2 id="compare-picks-title">Choose two runs</h2>
            <button auraButton type="button" variant="ghost" size="sm" icon="undo" [disabled]="!hasAnyPick()" (click)="reset()">Reset</button>
          </div>
          <form class="pick-row" (submit)="compare($event)" novalidate>
            <obs-run-picker
              #pickerA
              pickerId="compare-run-a"
              label="A · compare against this"
              [options]="options()"
              [value]="leftPick()"
              [disabled]="comparing()"
              [invalid]="errorShown() === 'same'"
              [describedBy]="errorShown() ? 'compare-pick-error' : 'compare-pick-help'"
              (valueChange)="setLeft($event)"
            />
            <button
              auraButton
              class="swap"
              type="button"
              variant="ghost"
              aria-label="Swap A and B"
              [disabled]="comparing() || (!leftPick() && !rightPick())"
              (click)="swap()"
            >Swap</button>
            <obs-run-picker
              pickerId="compare-run-b"
              label="B"
              [options]="options()"
              [value]="rightPick()"
              [disabled]="comparing()"
              [invalid]="errorShown() === 'same'"
              [describedBy]="errorShown() ? 'compare-pick-error' : 'compare-pick-help'"
              (valueChange)="setRight($event)"
            />
            <button auraButton class="go" type="submit" variant="primary" [busy]="comparing()" [disabled]="comparing()">
              {{ comparing() ? 'Comparing…' : 'Compare' }}
            </button>
          </form>
          @if (errorShown(); as error) {
            <p id="compare-pick-error" class="pick-error" role="alert">
              <aura-icon name="circle-alert" [size]="16" />{{ errorText(error) }}
            </p>
          }
          <p id="compare-pick-help" class="help">
            Your picks stay on this page only. They aren't saved or added to the link.
            Only timings, steps and versions are compared, never chat text.
          </p>
        </section>

        @if (showGuidance()) {
          <aura-status-message tone="info" title="Pick two runs to compare">
            Tip: from a failed run in Problems, choose "Compare with a good run".
            <a routerLink="/problems">Go to Problems</a>
          </aura-status-message>
        }

        @if (selectionChanged()) {
          <aura-status-message tone="info" title="Your picks changed.">
            The result below is still for the earlier pair. Press Compare to update it, or Reset.
          </aura-status-message>
        }

        @for (notice of notices(); track notice.title) {
          <aura-status-message [tone]="notice.tone" [title]="notice.title" [live]="notice.tone === 'danger' ? 'assertive' : 'polite'">
            {{ notice.message }}
            @if (notice.retry) {
              <button auraButton type="button" size="sm" variant="ghost" icon="refresh" (click)="retryComparison()">Retry comparison</button>
            }
          </aura-status-message>
        }

        @if (comparison().state === 'loading') {
          <aura-loading-state label="Comparing the two runs…" skeleton="row" [count]="4" />
        }

        @if (comparison().result; as result) {
          <obs-compare-result
            #resultView
            [result]="result"
            [obsolete]="selectionChanged()"
            [busy]="comparison().state === 'refreshing'"
          />
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .back { align-items: center; align-self: flex-start; color: var(--text-muted); display: inline-flex; font: var(--text-label); gap: var(--space-1); min-height: 24px; text-decoration: none; }
    .back:hover { color: var(--text); text-decoration: underline; }
    .picks { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: grid; gap: var(--space-4); padding: var(--space-6); }
    .picks-head { align-items: center; display: flex; gap: var(--space-3); justify-content: space-between; }
    h2 { font: var(--text-card-title); margin: 0; }
    .pick-row { align-items: end; display: grid; gap: var(--space-3); grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; }
    .swap { margin-bottom: 2px; }
    .pick-error { align-items: center; color: var(--danger-text); display: flex; font: var(--text-label); gap: var(--space-2); margin: 0; }
    .help { color: var(--text-muted); font: var(--text-meta); margin: 0; max-width: 70ch; }
    a { color: var(--accent-text, var(--accent)); }
    @media (max-width: 760px) {
      .picks { padding: var(--space-4); }
      .pick-row { grid-template-columns: minmax(0, 1fr); }
      .swap { justify-self: start; }
      .go { justify-self: stretch; }
    }
  `],
})
export class ObsComparePageComponent implements OnInit {
  /**
   * `?left=` and `?right=` query params (withComponentInputBinding). Decorator inputs (not
   * `input()`): the vitest JIT renderer only binds decorator metadata.
   */
  @Input() left: string | undefined;
  @Input() right: string | undefined;

  readonly store = inject(ObservatoryStore);
  private readonly refresh = inject(ObsRefreshService);
  @ViewChild('pickerA') private pickerA?: ObsRunPickerComponent;
  @ViewChild('resultView') private resultView?: ObsCompareResultComponent;

  readonly leftPick = signal('');
  readonly rightPick = signal('');
  readonly attempted = signal(false);

  readonly comparison = computed(() => this.store.comparison());
  readonly options = computed(() => (this.store.snapshot().runs?.items ?? []).map((run) => runOption(run)));
  readonly comparing = computed(() => this.comparison().state === 'loading');
  readonly runsEmpty = computed(() => this.options().length === 0 && !this.leftPick() && !this.rightPick() && (this.store.resourceState('runs') === 'empty' || this.store.snapshot().state === 'empty'));
  readonly runsStale = computed(() => this.store.resourceState('runs') === 'stale');
  readonly currentError = computed<PickError>(() => pickError(this.leftPick(), this.rightPick()));
  /** Same run shows at once; "missing" only after the owner pressed Compare. */
  readonly errorShown = computed<PickError>(() => {
    const error = this.currentError();
    if (error === 'same') return 'same';
    return error === 'missing' && this.attempted() ? 'missing' : null;
  });
  readonly hasAnyPick = computed(() => Boolean(this.leftPick() || this.rightPick() || this.comparison().leftRunId || this.comparison().rightRunId));
  readonly selectionChanged = computed(() => {
    const committed = this.comparison();
    return Boolean(committed.result && (this.leftPick() !== (committed.leftRunId ?? '') || this.rightPick() !== (committed.rightRunId ?? '')));
  });
  readonly showGuidance = computed(() => (!this.leftPick() || !this.rightPick()) && !this.comparison().result && this.comparison().state === 'idle' && this.options().length > 0);
  readonly notices = computed(() => {
    const state = this.comparison();
    return compareNotices(state.state, Boolean(state.result), Boolean(state.result?.partial));
  });

  private lastRevision: number | null = null;

  constructor() {
    this.store.activateComparisonView();
    const committed = this.store.comparison();
    this.leftPick.set(committed.leftRunId ?? '');
    this.rightPick.set(committed.rightRunId ?? '');
    inject(DestroyRef).onDestroy(() => this.store.deactivateComparisonView());

    // Header Refresh: reload the run list and redo the committed comparison.
    effect(() => {
      const revision = this.refresh.revision();
      untracked(() => {
        if (this.lastRevision === null) { this.lastRevision = revision; return; }
        if (revision === this.lastRevision) return;
        this.lastRevision = revision;
        void this.reload();
      });
    });
  }

  /** Prefill once from the link (?left=&right=); compare at once when both are given. */
  ngOnInit(): void {
    const left = this.left?.trim() ?? '';
    const right = this.right?.trim() ?? '';
    if (!left && !right) return;
    if (left) this.leftPick.set(left);
    if (right) this.rightPick.set(right);
    const committed = this.store.comparison();
    const alreadyShown = committed.result && committed.leftRunId === left && committed.rightRunId === right;
    if (left && right && left !== right && !alreadyShown) this.runCompare();
  }

  errorText(error: 'missing' | 'same'): string {
    return PICK_ERROR_TEXT[error];
  }

  setLeft(runId: string): void {
    this.leftPick.set(runId);
  }

  setRight(runId: string): void {
    this.rightPick.set(runId);
  }

  swap(): void {
    const left = this.leftPick();
    this.leftPick.set(this.rightPick());
    this.rightPick.set(left);
    setTimeout(() => this.pickerA?.focus(), 0);
  }

  reset(): void {
    this.leftPick.set('');
    this.rightPick.set('');
    this.attempted.set(false);
    this.store.resetComparison();
    setTimeout(() => this.pickerA?.focus(), 0);
  }

  compare(event?: Event): void {
    event?.preventDefault();
    this.attempted.set(true);
    if (this.currentError()) return;
    this.runCompare();
  }

  retryComparison(): void {
    const committed = this.comparison();
    const left = this.leftPick() || committed.leftRunId || '';
    const right = this.rightPick() || committed.rightRunId || '';
    if (pickError(left, right)) {
      this.attempted.set(true);
      setTimeout(() => this.pickerA?.focus(), 0);
      return;
    }
    this.leftPick.set(left);
    this.rightPick.set(right);
    this.runCompare();
  }

  retryRuns(): void {
    void this.store.load();
  }

  private runCompare(): void {
    this.attempted.set(false);
    void this.store.compareRuns(this.leftPick(), this.rightPick()).then(() => {
      setTimeout(() => this.resultView?.focusHeading(), 0);
    });
  }

  private async reload(): Promise<void> {
    try {
      await this.store.load();
      const committed = this.store.comparison();
      if (committed.result && committed.leftRunId && committed.rightRunId) await this.store.compareRuns(committed.leftRunId, committed.rightRunId);
    } finally {
      this.refresh.settled();
    }
  }
}
