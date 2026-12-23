import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import {
  AuraInputDirective, AuraToastService, ButtonComponent, DialogComponent, ErrorStateComponent, FieldComponent, LoadingStateComponent,
  StatusMessageComponent, TabsComponent, type AuraTab,
} from '@aura/shared/ui';
import type { WorkflowInputFieldDefinition, WorkflowStep } from '@aura/aura-api-client';
import { WorkflowStore } from './workflow-store';
import { emptyWorkflowDraft, type WorkflowStepKind } from './workflow-models';
import { findWorkflowTemplate } from './workflow-templates';
import { WorkflowSystemBannerComponent } from './workflow-system-banner.component';
import { WorkflowNotFoundComponent } from './workflow-not-found.component';
import { WorkflowRunHistoryComponent } from './workflow-run-history.component';
import { WorkflowRunNowDialogComponent } from './workflow-run-now-dialog.component';
import { WorkflowEditorHeaderComponent, type WorkflowEditorPill } from './workflow-editor-header.component';
import { WorkflowStepCardComponent, type WorkflowStepMove } from './workflow-step-card.component';
import { WorkflowStepPickerComponent } from './workflow-step-picker.component';
import { WorkflowRunInputsComponent } from './workflow-run-inputs.component';
import { WorkflowSaveReviewDialogComponent } from './workflow-save-review-dialog.component';
import { WorkflowAdvancedComponent } from './workflow-advanced.component';
import { WorkflowDeleteDialogsComponent } from './workflow-delete-dialogs.component';
import { WorkflowEditorActions } from './workflow-editor-actions';
import {
  authoringOf, copyName, duplicateStepIn, editorIds, insertStepIn, moveStepIn, readWorkflowCopy, startedFromText, removeStepConsequences, removeStepIn, renameInputIn, sameAuthoring,
  stepUsesInput, workflowProblems, WORKFLOW_MAX_STEPS, type WorkflowProblem, type WorkflowStartKind,
} from './workflow-editor-copy';

export type WorkflowEditorTab = 'steps' | 'inputs' | 'runs' | 'details';
export const WORKFLOW_EDITOR_PHONE_TABS: ReadonlyArray<AuraTab> = [
  { id: 'steps', label: 'Steps' }, { id: 'inputs', label: 'Run inputs' }, { id: 'runs', label: 'Runs' }, { id: 'details', label: 'Details' },
];
export const RUN_BLOCKED_REASON = "Can't run yet. Save the draft, then press Save and use.";

/**
 * Workflow editor (WF-03…WF-14, WF-20…WF-22) for /workflows/new and /workflows/:id. The routed
 * host renders the Automations page header and hub tabs (the page's h1); this renders the
 * workflow's title row, sections and dialogs. Save draft stores edits (createDraft/updateDraft);
 * Save and use checks the draft and publishes it through "Check before saving".
 */
