import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, ErrorStateComponent, SkeletonComponent } from '@aura/shared/ui';
import { formatClockTime } from '../../ui/obs-format';
import { ObsRefreshService } from '../../ui/obs-refresh';
import { QualityApi } from './quality-api';
import { loadQualityChange, PANEL_LIMITS, type QualityChange } from './quality-change';
import { ObsQualityQuestionComponent } from './quality-question.component';
import { ObsQualityRegressionDetailsComponent } from './quality-regression-details.component';
import { newlyFailingCount, type GotWorseRow } from './quality-view';
import { metricLabel } from './quality-wording';

type PanelState = 'loading' | 'ready' | 'error';

/**
 * "{Measure}: what changed" (OBS-Q-02): before/after of the worst measure, the likely cause, two
 * example questions that changed, "See all N questions" and Technical details. Used as the side
 * panel on /quality (under the row on phones) and as the body of /quality/regressions/:id.
 */
@Component({
  selector: 'obs-quality-change-panel',
  standalone: true,
  imports: [RouterLink, ButtonComponent, ErrorStateComponent, SkeletonComponent, ObsQualityQuestionComponent, ObsQualityRegressionDetailsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (rowState(); as row) {
      <section class="panel" [attr.aria-labelledby]="headingId" [attr.aria-busy]="state() === 'loading'">
        @if (!pageMode) {
          <header class="head">
            <h3 [id]="headingId" tabindex="-1">{{ row.title }}: what changed</h3>
            <span class="drop num">{{ countText() }}</span>
          </header>
        } @else {
          <p class="drop num" [id]="headingId">{{ countText() }}</p>
        }
        <p class="muted">
          Compared with the baseline check run · found {{ when(row.createdAt) }}.
          @if (change()?.cause; as cause) { {{ cause }} }
        </p>

        <div class="ba" role="group" [attr.aria-label]="measure() + ', before and now'">
          <p class="side before"><b>Before</b><span class="num">{{ measure() }}: {{ row.before }}</span></p>
          <p class="side after"><b>Now</b><span class="num">{{ measure() }}: {{ row.after }}</span></p>
        </div>

        @switch (state()) {
          @case ('loading') {
            <div class="loading" role="status" aria-label="Loading examples">
              <aura-skeleton variant="card" [count]="2" />
            </div>
          }
          @case ('error') {
            <aura-error-state
              compact
              [headingLevel]="3"
              title="Couldn't load the examples"
              message="The rest of Quality is fine. Try again in a moment."
              (retry)="reload()"
            />
          }
          @default {
            @if (examples().length) {
              <p class="sub" role="heading" [attr.aria-level]="subLevel()">Example questions</p>
              <ul class="cases" role="list">
                @for (question of examples(); track question.key) {
                  <li><obs-quality-question [question]="question" [number]="change()?.numbers.get(question.caseId) ?? null" /></li>
                }
              </ul>
              <p class="note">The question text isn't collected yet, so questions are numbered.</p>
            } @else {
              <div class="gap">
                <p class="sub" role="heading" [attr.aria-level]="subLevel()">{{ emptyTitle() }}</p>
                <p>{{ emptyMessage() }}</p>
                @if (row.exampleResultIds[0]; as resultId) {
                  <a auraButton size="sm" [routerLink]="['/quality/runs', resultId]">Open the check run</a>
                }
              </div>
            }
            <div class="links">
              @if (!pageMode && allCount() > 0) {
                <a auraButton size="sm" [routerLink]="['/quality/regressions', row.regressionId, 'questions']">See all {{ allCount() }} questions</a>
              }
              @if (change()?.runId; as runId) {
                <a class="link" [routerLink]="['/problems', runId]">Open a run behind it in Problems</a>
              }
            </div>
            @if (change()?.partial) {
              <p class="note">Only the first check runs were compared, so the list may be incomplete.</p>
            }
          }
        }

        <obs-quality-regression-details [row]="row" [decision]="change()?.decision ?? null" [attribution]="change()?.attribution ?? null" />
      </section>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .panel { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: var(--space-2); }
    h3 { margin: 0; font: var(--text-card-title); overflow-wrap: anywhere; }
    h3:focus { outline: none; }
    .drop { color: var(--danger-text); font: var(--text-label); }
    .muted { color: var(--text-muted); margin: 0; font: var(--text-meta); }
    .ba { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
    .side { margin: 0; border-radius: var(--r-sm); padding: var(--space-3) var(--space-4); font: var(--text-meta); display: flex; flex-direction: column; gap: 2px; }
    .side b { font: var(--text-label); }
    .before { background: var(--success-surface); color: var(--success-text); }
    .after { background: var(--danger-surface); color: var(--danger-text); }
    .sub { margin: var(--space-2) 0 0; font: var(--text-label); }
    .cases { display: flex; flex-direction: column; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .gap { border: 1px dashed var(--control-border); border-radius: var(--r-md); padding: var(--space-3) var(--space-4); background: var(--surface-subtle); display: flex; flex-direction: column; gap: var(--space-2); align-items: flex-start; }
    .gap p { margin: 0; color: var(--text-muted); font: var(--text-meta); }
    .links { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
    .link { color: var(--accent-text); font: var(--text-meta); min-height: 24px; display: inline-flex; align-items: center; }
    .loading { display: flex; flex-direction: column; gap: var(--space-3); }
    .num { font-variant-numeric: tabular-nums; }
    .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
    @media (max-width: 760px) { .ba { grid-template-columns: minmax(0, 1fr); } .link { min-height: 44px; } }
  `],
})
export class ObsQualityChangePanelComponent {
  /** Decorator inputs backed by signals (the vitest JIT renderer only binds decorator inputs). */
  @Input({ required: true }) set row(value: GotWorseRow) { this.rowState.set(value); }
  get row(): GotWorseRow | null { return this.rowState(); }
  /** On /quality/regressions/:id the page header already names the change. */
  @Input() set pageMode(value: boolean) { this.pageModeState.set(value); }
  get pageMode(): boolean { return this.pageModeState(); }
  private readonly pageModeState = signal(false);

  private readonly api = inject(QualityApi);
  private readonly refresh = inject(ObsRefreshService);
  readonly rowState = signal<GotWorseRow | null>(null);
  readonly state = signal<PanelState>('loading');
  readonly change = signal<QualityChange | null>(null);
  readonly headingId = `quality-change-${Math.random().toString(36).slice(2, 9)}`;
  private controller: AbortController | null = null;
  private readonly reloadTick = signal(0);

  readonly measure = computed(() => metricLabel(this.rowState()?.metricKey));
  readonly failing = computed(() => {
    const questions = this.change()?.questions;
    return questions ? newlyFailingCount(questions) : null;
  });
  readonly allCount = computed(() => this.change()?.questions?.length ?? 0);
  readonly examples = computed(() => (this.change()?.questions ?? []).slice(0, 2));
  readonly subLevel = computed(() => (this.pageModeState() ? 2 : 4));
  readonly emptyTitle = computed(() => {
    const change = this.change();
    if (!change?.questions) return "Examples aren't available for this change";
    return change.scored ? 'No single question changed' : 'No example questions were saved';
  });
  readonly emptyMessage = computed(() => {
    const change = this.change();
    if (!change?.questions) return "The comparison behind it isn't in the regression list, so its questions can't be compared.";
    return change.scored ? 'Every question kept its result. Only the totals moved.' : 'This check only kept the totals. Run checks again to collect examples.';
  });
  readonly countText = computed(() => {
    const failing = this.failing();
    if (failing !== null && failing > 0) return `${failing.toLocaleString('en-GB')} newly failing`;
    return this.rowState()?.meta.split(' · ')[0] ?? '';
  });

  /** Keyed on the id: a new rollup rebuilds row objects for the same entry without a reload. */
  private readonly rowId = computed(() => this.rowState()?.regressionId ?? null);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.controller?.abort());
    effect(() => {
      const id = this.rowId();
      this.refresh.revision();
      this.reloadTick();
      untracked(() => {
        const row = this.rowState();
        if (id && row) void this.load(row);
      });
    });
  }

  when(iso: string): string { return formatClockTime(iso); }
  reload(): void { this.reloadTick.update((value) => value + 1); }

  private async load(row: GotWorseRow): Promise<void> {
    this.controller?.abort();
    const controller = new AbortController();
    this.controller = controller;
    this.state.set('loading');
    try {
      const change = await loadQualityChange(this.api, row.source, controller.signal, PANEL_LIMITS);
      if (controller.signal.aborted) return;
      this.change.set(change);
      this.state.set('ready');
    } catch {
      if (controller.signal.aborted) return;
      this.change.set(null);
      this.state.set('error');
    }
  }
}
