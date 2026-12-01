import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ButtonComponent, IconComponent } from '@aura/shared/ui';
import type { WorkflowDefinition, WorkflowDraft, WorkflowRevision } from '@aura/aura-api-client';
import type { WorkflowDefinitionAction } from './workflow-delete-dialogs.component';

/**
 * Advanced (WF-20, WF-21, WF-22): ids, the saved version and the draft, then Stop or delete.
 * Only what the current API returns: there is no list of earlier versions, so none is shown.
 */
@Component({
  selector: 'aura-workflow-advanced',
  standalone: true,
  imports: [DatePipe, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <details class="advanced" [open]="startOpenValue()">
      <summary><aura-icon name="chevron-right" [size]="16" class="chev" />Advanced</summary>
      <div class="content">
        <dl class="kv">
          @if (workflowValue(); as wf) { <dt>Workflow id</dt><dd class="mono">{{ wf.id }}</dd> }
          @if (revisionValue(); as rev) {
            <dt>{{ retiredValue() ? 'Last version' : 'Saved version' }}</dt>
            <dd>Version {{ rev.revision }} · <span class="mono">{{ rev.id }}</span> · saved {{ rev.publishedAt | date: 'd MMM' }}{{ rev.status === 'retired' ? ' · not in use' : '' }}</dd>
          } @else if (!retiredValue()) {
            <dt>Saved version</dt><dd>None yet. Press Save and use to make a version that runs.</dd>
          }
          @if (retiredValue() && workflowValue()?.retiredAt) { <dt>Stopped</dt><dd>{{ workflowValue()?.retiredAt | date: 'EEE d MMM, HH:mm' }}</dd> }
          @if (draftValue(); as d) {
            <dt>Draft</dt>
            <dd>Version {{ nextVersion() }} · draft saved {{ d.updatedAt | date: 'd MMM, HH:mm' }} · {{ dirtyValue() ? 'newer changes not saved yet' : 'not in use yet' }}</dd>
          } @else if (dirtyValue() && !retiredValue()) {
            <dt>Draft</dt><dd>Changes not saved yet</dd>
          }
        </dl>
        <div class="group">
          <p class="group-title">{{ retiredValue() ? 'Delete' : 'Stop or delete' }}</p>
          @if (!canManageValue()) {
            <p class="small">Only the owner can stop or delete this workflow or its runs.</p>
          } @else if (retiredValue()) {
            <div class="buttons"><button auraButton variant="secondary" size="sm" type="button" (click)="action.emit('delete-workflow')">Delete this workflow</button></div>
            <p class="small">Removes the workflow and its saved versions. Each run can be cleared from its own page.</p>
          } @else {
            <div class="buttons">
              @if (draftValue() || dirtyValue()) { <button auraButton variant="secondary" size="sm" type="button" (click)="action.emit('discard-draft')">Discard draft</button> }
              @if (workflowValue() && workflowValue()?.status !== 'retired') { <button auraButton variant="secondary" size="sm" type="button" (click)="action.emit('stop')">Stop this workflow for good</button> }
              @if (revisionValue()?.status === 'published') { <button auraButton variant="secondary" size="sm" type="button" (click)="action.emit('retire-version')">Stop using version {{ revisionValue()?.revision }}</button> }
              @if (revisionValue()?.status === 'retired') { <button auraButton variant="secondary" size="sm" type="button" (click)="action.emit('delete-version')">Delete saved version {{ revisionValue()?.revision }}</button> }
            </div>
            <p class="small">Each run can also be cleared from its run page (results, step details or the whole run). Aura asks you to confirm each one.</p>
          }
        </div>
      </div>
    </details>
  `,
  styles: [`
    :host { display: block; }
    .advanced { background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-lg); }
    summary { align-items: center; border-radius: var(--r-lg); cursor: pointer; display: flex; font: var(--text-label); gap: 8px; list-style: none; min-height: 44px; padding: 0 16px; }
    summary::-webkit-details-marker { display: none; }
    summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .chev { transition: transform .15s; }
    details[open] .chev { transform: rotate(90deg); }
    @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
    .content { display: flex; flex-direction: column; gap: 14px; padding: 0 16px 16px; }
    .kv { display: grid; gap: 6px 16px; grid-template-columns: max-content minmax(0, 1fr); margin: 0; }
    dt { color: var(--text-muted); font: var(--text-meta); }
    dd { font: var(--text-meta); margin: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .group { display: flex; flex-direction: column; gap: 8px; }
    .group-title { font: var(--text-label); margin: 0; }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
    .small { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    @media (max-width: 480px) { .kv { grid-template-columns: minmax(0, 1fr); } dd { margin-bottom: 6px; } }
  `],
})
export class WorkflowAdvancedComponent {
  readonly workflowValue = signal<WorkflowDefinition | null>(null);
  @Input() set workflow(value: WorkflowDefinition | null) { this.workflowValue.set(value); }
  readonly revisionValue = signal<WorkflowRevision | null>(null);
  @Input() set revision(value: WorkflowRevision | null) { this.revisionValue.set(value); }
  readonly draftValue = signal<WorkflowDraft | null>(null);
  @Input() set draft(value: WorkflowDraft | null) { this.draftValue.set(value); }
  readonly dirtyValue = signal<boolean>(false);
  @Input() set dirty(value: boolean) { this.dirtyValue.set(value); }
  readonly retiredValue = signal<boolean>(false);
  @Input() set retired(value: boolean) { this.retiredValue.set(value); }
  readonly canManageValue = signal<boolean>(true);
  @Input() set canManage(value: boolean) { this.canManageValue.set(value); }
  readonly startOpenValue = signal<boolean>(false);
  @Input() set startOpen(value: boolean) { this.startOpenValue.set(value); }
  @Output() readonly action = new EventEmitter<WorkflowDefinitionAction>();

  readonly nextVersion = computed(() => (this.revisionValue()?.revision ?? 0) + 1);
}