@Component({
  selector: 'aura-workflow-editor',
  standalone: true,
  imports: [
    NgTemplateOutlet, RouterLink, AuraInputDirective, ButtonComponent, DialogComponent, ErrorStateComponent, FieldComponent, LoadingStateComponent,
    StatusMessageComponent, TabsComponent, WorkflowSystemBannerComponent, WorkflowNotFoundComponent, WorkflowRunHistoryComponent,
    WorkflowRunNowDialogComponent, WorkflowEditorHeaderComponent, WorkflowStepCardComponent, WorkflowStepPickerComponent,
    WorkflowRunInputsComponent, WorkflowSaveReviewDialogComponent, WorkflowAdvancedComponent, WorkflowDeleteDialogsComponent,
  ],
  providers: [WorkflowEditorActions],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.is-phone]': 'isPhone()' },
  template: `
    <aura-workflow-system-banner context="workflow" (refreshed)="onRefreshed()" />
    @switch (loadState()) {
      @case ('loading') { <aura-loading-state label="Loading workflow…" skeleton="card" [count]="3" /> }
      @case ('missing') { <aura-workflow-not-found kind="workflow" /> }
      @case ('session') { }
      @case ('error') { <aura-error-state title="This workflow didn't load" message="Nothing was changed. Try again in a moment." (retry)="retryLoad()" /> }
      @default {
        <aura-workflow-editor-header [title]="title()" [statusPill]="statusPill()" [savePill]="savePill()" [isNew]="isNew()" [readOnly]="readOnly()"
          [description]="isNew() ? 'Give it a name and add the steps Aura should follow. Nothing runs until you press Save and use.' : ''"
          [canRun]="canRun()" [runIsPrimary]="runIsPrimary()" [canSaveDraft]="canSaveDraft()" [canSaveAndUse]="canSaveAndUse()" [saving]="saving()"
          [savingWhat]="savingWhat()" [phone]="isPhone()" [runBlockedReason]="runBlockedReason"
          (runNow)="openRunNow()" (saveDraft)="saveDraft()" (saveAndUse)="saveAndUse()" (editAsNewDraft)="editAsNewDraft()" (leave)="leave()" />

        @if (savedBanner(); as saved) {
          <aura-status-message class="saved-banner" tabindex="-1" tone="success" title="Saved and in use" [dismissible]="true" (dismissed)="savedBanner.set(null)">
            Version {{ saved.version }} is now the one that runs.@if (saved.previous) { The run that is going keeps using version {{ saved.previous }}. }
            <div class="banner-actions"><button auraButton variant="secondary" size="sm" type="button" icon="play" (click)="openRunNow()">Run it now</button></div>
          </aura-status-message>
        }
        @if (startedFrom(); as from) {
          <aura-status-message tone="info" live="off" [title]="startedFromCopy(from.kind, from.name).title">{{ startedFromCopy(from.kind, from.name).body }}</aura-status-message>
        }
        @if (keptNote()) { <aura-status-message tone="info" live="polite" [dismissible]="true" (dismissed)="keptNote.set(false)">Your changes are kept on top of the latest version. <button auraButton variant="ghost" size="sm" type="button" (click)="useLatest()">Use the latest instead</button></aura-status-message> }
        @if (summaryProblems().length) {
          <aura-status-message tone="danger" live="assertive" [title]="summaryProblems().length === 1 ? '1 thing to fix before saving' : summaryProblems().length + ' things to fix before saving'">
            <ul class="problems">@for (problem of summaryProblems(); track problem.path) { <li><a [href]="'#' + problem.targetId" (click)="focusProblem(problem, $event)">{{ problem.summary }}</a></li> }</ul>
          </aura-status-message>
        }
        @if (saveFailed()) { <aura-status-message tone="danger" title="Couldn't save" live="assertive">Nothing changed. Check what you typed and try again.</aura-status-message> }
        @if (readOnly()) {
          <aura-status-message tone="info" title="This workflow is stopped" live="off">It won't run again and can't be changed. Its run history is kept until you clear it. To use it again, edit it as a new draft.</aura-status-message>
        }
        @if (orphanDraft()) {
          <aura-status-message tone="info" title="Aura can't show this draft's steps yet" live="off">
            The draft is saved, but a draft that was never put in use can only be opened in the visit it was made in. Start editing to build it again with the same name. Nothing runs until you press Save and use. You can stop this one for good under Advanced.
            <div class="banner-actions"><button auraButton variant="primary" size="sm" type="button" icon="pencil" (click)="startEditing()">Start editing</button></div>
          </aura-status-message>
        }

        @if (orphanDraft()) { <ng-container [ngTemplateOutlet]="advancedTpl" /> }
        @else if (isPhone()) {
          <aura-tabs [tabs]="phoneTabs" label="Workflow sections" [activeId]="phoneTab()" panelId="wf-phone" (activeChange)="setPhoneTab($event)" />
          <div class="phone-panel" role="tabpanel" [id]="'wf-phone-' + phoneTab()" [attr.aria-labelledby]="'wf-phone-tab-' + phoneTab()">
            @switch (phoneTab()) {
              @case ('steps') { <ng-container [ngTemplateOutlet]="stepsTpl" /> }
              @case ('inputs') { <ng-container [ngTemplateOutlet]="inputsTpl" /> }
              @case ('runs') { <ng-container [ngTemplateOutlet]="runsTpl" /> }
              @case ('details') { <ng-container [ngTemplateOutlet]="basicsTpl" /><ng-container [ngTemplateOutlet]="advancedTpl" /> }
            }
          </div>
        } @else {
          <div class="grid">
            <div class="main">
              @if (!readOnly()) { <ng-container [ngTemplateOutlet]="basicsTpl" /> }
              <ng-container [ngTemplateOutlet]="stepsTpl" />
              <ng-container [ngTemplateOutlet]="inputsTpl" />
              @if (isNew()) {
                <div class="form-actions"><button auraButton variant="primary" type="button" [disabled]="saving()" [busy]="saving()" (click)="saveDraft()">Save draft</button><button auraButton variant="ghost" type="button" (click)="cancelNew()">Cancel</button></div>
              } @else { <ng-container [ngTemplateOutlet]="advancedTpl" /> }
            </div>
            <aside class="side">
              @if (isNew()) {
                <section class="aura-card how" aria-labelledby="wf-how-title">
                  <h2 id="wf-how-title">How a workflow works</h2>
                  <p class="muted">Up to {{ maxSteps }} steps, run in order. One of them can be an assistant doing a task. The others can ask you first, wait until a time, or send you an update.</p>
                  <a routerLink="/workflows" fragment="wf-templates" (click)="leave()">Start from a template instead</a>
                </section>
              }
              <ng-container [ngTemplateOutlet]="runsTpl" />
            </aside>
          </div>
        }
      }
    }
    <p class="sr-only" role="status" aria-live="polite">{{ announcement() }}</p>

    <ng-template #basicsTpl>
      <section class="aura-card basics" aria-labelledby="wf-basics-title">
        <h2 id="wf-basics-title">{{ isPhone() ? 'Details' : 'Basics' }}</h2>
        <aura-field label="Name" [for]="ids.name" [error]="nameError()" [help]="isNew() ? 'Up to 80 characters. You can change it later.' : null">
          <input auraInput [id]="ids.name" maxlength="120" autocomplete="off" [readOnly]="readOnly()" [value]="authoring().displayName" (input)="setName(eventValue($event))" />
        </aura-field>
        @if (!isNew()) { <p class="muted">Save draft keeps your changes without using them. Save and use makes them the version that runs.</p> }
      </section>
    </ng-template>

    <ng-template #stepsTpl>
      <section class="steps" aria-labelledby="wf-steps-title">
        <div class="section-head"><h2 id="wf-steps-title">Steps</h2><span class="muted">{{ readOnly() ? 'Read only' : isNew() ? authoring().steps.length + ' of ' + maxSteps : 'Runs top to bottom' }}</span></div>
        @if (stepsProblem()) { <p class="field-error" role="alert">{{ stepsProblem() }}</p> }
        @if (!authoring().steps.length) {
          <div class="aura-card empty"><h3>Add a step to begin</h3><p class="muted">Steps run from top to bottom. Most workflows start with an assistant doing a task, then ask you before anything is shared.</p></div>
        } @else if (isPhone() && !readOnly()) {
          <nav class="phone-nav" aria-label="Step by step">
            <button auraButton variant="secondary" size="sm" type="button" icon="chevron-left" [disabled]="phoneStep() === 0" (click)="showPhoneStep(phoneStep() - 1)">Previous</button>
            <span aria-live="polite">Step {{ phoneStep() + 1 }} of {{ authoring().steps.length }}</span>
            <button auraButton variant="secondary" size="sm" type="button" iconEnd="chevron-right" (click)="showPhoneStep(phoneStep() + 1)">Next</button>
          </nav>
          @if (authoring().steps[phoneStep()]; as step) {
            <div class="step-list">
              <aura-workflow-step-card [step]="step" [index]="phoneStep()" [draft]="authoring()" [agentProfiles]="store.agents()" [agentsLoading]="store.agentsLoading()" [agentsFailed]="store.agentsFailed()" [limits]="revision()?.limits ?? null" [expanded]="true" [isNew]="newStepIndex() === phoneStep()" [canUndo]="canUndoStep(phoneStep())" [problems]="stepProblems(phoneStep())"
                (done)="doneStep(phoneStep())" (undo)="undoStep(phoneStep())" (move)="moveStep(phoneStep(), $event)" (duplicate)="duplicateStep(phoneStep())" (remove)="removeIndex.set(phoneStep())"
                (changed)="changeStep(phoneStep(), $event)" (addInstantInput)="addInstantInputFor(phoneStep())" (retryAgents)="store.loadAgents()" />
            </div>
          }
          <p class="muted">{{ laterStepsText() }}</p>
        } @else {
          <ol class="step-list">
            @for (step of authoring().steps; track $index; let i = $index) {
              <li><aura-workflow-step-card [step]="step" [index]="i" [draft]="authoring()" [agentProfiles]="store.agents()" [agentsLoading]="store.agentsLoading()" [agentsFailed]="store.agentsFailed()" [limits]="revision()?.limits ?? null" [expanded]="expanded() === i" [isNew]="newStepIndex() === i" [canUndo]="canUndoStep(i)" [readonly]="readOnly()" [problems]="stepProblems(i)"
                (edit)="openStep(i)" (done)="doneStep(i)" (undo)="undoStep(i)" (move)="moveStep(i, $event)" (duplicate)="duplicateStep(i)" (remove)="removeIndex.set(i)"
                (changed)="changeStep(i, $event)" (addInstantInput)="addInstantInputFor(i)" (retryAgents)="store.loadAgents()" /></li>
            }
          </ol>
        }
        @if (!readOnly()) { <aura-workflow-step-picker [steps]="authoring().steps" (picked)="addStep($event)" /> }
      </section>
    </ng-template>

    <ng-template #inputsTpl>
      <aura-workflow-run-inputs [fields]="authoring().inputFields" [problems]="inputProblems()" [readonly]="readOnly()" (changed)="setInputs($event)" (removed)="inputRemoved($event)" />
    </ng-template>

    <ng-template #advancedTpl>
      @if (!isNew()) {
        <aura-workflow-advanced [workflow]="workflow()" [revision]="revision()" [draft]="draft()" [dirty]="dirty()" [retired]="readOnly()" [startOpen]="isPhone()" (action)="actions.ask($event)" />
      }
    </ng-template>

    <ng-template #runsTpl>
      @if (workflow(); as wf) { <aura-workflow-run-history [workflowId]="wf.id" /> }
      @else {
        <section class="aura-card" aria-labelledby="wf-runs-title"><h2 id="wf-runs-title">Run history</h2><p class="muted">No runs yet. Press Save and use, then Run now.</p></section>
      }
    </ng-template>

    <aura-dialog [open]="removeIndex() !== null" [title]="'Remove step ' + ((removeIndex() ?? 0) + 1) + '?'" size="sm" (closed)="removeIndex.set(null)">
      <div class="dialog-body">
        <p>Step {{ (removeIndex() ?? 0) + 1 }} will be removed from this workflow.</p>
        @for (item of removeConsequences(); track item.title) { <aura-status-message tone="warning" [title]="item.title" live="off">{{ item.detail }}</aura-status-message> }
        <p class="muted">Nothing changes for real until you press {{ isNew() ? 'Save draft' : 'Save and use' }}.</p>
      </div>
      <div dialogActions>
        <button auraButton variant="secondary" type="button" (click)="removeIndex.set(null)">Cancel</button>
        <button auraButton variant="danger" type="button" (click)="confirmRemoveStep()">Remove step</button>
      </div>
    </aura-dialog>

    <aura-workflow-save-review-dialog [open]="actions.reviewOpen()" [busy]="actions.reviewBusy()" [failed]="actions.reviewFailed()" [draft]="authoring()" [agents]="store.agents()"
      [currentVersion]="revision()?.revision ?? null" [hasActiveRun]="activeRun()" [limitsInfo]="revision()?.limits ?? null" (confirm)="confirmSaveAndUse()" (closed)="closeReview()" />

    <aura-workflow-delete-dialogs [action]="actions.pendingAction()" [workflowName]="workflow()?.displayName ?? ''" [versionNumber]="revision()?.revision ?? null"
      [hasStoredDraft]="!!draft()" [hasActiveRun]="activeRun()" [busy]="actions.actionBusy()" [outcome]="actions.actionOutcome()"
      (confirm)="runDefinitionAction()" (refresh)="actions.refreshAfterUnknown()" (closed)="actions.closeAction()" />

    @if (workflow(); as wf) {
      <aura-workflow-run-now-dialog [open]="runNowOpen()" [workflowId]="wf.id" (closed)="runNowOpen.set(false)" (started)="runStarted($event)" />
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
    :host(.is-phone) { padding-bottom: 88px; }
    .grid { align-items: start; display: grid; gap: 24px; grid-template-columns: minmax(0, 1fr) 320px; }
    .main { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
    .side { display: flex; flex-direction: column; gap: 16px; min-width: 0; position: sticky; top: 16px; }
    .how { display: flex; flex-direction: column; gap: 8px; }
    .how a { font: var(--text-label); }
    .basics { display: flex; flex-direction: column; gap: 14px; }
    h2 { font: var(--text-section); margin: 0; }
    h3 { font: var(--text-card-title); margin: 0 0 4px; }
    .muted { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .steps { display: flex; flex-direction: column; gap: 12px; }
    .section-head { align-items: baseline; display: flex; gap: 12px; justify-content: space-between; }
    .step-list { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .empty { text-align: left; }
    .field-error { color: var(--danger-text); font: var(--text-meta); margin: 0; }
    .problems { margin: 6px 0 0; padding-left: 18px; }
    .problems a { color: inherit; font-weight: 600; }
    .banner-actions { display: flex; gap: 8px; margin-top: 10px; }
    .saved-banner:focus { outline: none; }
    .form-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .phone-panel { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
    .phone-nav { align-items: center; display: flex; gap: 8px; justify-content: space-between; }
    .phone-nav span { font: var(--text-label); }
    .dialog-body { display: flex; flex-direction: column; gap: 12px; }
    .dialog-body p { margin: 0; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
    @media (max-width: 1024px) { .grid { grid-template-columns: minmax(0, 1fr); } .side { position: static; } }
  `],
})
export class WorkflowEditorComponent {
  readonly workflowIdValue = signal<string>(undefined as unknown as string);
  @Input({ required: true }) set workflowId(value: string) { this.workflowIdValue.set(value); }
  readonly templateIdValue = signal<string | null>(null);
  @Input() set templateId(value: string | null) { this.templateIdValue.set(value); }

