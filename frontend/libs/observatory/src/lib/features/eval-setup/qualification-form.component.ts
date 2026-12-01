import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, StatusMessageComponent } from '@aura/shared/ui';
import { EvaluationWorkspaceStore } from '../evaluation/evaluation-workspace.store';
import { artifactPurposeLabel } from './eval-setup-wording';
import {
  eligibleCalibrations,
  emptyQualificationDraft,
  qualifyDisabledReason,
  withCalibration,
  type QualificationContext,
  type QualificationDraft,
} from './qualification.utils';

type TextField = Exclude<keyof QualificationDraft, 'calibrationId'>;

const ADVANCED_FIELDS: ReadonlyArray<{ readonly field: TextField; readonly label: string; readonly help?: string }> = [
  { field: 'calibrationResultId', label: 'Calibration result ID' },
  { field: 'judgeDefinitionId', label: 'Judge definition ID', help: 'Filled in from the calibration.' },
  { field: 'judgeDefinitionVersion', label: 'Judge definition version' },
  { field: 'modelVersion', label: 'Model version' },
  { field: 'modelDigest', label: 'Model digest', help: '64 characters.' },
];

/** The qualify form of OBS-Q-14: 5 main fields, exact IDs under Advanced (W2ObsQExpQualify). */
@Component({
  selector: 'obs-qualification-form',
  standalone: true,
  imports: [AuraInputDirective, ButtonComponent, CardComponent, FieldComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-card>
      <form class="form" novalidate aria-label="Qualify an AI judge" (submit)="submit($event)">
        <p class="lead">An AI judge only counts towards Quality after it agreed with your own labels often enough.</p>
        @if (error) {
          <aura-status-message tone="danger" title="Couldn't qualify the judge" live="assertive">{{ error }}</aura-status-message>
        }
        <div class="grid">
          <aura-field label="Calibration" for="qualify-calibration" help="Only calibrations that can be trusted are listed.">
            <select auraInput id="qualify-calibration" [disabled]="busy" (change)="pickCalibration($event)">
              <option value="" [selected]="!draft().calibrationId">Pick a calibration</option>
              @for (calibration of calibrations(); track calibration.calibrationId + calibration.calibrationVersion) {
                <option [value]="calibration.calibrationId" [selected]="calibration.calibrationId === draft().calibrationId">
                  {{ calibration.calibrationId }} · version {{ calibration.calibrationVersion }} · can be trusted
                </option>
              }
            </select>
          </aura-field>
          <aura-field label="Model the judge runs on" for="qualify-model" help="The model name on this computer, like qwen3:8b.">
            <input auraInput id="qualify-model" autocomplete="off" spellcheck="false" [disabled]="busy" [value]="draft().modelName" (input)="set('modelName', $event)" />
          </aura-field>
          <aura-field label="Judge instructions" for="qualify-prompt">
            <select auraInput id="qualify-prompt" [disabled]="busy" (change)="set('promptArtifactId', $event)">
              <option value="" [selected]="!draft().promptArtifactId">Pick judge instructions</option>
              @for (artifact of prompts(); track artifact.artifactId + artifact.artifactVersion) {
                <option [value]="artifact.artifactId" [selected]="artifact.artifactId === draft().promptArtifactId">{{ purpose('judge_prompt') }} · version {{ artifact.artifactVersion }}</option>
              }
            </select>
          </aura-field>
          <aura-field label="Scoring guide" for="qualify-rubric">
            <select auraInput id="qualify-rubric" [disabled]="busy" (change)="set('rubricArtifactId', $event)">
              <option value="" [selected]="!draft().rubricArtifactId">Pick a scoring guide</option>
              @for (artifact of rubrics(); track artifact.artifactId + artifact.artifactVersion) {
                <option [value]="artifact.artifactId" [selected]="artifact.artifactId === draft().rubricArtifactId">{{ purpose('judge_rubric') }} · version {{ artifact.artifactVersion }}</option>
              }
            </select>
          </aura-field>
          <aura-field label="Owner approval ID" for="qualify-approval" help="Proves the owner allowed this. Also needed to revoke a judge.">
            <input auraInput id="qualify-approval" autocomplete="off" spellcheck="false" [disabled]="busy" [value]="draft().approvalId" (input)="set('approvalId', $event)" />
          </aura-field>
        </div>
        <details class="advanced">
          <summary>Advanced: exact IDs</summary>
          <div class="grid">
            @for (spec of advancedFields; track spec.field) {
              <aura-field [label]="spec.label" [for]="'qualify-' + spec.field" [help]="spec.help ?? null">
                <input auraInput [id]="'qualify-' + spec.field" autocomplete="off" spellcheck="false" [disabled]="busy" [value]="draft()[spec.field]" (input)="set(spec.field, $event)" />
              </aura-field>
            }
          </div>
        </details>
        <div class="actions">
          @if (reason(); as why) { <p class="reason" id="qualify-reason">{{ why }}</p> }
          <button auraButton type="submit" variant="primary" [busy]="busy" [attr.aria-disabled]="reason() ? 'true' : null"
            [attr.aria-describedby]="reason() ? 'qualify-reason' : null">{{ busy ? 'Qualifying…' : 'Qualify judge' }}</button>
        </div>
      </form>
    </aura-card>
  `,
  styles: [`
    :host { display: block; }
    .form { display: grid; gap: var(--space-4); }
    .lead { margin: 0; max-width: 65ch; }
    .grid { display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr)); }
    .advanced > summary { cursor: pointer; font: var(--text-label); min-height: 24px; }
    .advanced[open] > summary { margin-bottom: var(--space-4); }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; }
    .reason { color: var(--text-muted); font: var(--text-meta); margin: 0; }
  `],
})
export class ObsQualificationFormComponent {
  readonly store = inject(EvaluationWorkspaceStore);
  readonly advancedFields = ADVANCED_FIELDS;
  /** The page owns the draft (the approval ID is also used by Revoke). */
  @Input() draft = signal<QualificationDraft>(emptyQualificationDraft());
  @Input() busy = false;
  @Input() error: string | null = null;
  @Output() readonly qualify = new EventEmitter<void>();

  readonly calibrations = computed(() => eligibleCalibrations(this.store.data().calibrations?.items ?? []));
  readonly prompts = computed(() => (this.store.data().artifacts?.items ?? []).filter((item) => item.purpose === 'judge_prompt'));
  readonly rubrics = computed(() => (this.store.data().artifacts?.items ?? []).filter((item) => item.purpose === 'judge_rubric'));
  private readonly context = computed<QualificationContext>(() => ({
    calibrations: this.store.data().calibrations?.items ?? [],
    artifacts: this.store.data().artifacts?.items ?? [],
    datasets: this.store.data().datasets?.items ?? [],
  }));
  readonly reason = computed(() => qualifyDisabledReason(this.draft(), this.context()));

  purpose(value: string): string { return artifactPurposeLabel(value); }

  set(field: TextField, event: Event): void {
    const value = (event.target as HTMLInputElement | HTMLSelectElement).value;
    this.draft.update((draft) => ({ ...draft, [field]: value }));
  }

  pickCalibration(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    this.draft.update((draft) => withCalibration(draft, this.calibrations().find((item) => item.calibrationId === id)));
  }

  submit(event: Event): void {
    event.preventDefault();
    if (!this.busy && !this.reason()) this.qualify.emit();
  }
}
