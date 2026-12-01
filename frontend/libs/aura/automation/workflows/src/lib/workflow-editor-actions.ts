import { Injectable, inject, signal } from '@angular/core';
import { AuraToastService } from '@aura/shared/ui';
import type { WorkflowRevision } from '@aura/aura-api-client';
import { WorkflowStore } from './workflow-store';
import { emptyWorkflowDraft } from './workflow-models';
import { authoringOf, sameAuthoring } from './workflow-editor-copy';
import type { WorkflowActionOutcome, WorkflowDefinitionAction } from './workflow-delete-dialogs.component';

export type WorkflowSaveResult = 'created' | 'saved' | 'invalid' | 'failed';
export type WorkflowDefinitionActionResult = 'done' | 'deleted-workflow' | 'discarded-only-draft' | 'failed' | 'unknown';

/**
 * The editor's server actions, ported from the studio: save a draft (create, or clone the
 * saved version first when there is no draft yet), check and publish it, and the stop/delete
 * actions with their Failed / Not sure it worked outcomes. One instance per editor.
 */
@Injectable()
export class WorkflowEditorActions {
  private readonly store = inject(WorkflowStore);
  private readonly toast = inject(AuraToastService);

  readonly reviewOpen = signal(false);
  readonly reviewBusy = signal(false);
  readonly reviewFailed = signal(false);
  readonly pendingAction = signal<WorkflowDefinitionAction | null>(null);
  readonly actionBusy = signal(false);
  readonly actionOutcome = signal<WorkflowActionOutcome>('idle');

  reset(): void { this.reviewOpen.set(false); this.reviewBusy.set(false); this.reviewFailed.set(false); this.pendingAction.set(null); this.actionBusy.set(false); this.actionOutcome.set('idle'); }

  /** Save draft. A new workflow is checked first (createDraft refuses problems); a stored draft saves as is. */
  async saveDraft(isNew: boolean, dirty: boolean): Promise<WorkflowSaveResult> {
    if (isNew || !this.store.selectedWorkflow()) {
      if (Object.keys(this.store.localValidation()).length) return 'invalid';
      return (await this.store.createDraft()) ? 'created' : 'failed';
    }
    if (!this.store.draft()) {
      // No draft yet: copy the saved version into one, then store the edits on top of it.
      const edits = this.store.authoring();
      const clone = await this.store.cloneDraft();
      if (!clone) return 'failed';
      this.store.setAuthoring(edits);
    } else if (!dirty) return 'saved';
    return (await this.store.saveDraft()) ? 'saved' : 'failed';
  }

  /** Save and use, first half: store any edits, then check the draft locally and on the server. */
  async prepareReview(dirty: boolean): Promise<WorkflowSaveResult> {
    if (dirty || !this.store.draft()) {
      if (Object.keys(this.store.localValidation()).length) return 'invalid';
      const saved = await this.saveDraft(false, dirty);
      if (saved !== 'saved' && saved !== 'created') return saved;
    }
    const result = await this.store.validate();
    if (Object.keys(this.store.fieldErrors()).length) return 'invalid';
    if (!result) return 'failed';
    return result.valid ? 'saved' : 'invalid';
  }

  /** Save and use, confirm: publish the checked draft. The draft becomes the version in use. */
  async publish(): Promise<WorkflowRevision | null> {
    this.reviewBusy.set(true); this.reviewFailed.set(false);
    const revision = await this.store.publish();
    this.reviewBusy.set(false);
    if (!revision) {
      if (this.store.mutationOutcome() === 'unknown') this.reviewOpen.set(false); // the page banner asks for Refresh
      else this.reviewFailed.set(true);
      return null;
    }
    this.reviewOpen.set(false);
    // The draft was published; what is on screen is now the version in use.
    this.store.draft.set(null);
    this.store.authoring.set(authoringOf(revision));
    return revision;
  }

  /**
   * Fresh visit to /workflows/:id (after `inspect`): the stored draft (`latestDraftId`) wins, so
   * Save draft / Save and use work against it; otherwise prefill from the saved version. With
   * neither, the editor shows its "Start editing" fallback. A draft gone in between (404) falls
   * back to the saved version without a page error.
   */
  async loadStartingPoint(workflowId: string): Promise<void> {
    if (this.store.draft()?.workflowId === workflowId) return;
    const draftId = this.store.selectedWorkflow()?.id === workflowId ? this.store.selectedWorkflow()?.latestDraftId : null;
    if (draftId) {
      if (await this.store.openDraft(workflowId, draftId)) return;
      const status = this.store.errorStatus();
      if (status === 401 || status === 403) return; // the session reset; the banner / host explains
      if (status === 404) { this.store.notice.set(null); this.store.errorStatus.set(null); this.store.status.set('idle'); }
    }
    const revision = this.store.revision();
    this.store.authoring.set(revision ? authoringOf(revision) : emptyWorkflowDraft());
  }