  readonly store = inject(WorkflowStore);
  readonly actions = inject(WorkflowEditorActions);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly ids = editorIds;
  readonly phoneTabs = WORKFLOW_EDITOR_PHONE_TABS;
  readonly runBlockedReason = RUN_BLOCKED_REASON;
  readonly maxSteps = WORKFLOW_MAX_STEPS;

  // ---- What is loaded ----
  readonly loadState = signal<'loading' | 'ready' | 'missing' | 'error' | 'session'>('loading');
  /** Info banner on /workflows/new: started from a template, or copied from a stopped workflow. */
  readonly startedFrom = signal<{ readonly kind: WorkflowStartKind; readonly name: string } | null>(null);
  readonly startedFromCopy = startedFromText;
  /** After Refresh on a 409: the owner's edits were put back on top of the latest draft. */
  readonly keptNote = signal(false);
  readonly isNew = computed(() => this.workflowIdValue() === 'new');
  readonly workflow = computed(() => { const wf = this.store.selectedWorkflow(); return !this.isNew() && wf?.id === this.workflowIdValue() ? wf : null; });
  readonly draft = computed(() => { const d = this.store.draft(); return !this.isNew() && d?.workflowId === this.workflowIdValue() ? d : null; });
  readonly revision = computed(() => { const r = this.store.revision(); return this.workflow() && r?.workflowId === this.workflowIdValue() ? r : null; });
  readonly published = computed(() => this.revision()?.status === 'published');
  readonly retired = computed(() => this.workflow()?.status === 'retired');
  readonly readOnly = computed(() => this.retired() && !this.draft());
  /** Neither a saved version nor a readable draft (`latestDraftId` absent or gone): only the "Start editing" fallback is left. */
  readonly orphanDraft = computed(() => this.loadState() === 'ready' && !!this.workflow() && !this.revision() && !this.draft() && !this.retired());
  readonly authoring = this.store.authoring;
  readonly baseline = computed(() => { const d = this.draft(); const r = this.revision(); return d ? authoringOf(d) : r ? authoringOf(r) : emptyWorkflowDraft(); });
  readonly dirty = computed(() => !sameAuthoring(this.authoring(), this.baseline()));
  readonly saving = computed(() => this.store.status() === 'saving');
  readonly savingWhat = signal<'draft' | 'use' | null>(null);
  readonly activeRun = computed(() => this.store.instances().some((run) => run.status !== 'terminal'));
  readonly title = computed(() => this.isNew() ? (this.authoring().displayName.trim() || 'New workflow') : (this.workflow()?.displayName || this.authoring().displayName || 'Workflow'));

