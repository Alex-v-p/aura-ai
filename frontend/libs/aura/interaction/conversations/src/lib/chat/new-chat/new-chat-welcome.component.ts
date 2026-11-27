import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Input, Output, ViewChild, computed, effect, inject, signal, untracked } from '@angular/core';
import { AgentStore, isBuiltInAuraAgent } from '@aura/aura/interaction/agents';
import { ButtonComponent, IconComponent, StatusMessageComponent } from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';
import { AssistantPickerComponent, currentAgentReference } from './assistant-picker.component';
import { STARTER_PROMPTS, type StarterPrompt } from './starter-prompts';

/**
 * New chat page body (CHAT-01): welcome heading, the assistant picker (CHAT-02), the composer
 * (projected, so the page decides which composer to show) and four starter prompts.
 *
 * Starters follow the design: they fill the message box and focus it, they don't send
 * (`starterMode="send"` starts the chat straight away through `store.startWithPrompt`).
 * When the chat's assistant was turned off, Aura takes over and a banner offers "Pick another".
 */
@Component({
  selector: 'aura-new-chat-welcome',
  standalone: true,
  imports: [AssistantPickerComponent, ButtonComponent, IconComponent, StatusMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="welcome" aria-labelledby="new-chat-heading">
      <div class="hero">
        <span class="mark" aria-hidden="true">✦</span>
        <h1 id="new-chat-heading">What can I help with?</h1>
        <p class="lead">Ask a question, drop in a file, or start a research.</p>
      </div>

      @if (turnedOffName(); as name) {
        <aura-status-message tone="warning" class="turned-off">
          {{ name }} is turned off. This chat will use Aura instead. Pick another assistant if you prefer.
          <span class="banner-action"><button auraButton type="button" size="sm" (click)="picker.open()">Pick another</button></span>
        </aura-status-message>
      }

      <div class="composer-area">
        <div class="picker-row"><aura-assistant-picker #picker (picked)="turnedOffName.set(null)" /></div>
        <div #composerSlot class="composer-slot"><ng-content /></div>
      </div>

      <div class="starters-block">
        <h2 class="sr-only">Ideas to start with</h2>
        <ul class="starters">
          @for (starter of starters; track starter.id) {
            <li>
              <button type="button" class="starter" [disabled]="busy()" (click)="choose(starter)">
                <aura-icon class="starter-icon" [name]="starter.icon" [size]="18" />
                <span class="starter-text">
                  <span class="starter-title">{{ starter.title }}</span>
                  <span class="starter-hint">{{ starter.hint }}</span>
                </span>
              </button>
            </li>
          }
        </ul>
        @if (startError()) {
          <aura-status-message tone="danger" live="assertive">{{ startError() }}</aura-status-message>
        }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .welcome { box-sizing: border-box; display: flex; flex-direction: column; gap: var(--space-6); margin: 0 auto; max-width: 760px; padding: var(--space-12) 0 var(--space-8); width: 100%; }
    .hero { align-items: center; display: flex; flex-direction: column; gap: var(--space-2); text-align: center; }
    .mark { align-items: center; background: var(--accent-subtle); border-radius: var(--r-md); color: var(--accent-text); display: inline-flex; font-size: 22px; height: 44px; justify-content: center; margin-bottom: var(--space-2); width: 44px; }
    h1 { color: var(--text); font: var(--text-page-title); margin: 0; }
    .lead { color: var(--text-muted); margin: 0; }
    .banner-action { display: block; margin-top: var(--space-2); }
    .composer-area { display: flex; flex-direction: column; gap: var(--space-2); }
    .picker-row { display: flex; min-width: 0; }
    .composer-slot:empty { display: none; }
    .starters { display: grid; gap: var(--space-3); grid-template-columns: repeat(2, minmax(0, 1fr)); list-style: none; margin: 0; padding: 0; }
    .starter { align-items: flex-start; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-md); box-sizing: border-box; color: var(--text); cursor: pointer; display: flex; font: inherit; gap: var(--space-3); height: 100%; min-height: 44px; padding: var(--space-3) var(--space-4); text-align: left; transition: background-color 150ms ease-out, border-color 150ms ease-out; width: 100%; }
    .starter:hover:not(:disabled) { background: var(--surface-subtle); border-color: var(--control-border); }
    .starter:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .starter:disabled { cursor: not-allowed; opacity: .6; }
    .starter-icon { color: var(--accent-text); flex: 0 0 auto; margin-top: 2px; }
    .starter-text { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .starter-title { font: var(--text-label); }
    .starter-hint { color: var(--text-muted); font: var(--text-meta); overflow-wrap: anywhere; }
    .starters-block { display: flex; flex-direction: column; gap: var(--space-3); }
    @media (max-width: 760px) {
      .welcome { gap: var(--space-4); padding-top: var(--space-8); }
      .starters { grid-template-columns: minmax(0, 1fr); }
    }
    @media (prefers-reduced-motion: reduce) { .starter { transition: none; } }
  `],
})
export class NewChatWelcomeComponent {
  private readonly store = inject(ConversationStore);
  private readonly agentStore = inject(AgentStore);
  @ViewChild('composerSlot') private composerSlot?: ElementRef<HTMLElement>;

  /** 'fill' (design default) puts the prompt in the message box; 'send' starts the chat with it. */
  @Input() starterMode: 'fill' | 'send' = 'fill';
  /** Emits the starter the user picked (after the box is filled or the chat started). */
  @Output() readonly starterChosen = new EventEmitter<StarterPrompt>();

  readonly starters = STARTER_PROMPTS;
  readonly busy = signal(false);
  readonly startError = signal<string | null>(null);
  /** Name of the assistant that was turned off and replaced by Aura, for the banner. */
  readonly turnedOffName = signal<string | null>(null);

  private readonly auraReference = computed(() => {
    const aura = this.agentStore.agents().find((profile) => isBuiltInAuraAgent(profile));
    return aura && aura.status === 'active' ? currentAgentReference(aura) : null;
  });

  constructor() {
    effect(() => {
      const conversation = this.store.selected();
      const agent = conversation.agent;
      if (!agent || conversation.turns.length > 0) return;
      const profile = this.agentStore.agents().find((item) => item.id === agent.profileId);
      const turnedOff = agent.status !== 'active' || profile?.status === 'disabled';
      const aura = this.auraReference();
      if (!turnedOff || !aura || agent.profileId === aura.profileId) return;
      untracked(() => {
        this.turnedOffName.set(agent.displayName);
        this.store.requestAgent(aura);
      });
    });
  }

  async choose(starter: StarterPrompt): Promise<void> {
    this.startError.set(null);
    if (this.starterMode === 'send') {
      this.busy.set(true);
      try {
        await this.store.startWithPrompt(starter.prompt);
        this.starterChosen.emit(starter);
      } catch {
        this.startError.set("That chat couldn't start. Try again, or type your own question.");
      } finally {
        this.busy.set(false);
      }
      return;
    }
    this.store.updateDraft(starter.prompt);
    this.starterChosen.emit(starter);
    this.focusComposer();
  }

  private focusComposer(): void {
    const box = this.composerSlot?.nativeElement.querySelector<HTMLTextAreaElement>('textarea');
    if (!box) return;
    queueMicrotask(() => {
      box.focus();
      const end = box.value.length;
      box.setSelectionRange(end, end);
    });
  }
}