  /** Server copy behind "Use the latest instead" after `refreshDraft` kept local edits. */
  private latestServer: ReturnType<typeof authoringOf> | null = null;

  /**
   * After the banner's Refresh: the workflow GET doesn't return the draft, so re-read it. Without
   * edits take the server copy; with edits keep them on top of the latest version ('kept'). A 404
   * means the draft was published or discarded elsewhere: drop it and re-base on the saved version.
   */
  async refreshDraft(workflowId: string, draftId: string, local: ReturnType<typeof authoringOf>, hadEdits: boolean, stillHere: () => boolean): Promise<'kept' | 'server' | 'none'> {
    this.latestServer = null;
    const fresh = await this.store.openDraft(workflowId, draftId);
    if (!stillHere()) return 'none';
    let latest: ReturnType<typeof authoringOf>;
    if (fresh) latest = authoringOf(fresh);
    else if (this.store.errorStatus() === 404) {
      this.store.draft.set(null); this.store.notice.set(null); this.store.errorStatus.set(null); this.store.status.set('idle');
      const revision = this.store.revision();
      latest = revision ? authoringOf(revision) : emptyWorkflowDraft();
      this.store.authoring.set(latest);
    } else return 'none';
    if (!hadEdits || sameAuthoring(local, latest)) return 'server';
    this.store.setAuthoring(local); this.latestServer = latest;
    return 'kept';
  }

  /** Drop the kept local edits and show the server copy. */
  useLatest(): void { if (this.latestServer) { this.store.authoring.set(this.latestServer); this.store.fieldErrors.set({}); this.latestServer = null; } }

  ask(action: WorkflowDefinitionAction): void { this.actionOutcome.set('idle'); this.pendingAction.set(action); }
  closeAction(): void { if (!this.actionBusy()) { this.pendingAction.set(null); this.actionOutcome.set('idle'); } }

  async runDefinitionAction(workflowName: string): Promise<WorkflowDefinitionActionResult> {
    const action = this.pendingAction();
    if (!action || this.actionBusy()) return 'failed';
    const version = this.store.revision()?.revision;
    this.actionBusy.set(true); this.actionOutcome.set('idle');
    let ok = false; let result: WorkflowDefinitionActionResult = 'done'; let message = '';
    switch (action) {
      case 'discard-draft': {
        const hadRevision = !!this.store.revision();
        ok = this.store.draft() ? !!(await this.store.delete('draft')) : true;
        if (ok) { const revision = this.store.revision(); this.store.authoring.set(revision ? authoringOf(revision) : emptyWorkflowDraft()); this.store.fieldErrors.set({}); }
        if (ok && !hadRevision) result = 'discarded-only-draft';
        message = 'Draft discarded.';
        break;
      }
      case 'stop': ok = !!(await this.store.retireDefinition()); message = `${workflowName} stopped.`; break;
      case 'retire-version': ok = !!(await this.store.retireRevision()); message = `Version ${version ?? ''} isn't in use any more.`.replace('  ', ' '); break;
      case 'delete-version': ok = !!(await this.store.delete('published_revision')); message = `Version ${version ?? ''} deleted.`.replace('  ', ' '); break;
      case 'delete-workflow': ok = !!(await this.store.delete('retired_definition')); message = `${workflowName} deleted.`; result = 'deleted-workflow'; break;
    }
    this.actionBusy.set(false);
    if (!ok) {
      const unknown = this.store.mutationOutcome() === 'unknown';
      this.actionOutcome.set(unknown ? 'unknown' : 'failed');
      return unknown ? 'unknown' : 'failed';
    }
    this.pendingAction.set(null);
    this.toast.show({ message, tone: 'success' });
    return result;
  }

  /** Not sure it worked → Refresh: reload, then close if the change landed, else show the normal confirm again. */
  async refreshAfterUnknown(): Promise<void> {
    const action = this.pendingAction();
    const before = { workflow: this.store.selectedWorkflow(), revision: this.store.revision() };
    this.actionBusy.set(true);
    await this.store.reconcile();
    this.actionBusy.set(false);
    const workflow = this.store.selectedWorkflow(); const revision = this.store.revision();
    const landed = action === 'stop' ? workflow?.status === 'retired'
      : action === 'retire-version' ? revision?.status === 'retired'
      : action === 'delete-version' ? !revision || revision.id !== before.revision?.id
      : action === 'delete-workflow' ? !workflow || this.store.errorStatus() === 404
      : true; // A draft can't be read back, so after Refresh the page shows what is stored.
    if (landed) { this.pendingAction.set(null); this.actionOutcome.set('idle'); }
    else this.actionOutcome.set('idle');
  }
}
