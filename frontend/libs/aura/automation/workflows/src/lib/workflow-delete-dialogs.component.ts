import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';

export type WorkflowDefinitionAction = 'discard-draft' | 'stop' | 'retire-version' | 'delete-version' | 'delete-workflow';
/** `failed`: nothing changed, the confirm is the retry. `unknown`: the answer never arrived; confirm stays off until Refresh. */
export type WorkflowActionOutcome = 'idle' | 'failed' | 'unknown';

interface ActionCopy {
  readonly title: string;
  readonly lines: ReadonlyArray<string>;
  readonly warning: string | null;
  readonly cancel: string;
  readonly confirm: string;
  readonly busy: string;
  readonly failedTitle: string;
  readonly unknownText: string;
}

/**
 * Stop and delete confirms for a workflow definition (WF-21): Discard draft, Stop for good,
 * Stop using a version, Delete saved version and Delete a stopped workflow. Each shows the
 * Failed (retry) and Not sure it worked (Refresh, confirm off) states.
 */
@Component({
  selector: 'aura-workflow-delete-dialogs',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="!!actionValue()" [title]="copy().title" size="sm" role="alertdialog" [dismissible]="!busyValue()" (closed)="closed.emit()">
      <div class="body">
        @if (outcomeValue() === 'failed') {
          <aura-status-message tone="danger" [title]="copy().failedTitle" live="assertive">Nothing changed. Try again.</aura-status-message>
        } @else if (outcomeValue() === 'unknown') {
          <aura-status-message tone="warning" title="We're not sure it worked" live="assertive">{{ copy().unknownText }}</aura-status-message>
        }
        @for (line of copy().lines; track $index) { <p>{{ line }}</p> }
        @if (copy().warning) { <p class="warning">{{ copy().warning }}</p> }
      </div>
      <div dialogActions>
        @if (outcomeValue() === 'unknown') {
          <button auraButton variant="secondary" type="button" (click)="closed.emit()">Close</button>
          <button auraButton variant="primary" type="button" icon="refresh" [busy]="busyValue()" [disabled]="busyValue()" (click)="refresh.emit()">Refresh</button>
        } @else {
          <button auraButton variant="secondary" type="button" [disabled]="busyValue()" (click)="closed.emit()">{{ copy().cancel }}</button>
          <button auraButton variant="danger" type="button" [busy]="busyValue()" [disabled]="busyValue() || blocked()" (click)="confirm.emit()">{{ busyValue() ? copy().busy : copy().confirm }}</button>
        }
      </div>
    </aura-dialog>
  `,
  styles: [`
    .body { display: flex; flex-direction: column; gap: 12px; }
    p { margin: 0; }
    .warning { color: var(--danger-text); font: var(--text-label); }
  `],
})
export class WorkflowDeleteDialogsComponent {
  readonly actionValue = signal<WorkflowDefinitionAction | null>(null);
  @Input() set action(value: WorkflowDefinitionAction | null) { this.actionValue.set(value); }
  readonly workflowNameValue = signal<string>('this workflow');
  @Input() set workflowName(value: string) { this.workflowNameValue.set(value); }
  /** Version number in use (or last used). */
  readonly versionNumberValue = signal<number | null>(null);
  @Input() set versionNumber(value: number | null) { this.versionNumberValue.set(value); }
  /** True when a stored draft exists (versus only unsaved edits). */
  readonly hasStoredDraftValue = signal<boolean>(false);
  @Input() set hasStoredDraft(value: boolean) { this.hasStoredDraftValue.set(value); }
  readonly hasActiveRunValue = signal<boolean>(false);
  @Input() set hasActiveRun(value: boolean) { this.hasActiveRunValue.set(value); }
  readonly busyValue = signal<boolean>(false);
  @Input() set busy(value: boolean) { this.busyValue.set(value); }
  readonly outcomeValue = signal<WorkflowActionOutcome>('idle');
  @Input() set outcome(value: WorkflowActionOutcome) { this.outcomeValue.set(value); }
  @Output() readonly confirm = new EventEmitter<void>();
  @Output() readonly refresh = new EventEmitter<void>();
  @Output() readonly closed = new EventEmitter<void>();

  /** Stop for good is refused by the backend while a run is going ("active workflow instance pins this definition"). */
  readonly blocked = computed(() => this.actionValue() === 'stop' && this.hasActiveRunValue());
  readonly copy = computed<ActionCopy>(() => {
    const name = this.workflowNameValue() || 'this workflow';
    const version = this.versionNumberValue();
    switch (this.actionValue()) {
      case 'discard-draft': return {
        title: 'Discard your draft?',
        lines: [
          this.hasStoredDraftValue()
            ? `Your draft${version ? ` (version ${version + 1})` : ''} is removed: the changes you saved as a draft and any you haven't saved yet.`
            : 'The changes you haven\'t saved yet are removed.',
          version ? `Version ${version} keeps running as it is.` : 'Nothing runs until you save a new draft and press Save and use.',
        ],
        warning: this.hasStoredDraftValue() ? "This can't be undone." : null,
        cancel: 'Keep editing', confirm: 'Discard draft', busy: 'Discarding…', failedTitle: "Couldn't discard the draft",
        unknownText: 'Aura lost contact while discarding. Refresh to see whether the draft is gone before you try again.',
      };
      case 'stop': return {
        title: `Stop ${name} for good?`,
        lines: [
          `${name} won't run again and you won't be able to change it.`,
          // The backend refuses to stop a workflow while one of its runs is still going.
          ...(this.hasActiveRunValue() ? ["A run is still going. Aura can't stop this workflow until that run finishes or you cancel it from Run history."] : []),
          'Run history stays until you clear it.',
          'You can copy it into a new draft later.',
        ],
        warning: null, cancel: 'Keep it', confirm: 'Stop for good', busy: 'Stopping…', failedTitle: `Couldn't stop ${name}`,
        unknownText: `Aura lost contact while stopping it. Refresh to see whether ${name} is stopped before you try again.`,
      };
      case 'retire-version': return {
        title: `Stop using version ${version ?? ''}?`.replace(' ?', '?'),
        lines: [
          'New runs won\'t use it. Run now turns off until you press Save and use again.',
          'Runs that are going keep using it. You can delete it after this.',
        ],
        warning: null, cancel: 'Cancel', confirm: 'Stop using it', busy: 'Working…', failedTitle: `Couldn't stop using version ${version ?? ''}`.trim(),
        unknownText: 'Aura lost contact while saving this. Refresh to see whether the version is still in use before you try again.',
      };
      case 'delete-version': return {
        title: `Delete version ${version ?? ''}?`.replace(' ?', '?'),
        lines: [`Version ${version ?? ''} isn't used any more. The runs that used it keep their history, but you won't be able to see its steps.`],
        warning: "This can't be undone.", cancel: 'Cancel', confirm: 'Delete version', busy: 'Deleting…', failedTitle: `Couldn't delete version ${version ?? ''}`.trim(),
        unknownText: `Aura lost contact while deleting. Refresh to see whether version ${version ?? ''} is gone before you try again.`,
      };
      default: return {
        title: `Delete ${name}?`,
        lines: ['This removes the stopped workflow and all its saved versions. Its runs can still be cleared one by one.'],
        warning: "This can't be undone.", cancel: 'Cancel', confirm: 'Delete workflow', busy: 'Deleting…', failedTitle: `Couldn't delete ${name}`,
        unknownText: `Aura lost contact while deleting. Refresh to see whether ${name} is gone before you try again.`,
      };
    }
  });
}
