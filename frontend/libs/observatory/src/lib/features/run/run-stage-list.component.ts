import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, effect, signal, untracked } from '@angular/core';
import { IconComponent, PillComponent } from '@aura/shared/ui';
import { durationAriaLabel, formatDurationMs } from '../../observatory-models';
import type { PhaseKey } from './run-inspector.utils';
import { DETAIL_BATCH_SIZE, stagePreview, type RunProjection, type StagePreviewRow, type StageSummary } from './run-records';
import { reasonWords, stepStateTone, stepStateWord } from './run-wording';

/** Steps › stage list (OBS-P-13). Each stage expands in place; the failing stage starts open. */
@Component({
  selector: 'obs-run-stage-list',
  standalone: true,
  imports: [IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="stages" aria-label="Steps of this run">
      @for (stage of stagesValue(); track stage.key) {
        <li>
          <details
            class="stage"
            [class.failed]="stage.state === 'failed'"
            [class.running]="stage.state === 'running'"
            [class.partial]="stage.state === 'partial'"
            [class.muted-state]="stage.state === 'cancelled' || stage.state === 'unavailable'"
            [open]="isOpen(stage.key)"
            (toggle)="toggle(stage.key, $event)"
          >
            <summary>
              <span class="icon" aria-hidden="true"><aura-icon [name]="stage.icon" [size]="16" /></span>
              <span class="name">
                <span class="label">{{ stage.label }}</span>
                @if (stage.state === 'failed') { <span class="here">Failed here</span> }
                <span class="sub">
                  {{ stage.count }} {{ stage.count === 1 ? 'record' : 'records' }} · {{ facetLine(stage) }}@if (stage.parallel) { · ran in parallel } @else if (stage.branched) { · split into branches }
                </span>
                @if (stage.partial) {
                  <span class="reasons">Partly recorded: {{ reasonWords(stage.partialReasons) }}</span>
                }
              </span>
              <aura-pill [tone]="tone(stage)">{{ word(stage) }}</aura-pill>
              <span class="duration"><span aria-hidden="true">{{ formatDuration(stage.durationMs) }}</span><span class="sr-only">{{ durationLabel(stage) }}</span></span>
            </summary>
            <div class="preview">
              @for (item of preview(stage.key); track item.id) {
                <div class="record">
                  <span class="record-name">{{ item.label }}</span>
                  <span class="record-meta">{{ stepStateWord(item.outcome, item.partial) }} · {{ item.value }}</span>
                </div>
              } @empty {
                <p class="hint">The records of this step are listed under Show all steps.</p>
              }
              @if (stage.count > batch) {
                <p class="hint">
                  Showing {{ batch }} of {{ stage.count }} records.
                  <button type="button" class="link" (click)="showAll.emit()">Show all steps</button>
                </p>
              }
            </div>
          </details>
        </li>
      }
    </ol>
  `,
  styles: [`
    :host { display: block; }
    .stages { display: grid; gap: var(--space-2); list-style: none; margin: 0; padding: 0; }
    .stage { background: var(--surface); border: 1px solid var(--border); border-left: 4px solid var(--border); border-radius: var(--r-md); }
    .stage.failed { border-left-color: var(--danger-text); }
    .stage.running { border-left-color: var(--info-text); }
    .stage.partial { border-left-color: var(--warning-text); border-left-style: dashed; }
    .stage.muted-state { border-left-color: var(--control-border); }
    summary {
      align-items: center; border-radius: var(--r-md); cursor: pointer; display: grid; gap: var(--space-3);
      grid-template-columns: auto minmax(0, 1fr) auto auto; min-height: 44px; padding: var(--space-3);
    }
    .icon { align-items: center; background: var(--accent-subtle); border-radius: 50%; color: var(--accent-text); display: inline-flex; height: 28px; justify-content: center; width: 28px; }
    .name { display: grid; gap: 2px; min-width: 0; }
    .label { font: var(--text-label); overflow-wrap: anywhere; }
    .here { color: var(--danger-text); font: var(--text-meta); font-weight: 600; }
    .sub, .reasons { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .duration { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .preview { border-top: 1px solid var(--border); display: grid; gap: var(--space-1); padding: var(--space-2) var(--space-3) var(--space-3) calc(28px + var(--space-6)); }
    .record { align-items: baseline; display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-3); justify-content: space-between; padding: var(--space-1) 0; }
    .record + .record { border-top: 1px solid var(--border); }
    .record-name { font: var(--text-meta); font-weight: 600; overflow-wrap: anywhere; }
    .record-meta, .hint { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .link { background: none; border: 0; color: var(--accent-text); cursor: pointer; font: inherit; font-weight: 600; min-height: 24px; padding: 0 var(--space-1); text-decoration: underline; }
    @media (max-width: 760px) {
      summary { grid-template-columns: auto minmax(0, 1fr) auto; }
      summary aura-pill { grid-column: 2; grid-row: 2; justify-self: start; }
      .duration { grid-column: 3; grid-row: 1; }
      .preview { padding-left: var(--space-3); }
      .link { min-height: 44px; }
    }
  `],
})
export class ObsRunStageListComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly stagesValue = signal<ReadonlyArray<StageSummary>>([]);
  readonly runValue = signal<RunProjection>({ detail: null, trace: null, inspection: null });
  /** Resets which stages are open (the run id). */
  readonly resetKeyValue = signal<string | null>(null);
  @Input({ required: true }) set stages(value: ReadonlyArray<StageSummary>) { this.stagesValue.set(value); }
  @Input({ required: true }) set run(value: RunProjection) { this.runValue.set(value); }
  @Input() set resetKey(value: string | null) { this.resetKeyValue.set(value); }
  @Output() readonly showAll = new EventEmitter<void>();

  protected readonly batch = DETAIL_BATCH_SIZE;
  private readonly openKeys = signal<ReadonlySet<PhaseKey>>(new Set());
  private readonly touched = signal(false);
  private readonly failingKey = computed(() => this.stagesValue().find((stage) => stage.state === 'failed')?.key ?? null);

  protected readonly reasonWords = reasonWords;
  protected readonly stepStateWord = stepStateWord;

  constructor() {
    effect(() => {
      this.resetKeyValue();
      untracked(() => { this.openKeys.set(new Set()); this.touched.set(false); });
    });
  }

  protected isOpen(key: PhaseKey): boolean {
    if (!this.touched()) return key === this.failingKey();
    return this.openKeys().has(key);
  }

  protected toggle(key: PhaseKey, event: Event): void {
    const details = event.currentTarget as HTMLDetailsElement | null;
    const base = this.touched() ? new Set(this.openKeys()) : new Set<PhaseKey>(this.failingKey() ? [this.failingKey() as PhaseKey] : []);
    if (details?.open) base.add(key); else base.delete(key);
    this.openKeys.set(base);
    this.touched.set(true);
  }

  protected preview(key: PhaseKey): ReadonlyArray<StagePreviewRow> {
    return stagePreview(this.runValue(), key);
  }

  protected word(stage: StageSummary): string {
    return stage.state === 'partial' ? 'partly recorded' : stepStateWord(stage.state);
  }

  protected tone(stage: StageSummary) {
    return stepStateTone(stage.state, stage.state === 'partial');
  }

  protected facetLine(stage: StageSummary): string {
    const parts: string[] = [];
    if (stage.failedCount) parts.push(`${stage.failedCount} failed`);
    if (stage.runningCount) parts.push(`${stage.runningCount} running`);
    if (stage.partialCount) parts.push(`${stage.partialCount} partly recorded`);
    if (stage.cancelledCount) parts.push(`${stage.cancelledCount} cancelled`);
    if (stage.unavailableCount) parts.push(`${stage.unavailableCount} not recorded`);
    return parts.length ? parts.join(' · ') : 'done';
  }

  protected durationLabel(stage: StageSummary): string {
    return stage.durationMs === null ? 'Longest operation unavailable' : `Longest operation ${durationAriaLabel(stage.durationMs)}`;
  }

  protected formatDuration(durationMs: number | null): string {
    return durationMs === null ? '—' : formatDurationMs(durationMs);
  }
}
