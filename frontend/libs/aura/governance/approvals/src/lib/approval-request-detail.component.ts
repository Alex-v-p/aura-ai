import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuraToastService, IconButtonComponent, IconComponent, PillComponent } from '@aura/shared/ui';
import { isReminderCommandProposal, isWorkflowApprovalDetail, type ApprovalDetail, type ReminderCommandProposalDetail, type ReminderProposalDetail, type WorkflowApprovalProposal } from './approval-models';
import { commandConsequence, dayAndTime, decidedAt, expiresDetail, fullDateTime, longDateTime, outcomeLabel, statusPill, workflowNextSentence, workflowSteps, finalNote } from './approval-presentation';

interface AdvancedRow { readonly label: string; readonly value: string; readonly mono?: boolean; readonly copy?: string; }

/**
 * Body of the request panel on /approvals/:id (INBOX-04/05/06/10): status, what will happen,
 * who asked, the final note for decided requests, the link back to the source and the Advanced
 * disclosure. Decisions, notices and loading live in the page, which owns the store.
 */
@Component({
  selector: 'aura-approval-request-detail',
  standalone: true,
  imports: [RouterLink, IconButtonComponent, IconComponent, PillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (approval; as approval) {
      <div class="status-row">
        <aura-pill [tone]="pill.tone">{{ pill.label }}</aura-pill>
        @if (outcome; as outcome) { <span class="outcome">{{ approval.status === 'approved' ? 'Result: ' : '' }}<b>{{ outcome }}</b></span> }
      </div>

      @if (workflow; as workflow) {
        <section class="what" aria-labelledby="approval-what-heading">
          <h3 id="approval-what-heading" class="section-label">{{ approval.status === 'pending' ? 'What happens next' : 'What it asked' }}</h3>
          <ol class="steps">
            @for (step of steps; track step.label) {
              <li [class]="'step is-' + step.state">
                <span class="step-marker" aria-hidden="true">@if (step.state === 'done') { <aura-icon name="check" [size]="14" /> } @else { {{ step.marker }} }</span>
                <span>{{ step.label }}</span>
              </li>
            }
          </ol>
          @if (approval.status === 'pending') { <p class="body-small">{{ nextSentence }}</p> }
        </section>
      } @else if (command; as command) {
        <section class="what" aria-labelledby="approval-what-heading">
          <h3 id="approval-what-heading" class="section-label">{{ approval.status === 'pending' ? 'What will happen' : 'What it asked' }}</h3>
          <p class="body-small">{{ command.summary }}</p>
          <p class="body-small">{{ consequence }}</p>
        </section>
      } @else if (reminder; as reminder) {
        <section class="what" aria-labelledby="approval-what-heading">
          <h3 id="approval-what-heading" class="section-label">{{ approval.status === 'approved' && approval.executionStatus === 'completed' ? 'What happened' : approval.status === 'pending' ? 'What will happen' : 'What it asked' }}</h3>
          <p class="body-small">{{ approval.status === 'approved' && approval.executionStatus === 'completed' ? 'Aura added this reminder:' : approval.status === 'pending' ? 'Aura will add this reminder:' : 'Add this reminder:' }}</p>
          <p class="quote">{{ reminder.content }}</p>
          <p class="when"><aura-icon name="clock" [size]="16" />{{ dueText }}</p>
        </section>
      }

      <dl class="facts">
        <dt>Who asked</dt><dd>{{ whoAsked }}</dd>
        @if (approval.status === 'pending') { <dt>Expires</dt><dd>{{ expires }}</dd> }
        @else if (approval.status === 'approved' || approval.status === 'rejected') { <dt>Decided</dt><dd>{{ decided }}</dd> }
      </dl>

      @if (approval.status !== 'pending') {
        <p class="final" role="status"><aura-icon name="lock" [size]="18" /><span>{{ final }}</span></p>
      }

      @if (workflow || isWorkflowSummary) {
        <a class="source-link" [routerLink]="workflowRoute" (click)="leave.emit()"><aura-icon name="workflow" [size]="16" />Open workflow run</a>
      } @else if (conversationId) {
        <a class="source-link" [routerLink]="['/conversation', conversationId]" (click)="leave.emit()"><aura-icon name="message-circle" [size]="16" />Open the chat it came from</a>
      }

      <details class="advanced" [open]="advancedOpen">
        <summary><aura-icon class="chevron" name="chevron-right" [size]="16" />Advanced</summary>
        <dl class="advanced-rows">
          @for (row of advanced; track row.label) {
            <dt>{{ row.label }}</dt>
            <dd>
              <span [class.mono]="row.mono">{{ row.value }}</span>
              @if (row.copy) {
                <button auraIconButton type="button" size="sm" icon="copy" [attr.aria-label]="copyLabel(row.label)" title="Copy" (click)="copy(row.copy)"></button>
              }
            </dd>
          }
        </dl>
        @if (reminder) { <p class="advanced-note">Operation, target type and target ID don't apply to a new reminder, so they're not shown.</p> }
      </details>
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .status-row { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
    .outcome { color: var(--text-muted); font: var(--text-meta); }
    .outcome b { color: var(--text); font-weight: 600; }
    .what { background: var(--surface-subtle); border: 1px solid var(--border); border-radius: var(--r-md); display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); }
    .section-label { color: var(--text-muted); font: var(--text-nav-section); letter-spacing: .05em; margin: 0; text-transform: uppercase; }
    .body-small { font: var(--text-body); font-size: .875rem; margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    .quote { font: var(--text-card-title); line-height: 1.35; margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
    .when { align-items: center; display: flex; font-size: .875rem; gap: var(--space-2); margin: 0; }
    .when aura-icon, .final aura-icon { color: var(--text-muted); flex: 0 0 auto; }
    .steps { display: flex; flex-direction: column; list-style: none; margin: 0; padding: 0; }
    .step { align-items: center; display: grid; font-size: .875rem; gap: 10px; grid-template-columns: 24px 1fr; padding: 6px 0; }
    .step-marker { align-items: center; background: var(--surface-sunken); border-radius: 999px; color: var(--text-muted); display: flex; font-size: 12px; font-weight: 700; height: 24px; justify-content: center; width: 24px; }
    .step.is-done .step-marker { background: var(--success-surface); color: var(--success-text); }
    .step.is-now .step-marker { background: var(--warning-surface); color: var(--warning-text); }
    .step.is-now { font-weight: 600; }
    .facts { display: grid; font-size: .875rem; gap: var(--space-2) var(--space-4); grid-template-columns: 92px minmax(0, 1fr); margin: 0; }
    .facts dt { color: var(--text-muted); }
    .facts dd { margin: 0; overflow-wrap: anywhere; }
    .final { align-items: flex-start; background: var(--surface-sunken); border-radius: var(--r-md); display: flex; font-size: .875rem; gap: 10px; margin: 0; padding: 12px 14px; }
    .final aura-icon { margin-top: 1px; }
    .source-link { align-items: center; align-self: flex-start; color: var(--accent-text); display: inline-flex; font: var(--text-label); gap: 6px; min-height: 32px; text-decoration: none; }
    .source-link:hover { text-decoration: underline; }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-2); }
    .advanced summary { align-items: center; color: var(--text-muted); cursor: pointer; display: inline-flex; font: var(--text-label); gap: 6px; list-style: none; min-height: 40px; }
    .advanced summary::-webkit-details-marker { display: none; }
    .advanced summary:hover { color: var(--text); }
    .advanced .chevron { transition: transform .15s ease-out; }
    .advanced[open] .chevron { transform: rotate(90deg); }
    .advanced-rows { display: grid; font-size: .8125rem; gap: var(--space-2) var(--space-4); grid-template-columns: 110px minmax(0, 1fr); margin: var(--space-2) 0 0; }
    .advanced-rows dt { color: var(--text-muted); }
    .advanced-rows dd { align-items: center; display: flex; gap: 4px; margin: 0; min-width: 0; }
    .advanced-rows dd span { min-width: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); font-size: .75rem; }
    .advanced-note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-3) 0 0; }
    @media (pointer: coarse) { .source-link { min-height: 44px; } .advanced summary { min-height: 44px; } }
    @media (max-width: 760px) { .advanced-rows { grid-template-columns: minmax(0, 1fr); } .advanced-rows dt { margin-top: var(--space-2); } }
    @media (prefers-reduced-motion: reduce) { .advanced .chevron { transition: none; } }
  `],
})
export class ApprovalRequestDetailComponent {
  private readonly toast = inject(AuraToastService);

  @Input({ required: true }) approval!: ApprovalDetail | null;
  /** Current time in ms, so relative times stay fresh and testable. */
  @Input() now = Date.now();
  /** Opens Advanced by default (Settings › Advanced › Show technical details). */
  @Input() advancedOpen = false;
  /** Fired when the owner follows the chat or workflow link out of the panel. */
  @Output() readonly leave = new EventEmitter<void>();

  get pill() { return statusPill(this.approval as ApprovalDetail); }
  get outcome(): string | null { return this.approval ? outcomeLabel(this.approval) : null; }
  get workflow(): WorkflowApprovalProposal | null { return this.approval && isWorkflowApprovalDetail(this.approval) ? this.approval.proposal : null; }
  get isWorkflowSummary(): boolean { return !!this.approval && 'origin' in this.approval && this.approval.origin === 'manual_workflow_instance'; }
  get command(): ReminderCommandProposalDetail | null {
    const approval = this.approval;
    if (!approval || isWorkflowApprovalDetail(approval)) return null;
    return isReminderCommandProposal(approval.proposal) ? approval.proposal : null;
  }
  get reminder(): ReminderProposalDetail | null {
    const approval = this.approval;
    if (!approval || isWorkflowApprovalDetail(approval)) return null;
    return 'content' in approval.proposal ? approval.proposal : null;
  }
  get conversationId(): string | null { return this.approval && !this.isWorkflowSummary ? (this.approval as { conversationId: string | null }).conversationId : null; }
  get steps() { return this.workflow ? workflowSteps(this.workflow) : []; }
  get nextSentence(): string { return this.workflow ? workflowNextSentence(this.workflow) : ''; }
  get consequence(): string { return this.command ? commandConsequence(this.command) : ''; }
  get dueText(): string { return longDateTime(this.reminder?.dueAt); }
  get expires(): string { return this.approval ? expiresDetail(this.approval.expiresAt, this.now) : ''; }
  get decided(): string { return this.approval ? dayAndTime(decidedAt(this.approval), this.now) : ''; }
  get final(): string { return this.approval ? finalNote(this.approval, this.now) : ''; }
  get whoAsked(): string {
    const workflow = this.workflow;
    if (workflow) return `Your workflow “${workflow.workflowDisplayName}”`;
    if (this.isWorkflowSummary) return 'One of your workflows';
    return 'Aura, in a chat';
  }
  get workflowRoute(): ReadonlyArray<string> {
    const approval = this.approval;
    return approval && 'workflowId' in approval && 'workflowInstanceId' in approval ? ['/workflows', approval.workflowId, 'instances', approval.workflowInstanceId] : ['/workflows'];
  }

  /** Advanced rows: protocol values for people who need them. Rows that don't apply are left out. */
  get advanced(): AdvancedRow[] {
    const approval = this.approval;
    if (!approval) return [];
    const rows: AdvancedRow[] = [{ label: 'Tool', value: `${approval.toolId} · version ${approval.toolVersion}`, mono: true }];
    if (approval.status !== 'pending') rows.push({ label: 'Status', value: `${approval.status} · run ${approval.executionStatus.replace('_', ' ')}` });
    const command = this.command;
    if (command) {
      rows.push({ label: 'Operation', value: command.operation, mono: true });
      if (command.targetType) rows.push({ label: 'Target type', value: command.targetType, mono: true });
      if (command.targetId) rows.push({ label: 'Target ID', value: command.targetId, mono: true, copy: command.targetId });
    }
    const workflow = this.workflow;
    if (workflow) {
      rows.push({ label: 'Next step', value: workflow.nextStepKind, mono: true });
      rows.push({ label: 'Consequence', value: workflow.consequenceCopy });
      rows.push({ label: 'Workflow ID', value: workflow.workflowId, mono: true, copy: workflow.workflowId });
      rows.push({ label: 'Revision ID', value: workflow.workflowRevisionId, mono: true, copy: workflow.workflowRevisionId });
      rows.push({ label: 'Run ID', value: workflow.workflowInstanceId, mono: true, copy: workflow.workflowInstanceId });
    }
    rows.push({ label: 'Approval ID', value: approval.id, mono: true, copy: approval.id });
    rows.push({ label: 'Proposal ID', value: approval.proposalId, mono: true, copy: approval.proposalId });
    rows.push({ label: 'Revision', value: String(approval.version) });
    rows.push({ label: 'Created', value: fullDateTime(approval.createdAt) });
    rows.push({ label: 'Updated', value: fullDateTime(approval.updatedAt) });
    rows.push({ label: 'Expires', value: approval.expiresAt, mono: true });
    return rows;
  }

  copyLabel(label: string): string { return `Copy ${label[0].toLowerCase()}${label.slice(1)}`; }

  async copy(value: string): Promise<void> {
    try {
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
      if (!clipboard) throw new Error('Clipboard unavailable');
      await clipboard.writeText(value);
      this.toast.show({ message: 'Copied.' });
    } catch {
      this.toast.show({ message: "Couldn't copy. Select the text and copy it yourself.", tone: 'danger' });
    }
  }
}
