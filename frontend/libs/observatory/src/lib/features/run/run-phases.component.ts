import { ChangeDetectionStrategy, Component, Input, computed, effect, signal, untracked } from '@angular/core';
import { IconComponent, PillComponent } from '@aura/shared/ui';
import { orderPhases, type PhaseItem, type PhaseKey } from './run-inspector.utils';
import { DETAIL_BATCH_SIZE, boundedBatchSize, phaseRecords, recordValue, recordValueAriaLabel, type RunProjection } from './run-records';
import { phaseLimitLabel, preciseClock } from './run-details.utils';
import { RUN_PHASES, offsetLabel, stepStateTone, stepStateWord } from './run-wording';

/** Details › Advanced › Recorded phases (OBS-P-19). Each phase is closed and shows up to 20 records. */
@Component({
  selector: 'obs-run-phases',
  standalone: true,
  imports: [IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="block">
      <summary>
        <span class="block-title">Recorded phases</span>
        <span class="hint">{{ limitLabel() }}</span>
      </summary>
      <p class="muted intro">The list ends when the answer ended. Each phase shows up to 20 records; longer phases get "Show next".</p>
      <ol class="phases" aria-label="Recorded phases">
        @for (phase of ordered(); track phase.key) {
          <li>
            <details class="phase" [class.empty]="!count(phase.key)">
              <summary>
                <aura-icon [name]="phase.icon" [size]="16" />
                <span class="phase-name">{{ phase.label }}</span>
                <span class="hint">{{ count(phase.key) ? count(phase.key) + (count(phase.key) === 1 ? ' record' : ' records') : 'Not recorded' }}</span>
              </summary>
              <div class="phase-body">
                <p class="muted">{{ phase.description }}</p>
                @if (visible(phase.key).length) {
                  <ul class="records">
                    @for (item of visible(phase.key); track item.id) {
                      <li>
                        <span class="record-name">
                          <strong>{{ item.label }}</strong>
                          <small>{{ item.component }} · <time [attr.datetime]="item.startedAt">{{ clock(item.startedAt) }}</time> · {{ offset(item.startedAt) }}</small>
                        </span>
                        <span class="record-value"><span aria-hidden="true">{{ value(item) }}</span><span class="sr-only">{{ valueAria(item) }}</span></span>
                        <aura-pill [tone]="tone(item)">{{ word(item) }}</aura-pill>
                      </li>
                    }
                  </ul>
                  @if (count(phase.key) > visible(phase.key).length) {
                    <button type="button" class="more" (click)="showMore(phase.key)">
                      Show next {{ nextBatch(count(phase.key), visible(phase.key).length) }} records
                    </button>
                  }
                } @else {
                  <p class="muted">Not recorded for this run.</p>
                }
              </div>
            </details>
          </li>
        }
      </ol>
    </details>
  `,
  styles: [`
    :host { display: block; }
    .block { border-top: 1px solid var(--border); padding: var(--space-3) 0; }
    .block > summary, .phase > summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap; gap: var(--space-2); min-height: 32px; }
    .block-title { font: var(--text-label); }
    .hint, .muted, small { color: var(--text-muted); font: var(--text-meta); }
    .block > summary .hint { margin-left: auto; }
    p { margin: 0; }
    .intro { margin: var(--space-2) 0; }
    .phases { display: grid; gap: var(--space-1); list-style: none; margin: 0; padding: 0; }
    .phase { border: 1px solid var(--border); border-radius: var(--r-sm); padding: var(--space-1) var(--space-3); }
    .phase.empty { border-style: dashed; }
    .phase aura-icon { color: var(--accent-text); }
    .phase-name { flex: 1 1 auto; font: var(--text-meta); font-weight: 600; }
    .phase-body { display: grid; gap: var(--space-2); padding: var(--space-2) 0; }
    .records { display: grid; list-style: none; margin: 0; padding: 0; }
    .records li { align-items: center; display: grid; gap: var(--space-1) var(--space-3); grid-template-columns: minmax(0, 1fr) auto auto; padding: var(--space-2) 0; }
    .records li + li { border-top: 1px solid var(--border); }
    .record-name { display: grid; gap: 2px; min-width: 0; overflow-wrap: anywhere; }
    .record-name strong { font: var(--text-meta); font-weight: 600; }
    .record-value { font: var(--text-meta); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .more { background: none; border: 0; color: var(--accent-text); cursor: pointer; font: var(--text-meta); font-weight: 600; justify-self: start; min-height: 24px; padding: 0; text-decoration: underline; }
    @media (max-width: 760px) {
      .records li { grid-template-columns: minmax(0, 1fr) auto; }
      .records aura-pill { grid-column: 1; justify-self: start; }
      .block > summary, .phase > summary, .more { min-height: 44px; }
    }
  `],
})
export class ObsRunPhasesComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly runValue = signal<RunProjection>({ detail: null, trace: null, inspection: null });
  readonly resetKeyValue = signal<string | null>(null);
  @Input({ required: true }) set run(value: RunProjection) { this.runValue.set(value); }
  @Input() set resetKey(value: string | null) { this.resetKeyValue.set(value); }

  private readonly limits = signal<Partial<Record<PhaseKey, number>>>({});
  private readonly records = computed(() => {
    const run = this.runValue();
    return new Map(RUN_PHASES.map((phase) => [phase.key, phaseRecords(run, phase.key)] as const));
  });
  protected readonly ordered = computed(() => {
    const observed = new Set(RUN_PHASES.filter((phase) => this.count(phase.key) > 0).map((phase) => phase.key));
    return orderPhases(RUN_PHASES, observed);
  });
  protected readonly limitLabel = computed(() => {
    const total = RUN_PHASES.reduce((sum, phase) => sum + this.count(phase.key), 0);
    const shown = RUN_PHASES.reduce((sum, phase) => sum + this.visible(phase.key).length, 0);
    return phaseLimitLabel(total, shown);
  });

  protected readonly clock = preciseClock;
  protected readonly value = recordValue;
  protected readonly valueAria = recordValueAriaLabel;
  protected readonly nextBatch = boundedBatchSize;

  constructor() {
    effect(() => {
      this.resetKeyValue();
      untracked(() => this.limits.set({}));
    });
  }

  protected count(key: PhaseKey): number {
    return this.records().get(key)?.length ?? 0;
  }

  protected visible(key: PhaseKey): ReadonlyArray<PhaseItem> {
    return (this.records().get(key) ?? []).slice(0, this.limits()[key] ?? DETAIL_BATCH_SIZE);
  }

  protected showMore(key: PhaseKey): void {
    this.limits.update((limits) => ({ ...limits, [key]: Math.min(this.count(key), (limits[key] ?? DETAIL_BATCH_SIZE) + DETAIL_BATCH_SIZE) }));
  }

  protected offset(startedAt: string): string {
    const started = this.runValue().detail?.startedAt;
    return started ? offsetLabel(startedAt, started) : '';
  }

  protected word(item: PhaseItem): string {
    return stepStateWord(item.outcome, item.partial);
  }

  protected tone(item: PhaseItem) {
    return stepStateTone(item.outcome, item.partial);
  }
}
