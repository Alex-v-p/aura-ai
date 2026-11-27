import { ChangeDetectionStrategy, Component, Input, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraToastService, ButtonComponent, DialogComponent, IconComponent, LoadingStateComponent, PillComponent, StatusMessageComponent, type AuraIconName } from '@aura/shared/ui';
import type { WorkflowInstance, WorkflowInstanceSummary, WorkflowStepState } from '@aura/aura-api-client';
import { WorkflowStore, WORKFLOW_RUN_PARTS, type WorkflowRunClearScope } from './workflow-store';
import { WorkflowRunNowDialogComponent } from './workflow-run-now-dialog.component';
import { WorkflowRunClearDialogComponent, type WorkflowRunClearTarget } from './workflow-run-clear-dialog.component';
import {
  DEFAULT_APPROVAL_LIFETIME_SECONDS, RUN_HISTORY_FIRST_PAGE, RUN_HISTORY_PAGE, failedStepMessage, formatRunWhen, replayStepCopy, runPartsSentence,
  runStatusWord, runStepKindLabel,
} from './workflow-run-words';

export interface RunTimelineLine { readonly icon: AuraIconName; readonly tone: 'ok' | 'warn' | 'bad' | 'info' | 'muted'; readonly text: string; readonly inbox?: boolean }
interface PartlyClearedRow { readonly instanceId: string; readonly version: number; readonly when: string; readonly kept: ReadonlyArray<WorkflowRunClearScope>; readonly keptKnown: boolean; readonly admittedAt: string | null }
type RowConfirm = { readonly kind: 'cancel'; readonly run: WorkflowInstanceSummary } | { readonly kind: 'replay'; readonly run: WorkflowInstanceSummary; readonly step: WorkflowStepState };

/**
 * WF-15 Run history on the workflow editor. Lists the runs listWorkflowInstances returns (newest
 * first; that call has no cursor, so "Show older runs" reveals more of what was returned) with a
 * plain step timeline read from each run, plus "Partly cleared" rows the store knows about from
 * this session. Row actions: Details, Open in Inbox, Cancel run, Try step again, Clear the rest.
 */
