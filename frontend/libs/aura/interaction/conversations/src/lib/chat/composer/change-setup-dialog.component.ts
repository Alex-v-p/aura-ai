import { ChangeDetectionStrategy, Component, EventEmitter, Output, computed, effect, inject, signal, untracked } from '@angular/core';
import type { AgentReference } from '@aura/aura/interaction/agents';
import type { PersonaReference } from '@aura/aura-api-client';
import { ButtonComponent, DialogComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';

interface StagedChange {
  readonly conversationId: string;
  readonly expectedVersion: number;
  readonly agent: AgentReference | null;
  readonly persona: PersonaReference | null;
  readonly useAgentDefaultPersona: boolean;
  readonly agentChanged: boolean;
  readonly personaChanged: boolean;
  readonly fromAgent: string;
  readonly fromPersona: string;
}

/**
 * "Change chat setup?" (CHAT-04). Opens whenever the store holds a pending assistant or personality change
 * for a chat that already has answers. Switching shows "Switching…"; a failure keeps the dialog open with
 * "Couldn't switch the assistant. This chat still uses …" and Try again. The thread draws the marker.
 */
@Component({
  selector: 'aura-chat-change-setup-dialog',
  standalone: true,
  imports: [ButtonComponent, DialogComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-dialog [open]="!!change()" size="sm" role="alertdialog" [title]="title()" [dismissible]="!busy()" (closed)="cancel()">
      @if (change(); as staged) {
        <div class="body">
          <p>{{ toAgent() }} will read the whole chat so far to keep going. Earlier answers stay as they were written.</p>
          <ul class="changes">
            @if (staged.agentChanged) { <li><span class="label">Assistant:</span> {{ staged.fromAgent }} → {{ toAgent() }}</li> }
            @if (staged.personaChanged) { <li><span class="label">Personality:</span> {{ staged.fromPersona }} → {{ toPersona() }}</li> }
          </ul>
          @if (failed()) {
            <aura-status-message tone="danger" live="assertive">Couldn't switch the assistant. This chat still uses {{ staged.fromAgent }}.</aura-status-message>
          }
        </div>
      }
      <div dialogActions>
        <button auraButton type="button" variant="secondary" [disabled]="busy()" (click)="cancel()">Cancel</button>
        <button auraButton type="button" variant="primary" [busy]="busy()" [disabled]="busy()" (click)="confirm()">{{ busy() ? 'Switching…' : failed() ? 'Try again' : confirmLabel() }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: contents; }
    .body { display: flex; flex-direction: column; gap: var(--space-3); }
    p { margin: 0; }
    .changes { display: flex; flex-direction: column; gap: var(--space-1); list-style: none; margin: 0; padding: 0; }
    .label { color: var(--text-muted); }
  `],
})
export class ChangeSetupDialogComponent {
  private readonly store = inject(ConversationStore);

  /** Emitted after the switch went through. */
  @Output() readonly switched = new EventEmitter<void>();
  /** Emitted when the user cancels (the chat keeps its setup). */
  @Output() readonly canceled = new EventEmitter<void>();

  readonly change = signal<StagedChange | null>(null);
  readonly busy = signal(false);
  readonly failed = signal(false);

  readonly toAgent = computed(() => this.change()?.agent?.displayName || this.store.selectedAgent().displayName || 'Aura');
  readonly toPersona = computed(() => {
    const change = this.change();
    if (!change) return '';
    return change.useAgentDefaultPersona ? `${this.toAgent()}'s default` : change.persona?.displayName ?? `${this.toAgent()}'s default`;
  });
  readonly title = computed(() => {
    const change = this.change();
    if (!change) return 'Change chat setup?';
    return change.agentChanged ? `Switch this chat to ${this.toAgent()}?` : 'Change the personality for this chat?';
  });
  readonly confirmLabel = computed(() => this.change()?.agentChanged ? 'Switch assistant' : 'Change personality');

  constructor() {
    effect(() => {
      const pending = this.store.pendingConfiguration();
      if (!pending) return;
      untracked(() => {
        if (this.busy()) return;
        const conversation = this.store.selected();
        const fromAgent = conversation.agent?.displayName || this.store.selectedAgent().displayName || 'Aura';
        const fromPersona = conversation.personaOverride && conversation.persona ? conversation.persona.displayName : `${fromAgent}'s default`;
        this.failed.set(false);
        this.change.set({ ...pending, fromAgent, fromPersona });
      });
    });
  }

  async confirm(): Promise<void> {
    const change = this.change();
    if (!change || this.busy()) return;
    this.busy.set(true);
    try {
      // After a failure the store has dropped its pending change: stage the same change again first.
      if (!this.store.pendingConfiguration()) this.store.stageConfiguration(change.agent, change.persona, change.useAgentDefaultPersona);
      const expected = this.store.pendingConfiguration()?.expectedVersion ?? change.expectedVersion;
      if (!this.store.pendingConfiguration()) { this.failed.set(true); return; }
      await this.store.confirmConfigurationChange();
      const after = this.store.selected();
      const ok = after.id === change.conversationId && after.version !== expected;
      if (ok) { this.change.set(null); this.failed.set(false); this.switched.emit(); }
      else this.failed.set(true);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  cancel(): void {
    if (this.busy()) return;
    this.store.cancelPendingConfiguration();
    this.change.set(null);
    this.failed.set(false);
    this.canceled.emit();
  }
}
