import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApprovalStore, type ApprovalSummary } from '@aura/aura/governance/approvals';
import { AuraToastService, ButtonComponent, IconComponent } from '@aura/shared/ui';

export type ConfirmationOutcome = 'created' | 'declined' | 'failed';

const QUESTION: Readonly<Record<string, { readonly question: string; readonly confirm: string; readonly done: string }>> = {
  'reminder.create': { question: 'Create this reminder?', confirm: 'Create reminder', done: 'Reminder created.' },
  'reminder.series.create': { question: 'Create this repeating reminder?', confirm: 'Create reminder', done: 'Reminder created.' },
  'reminder.reschedule': { question: 'Move this reminder?', confirm: 'Move reminder', done: 'Reminder moved.' },
  'reminder.series.update': { question: 'Change this reminder?', confirm: 'Change reminder', done: 'Reminder changed.' },
  'reminder.series.pause': { question: 'Pause this reminder?', confirm: 'Pause reminder', done: 'Reminder paused.' },
  'reminder.series.resume': { question: 'Turn this reminder back on?', confirm: 'Turn it on', done: 'Reminder turned back on.' },
  'reminder.cancel': { question: 'Cancel this reminder?', confirm: 'Cancel reminder', done: 'Reminder cancelled.' },
};
const FALLBACK = { question: 'Allow this?', confirm: 'Allow once', done: 'Done.' };

/**
 * CHAT-11: a confirmation Aura asked for in this chat (for example "Create this reminder?").
 * Deciding here is the same as deciding in Inbox › Needs you.
 */
@Component({
  selector: 'aura-chat-confirmation-card',
  standalone: true,
  imports: [DatePipe, RouterLink, ButtonComponent, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="confirm" role="group" [attr.aria-labelledby]="'confirm-' + approvalValue().id">
      @switch (state()) {
        @case ('created') {
          <p class="confirm-title" [id]="'confirm-' + approvalValue().id"><aura-icon name="circle-check" [size]="16" /> {{ copy().done }}</p>
          <p class="confirm-meta">Nothing else is needed. <a routerLink="/reminders">Open reminders</a></p>
        }
        @case ('declined') {
          <p class="confirm-title" [id]="'confirm-' + approvalValue().id">Declined</p>
          <p class="confirm-meta">You said no thanks · nothing was changed.</p>
        }
        @case ('expired') {
          <p class="confirm-title" [id]="'confirm-' + approvalValue().id">Expired</p>
          <p class="confirm-meta">This request timed out. Ask again if you still want it.</p>
        }
        @default {
          <p class="confirm-title" [id]="'confirm-' + approvalValue().id">{{ copy().question }}</p>
          <p class="confirm-meta">Aura is waiting for your OK before it does anything. This request expires {{ approvalValue().expiresAt | date: 'EEE d MMM, HH:mm' }}.</p>
          @if (state() === 'failed') {
            <p class="confirm-error" role="alert">Couldn't save this. Nothing was changed. Try again.</p>
          }
          <div class="confirm-actions">
            <button auraButton variant="primary" size="sm" type="button" [busy]="busy() === 'approve'" [disabled]="busy() !== null" (click)="approve()">
              {{ busy() === 'approve' ? 'Saving…' : state() === 'failed' ? 'Try again' : copy().confirm }}
            </button>
            <button auraButton variant="ghost" size="sm" type="button" [busy]="busy() === 'decline'" [disabled]="busy() !== null" (click)="decline()">No thanks</button>
            <a auraButton variant="ghost" size="sm" [routerLink]="['/approvals', approvalValue().id]">Review in Inbox</a>
          </div>
        }
      }
    </section>
  `,
  styles: [`
    :host { display: block; }
    .confirm { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) var(--space-4); border: 1px solid var(--control-border); border-radius: var(--r-md); background: var(--surface); }
    .confirm-title { margin: 0; display: flex; align-items: center; gap: var(--space-2); font: var(--text-label); color: var(--text); }
    .confirm-meta { margin: 0; font: var(--text-meta); color: var(--text-muted); }
    .confirm-error { margin: 0; font: var(--text-meta); color: var(--danger-text); }
    .confirm-actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
  `],
})
export class ChatConfirmationCardComponent {
  // Decorator inputs/outputs (not signal ones) so the card also binds in JIT component tests.
  @Input({ required: true }) set approval(value: ApprovalSummary) { this.approvalValue.set(value); }
  /** A decision made earlier in this view, kept so the card turns into a receipt. */
  @Input() set outcome(value: ConfirmationOutcome | null) { this.outcomeValue.set(value); }
  @Output() readonly decided = new EventEmitter<{ readonly approval: ApprovalSummary; readonly outcome: ConfirmationOutcome }>();
  readonly approvalValue = signal<ApprovalSummary>({ id: '', toolId: 'reminder.create', status: 'pending', expiresAt: '' } as unknown as ApprovalSummary);
  readonly outcomeValue = signal<ConfirmationOutcome | null>(null);

  private readonly approvals = inject(ApprovalStore);
  private readonly toasts = inject(AuraToastService);
  private readonly router = inject(Router);
  readonly busy = signal<'approve' | 'decline' | null>(null);
  private readonly localOutcome = signal<ConfirmationOutcome | null>(null);

  readonly copy = computed(() => QUESTION[this.approvalValue().toolId] ?? FALLBACK);
  readonly state = computed<'pending' | 'failed' | 'created' | 'declined' | 'expired'>(() => {
    const outcome = this.localOutcome() ?? this.outcomeValue();
    if (outcome) return outcome;
    const status = this.approvalValue().status;
    if (status === 'approved') return 'created';
    if (status === 'rejected' || status === 'canceled') return 'declined';
    if (status === 'expired') return 'expired';
    return 'pending';
  });

  async approve(): Promise<void> { await this.decide('approve'); }
  async decline(): Promise<void> { await this.decide('decline'); }

  private async decide(kind: 'approve' | 'decline'): Promise<void> {
    if (this.busy()) return;
    const approval = this.approvalValue();
    this.busy.set(kind);
    try {
      // The approval store only lets a decision through after the request was inspected.
      const detail = await this.approvals.inspect(approval.id);
      const ok = detail ? await (kind === 'approve' ? this.approvals.approve(approval) : this.approvals.reject(approval)) : false;
      const outcome: ConfirmationOutcome = ok ? (kind === 'approve' ? 'created' : 'declined') : 'failed';
      this.localOutcome.set(outcome);
      this.decided.emit({ approval, outcome });
      if (ok && kind === 'approve') this.toasts.show({ message: this.copy().done, tone: 'success', actionLabel: 'Open', action: () => void this.router.navigate(['/reminders']) });
    } catch {
      this.localOutcome.set('failed');
    } finally {
      this.busy.set(null);
    }
  }
}
