import { ChangeDetectionStrategy, Component, ElementRef, Input, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import type { RunInspection } from '@aura/observatory-api-client';
import { AuraPreferencesService, ButtonComponent, IconComponent, PillComponent } from '@aura/shared/ui';
import { durationAriaLabel, formatDurationMs } from '../../observatory-models';
import { ObservatoryStore } from '../../observatory-store';
import { ObsRunDeleteEvidenceDialogComponent } from './run-delete-evidence-dialog.component';
import { RunEvidenceDisclosure } from './run-evidence-disclosure';
import { ObsRunEvidenceItemComponent } from './run-evidence-item.component';
import { aggregateInspectionSteps, inspectionStepPosition, inspectionStepSetSize, lineageLabel, revealBatch } from './run-inspector.utils';
import { DETAIL_BATCH_SIZE, MAX_INSPECTION_STEPS, MAX_MEASUREMENTS, allManifests, boundedBatchSize, type InspectionStep } from './run-records';
import { showingLabel, stepCategoryWord, stepLineageWord } from './run-steps.utils';
import { offsetLabel, reasonWords, stepStateTone, stepStateWord } from './run-wording';

const EMPTY_INSPECTION = {
  schemaVersion: 1,
  runId: '',
  traceId: null,
  status: 'unknown',
  startedAt: '',
  finishedAt: null,
  durationMs: null,
  steps: [],
  completeness: { state: 'unavailable', expectedEvidenceCount: null, capturedEvidenceCount: 0, excludedEvidenceCount: 0, partialEvidenceCount: 0, droppedEvidenceCount: 0, deletedEvidenceCount: 0, reasons: [] },
  snapshotAt: '',
  partial: false,
  partialReasons: [],
  nextCursor: null,
} as unknown as RunInspection;

/**
 * Steps › Show all steps (OBS-P-14): the exact execution timeline with measurements and the
 * captured content per step, revealed in batches of 20. Closing it releases disclosed content.
 */
@Component({
  selector: 'obs-run-all-steps',
  standalone: true,
  imports: [ButtonComponent, IconComponent, PillComponent, ObsRunEvidenceItemComponent, ObsRunDeleteEvidenceDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details #disclosureEl class="all-steps" (toggle)="onToggle($event)">
      <summary>
        <aura-icon name="list-checks" [size]="18" />
        <span class="summary-title">Show all steps</span>
        <span class="summary-hint">{{ steps().length }} {{ steps().length === 1 ? 'record' : 'records' }} · exact timings and captured content</span>
      </summary>

      <p class="privacy">
        <aura-icon name="lock" [size]="16" />
        Captured content stays closed until you open it. Opening one item loads only that item, and only for you.
      </p>

      <ol class="timeline" aria-label="All steps of this run">
        @for (step of visibleSteps(); track step.stepId) {
          <li
            class="step"
            [style.--depth]="step.depth"
            [attr.aria-label]="stepAriaLabel(step)"
          >
            <div class="step-head">
              <div class="step-name">
                <span class="label">{{ step.label }}</span>
                <span class="sub">
                  {{ categoryWord(step.category) }} · <span [attr.title]="rawLineage(step)">{{ lineage(step) }}</span> · starts at {{ offset(step.startedAt) }}
                </span>
                @if (prefs.showTechnicalDetails()) {
                  <span class="tech">sequence {{ step.sequence }} · {{ rawLineage(step) }}</span>
                }
              </div>
              <div class="step-meta">
                <aura-pill [tone]="stepTone(step)">{{ stepWord(step) }}</aura-pill>
                <span class="duration"><span aria-hidden="true">{{ formatDuration(step.durationMs) }}</span><span class="sr-only">{{ durationAria(step.durationMs) }}</span></span>
              </div>
            </div>

            @if (step.measurements.length) {
              <div class="measurements" role="group" [attr.aria-label]="'Measurements of ' + step.label">
                <p class="small-heading">{{ step.measurements.length }} {{ step.measurements.length === 1 ? 'measurement' : 'measurements' }}</p>
                <div class="measurement-row">
                  @for (measurement of measurementsFor(step); track measurement.name) {
                    <span class="measurement"><strong>{{ measurement.value }}</strong> {{ measurement.unit }}<small>{{ measurement.name }}</small></span>
                  }
                </div>
                @if (step.measurements.length > measurementsFor(step).length) {
                  <button auraButton size="sm" variant="ghost" type="button" (click)="showMoreMeasurements(step)">
                    Show next {{ nextBatch(step.measurements.length, measurementsFor(step).length) }} measurements
                  </button>
                }
              </div>
            }

            @if (step.partial || step.partialReasons.length) {
              <p class="partial">Partly recorded: {{ reasonWords(step.partialReasons) }}.</p>
            }

            @if (step.evidence.length) {
              <div class="evidence">
                <p class="small-heading">Captured content · {{ step.evidence.length }}</p>
                @for (evidence of evidenceFor(step); track evidence.evidenceId) {
                  <obs-run-evidence-item [evidence]="evidence" />
                }
                @if (step.evidence.length > evidenceFor(step).length) {
                  <button auraButton size="sm" variant="ghost" type="button" (click)="showMoreEvidence(step)">
                    Show next {{ nextBatch(step.evidence.length, evidenceFor(step).length) }} captured items
                  </button>
                }
              </div>
            }
          </li>
        } @empty {
          <li class="empty">No steps were recorded for this run.</li>
        }
      </ol>

      @if (steps().length) {
        <p class="showing">{{ showing() }}</p>
      }
      @if (steps().length > stepLimit()) {
        <button auraButton size="sm" type="button" (click)="showMoreSteps()">
          Show next {{ nextBatch(steps().length, stepLimit()) }} steps
        </button>
      }
      @if (inspectionValue().nextCursor) {
        <p class="continuation">The Observatory has more steps for this run than this page loaded. "Show next" only reveals what's already loaded.</p>
      }

      <div class="actions">
        <button auraButton type="button" [disabled]="!disclosure.openEvidenceId() && !store.selectedRunEvidence()" (click)="closeContent()">
          Close captured content
        </button>
        <button auraButton variant="danger" type="button" icon="trash" [disabled]="deleteDisabled()" [busy]="store.selectedRunEvidenceState() === 'deleting'" (click)="deleteOpen.set(true)">
          {{ store.selectedRunEvidenceState() === 'deleting' ? 'Deleting…' : 'Delete captured content' }}
        </button>
        <p class="actions-note">Deleting removes the kept text and files for this run. Timings and steps stay.</p>
      </div>
    </details>

    <obs-run-delete-evidence-dialog [open]="deleteOpen()" [manifests]="manifests()" (closed)="deleteOpen.set(false)" />
  `,
  styles: [`
    :host { display: block; }
    .all-steps { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); padding: var(--space-3) var(--space-4); }
    .all-steps > summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: flex; flex-wrap: wrap; gap: var(--space-2); min-height: 40px; }
    .summary-title { color: var(--accent-text); font: var(--text-label); }
    .summary-hint { color: var(--text-muted); font: var(--text-meta); margin-left: auto; }
    .all-steps[open] > summary { border-bottom: 1px solid var(--border); margin-bottom: var(--space-3); padding-bottom: var(--space-3); }
    .privacy { align-items: flex-start; background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text-muted); display: flex; font: var(--text-meta); gap: var(--space-2); margin: 0 0 var(--space-4); padding: var(--space-2) var(--space-3); }
    .timeline { display: grid; gap: var(--space-3); list-style: none; margin: 0; padding: 0; }
    .step {
      border: 1px solid var(--border); border-radius: var(--r-md); display: grid; gap: var(--space-2);
      margin-left: min(calc(var(--depth, 0) * 20px), 80px); min-width: 0; padding: var(--space-3);
    }
    .step-head { align-items: flex-start; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); justify-content: space-between; }
    .step-name { display: grid; gap: 2px; min-width: 0; flex: 1 1 14rem; }
    .label { font: var(--text-label); overflow-wrap: anywhere; }
    .sub, .tech { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .tech { font-family: var(--font-mono); font-size: 12px; }
    .step-meta { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .duration { color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; }
    .small-heading { color: var(--text-muted); font: var(--text-nav-section); margin: 0 0 var(--space-1); text-transform: uppercase; letter-spacing: .04em; }
    .measurement-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .measurement { background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text-muted); font: var(--text-meta); padding: var(--space-1) var(--space-2); }
    .measurement strong { color: var(--text); }
    .measurement small { display: block; font-size: 12px; }
    .partial { color: var(--warning-text); font: var(--text-meta); margin: 0; }
    .evidence { border-top: 1px solid var(--border); padding-top: var(--space-2); }
    .empty, .showing, .continuation, .actions-note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; }
    .continuation { color: var(--warning-text); }
    .actions { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: var(--space-3); margin-top: var(--space-4); padding-top: var(--space-4); }
    .actions-note { flex-basis: 100%; margin: 0; }
    @media (max-width: 760px) {
      .all-steps { padding: var(--space-3); }
      .all-steps > summary { min-height: 44px; }
      .summary-hint { flex-basis: 100%; margin-left: 0; }
      .step { margin-left: min(calc(var(--depth, 0) * 8px), 24px); }
      .actions button { flex: 1 1 100%; }
    }
  `],
})
export class ObsRunAllStepsComponent {
  // Decorator inputs (not input()): the vitest JIT setup only sees decorator metadata.
  readonly inspectionValue = signal<RunInspection>(EMPTY_INSPECTION);
  readonly runStartedAtValue = signal('');
  /** Increment to open the disclosure from "Show all steps" elsewhere. */
  readonly openRequestValue = signal(0);
  readonly resetKeyValue = signal<string | null>(null);
  @Input({ required: true }) set inspection(value: RunInspection) { this.inspectionValue.set(value); }
  @Input({ required: true }) set runStartedAt(value: string) { this.runStartedAtValue.set(value); }
  @Input() set openRequest(value: number) { this.openRequestValue.set(value); }
  @Input() set resetKey(value: string | null) { this.resetKeyValue.set(value); }

  protected readonly store = inject(ObservatoryStore);
  protected readonly disclosure = inject(RunEvidenceDisclosure);
  protected readonly prefs = inject(AuraPreferencesService);
  @ViewChild('disclosureEl', { static: true }) private disclosureRef?: ElementRef<HTMLDetailsElement>;

  protected readonly stepLimit = signal(DETAIL_BATCH_SIZE);
  private readonly measurementLimits = signal<Readonly<Record<string, number>>>({});
  private readonly evidenceLimits = signal<Readonly<Record<string, number>>>({});
  protected readonly deleteOpen = signal(false);

  protected readonly steps = computed(() => aggregateInspectionSteps(this.inspectionValue().steps, MAX_INSPECTION_STEPS));
  protected readonly visibleSteps = computed(() => revealBatch(this.steps(), this.stepLimit()));
  protected readonly manifests = computed(() => allManifests(this.inspectionValue()));
  protected readonly showing = computed(() => showingLabel(this.visibleSteps().length, this.steps().length, this.inspectionValue().nextCursor ? 'loaded steps' : 'steps'));
  protected readonly deleteDisabled = computed(() => {
    const state = this.store.selectedRunEvidenceState();
    return this.inspectionValue().completeness.state === 'deleted' || state === 'deleting' || state === 'loading';
  });

  protected readonly reasonWords = reasonWords;
  protected readonly categoryWord = stepCategoryWord;
  protected readonly nextBatch = boundedBatchSize;

  constructor() {
    effect(() => {
      this.resetKeyValue();
      untracked(() => {
        this.stepLimit.set(DETAIL_BATCH_SIZE);
        this.measurementLimits.set({});
        this.evidenceLimits.set({});
      });
    });
    effect(() => {
      if (!this.openRequestValue()) return;
      untracked(() => {
        const element = this.disclosureRef?.nativeElement;
        if (!element) return;
        element.open = true;
        element.scrollIntoView?.({ block: 'start' });
        element.querySelector('summary')?.focus();
      });
    });
  }

  protected onToggle(event: Event): void {
    const element = event.currentTarget as HTMLDetailsElement | null;
    if (element?.open) return;
    // A closed parent can keep open item <details>; close them before releasing the bytes.
    this.disclosure.closeAll(element);
  }

  protected closeContent(): void {
    this.disclosure.closeAll(this.disclosureRef?.nativeElement ?? null);
  }

  protected showMoreSteps(): void {
    this.stepLimit.update((limit) => Math.min(MAX_INSPECTION_STEPS, limit + DETAIL_BATCH_SIZE, this.steps().length));
  }

  protected measurementsFor(step: InspectionStep): InspectionStep['measurements'] {
    return revealBatch(step.measurements, this.measurementLimits()[step.stepId] ?? DETAIL_BATCH_SIZE);
  }

  protected showMoreMeasurements(step: InspectionStep): void {
    this.measurementLimits.update((limits) => ({
      ...limits,
      [step.stepId]: Math.min(MAX_MEASUREMENTS, step.measurements.length, (limits[step.stepId] ?? DETAIL_BATCH_SIZE) + DETAIL_BATCH_SIZE),
    }));
  }

  protected evidenceFor(step: InspectionStep): InspectionStep['evidence'] {
    return revealBatch(step.evidence, this.evidenceLimits()[step.stepId] ?? DETAIL_BATCH_SIZE);
  }

  protected showMoreEvidence(step: InspectionStep): void {
    this.evidenceLimits.update((limits) => ({
      ...limits,
      [step.stepId]: Math.min(step.evidence.length, (limits[step.stepId] ?? DETAIL_BATCH_SIZE) + DETAIL_BATCH_SIZE),
    }));
  }

  protected lineage(step: InspectionStep): string {
    return stepLineageWord(step, this.steps());
  }

  protected rawLineage(step: InspectionStep): string {
    return lineageLabel(step.parentStepId, step.parentSpanId);
  }

  protected position(step: InspectionStep): number {
    return inspectionStepPosition(step, this.steps());
  }

  protected setSize(step: InspectionStep): number {
    return inspectionStepSetSize(step, this.steps());
  }

  protected offset(startedAt: string): string {
    return offsetLabel(startedAt, this.runStartedAtValue());
  }

  protected stepWord(step: InspectionStep): string {
    return stepStateWord(step.state, step.partial);
  }

  protected stepTone(step: InspectionStep) {
    return stepStateTone(step.state, step.partial);
  }

  protected stepAriaLabel(step: InspectionStep): string {
    return `${step.label}; level ${step.depth + 1}, ${this.position(step)} of ${this.setSize(step)}; ${this.lineage(step)}; starts at ${this.offset(step.startedAt)}; ${this.stepWord(step)}`;
  }

  protected durationAria(durationMs: number | null): string {
    return durationAriaLabel(durationMs);
  }

  protected formatDuration(durationMs: number | null): string {
    return formatDurationMs(durationMs);
  }
}
