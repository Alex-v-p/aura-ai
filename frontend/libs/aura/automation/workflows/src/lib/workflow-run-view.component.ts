import { ChangeDetectionStrategy, Component, DestroyRef, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import {
  AuraPreferencesService, AuraToastService, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, IconComponent,
  LoadingStateComponent, PillComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import type { WorkflowInstance, WorkflowStepState } from '@aura/aura-api-client';
import { WorkflowStore, WORKFLOW_RUN_CLEAR_ORDER, type WorkflowRunClearResult } from './workflow-store';
import { WorkflowNotFoundComponent } from './workflow-not-found.component';
import { WorkflowSystemBannerComponent } from './workflow-system-banner.component';
import { WorkflowRunClearDialogComponent, type WorkflowRunClearTarget } from './workflow-run-clear-dialog.component';
import {
  DEFAULT_APPROVAL_LIFETIME_SECONDS, formatClock, formatFullDateTime, formatRunWhen, humanizeInputName, runStatusWord, runStepKindIcon,
  replayStepCopy, runStepKindLabel, stepDetailLine, stepMarkIcon, stepResultText, stepStatusWord, stepWaitUntil,
} from './workflow-run-words';

export type WorkflowRecoveryKind = 'request_replay' | 'settle_failed' | 'reconcile';
type ReconcileChoice = 'reconcile_completed' | 'reconcile_failed';

/**
 * Run view, /workflows/:id/instances/:instanceId (WF-16 to WF-19, WF-21, WF-24). The routed host
 * frames the page (one h1, hub tabs); this view loads its own run, shows plain status words,
 * the step timeline, results, and Advanced (ids, effects, saved progress points, Clear this run).
 * Live updates arrive through the store stream; page-wide states come from the system banner.
 */
@Component({
  selector: 'aura-workflow-run-view',
  standalone: true,
  imports: [
    NgTemplateOutlet, RouterLink, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, IconComponent, LoadingStateComponent, PillComponent,
    StatusMessageComponent, WorkflowNotFoundComponent, WorkflowSystemBannerComponent, WorkflowRunClearDialogComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workflow-run-view.component.html',
  styleUrl: './workflow-run-view.component.css',
})
export class WorkflowRunViewComponent {
  readonly store = inject(WorkflowStore);
  readonly preferences = inject(AuraPreferencesService);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);

  private readonly wfId = signal('');
  private readonly runId = signal('');
  @Input({ required: true }) set workflowId(value: string) { this.wfId.set(value ?? ''); }
  get workflowId(): string { return this.wfId(); }
  @Input({ required: true }) set instanceId(value: string) { this.runId.set(value ?? ''); }
  get instanceId(): string { return this.runId(); }

  readonly kindLabel = runStepKindLabel;
  readonly kindIcon = runStepKindIcon;
  readonly markIcon = stepMarkIcon;
  readonly resultText = stepResultText;
  readonly clock = formatClock;
  readonly clearScopes = WORKFLOW_RUN_CLEAR_ORDER;

  readonly loading = signal(true);
  readonly notFound = signal(false);
  readonly loadFailed = signal(false);
  readonly cancelOpen = signal(false);
  readonly cancelBusy = signal(false);
  readonly cancelError = signal<string | null>(null);
  readonly cancelAsked = signal(false);
  readonly recovery = signal<{ readonly step: WorkflowStepState; readonly kind: WorkflowRecoveryKind } | null>(null);
  readonly reconcileChoice = signal<ReconcileChoice | null>(null);
  readonly recoveryBusy = signal(false);
  readonly recoveryError = signal<string | null>(null);
  readonly clearOpen = signal(false);
  readonly approvedNotice = signal<string | null>(null);

  readonly workflow = computed(() => { const workflow = this.store.selectedWorkflow(); return workflow?.id === this.wfId() ? workflow : null; });
  readonly workflowName = computed(() => this.workflow()?.displayName ?? 'this workflow');
  readonly run = computed<WorkflowInstance | null>(() => { const run = this.store.selectedInstance(); return run && run.id === this.runId() && run.workflowId === this.wfId() ? run : null; });
  /** The saved version this run used, when the store holds it (the latest one). */
  readonly revision = computed(() => { const revision = this.store.revision(); return revision && revision.id === this.run()?.revisionId ? revision : null; });
  readonly status = computed(() => { const run = this.run(); return run ? runStatusWord(run, run.steps) : null; });
  readonly doneCount = computed(() => this.run()?.steps.filter((step) => step.status === 'completed').length ?? 0);
  readonly stepCount = computed(() => this.run()?.steps.length ?? 0);
  readonly terminal = computed(() => this.run()?.status === 'terminal');
  readonly approvalLifetime = computed(() => this.revision()?.limits.approvalLifetimeSeconds ?? DEFAULT_APPROVAL_LIFETIME_SECONDS);
  readonly waitingStep = computed(() => this.run()?.steps.find((step) => step.status === 'waiting_for_approval') ?? null);
  readonly currentStep = computed(() => { const run = this.run(); return run?.steps.find((step) => step.ordinal === run.currentStepOrdinal) ?? null; });
  /** With many steps, the finished steps at the top fold into one line. */
  readonly foldedSteps = computed(() => { const steps = this.run()?.steps ?? []; if (steps.length <= 5) return []; const lead: WorkflowStepState[] = []; for (const step of steps) { if (step.status !== 'completed') break; lead.push(step); } return lead.length >= 2 ? lead : []; });
  readonly openSteps = computed(() => (this.run()?.steps ?? []).slice(this.foldedSteps().length));
  readonly heading = computed(() => { const run = this.run(); return run ? `Run from ${formatRunWhen(run.admittedAt).replace(/^Today/, 'today')}` : 'Run'; });
  readonly summary = computed(() => this.runSummary());
  readonly answers = computed(() => { const run = this.run(); if (!run) return []; return Object.entries(run.input).map(([name, value]) => ({ name, label: humanizeInputName(name), value: this.answerValue(name, String(value)) })); });
  readonly clearTarget = computed<WorkflowRunClearTarget | null>(() => { const run = this.run(); return run ? { instanceId: run.id, version: run.version, admittedAt: run.admittedAt, when: this.heading(), status: this.status()?.label ?? null } : null; });

  private loadToken = 0;
  private approvalTimer: ReturnType<typeof setTimeout> | null = null;
  private lastStepStatus = new Map<number, string>();

  constructor() {
    effect(() => { const workflowId = this.wfId(); const instanceId = this.runId(); if (workflowId && instanceId) untracked(() => void this.load(workflowId, instanceId)); });
    // Live updates: say "You approved" once, and confirm the cancellation the owner asked for.
    effect(() => { const run = this.run(); if (run) untracked(() => this.noticeLiveChanges(run)); });
    inject(DestroyRef).onDestroy(() => { if (this.approvalTimer) clearTimeout(this.approvalTimer); });
  }

  async load(workflowId = this.wfId(), instanceId = this.runId()): Promise<void> {
    const token = ++this.loadToken;
    this.loading.set(true); this.notFound.set(false); this.loadFailed.set(false); this.lastStepStatus.clear();
    if (this.store.selectedWorkflow()?.id !== workflowId) await this.store.inspect(workflowId, false, false, true);
    if (token !== this.loadToken) return;
    const run = await this.store.inspectInstance(workflowId, instanceId);
    if (token !== this.loadToken) return;
    const status = this.store.errorStatus();
    if (!run) { if (status === 404) this.notFound.set(true); else if (status !== 401 && status !== 403) this.loadFailed.set(true); }
    this.loading.set(false);
  }

  stepWord(step: WorkflowStepState) { const run = this.run(); return run ? stepStatusWord(step, run) : { label: '', tone: 'neutral' as const }; }
  stepLine(step: WorkflowStepState): string {
    const run = this.run(); if (!run) return '';
    return stepDetailLine(step, run, { agentDeadlineSeconds: this.revision()?.limits.agentRunDeadlineSeconds ?? null, approvalLifetimeSeconds: this.approvalLifetime(), waitUntil: stepWaitUntil(step, this.revision(), run.input) });
  }
  isFailed(step: WorkflowStepState): boolean { return step.status === 'failed' || step.status === 'failed_replayable'; }
  can(step: WorkflowStepState, capability: WorkflowStepState['recoveryCapabilities'][number]): boolean { return Boolean(step.stepExecutionId) && step.recoveryCapabilities.includes(capability); }
  showStepAdvanced(step: WorkflowStepState): boolean { return this.can(step, 'reconcile') || this.preferences.showTechnicalDetails(); }
  isAgentOutput(step: WorkflowStepState): boolean { return Boolean(step.result && 'output' in step.result); }
  resultLine(result: WorkflowInstance['result']): string | null { return result ? stepResultText({ result } as WorkflowStepState) : null; }

  // ---- Cancel run (WF-18) ----
  openCancel(): void { this.cancelError.set(null); this.cancelOpen.set(true); }
  closeCancel(): void { if (!this.cancelBusy()) this.cancelOpen.set(false); }
  cancelCopy(): string {
    const waiting = this.waitingStep(); const current = this.currentStep();
    if (waiting) return `Step ${waiting.ordinal} is waiting for your OK. If you cancel, nothing else happens: later steps won't run.`;
    if (this.run()?.status === 'queued') return "The run hasn't started yet. If you cancel, none of its steps run.";
    return current ? `Aura stops step ${current.ordinal} and won't start the next steps.` : "Aura stops the run and won't start the next steps.";
  }
  async confirmCancel(): Promise<void> {
    if (this.cancelBusy()) return;
    this.cancelBusy.set(true); this.cancelError.set(null);
    const value = await this.store.cancel();
    this.cancelBusy.set(false);
    if (!value) {
      if (this.store.mutationOutcome() === 'unknown' || this.store.errorStatus() === 401) { this.cancelOpen.set(false); return; }
      this.cancelError.set(this.store.notice() ?? 'Nothing changed. Try again in a moment.');
      return;
    }
    this.cancelOpen.set(false); this.cancelAsked.set(true);
    if (value.status === 'terminal') { this.cancelAsked.set(false); this.toast.show({ tone: 'success', message: 'Run cancelled.' }); }
  }

  // ---- Step recovery (WF-19) ----
  openRecovery(step: WorkflowStepState, kind: WorkflowRecoveryKind): void { this.recoveryError.set(null); this.reconcileChoice.set(null); this.recovery.set({ step, kind }); }
  closeRecovery(): void { if (!this.recoveryBusy()) this.recovery.set(null); }
  setReconcileChoice(choice: ReconcileChoice): void { this.reconcileChoice.set(choice); }
  recoveryTitle(): string { const current = this.recovery(); if (!current) return ''; const n = current.step.ordinal; return current.kind === 'request_replay' ? `Try step ${n} again?` : current.kind === 'settle_failed' ? `Stop at step ${n}?` : `Did step ${n} finish?`; }
  recoveryCopy(): string {
    const current = this.recovery(); if (!current) return '';
    const { step, kind } = current;
    if (kind === 'settle_failed') return "The run ends here and is marked Failed. Use this if you don't want to try again.";
    if (kind === 'reconcile') return `Aura lost contact during this step (${runStepKindLabel(step.kind).toLowerCase()}), so it can't tell if it worked.`;
    return replayStepCopy(step);
  }
  reconcileHint(): string { return this.recovery()?.step.kind === 'owner_notification' ? 'Check Inbox › Updates. If the message is there, choose "It finished".' : 'If you can see that it worked, choose "It finished".'; }
  recoveryConfirmLabel(): string { const current = this.recovery(); if (!current) return ''; if (this.recoveryBusy()) return current.kind === 'request_replay' ? 'Trying again…' : current.kind === 'settle_failed' ? 'Stopping…' : 'Saving…'; return current.kind === 'request_replay' ? 'Try again' : current.kind === 'settle_failed' ? 'Mark as failed' : 'Confirm'; }
  async confirmRecovery(): Promise<void> {
    const current = this.recovery(); if (!current || this.recoveryBusy() || !current.step.stepExecutionId) return;
    const action = current.kind === 'reconcile' ? this.reconcileChoice() : current.kind;
    if (!action) return;
    this.recoveryBusy.set(true); this.recoveryError.set(null);
    const value = await this.store.recover(action, current.step.stepExecutionId);
    this.recoveryBusy.set(false);
    const n = current.step.ordinal;
    if (!value) {
      if (this.store.mutationOutcome() === 'unknown' || this.store.errorStatus() === 401) { this.recovery.set(null); return; }
      const what = current.kind === 'request_replay' ? `Couldn't try step ${n} again` : current.kind === 'settle_failed' ? `Couldn't stop at step ${n}` : "Couldn't save your answer";
      this.recoveryError.set(`${what}. Nothing changed in your run. Try again in a moment.`);
      return;
    }
    this.recovery.set(null);
    const message = action === 'request_replay' ? `Step ${n} is running again.` : action === 'settle_failed' ? `Run stopped at step ${n}.` : action === 'reconcile_completed' ? `Step ${n} is marked done.` : `Step ${n} is marked as not finished.`;
    this.toast.show({ tone: 'success', message });
  }

  // ---- Clear this run (WF-21) ----
  openClear(): void { if (this.terminal()) this.clearOpen.set(true); }
  onCleared(result: WorkflowRunClearResult): void { if (result.cleared.includes('terminal_instance_state')) { this.clearOpen.set(false); void this.router.navigate(['/workflows', this.wfId()]); } }

  private runSummary(): string {
    const run = this.run(); if (!run) return '';
    const total = run.steps.length; const done = this.doneCount();
    if (run.status !== 'terminal') {
      if (run.status === 'queued') return `${total} ${total === 1 ? 'step' : 'steps'} · started with Run now`;
      return run.currentStepOrdinal ? `Step ${run.currentStepOrdinal} of ${total} · started with Run now` : `${done} of ${total} steps done`;
    }
    const at = run.terminalAt ? formatClock(run.terminalAt) : null;
    const skipped = run.steps.filter((step) => step.status === 'pending' || step.status === 'canceled').map((step) => step.ordinal);
    const skippedText = skipped.length ? ` ${skipped.length === 1 ? `Step ${skipped[0]} didn't run.` : `Steps ${skipped[0]} to ${skipped[skipped.length - 1]} didn't run.`}` : '';
    if (run.terminalOutcome === 'completed') return `All ${total} steps finished${at ? ` at ${at}` : ''}.`;
    if (run.terminalOutcome === 'canceled') return `Cancelled${at ? ` at ${at}` : ''}.${skippedText}`;
    const stopped = run.terminalAt ? ` · stopped ${formatRunWhen(run.terminalAt).replace(/^Today/, 'today')}` : '';
    return `Started ${formatRunWhen(run.admittedAt).replace(/^Today/, 'today')}${stopped}`;
  }

  private answerValue(name: string, value: string): string {
    const type = this.revision()?.inputFields.find((field) => field.name === name)?.valueType;
    const looksLikeInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && !Number.isNaN(Date.parse(value));
    return type === 'instant' || (!type && looksLikeInstant) ? formatFullDateTime(value) : value;
  }

  private noticeLiveChanges(run: WorkflowInstance): void {
    for (const step of run.steps) {
      const before = this.lastStepStatus.get(step.ordinal);
      if (before === 'waiting_for_approval' && step.status === 'completed' && step.result && 'decision' in step.result && step.result.decision === 'approved') {
        const next = run.steps.find((item) => item.ordinal === step.ordinal + 1);
        this.approvedNotice.set(next ? `Moving on to step ${next.ordinal}: ${runStepKindLabel(next.kind).toLowerCase()}.` : 'The run can finish now.');
        if (this.approvalTimer) clearTimeout(this.approvalTimer);
        this.approvalTimer = setTimeout(() => this.approvedNotice.set(null), 5000);
      }
      this.lastStepStatus.set(step.ordinal, step.status);
    }
    if (this.cancelAsked() && run.status === 'terminal') { this.cancelAsked.set(false); if (run.terminalOutcome === 'canceled') this.toast.show({ tone: 'success', message: 'Run cancelled.' }); }
  }
}
