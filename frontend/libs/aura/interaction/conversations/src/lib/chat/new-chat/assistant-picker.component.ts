import { ChangeDetectionStrategy, Component, ElementRef, EventEmitter, Output, ViewChild, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AgentStore, BUILT_IN_AURA_AGENT_PROFILE_ID, isBuiltInAuraAgent, type AgentProfile, type AgentReference } from '@aura/aura/interaction/agents';
import { ButtonComponent, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective, SkeletonComponent } from '@aura/shared/ui';
import { ConversationStore } from '../../conversation-store';

/** One row in the assistant picker. */
export interface AssistantOption {
  readonly profileId: string;
  readonly name: string;
  readonly description: string;
  readonly builtIn: boolean;
  readonly turnedOff: boolean;
  readonly ref: AgentReference | null;
}

/** The current revision of a profile as a reference the conversation store accepts. */
export function currentAgentReference(profile: AgentProfile): AgentReference | null {
  const revision = profile.revisions.find((item) => item.revisionId === profile.currentRevisionId) ?? profile.revisions.at(-1);
  if (!revision) return null;
  return { profileId: revision.profileId, revisionId: revision.revisionId, revision: revision.revision, displayName: revision.displayName, status: profile.status };
}

/**
 * Default assistant first, then the others in the order Core returns them.
 *
 * Each assistant shows once: repeated entries for one profile id collapse to the one that is on
 * (or the last one seen), and a turned-off entry is hidden when an active assistant with the same
 * id or the same name is already listed, so a replaced demo assistant doesn't appear twice.
 * Turned-off assistants with no active twin stay in the list, greyed.
 */
export function assistantOptions(profiles: ReadonlyArray<AgentProfile>): ReadonlyArray<AssistantOption> {
  const byId = new Map<string, AgentProfile>();
  for (const profile of profiles) {
    const seen = byId.get(profile.id);
    if (!seen || seen.status !== 'active' || profile.status === 'active') byId.set(profile.id, profile);
  }
  const unique = [...byId.values()];
  const builtIn = unique.filter((profile) => isBuiltInAuraAgent(profile));
  const others = unique.filter((profile) => !isBuiltInAuraAgent(profile));
  const options = [...builtIn, ...others].map((profile): AssistantOption => {
    const ref = currentAgentReference(profile);
    const revision = profile.revisions.find((item) => item.revisionId === ref?.revisionId);
    const isBuiltIn = isBuiltInAuraAgent(profile);
    return {
      profileId: profile.id,
      name: ref?.displayName ?? profile.displayName,
      description: isBuiltIn ? 'The default assistant' : (revision?.purpose?.trim() || 'Your assistant'),
      builtIn: isBuiltIn,
      turnedOff: profile.status !== 'active' || !ref,
      ref,
    };
  });
  const activeNames = new Set(options.filter((option) => !option.turnedOff).map((option) => nameKey(option.name)));
  return options.filter((option) => !option.turnedOff || !activeNames.has(nameKey(option.name)));
}

function nameKey(name: string): string { return name.trim().toLocaleLowerCase(); }

/**
 * Assistant picker (CHAT-02): a chip that opens "Who should answer?" with the default assistant
 * first, turned-off assistants greyed with the reason, and Manage assistants / New assistant
 * pinned at the bottom. Picking sets the assistant on the current chat through the store.
 */