  // ---- Header state (WF-03 save model) ----
  readonly savePill = computed<WorkflowEditorPill | null>(() => {
    if (this.readOnly()) return null;
    if (this.isNew()) return { tone: 'neutral', text: 'Draft · not saved yet' };
    if (this.orphanDraft()) return { tone: 'info', text: 'Draft not in use yet' };
    if (this.dirty()) return { tone: 'warning', text: 'Unsaved changes' };
    if (this.draft()) return { tone: 'info', text: 'Draft not in use yet' };
    return this.published() ? { tone: 'success', text: 'All changes saved' } : null;
  });
  readonly statusPill = computed<WorkflowEditorPill | null>(() => this.retired() ? { tone: 'neutral', text: 'Stopped' } : this.published() ? { tone: 'success', text: 'Active' } : this.revision() ? { tone: 'neutral', text: 'Not in use' } : null);
  readonly canRun = computed(() => this.published() && !this.retired() && !this.isNew());
  readonly canSaveDraft = computed(() => !this.saving() && (this.isNew() || (this.dirty() && !this.readOnly() && !this.orphanDraft())));
  readonly canSaveAndUse = computed(() => (this.dirty() || !!this.draft()) && !this.saving() && !this.isNew() && !this.readOnly() && !this.orphanDraft());
  readonly runIsPrimary = computed(() => this.canRun() && !this.canSaveAndUse() && !this.canSaveDraft());

