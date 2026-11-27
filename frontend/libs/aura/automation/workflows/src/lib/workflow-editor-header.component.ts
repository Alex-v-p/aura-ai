import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ButtonComponent, IconButtonComponent, IconComponent, PillComponent, type AuraPillTone } from '@aura/shared/ui';

export interface WorkflowEditorPill { readonly tone: AuraPillTone; readonly text: string; }

/**
 * Title row of the workflow editor (WF-03, WF-04, WF-13, WF-14, WF-22): "All workflows" back
 * link, the workflow's name with its pills, and Run now / Save draft / Save and use. On a phone
 * the actions move to a sticky bottom bar (WF-09) with a 44px Run now icon button.
 */
@Component({
  selector: 'aura-workflow-editor-header',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconButtonComponent, IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <a auraButton variant="ghost" size="sm" icon="chevron-left" class="back" routerLink="/workflows" (click)="leave.emit()">All workflows</a>
    <div class="row">
      <div class="copy">
        <div class="title-line">
          <h2 class="title" id="wf-editor-title" tabindex="-1">{{ titleValue() }}</h2>
          @if (statusPillValue(); as pill) { <aura-pill [tone]="pill.tone">{{ pill.text }}</aura-pill> }
          @if (savePillValue(); as pill) { <aura-pill [tone]="pill.tone" role="status">{{ pill.text }}</aura-pill> }
        </div>
        @if (descriptionValue()) { <p class="description">{{ descriptionValue() }}</p> }
      </div>
      @if (!phoneValue()) {
        <div class="actions">
          @if (readOnlyValue()) {
            <button auraButton variant="primary" type="button" icon="copy" [busy]="savingValue()" [disabled]="savingValue()" (click)="editAsNewDraft.emit()">Edit as new draft</button>
          } @else {
            <span class="run-wrap" [attr.title]="canRunValue() ? null : runBlockedReasonValue()">
              <button auraButton type="button" icon="play" [variant]="runIsPrimaryValue() ? 'primary' : 'secondary'" [attr.aria-disabled]="canRunValue() ? null : 'true'" [attr.aria-describedby]="canRunValue() ? null : 'wf-run-blocked'" (click)="canRunValue() && runNow.emit()">Run now</button>
            </span>
            <button auraButton variant="secondary" type="button" [disabled]="!canSaveDraftValue()" [attr.title]="canSaveDraftValue() ? null : 'Nothing to save'" [busy]="savingValue() && savingWhatValue() === 'draft'" (click)="saveDraft.emit()">Save draft</button>
            @if (!isNewValue()) {
              <button auraButton type="button" [variant]="runIsPrimaryValue() ? 'secondary' : 'primary'" [disabled]="!canSaveAndUseValue()" [attr.title]="canSaveAndUseValue() ? null : 'Nothing to save'" [busy]="savingValue() && savingWhatValue() === 'use'" (click)="saveAndUse.emit()">Save and use</button>
            }
          }
        </div>
      }
    </div>
    @if (!canRunValue() && !readOnlyValue()) { <p class="run-note" id="wf-run-blocked"><aura-icon name="info" [size]="14" />{{ runBlockedReasonValue() }}</p> }
    @if (phoneValue()) {
      <div class="phone-bar" role="group" aria-label="Workflow actions">
        @if (readOnlyValue()) {
          <button auraButton variant="primary" type="button" icon="copy" class="grow" [busy]="savingValue()" [disabled]="savingValue()" (click)="editAsNewDraft.emit()">Edit as new draft</button>
        } @else {
          <span class="run-wrap" [attr.title]="canRunValue() ? null : runBlockedReasonValue()">
            <button auraIconButton icon="play" type="button" class="run-icon" [class.is-primary]="runIsPrimaryValue()" aria-label="Run now" [attr.aria-disabled]="canRunValue() ? null : 'true'" [attr.aria-describedby]="canRunValue() ? null : 'wf-run-blocked'" (click)="canRunValue() && runNow.emit()"></button>
          </span>
          <button auraButton variant="secondary" type="button" class="grow" [disabled]="!canSaveDraftValue()" [busy]="savingValue() && savingWhatValue() === 'draft'" (click)="saveDraft.emit()">Save draft</button>
          @if (!isNewValue()) {
            <button auraButton type="button" class="grow" [variant]="runIsPrimaryValue() ? 'secondary' : 'primary'" [disabled]="!canSaveAndUseValue()" [busy]="savingValue() && savingWhatValue() === 'use'" (click)="saveAndUse.emit()">Save and use</button>
          }
        }
      </div>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 10px; }
    .back { align-self: flex-start; margin-left: -8px; }
    .row { align-items: flex-end; display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; }
    .copy { flex: 1 1 20rem; min-width: 0; }
    .title-line { align-items: center; display: flex; flex-wrap: wrap; gap: 10px; }
    .title { font: var(--text-page-title); font-size: 1.5rem; margin: 0; overflow-wrap: anywhere; }
    .title:focus { outline: none; }
    .description { color: var(--text-muted); margin: 4px 0 0; max-width: 65ch; }
    .actions { align-items: center; display: flex; flex-wrap: wrap; gap: 8px; }
    .run-wrap { display: inline-flex; }
    .run-wrap [aria-disabled='true'] { cursor: not-allowed; }
    .phone-bar { align-items: center; background: var(--surface); border-top: 1px solid var(--border); bottom: 0; box-shadow: var(--shadow-sm); display: flex; gap: 8px; margin: 0 calc(-1 * var(--gutter)); order: 99; padding: 10px var(--gutter) calc(10px + env(safe-area-inset-bottom, 0px)); position: fixed; left: 0; right: 0; z-index: 5; }
    .phone-bar .grow { flex: 1 1 0; min-height: 44px; min-width: 0; }
    .run-icon { border: 1px solid var(--control-border); height: 44px; width: 44px; }
    .run-icon.is-primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
    .run-note { align-items: center; align-self: flex-end; color: var(--text-muted); display: flex; font: var(--text-meta); gap: 6px; margin: -4px 0 0; }
    @media (max-width: 760px) { .run-note { align-self: flex-start; } }
  `],
})
export class WorkflowEditorHeaderComponent {
  readonly titleValue = signal<string>(undefined as unknown as string);
  @Input({ required: true }) set title(value: string) { this.titleValue.set(value); }
  readonly descriptionValue = signal<string>('');
  @Input() set description(value: string) { this.descriptionValue.set(value); }
  readonly statusPillValue = signal<WorkflowEditorPill | null>(null);
  @Input() set statusPill(value: WorkflowEditorPill | null) { this.statusPillValue.set(value); }
  readonly savePillValue = signal<WorkflowEditorPill | null>(null);
  @Input() set savePill(value: WorkflowEditorPill | null) { this.savePillValue.set(value); }
  readonly isNewValue = signal<boolean>(false);
  @Input() set isNew(value: boolean) { this.isNewValue.set(value); }
  readonly readOnlyValue = signal<boolean>(false);
  @Input() set readOnly(value: boolean) { this.readOnlyValue.set(value); }
  readonly canRunValue = signal<boolean>(false);
  @Input() set canRun(value: boolean) { this.canRunValue.set(value); }
  readonly runIsPrimaryValue = signal<boolean>(false);
  @Input() set runIsPrimary(value: boolean) { this.runIsPrimaryValue.set(value); }
  readonly canSaveDraftValue = signal<boolean>(false);
  @Input() set canSaveDraft(value: boolean) { this.canSaveDraftValue.set(value); }
  readonly canSaveAndUseValue = signal<boolean>(false);
  @Input() set canSaveAndUse(value: boolean) { this.canSaveAndUseValue.set(value); }
  readonly savingValue = signal<boolean>(false);
  @Input() set saving(value: boolean) { this.savingValue.set(value); }
  readonly savingWhatValue = signal<'draft' | 'use' | null>(null);
  @Input() set savingWhat(value: 'draft' | 'use' | null) { this.savingWhatValue.set(value); }
  readonly phoneValue = signal<boolean>(false);
  @Input() set phone(value: boolean) { this.phoneValue.set(value); }
  readonly runBlockedReasonValue = signal<string>("Can't run yet. Save the draft, then press Save and use.");
  @Input() set runBlockedReason(value: string) { this.runBlockedReasonValue.set(value); }

  @Output() readonly runNow = new EventEmitter<void>();
  @Output() readonly saveDraft = new EventEmitter<void>();
  @Output() readonly saveAndUse = new EventEmitter<void>();
  @Output() readonly editAsNewDraft = new EventEmitter<void>();
  @Output() readonly leave = new EventEmitter<void>();
}