@Component({
  selector: 'aura-assistant-picker',
  standalone: true,
  imports: [RouterLink, ButtonComponent, IconComponent, MenuComponent, MenuItemComponent, MenuLabelComponent, MenuSeparatorComponent, MenuTriggerDirective, SkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button #trigger auraButton type="button" variant="ghost" size="sm" icon="bot" iconEnd="chevron-down" class="chip" [auraMenuTriggerFor]="menu">
      <span class="sr-only">Assistant: </span><span class="chip-name">{{ currentName() }}</span>
    </button>
    <ng-template #menu>
      <aura-menu class="assistant-menu" aria-label="Choose an assistant">
        <aura-menu-label>Who should answer?</aura-menu-label>
        @if (state() === 'loading') {
          <div class="menu-note" role="status"><span class="sr-only">Loading assistants</span><aura-skeleton variant="row" [count]="3" /></div>
        } @else if (state() === 'error') {
          <p class="menu-note" role="alert">Assistants couldn't load. You can still chat with Aura.</p>
          <button auraMenuItem type="button" icon="refresh" (triggered)="retry()">Try again</button>
        } @else {
          <div class="options">
            @for (option of options(); track option.profileId) {
              <button auraMenuItem type="button" class="option" [class.selected]="option.profileId === selectedProfileId()" [disabled]="option.turnedOff" [attr.aria-current]="option.profileId === selectedProfileId() ? 'true' : null" (triggered)="pick(option)">
                <span class="option-body">
                  <span class="option-name">{{ option.name }}@if (option.profileId === selectedProfileId()) {<span class="sr-only"> (selected)</span>}</span>
                  <span class="option-desc aura-truncate" [attr.title]="option.description">{{ option.turnedOff ? 'Turned off. Turn it on in Assistants to use it.' : option.description }}</span>
                </span>
                @if (option.profileId === selectedProfileId()) { <aura-icon class="option-check" name="check" [size]="16" /> }
              </button>
            }
          </div>
          @if (onlyDefault()) {
            <p class="menu-note">Make assistants for jobs you do often, like writing or research.</p>
          }
        }
        <aura-menu-separator />
        <a auraMenuItem routerLink="/agents" icon="settings">Manage assistants</a>
        <a auraMenuItem routerLink="/agents/new" icon="plus">New assistant</a>
      </aura-menu>
    </ng-template>
  `,
  styles: [`
    :host { display: inline-flex; min-width: 0; }
    .chip { max-width: 100%; }
    .chip-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .assistant-menu { width: min(320px, calc(100vw - 32px)); }
    .options { display: flex; flex-direction: column; max-height: calc(6 * 56px); overflow-y: auto; }
    .option { min-height: 52px; padding-block: 6px; }
    .option.selected { background: var(--accent-subtle); }
    .option-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .option-name { color: var(--text); font: var(--text-label); }
    .option-desc { color: var(--text-muted); font: var(--text-meta); }
    .option-check { color: var(--accent-text); flex: 0 0 auto; margin-left: auto; }
    .menu-note { color: var(--text-muted); font: var(--text-meta); margin: 0; padding: 8px 10px; }
  `],
})
export class AssistantPickerComponent {
  private readonly store = inject(ConversationStore);
  private readonly agentStore = inject(AgentStore);
  @ViewChild('trigger', { read: ElementRef }) private trigger?: ElementRef<HTMLButtonElement>;

  /** Emits after the user picked a different assistant. */
  @Output() readonly picked = new EventEmitter<AgentReference>();

  readonly options = computed(() => assistantOptions(this.agentStore.agents()));
  readonly selectedProfileId = computed(() => this.store.selected().agent?.profileId || BUILT_IN_AURA_AGENT_PROFILE_ID);
  readonly currentName = computed(() => this.store.selectedAgent().displayName || 'Aura');
  readonly state = computed<'loading' | 'error' | 'ready'>(() => {
    if (this.agentStore.loadFailed()) return 'error';
    if (this.agentStore.loading() && this.agentStore.agents().length === 0) return 'loading';
    return 'ready';
  });
  readonly onlyDefault = computed(() => !this.options().some((option) => !option.builtIn));

  pick(option: AssistantOption): void {
    if (!option.ref || option.turnedOff || option.profileId === this.selectedProfileId()) return;
    this.store.requestAgent(option.ref);
    this.picked.emit(option.ref);
  }

  retry(): void { void this.agentStore.load(); }

  /** Opens the menu from outside, for example from a "Pick another" banner. */
  open(): void {
    const button = this.trigger?.nativeElement;
    if (!button) return;
    button.focus();
    // Wait a tick so the click that asked for this doesn't count as an outside click and close it.
    setTimeout(() => { if (button.getAttribute('aria-expanded') !== 'true') button.click(); });
  }
}