  // ---- Editing UI ----
  readonly expanded = signal<number | null>(null);
  readonly newStepIndex = signal<number | null>(null);
  readonly stepSnapshot = signal<{ index: number; step: WorkflowStep } | null>(null);
  readonly attempted = signal(false);
  readonly revealedSteps = signal<ReadonlySet<number>>(new Set());
  readonly announcement = signal('');
  readonly saveFailed = signal(false);
  readonly savedBanner = signal<{ version: number; previous: number | null } | null>(null);
  readonly phoneTab = signal<WorkflowEditorTab>('steps');
  readonly phoneStep = signal(0);
  readonly isPhone = signal(false);
  readonly removeIndex = signal<number | null>(null);
  readonly runNowOpen = signal(false);

  readonly allProblems = computed(() => workflowProblems(this.store.fieldErrors(), this.authoring()));
  readonly problems = computed<ReadonlyArray<WorkflowProblem>>(() => this.attempted() ? this.allProblems() : this.allProblems().filter((problem) => problem.stepIndex !== null && this.revealedSteps().has(problem.stepIndex)));
  readonly summaryProblems = computed(() => this.attempted() ? this.allProblems() : []);
  readonly nameError = computed(() => this.problems().find((problem) => problem.targetId === editorIds.name)?.message ?? null);
  readonly inputProblems = computed(() => this.problems().filter((problem) => problem.tab === 'inputs'));
  readonly stepsProblem = computed(() => this.problems().find((problem) => problem.targetId === editorIds.addStep)?.message ?? null);
  readonly removeConsequences = computed(() => { const index = this.removeIndex(); return index === null ? [] : removeStepConsequences(this.authoring().steps, index); });
  readonly laterStepsText = computed(() => {
    const total = this.authoring().steps.length; const current = this.phoneStep() + 1;
    if (current >= total) return 'This is the last step.';
    return current + 1 === total ? `Step ${total} comes after this. Use Next.` : `Steps ${current + 1} to ${total} come after this. Use Next.`;
  });