@Component({
  selector: 'aura-workflow-run-history',
  standalone: true,
  imports: [RouterLink, ButtonComponent, DialogComponent, IconComponent, LoadingStateComponent, PillComponent, StatusMessageComponent, WorkflowRunNowDialogComponent, WorkflowRunClearDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './workflow-run-history.component.html',
  styleUrl: './workflow-run-history.component.css',
})
export class WorkflowRunHistoryComponent {
  readonly store = inject(WorkflowStore);
  private readonly toast = inject(AuraToastService);
  private readonly wfId = signal('');
  @Input({ required: true }) set workflowId(value: string) { if (value !== this.wfId()) this.shown.set(RUN_HISTORY_FIRST_PAGE); this.wfId.set(value ?? ''); }
  get workflowId(): string { return this.wfId(); }

  readonly shown = signal(RUN_HISTORY_FIRST_PAGE);
  readonly details = signal<ReadonlyMap<string, WorkflowInstance>>(new Map());
  readonly runNowOpen = signal(false);
  readonly confirm = signal<RowConfirm | null>(null);
  readonly confirmBusy = signal(false);
  readonly confirmError = signal<string | null>(null);
  readonly clearing = signal<{ readonly target: WorkflowRunClearTarget; readonly kept: ReadonlyArray<WorkflowRunClearScope> } | null>(null);
  readonly retrying = signal(false);
  private readonly inFlight = new Set<string>();

  readonly ready = computed(() => this.store.selectedWorkflow()?.id === this.wfId());
  readonly published = computed(() => this.ready() && this.store.revision()?.status === 'published');
  readonly partly = computed<ReadonlyArray<PartlyClearedRow>>(() => {
    const workflowId = this.wfId();
    const rows: PartlyClearedRow[] = this.store.partlyClearedRunsFor(workflowId).map((run) => ({ instanceId: run.instanceId, version: run.version, admittedAt: run.admittedAt, when: this.when(run.admittedAt), kept: run.kept, keptKnown: true }));
    // Older path (studio deletion panel): the store only knows the target, not which parts remain.
    const target = this.store.terminalDeletionTarget();
    if (target && target.workflowId === workflowId && !this.store.selectedInstance() && !rows.some((row) => row.instanceId === target.instanceId) && !this.store.instances().some((run) => run.id === target.instanceId)) {
      rows.push({ instanceId: target.instanceId, version: target.version, admittedAt: null, when: 'A run', kept: WORKFLOW_RUN_PARTS, keptKnown: false });
    }
    return rows;
  });
  readonly runs = computed(() => {
    if (!this.ready()) return [];
    const cleared = new Set(this.partly().map((row) => row.instanceId));
    return [...this.store.instances()].filter((run) => !cleared.has(run.id)).sort((a, b) => Date.parse(b.admittedAt) - Date.parse(a.admittedAt));
  });
  readonly visible = computed(() => this.runs().slice(0, this.shown()));
  readonly loadError = computed(() => this.ready() && !this.store.instances().length && this.store.errorStatus() !== null && this.store.errorStatus() !== 401 && this.store.errorStatus() !== 403
    && (this.store.status() === 'error' || this.store.status() === 'unavailable') && this.store.mutationOutcome() !== 'failed' && this.store.mutationOutcome() !== 'unknown');

  constructor() {
    // Read a visible run only when its row needs step statuses the summary lacks; forget runs no longer listed.
    effect(() => {
      const workflowId = this.wfId(); const runs = this.visible(); const listed = new Set(this.runs().map((run) => run.id));
      untracked(() => {
        if ([...this.details().keys()].some((id) => !listed.has(id))) this.details.update((map) => new Map([...map].filter(([id]) => listed.has(id))));
        runs.filter((run) => this.needsDetail(run)).forEach((run) => void this.fetchDetail(workflowId, run));
      });
    });
  }

  /** The run's full record when it still matches the row: same version, or both finished (a finished run's steps no longer change). */
  detail(run: WorkflowInstanceSummary): WorkflowInstance | null {
    const value = this.details().get(run.id);
    return value && (value.version === run.version || (run.status === 'terminal' && value.status === 'terminal')) ? value : null;
  }
  /** Active runs need their step statuses; finished ones only when they stopped (Failed, Expired or Declined, and which step). Done and Cancelled rows read from the summary. */
  needsDetail(run: WorkflowInstanceSummary): boolean {
    if (this.detail(run)) return false;
    return run.status !== 'terminal' || run.terminalOutcome === 'failed';
  }
  when(iso: string | null): string { return iso ? formatRunWhen(iso) : 'A run'; }
  word(run: WorkflowInstanceSummary) { return runStatusWord(run, this.detail(run)?.steps); }
  showOlder(): void { this.shown.update((count) => count + RUN_HISTORY_PAGE); }
  canCancel(run: WorkflowInstanceSummary): boolean { return run.status !== 'terminal' && run.status !== 'cancel_requested'; }
  replayStep(run: WorkflowInstanceSummary): WorkflowStepState | null { return this.detail(run)?.steps.find((step) => Boolean(step.stepExecutionId) && step.recoveryCapabilities.includes('request_replay')) ?? null; }
  keptSentence(row: PartlyClearedRow): string { return row.keptKnown ? `This run was cleared. Some parts are still kept: ${runPartsSentence(row.kept)}.` : 'This run was cleared. Some parts may still be kept.'; }

  /** The plain step timeline under a run row. */
  timeline(run: WorkflowInstanceSummary): ReadonlyArray<RunTimelineLine> {
    const detail = this.detail(run); const steps = detail?.steps ?? null;
    if (run.status === 'terminal') {
      const total = steps?.length ?? run.completedEffects.length;
      if (run.terminalOutcome === 'completed') return [{ icon: 'check', tone: 'muted', text: total ? `All ${total} steps finished.` : 'All steps finished.' }];
      if (run.terminalOutcome === 'canceled') return [{ icon: 'circle-x', tone: 'muted', text: 'You cancelled it.' }];
      const expired = steps?.find((step) => step.status === 'expired');
      if (expired) return [{ icon: 'clock', tone: 'muted', text: `You didn't answer in ${Math.round(this.approvalLifetime() / 86400)} days, so the run stopped.` }];
      const declined = steps?.find((step) => step.status === 'rejected');
      if (declined) return [{ icon: 'circle-x', tone: 'muted', text: `You declined at step ${declined.ordinal}, so later steps didn't run.` }];
      const failed = steps?.find((step) => step.status === 'failed' || step.status === 'failed_replayable');
      return [{ icon: 'circle-x', tone: 'bad', text: failed ? `Step ${failed.ordinal} stopped: ${failedStepMessage(failed)}` : 'The run stopped before it finished.' }];
    }
    if (!steps) {
      const lines: RunTimelineLine[] = run.completedEffects.map((effect) => ({ icon: 'check', tone: 'ok', text: `Step ${effect.stepOrdinal} done: ${runStepKindLabel(effect.stepKind)}` }));
      if (run.currentStepOrdinal) lines.push({ icon: 'loader', tone: 'info', text: `Step ${run.currentStepOrdinal}: ${runStatusWord(run).label.toLowerCase()}`, inbox: run.status === 'waiting_for_approval' });
      return lines;
    }
    const lines: RunTimelineLine[] = [];
    let pending = 0;
    for (const step of steps) {
      const n = step.ordinal;
      if (step.status === 'completed') lines.push({ icon: 'check', tone: 'ok', text: `Step ${n} done: ${runStepKindLabel(step.kind)}` });
      else if (step.status === 'pending') pending += 1;
      else if (step.status === 'waiting_for_approval') lines.push({ icon: 'circle-alert', tone: 'warn', text: `Step ${n}: waiting for your OK`, inbox: true });
      else if (step.status === 'failed_replayable' || step.status === 'failed') lines.push({ icon: 'circle-x', tone: 'bad', text: `Step ${n} stopped: ${failedStepMessage(step)}` });
      else if (step.status === 'resolution_required') lines.push({ icon: 'circle-help', tone: 'warn', text: `Step ${n}: not sure it finished. Open Details to tell Aura.` });
      else if (step.status === 'waiting_for_time') lines.push({ icon: 'clock', tone: 'info', text: `Step ${n}: waiting until its time` });
      else lines.push({ icon: 'loader', tone: 'info', text: `Step ${n}: ${run.status === 'cancel_requested' ? 'stopping' : 'working'}` });
    }
    if (pending) lines.push({ icon: 'clock', tone: 'muted', text: pending === 1 ? '1 more step' : `${pending} more steps` });
    return lines;
  }

  // ---- Row confirms: Cancel run (WF-18) and Try step again (WF-19) ----
  openCancel(run: WorkflowInstanceSummary): void { this.confirmError.set(null); this.confirm.set({ kind: 'cancel', run }); }
  openReplay(run: WorkflowInstanceSummary, step: WorkflowStepState): void { this.confirmError.set(null); this.confirm.set({ kind: 'replay', run, step }); }
  closeConfirm(): void { if (!this.confirmBusy()) this.confirm.set(null); }
  confirmTitle(): string { const current = this.confirm(); return !current ? '' : current.kind === 'cancel' ? 'Cancel this run?' : `Try step ${current.step.ordinal} again?`; }
  confirmCopy(): string {
    const current = this.confirm(); if (!current) return '';
    if (current.kind === 'replay') return replayStepCopy(current.step);
    return current.run.status === 'waiting_for_approval' ? `Run from ${this.when(current.run.admittedAt)}. It is waiting for your OK. If you cancel, later steps won't run.` : `Run from ${this.when(current.run.admittedAt)}. Aura stops it and won't start the next steps.`;
  }
  async confirmAction(): Promise<void> {
    const current = this.confirm(); if (!current || this.confirmBusy()) return;
    this.confirmBusy.set(true); this.confirmError.set(null);
    const value = current.kind === 'cancel'
      ? await this.store.cancelRun(this.wfId(), current.run)
      : await this.store.recoverRun(this.wfId(), current.run, 'request_replay', current.step.stepExecutionId ?? '');
    this.confirmBusy.set(false);
    if (!value) {
      if (this.store.mutationOutcome() === 'unknown' || this.store.errorStatus() === 401) { this.confirm.set(null); return; }
      this.confirmError.set(`${current.kind === 'cancel' ? "Couldn't cancel the run" : `Couldn't try step ${current.step.ordinal} again`}. Nothing changed. Try again in a moment.`);
      return;
    }
    this.details.update((map) => new Map(map).set(value.id, value));
    this.confirm.set(null);
    this.toast.show({ tone: 'success', message: current.kind === 'cancel' ? (value.status === 'terminal' ? 'Run cancelled.' : 'Cancelling the run…') : `Step ${current.step.ordinal} is running again.` });
  }

  // ---- Clear the rest (WF-15 partly cleared) ----
  openClearRest(row: PartlyClearedRow): void { this.clearing.set({ target: { instanceId: row.instanceId, version: row.version, admittedAt: row.admittedAt, when: row.admittedAt ? `Run from ${row.when}` : 'This run', status: null }, kept: row.kept }); }

  async retry(): Promise<void> { if (this.retrying()) return; this.retrying.set(true); try { await this.store.inspect(this.wfId(), true, true, true); } finally { this.retrying.set(false); } }

  private approvalLifetime(): number { return this.store.revision()?.limits.approvalLifetimeSeconds ?? DEFAULT_APPROVAL_LIFETIME_SECONDS; }

  private async fetchDetail(workflowId: string, run: WorkflowInstanceSummary): Promise<void> {
    const key = `${run.id}:${run.version}`;
    if (this.inFlight.has(key)) return;
    this.inFlight.add(key);
    const value = await this.store.peekInstance(workflowId, run.id);
    this.inFlight.delete(key);
    if (value && value.id === run.id && value.version >= run.version) this.details.update((map) => new Map(map).set(value.id, value));
  }
}
