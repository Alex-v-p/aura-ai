import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';
import type { AgentProfile, WorkflowLimits } from '@aura/aura-api-client';
import type { WorkflowAuthoringDraft } from './workflow-models';
import { answerTypeLabel, inputQuestion, limitLines, stepSummary } from './workflow-editor-copy';

/**
 * Check before saving (WF-12): opened by Save and use after the draft is stored and checked.
 * The confirm button is "Save and use"; while it works the buttons lock and the dialog stays.
 */
@Component({
  selector: 'aura-workflow-save-review-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="openValue()" title="Check before saving" size="md" [dismissible]="!busyValue()" (closed)="closed.emit()">
      <div class="body">
        <p>{{ intro() }}</p>
        @if (failedValue()) {
          <aura-status-message tone="danger" title="Couldn't save" live="assertive">Nothing changed. Try again in a moment.</aura-status-message>
        }
        <div class="block">
          <p class="label">{{ draftValue().displayName || 'This workflow' }} · {{ stepCount() }}</p>
          <ol class="steps">
            @for (line of stepLines(); track $index) { <li>{{ line }}</li> }
          </ol>
        </div>
        @if (questions()) {
          <div class="block">
            <p class="label">Aura will ask you each time</p>
            <p class="muted">{{ questions() }}</p>
          </div>
        }
        <div class="block">
          <p class="label">Limits</p>
          <ul class="limits">@for (line of limits(); track $index) { <li>{{ line }}</li> }</ul>
        </div>
      </div>
      <div dialogActions>
        <button auraButton variant="secondary" type="button" [disabled]="busyValue()" (click)="closed.emit()">Cancel</button>
        <button auraButton variant="primary" type="button" [busy]="busyValue()" [disabled]="busyValue()" (click)="confirm.emit()">{{ busyValue() ? 'Saving…' : 'Save and use' }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    .body { display: flex; flex-direction: column; gap: 16px; }
    p { margin: 0; }
    .block { display: flex; flex-direction: column; gap: 6px; }
    .label { font: var(--text-label); }
    .muted { color: var(--text-muted); }
    .steps, .limits { display: flex; flex-direction: column; gap: 4px; margin: 0; padding-left: 22px; }
    .limits { color: var(--text-muted); font: var(--text-meta); }
  `],
})
export class WorkflowSaveReviewDialogComponent {
  readonly openValue = signal<boolean>(false);
  @Input() set open(value: boolean) { this.openValue.set(value); }
  readonly busyValue = signal<boolean>(false);
  @Input() set busy(value: boolean) { this.busyValue.set(value); }
  readonly failedValue = signal<boolean>(false);
  @Input() set failed(value: boolean) { this.failedValue.set(value); }
  readonly draftValue = signal<WorkflowAuthoringDraft>(undefined as unknown as WorkflowAuthoringDraft);
  @Input({ required: true }) set draft(value: WorkflowAuthoringDraft) { this.draftValue.set(value); }
  readonly agentsValue = signal<ReadonlyArray<AgentProfile>>([]);
  @Input() set agents(value: ReadonlyArray<AgentProfile>) { this.agentsValue.set(value); }
  /** Number of the version in use now, or null when nothing is in use yet. */
  readonly currentVersionValue = signal<number | null>(null);
  @Input() set currentVersion(value: number | null) { this.currentVersionValue.set(value); }
  readonly hasActiveRunValue = signal<boolean>(false);
  @Input() set hasActiveRun(value: boolean) { this.hasActiveRunValue.set(value); }
  readonly limitsInfoValue = signal<WorkflowLimits | null>(null);
  @Input() set limitsInfo(value: WorkflowLimits | null) { this.limitsInfoValue.set(value); }
  @Output() readonly confirm = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  readonly nextVersion = computed(() => (this.currentVersionValue() ?? 0) + 1);
  readonly intro = computed(() => {
    const current = this.currentVersionValue();
    const base = `After you press Save and use, version ${this.nextVersion()} is what runs from now on.`;
    return current && this.hasActiveRunValue() ? `${base} A run that is already going keeps using version ${current}.` : base;
  });
  readonly stepCount = computed(() => { const n = this.draftValue().steps.length; return `${n} ${n === 1 ? 'step' : 'steps'}`; });
  readonly stepLines = computed(() => this.draftValue().steps.map((step) => stepSummary(step, this.agentsValue())));
  readonly questions = computed(() => this.draftValue().inputFields.map((field) => `${inputQuestion(field.name)} (${answerTypeLabel(field.valueType)})`).join(' · '));
  readonly limits = computed(() => limitLines(this.limitsInfoValue()));
}