  constructor() {
    const destroyRef = inject(DestroyRef);
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const query = window.matchMedia('(max-width: 760px)');
      this.isPhone.set(query.matches);
      const listener = (event: MediaQueryListEvent): void => this.isPhone.set(event.matches);
      query.addEventListener?.('change', listener);
      destroyRef.onDestroy(() => query.removeEventListener?.('change', listener));
    }
    destroyRef.onDestroy(() => { this.timers.forEach((timer) => clearTimeout(timer)); this.timers.clear(); });
    effect(() => { const id = this.workflowIdValue(); const template = this.templateIdValue(); untracked(() => void this.init(id, template)); });
    // A newer saved version or draft arrived (live update, publish): follow it unless the owner has edits.
    let lastBaseline: ReturnType<typeof emptyWorkflowDraft> | null = null;
    effect(() => {
      const next = this.baseline();
      untracked(() => { if (lastBaseline && !this.isNew() && !sameAuthoring(next, lastBaseline) && sameAuthoring(this.authoring(), lastBaseline)) this.store.authoring.set(next); lastBaseline = next; });
    });
  }

  async init(id: string, templateId: string | null): Promise<void> {
    this.expanded.set(null); this.newStepIndex.set(null); this.attempted.set(false); this.revealedSteps.set(new Set()); this.saveFailed.set(false);
    this.phoneTab.set('steps'); this.phoneStep.set(0); this.removeIndex.set(null); this.runNowOpen.set(false); this.actions.reset();
    this.startedFrom.set(null); this.keptNote.set(false);
    if (id === 'new') {
      this.savedBanner.set(null);
      this.store.beginDraft();
      const template = findWorkflowTemplate(templateId);
      const copy = readWorkflowCopy(this.router.getCurrentNavigation()?.extras.state ?? (typeof history !== 'undefined' ? history.state : null));
      if (copy) { this.store.authoring.set(copy.draft); this.startedFrom.set({ kind: copy.kind, name: copy.from }); }
      else if (template) { this.store.authoring.set(template.build()); this.startedFrom.set({ kind: 'template', name: template.name }); }
      this.loadState.set('ready');
      return;
    }
    // Just created here (Save draft on /workflows/new): the store already holds the workflow and its draft.
    if (this.store.selectedWorkflow()?.id === id && this.store.draft()?.workflowId === id) { this.loadState.set('ready'); return; }
    this.savedBanner.set(null);
    this.loadState.set('loading');
    const workflow = await this.store.inspect(id, this.store.draft()?.workflowId === id);
    if (this.workflowIdValue() !== id) return;
    if (!workflow && this.store.selectedWorkflow()?.id !== id) {
      // 401/403: the session banner (or the host's no-access page) explains; no "didn't load / Try again" under it.
      const status = this.store.errorStatus();
      this.loadState.set(status === 404 ? 'missing' : status === 401 || status === 403 ? 'session' : 'error');
      return;
    }
    await this.actions.loadStartingPoint(id);
    if (this.workflowIdValue() !== id) return;
    this.loadState.set('ready');
  }

  retryLoad(): void { void this.init(this.workflowIdValue(), this.templateIdValue()); }

  /** System banner Refresh / Reconnect (e.g. after a 409): re-read the draft, keeping edits on top (WorkflowEditorActions.refreshDraft). */
  async onRefreshed(): Promise<void> {
    const draft = this.draft(); const id = this.workflowIdValue();
    this.saveFailed.set(false);
    if (!draft) return;
    const result = await this.actions.refreshDraft(id, draft.id, this.authoring(), this.dirty(), () => this.workflowIdValue() === id);
    if (result === 'kept') { this.keptNote.set(true); this.announce('Your changes are kept on top of the latest version.'); }
  }
  useLatest(): void { this.actions.useLatest(); this.keptNote.set(false); this.announce('Showing the latest version.'); }

  // ---- Basics and run inputs ----
  setName(value: string): void { this.store.setAuthoring({ displayName: value }); }

  setInputs(fields: ReadonlyArray<WorkflowInputFieldDefinition>): void {
    const before = this.authoring().inputFields;
    let steps = this.authoring().steps;
    if (fields.length === before.length) {
      fields.forEach((field, index) => { const old = before[index]?.name; if (old && old !== field.name && !fields.some((other) => other.name === old)) steps = renameInputIn(steps, old, field.name); });
    }
    this.store.setAuthoring({ inputFields: fields, steps });
  }

  inputRemoved(event: { readonly field: WorkflowInputFieldDefinition }): void {
    const users = this.authoring().steps.flatMap((step, index) => stepUsesInput(step, event.field.name) ? [index] : []);
    if (users.length) this.revealedSteps.update((set) => new Set([...set, ...users]));
    this.announce(users.length ? `Question removed. Step ${users.map((i) => i + 1).join(' and ')} needs something else to work from.` : 'Question removed.');
  }

  addInstantInputFor(index: number): void {
    const fields = this.authoring().inputFields;
    let n = fields.length + 1; while (fields.some((field) => field.name === `When_${n}`)) n += 1;
    const name = `When_${n}`;
    const steps = [...this.authoring().steps]; const step = steps[index];
    if (step?.kind === 'wait_until') steps[index] = { ...step, dueAt: { source: 'instance_input', field: name } };
    this.store.setAuthoring({ inputFields: [...fields, { name, valueType: 'instant' }], steps });
    this.announce(`Date-and-time question "When ${n}" added to Run inputs. You can rename it there.`);
  }

  // ---- Steps (WF-05…WF-08) ----
  stepProblems(index: number): ReadonlyArray<WorkflowProblem> { return this.problems().filter((problem) => problem.stepIndex === index); }
  canUndoStep(index: number): boolean { const snap = this.stepSnapshot(); const current = this.authoring().steps[index]; return !!snap && snap.index === index && !!current && JSON.stringify(current) !== JSON.stringify(snap.step); }

  addStep(kind: WorkflowStepKind): void {
    const before = this.authoring().steps.length;
    if (before >= WORKFLOW_MAX_STEPS) return;
    this.store.addStep(kind);
    const steps = [...this.authoring().steps]; const added = steps[before];
    if (added?.kind === 'wait_until') { const instant = this.authoring().inputFields.find((field) => field.valueType === 'instant'); steps[before] = { ...added, dueAt: { source: 'instance_input', field: instant?.name ?? '' } }; this.store.setSteps(steps); }
    if (added?.kind === 'owner_notification' || added?.kind === 'agent_run') {
      const text = this.authoring().inputFields.find((field) => field.valueType === 'bounded_text')?.name ?? '';
      const selector = { source: 'instance_input' as const, field: text };
      steps[before] = added.kind === 'agent_run' ? { ...added, input: selector } : { ...added, content: selector };
      this.store.setSteps(steps);
    }
    this.newStepIndex.set(before); this.phoneStep.set(before); this.openStep(before);
    this.announce(`Step ${before + 1} added.`);
  }

  openStep(index: number): void {
    const step = this.authoring().steps[index];
    if (!step) return;
    this.expanded.set(index); this.stepSnapshot.set({ index, step });
    this.focusLater(`[data-step-index="${index}"] select:not([disabled]), [data-step-index="${index}"] textarea, #${editorIds.stepHeading(index)}`);
  }

  doneStep(index: number): void {
    this.revealedSteps.update((set) => new Set([...set, index]));
    if (this.isPhone()) { this.announce(this.stepProblems(index).length ? `Step ${index + 1} needs a change.` : `Step ${index + 1} done.`); return; }
    this.expanded.set(null); this.newStepIndex.set(null); this.stepSnapshot.set(null);
    this.focusLater(`#${editorIds.stepHeading(index)}`);
  }

  undoStep(index: number): void { const snap = this.stepSnapshot(); if (snap?.index === index) this.changeStep(index, snap.step); }

  changeStep(index: number, step: WorkflowStep): void { const steps = [...this.authoring().steps]; if (!steps[index]) return; steps[index] = step; this.store.setSteps(steps); }

  moveStep(index: number, direction: WorkflowStepMove): void {
    const target = index + direction; const steps = this.authoring().steps;
    if (target < 0 || target >= steps.length) return;
    this.store.setSteps(moveStepIn(steps, index, direction));
    if (this.expanded() === index) this.expanded.set(target); else if (this.expanded() === target) this.expanded.set(index);
    this.stepSnapshot.set(null); this.phoneStep.set(target);
    this.announce(`Step moved to position ${target + 1}.`);
    this.focusLater(`#${editorIds.stepHeading(target)}`);
  }

  duplicateStep(index: number): void {
    const steps = this.authoring().steps;
    if (steps.length >= WORKFLOW_MAX_STEPS || steps[index]?.kind === 'agent_run') return;
    this.store.setSteps(duplicateStepIn(steps, index));
    this.newStepIndex.set(null); this.phoneStep.set(index + 1); this.openStep(index + 1);
    this.announce(`Step ${index + 1} duplicated as step ${index + 2}.`);
  }

  confirmRemoveStep(): void {
    const index = this.removeIndex(); if (index === null) return;
    const before = this.authoring().steps; const total = before.length;
    this.removeIndex.set(null);
    this.store.setSteps(removeStepIn(before, index));
    this.expanded.set(null); this.stepSnapshot.set(null); this.newStepIndex.set(null);
    this.phoneStep.set(Math.max(0, Math.min(index, total - 2)));
    const moved = total - index - 1;
    const message = `Step ${index + 1} removed.${moved === 1 ? ` Step ${index + 2} moved up.` : moved > 1 ? ` Steps ${index + 2} to ${total} moved up.` : ''}`;
    const workflowId = this.workflowIdValue(); const removed = before[index];
    this.toast.undo(message, () => {
      // Only into the same workflow, and only that one step: later edits stay.
      if (!removed || this.workflowIdValue() !== workflowId) return;
      const steps = this.authoring().steps;
      if (steps.length >= WORKFLOW_MAX_STEPS) { this.announce(`Step ${index + 1} can't come back: there are already ${WORKFLOW_MAX_STEPS} steps.`); return; }
      this.store.setSteps(insertStepIn(steps, index, removed, before));
      this.announce(`Step ${index + 1} is back.`);
    });
    this.announce(message);
    this.focusLater(total > 1 ? `#${editorIds.stepHeading(Math.min(index, total - 2))}` : `#${editorIds.addStep}`);
  }

  // ---- Phone step by step (WF-09) ----
  setPhoneTab(id: string): void { this.phoneTab.set(id as WorkflowEditorTab); }
  showPhoneStep(index: number): void {
    if (index >= this.authoring().steps.length) { this.announce('This is the last step.'); return; }
    const next = Math.max(0, index); this.phoneStep.set(next); this.openStep(next);
  }

  // ---- Save draft, Save and use, Run now (WF-04, WF-11…WF-14) ----
  async saveDraft(): Promise<void> {
    if (!this.canSaveDraft() && !this.isNew()) return;
    this.attempted.set(true); this.saveFailed.set(false); this.savingWhat.set('draft');
    const result = await this.actions.saveDraft(this.isNew(), this.dirty());
    this.savingWhat.set(null);
    if (result === 'invalid') { this.focusFirstProblem(); return; }
    if (result === 'failed') { this.saveFailed.set(this.store.mutationOutcome() === 'failed' && this.store.errorStatus() !== 409); return; }
    this.attempted.set(false);
    if (result === 'created') {
      const draft = this.store.draft();
      this.toast.show({ message: "Draft saved. It won't run until you press Save and use.", tone: 'success' });
      if (draft) void this.router.navigate(['/workflows', draft.workflowId], { replaceUrl: true });
      return;
    }
    const version = this.revision()?.revision;
    this.toast.show({ message: version ? `Draft saved. Version ${version} keeps running until you press Save and use.` : "Draft saved. It won't run until you press Save and use.", tone: 'success' });
  }

  async saveAndUse(): Promise<void> {
    if (!this.canSaveAndUse()) return;
    this.attempted.set(true); this.saveFailed.set(false); this.savingWhat.set('use');
    const result = await this.actions.prepareReview(this.dirty());
    this.savingWhat.set(null);
    if (result === 'invalid') { this.focusFirstProblem(); return; }
    if (result === 'failed') { this.saveFailed.set(this.store.mutationOutcome() === 'failed' && this.store.errorStatus() !== 409); return; }
    this.actions.reviewOpen.set(true);
  }

  async confirmSaveAndUse(): Promise<void> {
    const previous = this.revision()?.revision ?? null;
    const revision = await this.actions.publish();
    if (!revision) return;
    this.attempted.set(false);
    this.savedBanner.set({ version: revision.revision, previous: this.activeRun() ? previous : null });
    this.focusLater('.saved-banner');
  }

  closeReview(): void { if (!this.actions.reviewBusy()) { this.actions.reviewOpen.set(false); this.actions.reviewFailed.set(false); } }

  openRunNow(): void { if (this.canRun()) this.runNowOpen.set(true); }
  runStarted(instanceId: string): void { this.runNowOpen.set(false); void this.router.navigate(['/workflows', this.workflowIdValue(), 'instances', instanceId]); }

  cancelNew(): void { this.store.beginDraft(); void this.router.navigate(['/workflows']); }
  leave(): void { if (this.isNew()) this.store.beginDraft(); }

  /**
   * Stopped workflow: "Edit as new draft". The backend would clone and publish a draft on a
   * stopped definition, but the definition stays stopped (there is no way back to active), so the
   * copy opens as a new, unsaved workflow on /workflows/new instead.
   */
  editAsNewDraft(): void {
    const revision = this.revision(); const name = this.workflow()?.displayName ?? revision?.displayName ?? 'the stopped workflow';
    if (!revision) return;
    void this.router.navigate(['/workflows/new'], { state: { workflowCopy: { ...authoringOf(revision), displayName: copyName(revision.displayName || name) }, workflowCopyFrom: name } });
  }

  /** A draft Aura can't reopen: start again on /workflows/new with the same name (no steps can be read). */
  startEditing(): void {
    const name = this.workflow()?.displayName ?? '';
    void this.router.navigate(['/workflows/new'], { state: { workflowCopy: { displayName: name, inputFields: [], steps: [] }, workflowCopyFrom: name || 'your draft', workflowCopyKind: 'restart' } });
  }

  // ---- Stop and delete (WF-21) ----
  async runDefinitionAction(): Promise<void> {
    const outcome = await this.actions.runDefinitionAction(this.workflow()?.displayName ?? 'The workflow');
    if (outcome === 'deleted-workflow' || outcome === 'discarded-only-draft') void this.router.navigate(['/workflows']);
  }

  // ---- Problems (WF-11) ----
  focusProblem(problem: WorkflowProblem, event?: Event): void {
    event?.preventDefault();
    if (this.isPhone()) { this.phoneTab.set(problem.tab); if (problem.stepIndex !== null) this.phoneStep.set(problem.stepIndex); }
    if (problem.stepIndex !== null && this.expanded() !== problem.stepIndex && problem.targetId !== editorIds.stepHeading(problem.stepIndex)) this.openStep(problem.stepIndex);
    this.focusLater(`#${problem.targetId}`);
  }

  private focusFirstProblem(): void { const first = this.summaryProblems()[0]; if (first) this.focusProblem(first); }

  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private later(run: () => void, ms = 0): void { const timer = setTimeout(() => { this.timers.delete(timer); run(); }, ms); this.timers.add(timer); }

  private announce(text: string): void { this.announcement.set(''); this.later(() => this.announcement.set(text), 30); }

  private focusLater(selector: string): void {
    this.later(() => {
      const root = this.host.nativeElement;
      const target = selector.split(',').map((part) => root.querySelector<HTMLElement>(part.trim())).find((element) => !!element);
      if (!target) return;
      if (!target.hasAttribute('tabindex') && !/^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/.test(target.tagName)) target.setAttribute('tabindex', '-1');
      target.focus();
    });
  }

  eventValue(event: Event): string { return (event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value; }
}
