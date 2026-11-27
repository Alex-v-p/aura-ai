import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { ErrorStateComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, ButtonComponent } from '@aura/shared/ui';
import { formatDurationMs } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { formatClockTime } from '../../ui/obs-format';
import { ObsRunAllStepsComponent } from './run-all-steps.component';
import { ObsRunContext } from './run-context';
import { RunEvidenceDisclosure } from './run-evidence-disclosure';
import { ObsRunStageListComponent } from './run-stage-list.component';
import { coverageItems, coverageStateWord, coverageSummary, errorCount, inspectionFingerprint, longestStage, outcomeCount, type CoverageItem } from './run-records';
import { inspectionPartialReasons } from './run-steps.utils';
import { captureStateTone, reasonWords } from './run-wording';

/**
 * Run page › Steps (OBS-P-13..17): notices about captured content, the step KPIs, the stage list
 * (failing step open), what Aura kept, and Show all steps with captured content.
 */
@Component({
  selector: 'obs-run-steps-tab',
  standalone: true,
  imports: [
    ButtonComponent,
    ErrorStateComponent,
    IconComponent,
    PillComponent,
    SkeletonComponent,
    StatusMessageComponent,
    ObsRunStageListComponent,
    ObsRunAllStepsComponent,
  ],
  providers: [RunEvidenceDisclosure],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="sr-only">Steps</h2>
    @if (ctx.inspection(); as inspection) {
      <div class="notices">
        @if (store.selectedRunInspectionFreshness() === 'stale') {
          <aura-status-message tone="warning" [title]="staleTitle()">
            <button auraButton size="sm" type="button" (click)="ctx.retry()">Try again</button>
          </aura-status-message>
        }
        @if (inspection.completeness.state === 'deleted' || store.selectedRunEvidenceState() === 'deleted') {
          <aura-status-message tone="info" title="Captured content was deleted.">
            Steps and timings remain. Nothing more will be loaded for this run.
          </aura-status-message>
        } @else if (store.selectedRunEvidenceState() === 'deleting') {
          <aura-status-message tone="info" title="Deleting captured content…">Steps and timings stay available.</aura-status-message>
        } @else if (inspection.completeness.state === 'unavailable') {
          <aura-status-message tone="info" title="Captured content isn't available for this run.">
            Steps and timings are still shown. No content can be opened.
          </aura-status-message>
        } @else if (inspection.partial || inspection.completeness.reasons.length) {
          <aura-status-message tone="warning" [title]="partialTitle()" />
        }
        @if (store.selectedRunEvidenceState() === 'error' && !store.selectedRunEvidence() && !disclosure.openEvidenceId()) {
          <aura-status-message tone="danger" title="Couldn't delete the captured content.">
            Nothing was removed. Try again in a moment.
          </aura-status-message>
        }
      </div>

      <div class="head">
        <h3>Steps</h3>
        <span class="muted">{{ stages().length }} {{ stages().length === 1 ? 'step' : 'steps' }} · {{ recordCount() }} {{ recordCount() === 1 ? 'record' : 'records' }}</span>
      </div>

      <!-- Same look as obs-stat-tile, which can't render in the vitest JIT setup yet (signal inputs). -->
      <dl class="kpis">
        <div class="tile"><dt>Total time</dt><dd class="num">{{ took() }}</dd></div>
        <div class="tile">
          <dt>Longest step</dt>
          <dd class="num">{{ longestValue() }}</dd>
          @if (longestNote()) { <dd class="note">{{ longestNote() }}</dd> }
        </div>
        <div class="tile"><dt>Errors</dt><dd class="num" [class.danger]="errors() > 0">{{ errors() }}</dd></div>
        <div class="tile"><dt>Partly recorded</dt><dd class="num" [class.warning]="outcome('partial') > 0">{{ outcome('partial') }}</dd></div>
      </dl>
      <p class="muted facets">
        {{ outcome('running') }} still running · {{ outcome('cancelled') }} cancelled · {{ outcome('unavailable') }} not recorded
      </p>

      @if (stages().length) {
        <obs-run-stage-list [stages]="stages()" [run]="ctx.run()" [resetKey]="ctx.runId()" (showAll)="openAll()" />
      } @else {
        <div class="empty" role="status">
          <h3>No steps were recorded for this run</h3>
          <p class="muted">The run itself was recorded, but none of its steps were. This happens with some older runs.</p>
        </div>
      }

      <section class="kept" aria-labelledby="run-kept-title">
        <div class="head">
          <h3 id="run-kept-title">What Aura kept from this run</h3>
          <span class="muted">{{ coverageSummaryText() }}</span>
        </div>
        <ul class="kept-grid">
          @for (item of coverage(); track item.key) {
            <li>
              <aura-icon [name]="item.icon" [size]="16" />
              <span class="kept-label">{{ item.label }}</span>
              <aura-pill [tone]="coverageTone(item)" [dot]="false">{{ coverageWord(item) }}</aura-pill>
            </li>
          }
        </ul>
      </section>

      @if (ctx.detail(); as run) {
        <obs-run-all-steps [inspection]="inspection" [runStartedAt]="run.startedAt" [openRequest]="openRequest()" [resetKey]="ctx.runId()" />
      }
    } @else if (store.selectedRunState() === 'loading' || store.selectedRunInspectionFreshness() === 'loading') {
      <div class="loading" role="status" aria-busy="true">
        <span class="sr-only">Loading the steps</span>
        <div class="kpis">
          @for (tile of [1, 2, 3, 4]; track tile) { <aura-skeleton variant="block" height="88px" /> }
        </div>
        <aura-skeleton variant="row" [count]="5" />
      </div>
    } @else {
      <aura-error-state
        title="Couldn't load the steps"
        message="The run loaded, but its step list didn't. Try again in a moment."
        [headingLevel]="3"
        [compact]="true"
        (retry)="ctx.retry()"
      />
    }
  `,
  styles: [`
    :host { display: grid; gap: var(--space-4); padding-top: var(--space-6); }
    h3 { font: var(--text-card-title); margin: 0; }
    p { margin: 0; }
    .notices { display: grid; gap: var(--space-3); }
    .notices:empty { display: none; }
    .head { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); justify-content: space-between; }
    .muted { color: var(--text-muted); font: var(--text-meta); }
    .kpis { display: grid; gap: var(--space-3); grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0; }
    .tile { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); display: flex; flex-direction: column; gap: var(--space-1); min-width: 0; padding: var(--space-4); }
    .tile dt { color: var(--text-muted); font: var(--text-label); }
    .tile dd { margin: 0; }
    .tile .num { font-size: 24px; font-variant-numeric: tabular-nums; font-weight: 700; line-height: 1.2; overflow-wrap: anywhere; }
    .tile .num.danger { color: var(--danger-text); }
    .tile .num.warning { color: var(--warning-text); }
    .tile .note { color: var(--text-muted); font: var(--text-meta); }
    .facets { margin-top: calc(-1 * var(--space-2)); }
    .empty { border: 1px dashed var(--border); border-radius: var(--r-md); display: grid; gap: var(--space-1); padding: var(--space-4); }
    .kept { display: grid; gap: var(--space-3); }
    .kept-grid { display: grid; gap: var(--space-2); grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr)); list-style: none; margin: 0; padding: 0; }
    .kept-grid li {
      align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md);
      display: flex; flex-wrap: wrap; gap: var(--space-2); min-width: 0; padding: var(--space-2) var(--space-3);
    }
    .kept-grid aura-icon { color: var(--accent-text); }
    .kept-label { flex: 1 1 8rem; font: var(--text-label); min-width: 0; }
    .loading { display: grid; gap: var(--space-4); }
    @media (max-width: 760px) {
      .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .kept-grid { grid-template-columns: 1fr; }
    }
  `],
})
export class ObsRunStepsTabComponent {
  protected readonly store = inject(ObservatoryStore);
  protected readonly ctx = inject(ObsRunContext);
  protected readonly disclosure = inject(RunEvidenceDisclosure);
  protected readonly openRequest = signal(0);

  protected readonly stages = this.ctx.stages;
  protected readonly recordCount = computed(() => this.stages().reduce((total, stage) => total + stage.count, 0));
  protected readonly took = computed(() => formatDurationMs(this.ctx.detail()?.durationMs ?? this.ctx.inspection()?.durationMs ?? null));
  protected readonly longest = computed(() => longestStage(this.stages()));
  protected readonly longestValue = computed(() => {
    const stage = this.longest();
    return stage ? formatDurationMs(stage.durationMs) : 'Unavailable';
  });
  protected readonly longestNote = computed(() => this.longest()?.label ?? null);
  protected readonly errors = computed(() => errorCount(this.stages()));
  protected readonly coverage = computed(() => coverageItems(this.ctx.inspection()));
  protected readonly coverageSummaryText = computed(() => coverageSummary(this.coverage()));
  protected readonly partialTitle = computed(() => {
    const inspection = this.ctx.inspection();
    return inspection ? `Some steps were only partly recorded: ${reasonWords(inspectionPartialReasons(inspection))}.` : '';
  });

  constructor() {
    let lastKey: string | undefined;
    // A new run, or a live refresh that revokes a manifest, releases any disclosed content.
    effect(() => {
      const key = `${this.ctx.runId()}|${inspectionFingerprint(this.ctx.inspection())}`;
      if (key === lastKey) return;
      lastKey = key;
      untracked(() => this.disclosure.clear());
    });
    inject(DestroyRef).onDestroy(() => this.disclosure.clear());
  }

  protected outcome(kind: 'running' | 'partial' | 'cancelled' | 'unavailable'): number {
    return outcomeCount(this.stages(), kind);
  }

  protected coverageWord(item: CoverageItem): string {
    return coverageStateWord(item);
  }

  protected coverageTone(item: CoverageItem) {
    return item.state === 'not-observed' || item.state === 'unavailable' ? 'neutral' : captureStateTone(item.state);
  }

  protected staleTitle(): string {
    const at = this.ctx.inspection()?.snapshotAt ?? null;
    return at ? `Couldn't refresh the steps. You're seeing the last version from ${formatClockTime(at)}.` : "Couldn't refresh the steps. You're seeing the last version.";
  }

  protected openAll(): void {
    this.openRequest.update((value) => value + 1);
  }
}
