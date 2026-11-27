import { ChangeDetectionStrategy, Component, EventEmitter, Input, OnInit, Output, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AgentStore, BUILT_IN_AURA_AGENT_PROFILE_ID, type AgentReference } from '@aura/aura/interaction/agents';
import { PersonaStore } from '@aura/aura/interaction/personas';
import type { PersonaReference } from '@aura/aura-api-client';
import { ButtonComponent, FieldComponent, AuraInputDirective, SkeletonComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';
import { assistantOptions, currentAgentReference } from '../new-chat/assistant-picker.component';
import { modelOptionText } from './composer-copy';

/** What Apply changes hands back to the composer. */
export interface ChatOptionsResult {
  /** True when the store now waits for the "Change chat setup?" confirm (a chat with answers). */
  readonly needsConfirm: boolean;
}

interface PersonaChoice { readonly value: string; readonly label: string; readonly disabled: boolean; readonly ref: PersonaReference | null }

/**
 * Chat options (CHAT-03): assistant, personality and, under Advanced, the model. The composer hosts it
 * in a popover on wide screens and in a sheet on phones. Nothing changes until Apply changes; in a chat
 * that already has answers the store asks first (CHAT-04), which the composer shows.
 */
@Component({
  selector: 'aura-chat-options-panel',
  standalone: true,
  imports: [RouterLink, ButtonComponent, FieldComponent, AuraInputDirective, SkeletonComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="panel">
      @if (showHeading) {
        <div class="head">
          <h2 class="title" [id]="headingId">Chat options</h2>
          <p class="sub">Changes apply to your next message.</p>
        </div>
      } @else {
        <p class="sub">Changes apply to your next message.</p>
      }

      @if (modelUnavailable()) {
        <aura-status-message tone="warning">The model this assistant uses isn't available right now. Pick another under Advanced.</aura-status-message>
      }

      @if (loading()) {
        <div class="loading" role="status"><span class="sr-only">Loading chat options</span><aura-skeleton variant="row" [count]="3" /><aura-skeleton variant="line" [count]="2" /></div>
      } @else {
        <fieldset class="group">
          <legend class="legend">Assistant</legend>
          @if (agentStore.loadFailed() && !agentStore.agents().length) {
            <p class="note" role="alert">Assistants couldn't load. You can still chat with Aura.</p>
            <button auraButton type="button" size="sm" icon="refresh" (click)="agentStore.load()">Try again</button>
          } @else {
            <div class="options">
              @for (option of assistants(); track option.profileId) {
                <label class="option" [class.selected]="option.profileId === stagedProfileId()" [class.off]="option.turnedOff">
                  <input type="radio" name="chat-options-assistant" [value]="option.profileId" [checked]="option.profileId === stagedProfileId()" [disabled]="option.turnedOff || disabled()" (change)="pickAssistant(option.profileId)" />
                  <span class="option-text">
                    <span class="option-name">{{ option.name }}@if (option.profileId === currentProfileId()) {<span class="now"> · now</span>}</span>
                    <span class="option-desc">{{ option.turnedOff ? 'Turned off in Assistants' : option.description }}</span>
                  </span>
                  @if (option.turnedOff && !option.builtIn) {
                    <a class="turn-on" [routerLink]="['/agents', option.profileId]">Turn on</a>
                  }
                </label>
              }
            </div>
          }
        </fieldset>

        <aura-field label="Personality" for="chat-options-personality" help="How the assistant talks.">
          <select auraInput id="chat-options-personality" [disabled]="disabled()" [value]="stagedPersonaValue()" (change)="onPersonaChange($event)">
            @for (choice of personaChoices(); track choice.value) {
              <option [value]="choice.value" [disabled]="choice.disabled" [selected]="choice.value === stagedPersonaValue()">{{ choice.label }}</option>
            }
          </select>
        </aura-field>
        <div class="row">
          <button auraButton type="button" variant="ghost" size="sm" [disabled]="disabled() || stagedPersonaValue() === ''" (click)="pickPersona('')">Use the assistant's default</button>
        </div>

        <details class="advanced" [open]="advancedOpen()" (toggle)="onAdvancedToggle($event)">
          <summary>Advanced</summary>
          <div class="advanced-body">
            <aura-field label="Model" for="chat-options-model" help="Only change this if answers need a bigger or faster model.">
              <select auraInput id="chat-options-model" [disabled]="disabled()" [value]="stagedModelId()" (change)="onModelChange($event)">
                @if (!stagedModelId()) { <option value="" disabled selected>Choose a model</option> }
                @for (model of store.models(); track model.id) {
                  <option [value]="model.id" [disabled]="!model.selectable" [selected]="model.id === stagedModelId()" [attr.title]="model.id">{{ modelText(model) }}</option>
                }
              </select>
            </aura-field>
            @if (newerRevision(); as newer) {
              <p class="note">A newer version of {{ newer.displayName }} is available.
                <button auraButton type="button" variant="ghost" size="sm" [disabled]="disabled()" (click)="stagedAgent.set(newer)">Use the newest version</button>
              </p>
            }
          </div>
        </details>
      }

      @if (disabledReason(); as reason) { <p class="note" role="status">{{ reason }}</p> }

      <div class="actions">
        <button auraButton type="button" variant="secondary" (click)="closed.emit()">Close</button>
        <button auraButton type="button" variant="primary" [disabled]="!canApply()" [busy]="applying()" (click)="apply()">Apply changes</button>
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; }
    .panel { display: flex; flex-direction: column; gap: var(--space-4); }
    .head { display: flex; flex-direction: column; gap: 2px; }
    .title { font: var(--text-card-title); margin: 0; }
    .sub, .note { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .loading { display: flex; flex-direction: column; gap: var(--space-3); }
    .group { border: 0; display: flex; flex-direction: column; gap: var(--space-2); margin: 0; min-width: 0; padding: 0; }
    .legend { font: var(--text-label); margin-bottom: var(--space-2); padding: 0; }
    .options { display: flex; flex-direction: column; gap: 2px; max-height: 248px; overflow-y: auto; }
    .option { align-items: center; border: 1px solid transparent; border-radius: var(--r-sm); cursor: pointer; display: flex; gap: var(--space-3); min-height: 44px; padding: var(--space-2) var(--space-3); }
    .option:hover { background: var(--surface-subtle); }
    .option.selected { background: var(--accent-subtle); border-color: var(--accent); }
    .option.off { cursor: not-allowed; }
    .option.off .option-name, .option.off .option-desc { color: var(--text-muted); }
    .option input { accent-color: var(--accent); flex: 0 0 auto; height: 16px; margin: 0; width: 16px; }
    .option input:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .option-text { display: flex; flex: 1 1 auto; flex-direction: column; min-width: 0; }
    .option-name { font: var(--text-label); overflow-wrap: anywhere; }
    .now { color: var(--text-muted); font-weight: 400; }
    .option-desc { color: var(--text-muted); font: var(--text-meta); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .turn-on { color: var(--accent-text); flex: 0 0 auto; font: var(--text-meta); font-weight: 600; min-height: 24px; display: inline-flex; align-items: center; }
    .turn-on:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 4px; }
    .row { display: flex; margin-top: calc(var(--space-2) * -1); }
    .advanced { border-top: 1px solid var(--border); padding-top: var(--space-3); }
    .advanced summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; padding: 2px 0; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .advanced-body { display: flex; flex-direction: column; gap: var(--space-3); padding-top: var(--space-3); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: flex-end; }
    @media (max-width: 480px) { .actions { flex-direction: column-reverse; } .actions button { width: 100%; } }
  `],
})
export class ChatOptionsPanelComponent implements OnInit {
  readonly store = inject(ConversationStore);
  readonly agentStore = inject(AgentStore);
  readonly personaStore = inject(PersonaStore);

  /** Show the "Chat options" heading (off when the host, such as a drawer, already shows it). */
  @Input() showHeading = true;
  @Input() headingId = 'chat-options-heading';
  /** Open the Advanced section straight away (for "Choose another model" and the vision hint). */
  @Input() startAdvanced = false;
  @Output() readonly closed = new EventEmitter<void>();
  @Output() readonly applied = new EventEmitter<ChatOptionsResult>();

  readonly stagedAgent = signal<AgentReference | null>(null);
  readonly stagedPersona = signal<PersonaReference | null>(null);
  readonly stagedUseDefaultPersona = signal(true);
  readonly stagedModelId = signal('');
  readonly advancedOpen = signal(false);
  readonly applying = signal(false);

  readonly assistants = computed(() => assistantOptions(this.agentStore.agents()));
  readonly currentProfileId = computed(() => this.store.selected().agent?.profileId || BUILT_IN_AURA_AGENT_PROFILE_ID);
  readonly stagedProfileId = computed(() => this.stagedAgent()?.profileId || this.currentProfileId());
  readonly loading = computed(() => (this.agentStore.loading() && !this.agentStore.agents().length) || (this.personaStore.loading() && !this.personaStore.personas().length));
  readonly modelUnavailable = computed(() => this.store.models().length > 0 && !this.store.models().some((model) => model.id === this.store.selectedModelId() && model.selectable));
  readonly stagedPersonaValue = computed(() => this.stagedUseDefaultPersona() ? '' : this.stagedPersona()?.revisionId ?? '');

  readonly disabledReason = computed(() => {
    if (this.store.authState() !== 'authenticated') return 'Sign in to change chat options.';
    if (this.store.selected().archivedAt) return 'Restore this chat to change its options.';
    if (['working', 'waiting'].includes(this.store.runState())) return 'You can change options once Aura has finished answering.';
    return null;
  });
  readonly disabled = computed(() => this.disabledReason() !== null || this.applying() || this.store.selectedBranch().loading);

  /** Default personality of the staged assistant, by name, for the first option. */
  private readonly defaultPersonaName = computed(() => {
    const agent = this.stagedAgent() ?? this.store.selected().agent;
    const profile = agent ? this.agentStore.agents().find((item) => item.id === agent.profileId) : undefined;
    const revision = profile?.revisions.find((item) => item.revisionId === agent?.revisionId);
    if (!revision?.personaRevisionId) return null;
    for (const persona of this.personaStore.personas()) {
      const match = persona.revisions.find((item) => item.id === revision.personaRevisionId);
      if (match) return match.displayName;
    }
    return null;
  });

  readonly personaChoices = computed<ReadonlyArray<PersonaChoice>>(() => {
    const agentName = (this.stagedAgent() ?? this.store.selectedAgent()).displayName || 'the assistant';
    const defaultName = this.defaultPersonaName();
    const choices: PersonaChoice[] = [{ value: '', label: defaultName ? `${defaultName} (${agentName}'s default)` : `${agentName}'s default`, disabled: false, ref: null }];
    const current = this.store.selected().personaOverride ? this.store.selected().persona : null;
    for (const persona of this.personaStore.personas()) {
      const revision = persona.revisions.find((item) => item.id === persona.currentRevisionId) ?? persona.revisions.at(-1);
      if (!revision) continue;
      const off = persona.status !== 'active';
      const ref: PersonaReference = { profileId: persona.id, revisionId: revision.id, revision: revision.revision, displayName: revision.displayName, status: persona.status, newerRevisionAvailable: false };
      choices.push({ value: revision.id, label: off ? `${revision.displayName} (turned off in Personalities)` : revision.displayName, disabled: off, ref });
    }
    if (current && !choices.some((choice) => choice.value === current.revisionId)) choices.splice(1, 0, { value: current.revisionId, label: current.displayName, disabled: current.status === 'disabled', ref: current });
    return choices;
  });

  readonly newerRevision = computed<AgentReference | null>(() => {
    const staged = this.stagedAgent() ?? this.store.selected().agent;
    if (!staged) return null;
    const profile = this.agentStore.agents().find((item) => item.id === staged.profileId);
    const latest = profile ? currentAgentReference(profile) : null;
    return latest && profile?.status === 'active' && latest.revision > staged.revision ? latest : null;
  });

  readonly changed = computed(() => {
    const conversation = this.store.selected();
    const agentChanged = (this.stagedAgent()?.revisionId ?? null) !== (conversation.agent?.revisionId ?? null);
    const personaChanged = this.stagedUseDefaultPersona() ? conversation.personaOverride : (this.stagedPersona()?.revisionId ?? null) !== (conversation.persona?.revisionId ?? null) || !conversation.personaOverride;
    const modelChanged = Boolean(this.stagedModelId()) && this.stagedModelId() !== conversation.modelId;
    return { agent: agentChanged, persona: personaChanged, model: modelChanged, any: agentChanged || personaChanged || modelChanged };
  });
  readonly canApply = computed(() => !this.disabled() && !this.loading() && this.changed().any);

  ngOnInit(): void {
    this.reset();
  }

  /** Copies the chat's current setup into the form; the host calls it each time the panel opens. */
  reset(): void {
    const conversation = this.store.selected();
    this.stagedAgent.set(conversation.agent);
    this.stagedPersona.set(conversation.personaOverride ? conversation.persona : null);
    this.stagedUseDefaultPersona.set(!conversation.personaOverride);
    this.stagedModelId.set(conversation.modelId ?? '');
    this.advancedOpen.set(this.startAdvanced || this.modelUnavailable());
    this.applying.set(false);
  }

  openAdvanced(): void { this.advancedOpen.set(true); }
  onAdvancedToggle(event: Event): void { this.advancedOpen.set((event.target as HTMLDetailsElement).open); }
  onPersonaChange(event: Event): void { this.pickPersona((event.target as HTMLSelectElement).value); }
  onModelChange(event: Event): void { this.stagedModelId.set((event.target as HTMLSelectElement).value); }

  pickAssistant(profileId: string): void {
    if (profileId === this.currentProfileId()) { this.stagedAgent.set(this.store.selected().agent); return; }
    const option = this.assistants().find((item) => item.profileId === profileId);
    if (option?.ref && !option.turnedOff) this.stagedAgent.set(option.ref);
  }

  pickPersona(value: string): void {
    if (!value) { this.stagedPersona.set(null); this.stagedUseDefaultPersona.set(true); return; }
    const choice = this.personaChoices().find((item) => item.value === value && !item.disabled);
    if (choice?.ref) { this.stagedPersona.set(choice.ref); this.stagedUseDefaultPersona.set(false); }
  }

  modelText(model: { readonly id: string; readonly displayName: string; readonly selectable: boolean; readonly capabilities: ReadonlyArray<string> }): string {
    return modelOptionText(model);
  }

  async apply(): Promise<void> {
    if (!this.canApply()) return;
    const changed = this.changed();
    this.applying.set(true);
    try {
      if (changed.model) await this.store.selectModel(this.stagedModelId());
      if (changed.agent || changed.persona) this.store.stageConfiguration(this.stagedAgent(), this.stagedPersona(), this.stagedUseDefaultPersona());
    } finally {
      this.applying.set(false);
    }
    this.applied.emit({ needsConfirm: this.store.pendingConfiguration() !== null });
  }
}
