import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  AuraInputDirective, AuraPreferencesService, AuraToastService, ButtonComponent, DialogComponent, FieldComponent, IconComponent,
  NoPermissionComponent, StatusMessageComponent,
} from '@aura/shared/ui';
import { PersonaStore } from '@aura/aura/interaction/personas';
import type { AgentDraft, InitialAgentMemoryPolicy, ToolGrant } from './agent-models';
import { AgentStore } from './agent-store';
import { AssistantFrameComponent } from './assistant-frame.component';
import { AssistantPersonalityPickerComponent, toPersonalityOption } from './assistant-personality-picker.component';
import { AgentCreateMemoryComponent } from './agent-create-memory.component';
import { AgentCreateToolsComponent } from './agent-create-tools.component';
import {
  AGENT_INSTRUCTIONS_MAX, AGENT_NAME_MAX, AGENT_PURPOSE_MAX, discardMessage, firstInvalidField, isAgentDraftDirty, validateAgentDraft,
  type AgentCreateErrors, type AgentCreateField,
} from './agent-create-form';
import type { AgentCreateLeaveCheck } from './agent-create-guard';
import { assistantSignInUrl } from './assistant-sign-in';

const blankDraft = (): AgentDraft => ({ displayName: '', purpose: '', behavioralInstructions: '', personaRevisionId: '' });
const FIELD_IDS: Readonly<Record<AgentCreateField, string>> = {
  displayName: 'agent-create-name',
  purpose: 'agent-create-purpose',
  personaRevisionId: '',
  behavioralInstructions: 'agent-create-instructions',
};
/** Query parameter the New personality page adds when it returns here (`/agents/new?personality=<revisionId>`). */
export const AGENT_CREATE_PICKED_PERSONALITY_PARAM = 'personality';

/** New assistant (/agents/new): one-page form with a personality picker and an Advanced disclosure. */
@Component({
  selector: 'aura-agent-create-page',
  standalone: true,
  imports: [
    AgentCreateMemoryComponent, AgentCreateToolsComponent, AssistantFrameComponent, AssistantPersonalityPickerComponent, AuraInputDirective,
    ButtonComponent, DialogComponent, FieldComponent, IconComponent, NoPermissionComponent, StatusMessageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-assistant-frame [showSections]="false">
      <div assistantTitle>
        <h2 class="title">New assistant</h2>
        <p class="lede">Make a helper for one job. You can change everything later.</p>
      </div>

      <div class="column">
        @if (authError() === 401) {
          <aura-status-message tone="danger" title="Your session ended" live="assertive">
            <span class="banner-row"><span>Sign in again to create assistants.</span><a auraButton size="sm" variant="primary" [href]="signInUrl">Sign in again</a></span>
          </aura-status-message>
        } @else if (authError() === 403) {
          <aura-no-permission action="create assistants" [compact]="true" [headingLevel]="3" />
        }
        @if (pickedName()) {
          <aura-status-message tone="success" [dismissible]="true" (dismissed)="pickedRevisionId.set('')">Saved {{ pickedName() }} and picked it.</aura-status-message>
        } @else if (showRestored()) {
          <aura-status-message tone="info" title="We kept your draft from earlier" [dismissible]="true" (dismissed)="showRestored.set(false)">
            <span class="banner-row"><span>{{ draft().displayName.trim() || 'Your new assistant' }} is still here.</span><button auraButton type="button" size="sm" (click)="startOver()">Start over</button></span>
          </aura-status-message>
        }
        @if (createError(); as failure) {
          <aura-status-message id="agent-create-error" tabindex="-1" tone="danger" [title]="errorTitle(failure.name)" live="assertive">
            <span class="banner-row"><span>Everything you typed is kept.@if (prefs.showTechnicalDetails() && failure.detail) { <span class="detail">{{ failure.detail }}</span> }</span><button auraButton type="button" size="sm" icon="refresh" [busy]="saving()" (click)="save()">Try again</button></span>
          </aura-status-message>
        }

        <form class="aura-card form" novalidate aria-labelledby="agent-create-form-title" (submit)="onSubmit($event)">
          <h3 id="agent-create-form-title" class="sr-only">New assistant details</h3>
          <aura-field label="Name" for="agent-create-name" [error]="errors().displayName">
            <input auraInput id="agent-create-name" name="displayName" autocomplete="off" [attr.maxlength]="nameMax" [value]="draft().displayName" [readOnly]="saving()" [disabled]="locked()" #name (input)="patch({ displayName: name.value })" />
          </aura-field>
          <aura-field label="What it's for" for="agent-create-purpose" help="One sentence. Shown on its card and in the assistant picker." [error]="errors().purpose">
            <input auraInput id="agent-create-purpose" name="purpose" autocomplete="off" [attr.maxlength]="purposeMax" [value]="draft().purpose" [readOnly]="saving()" [disabled]="locked()" #purpose (input)="patch({ purpose: purpose.value })" />
          </aura-field>
          <aura-assistant-personality-picker [value]="draft().personaRevisionId" [disabled]="locked()" returnTo="/agents/new" [error]="errors().personaRevisionId ?? ''"
            emptyMessage="Create one first. It sets how this assistant talks." (valueChange)="patch({ personaRevisionId: $event })" />
          <aura-field label="Instructions" for="agent-create-instructions" help="Tell it how to do its job, in your own words. The box grows as you type." [error]="errors().behavioralInstructions">
            <textarea auraInput id="agent-create-instructions" name="instructions" rows="5" class="grow-box" [attr.maxlength]="instructionsMax" [value]="draft().behavioralInstructions" [readOnly]="saving()" [disabled]="locked()" #instructions (input)="patch({ behavioralInstructions: instructions.value }); autosize(instructions)"></textarea>
            @if (instructionsCount()) { <span class="count">{{ instructionsCount() }}</span> }
          </aura-field>

          <details class="advanced" [open]="advancedOpen()" #advanced (toggle)="advancedOpen.set(advanced.open)">
            <summary><aura-icon name="chevron-right" [size]="16" class="caret" />Advanced: what it can use and remember</summary>
            <div class="advanced-body">
              <aura-agent-create-tools [grants]="draft().initialToolGrants" [disabled]="locked()" (grantsChange)="setGrants($event)" />
              <aura-agent-create-memory [policy]="draft().initialMemoryPolicy" [assistantName]="draft().displayName" [disabled]="locked()" (policyChange)="setMemory($event)" (validChange)="memoryValid.set($event)" />
            </div>
          </details>

          <div class="foot">
            <p class="meta">@if (dirty()) { Draft kept until you reload Aura }</p>
            <div class="actions">
              <button auraButton type="button" variant="ghost" [disabled]="saving()" (click)="cancel()">Cancel</button>
              <button auraButton type="submit" variant="primary" [busy]="saving()" [disabled]="authError() !== null">{{ saving() ? 'Creating…' : 'Create assistant' }}</button>
            </div>
          </div>
        </form>
      </div>
    </aura-assistant-frame>

    <aura-dialog [open]="discardOpen()" title="Discard this new assistant?" role="alertdialog" size="sm" (closed)="keepEditing()">
      <p class="dialog-copy">{{ discardCopy() }}</p>
      <div dialogActions>
        <button auraButton type="button" (click)="keepEditing()">Keep editing</button>
        <button auraButton type="button" variant="danger" (click)="discard()">Discard</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; }
    .title { font: var(--text-section); margin: 0; }
    .lede { color: var(--text-muted); margin: 4px 0 0; max-width: 65ch; }
    .column { display: flex; flex-direction: column; gap: 16px; max-width: 760px; width: 100%; }
    .form { display: flex; flex-direction: column; gap: 20px; }
    .banner-row { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 16px; justify-content: space-between; }
    .detail { color: var(--text-muted); display: block; font: var(--text-meta); overflow-wrap: anywhere; }
    .grow-box { line-height: 1.5; max-height: calc(12 * 1.5em + 22px); min-height: calc(5 * 1.5em + 22px); overflow-y: auto; resize: vertical; }
    .count { align-self: flex-end; color: var(--text-muted); font: var(--text-meta); font-variant-numeric: tabular-nums; }
    .advanced { border-top: 1px solid var(--border); padding-top: 16px; }
    .advanced summary { align-items: center; border-radius: var(--r-sm); cursor: pointer; display: inline-flex; font: var(--text-label); gap: 8px; list-style: none; min-height: 32px; }
    .advanced summary::-webkit-details-marker { display: none; }
    .advanced summary:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    .caret { color: var(--text-muted); transition: transform .15s ease-out; }
    .advanced[open] .caret { transform: rotate(90deg); }
    .advanced-body { display: flex; flex-direction: column; gap: 24px; padding-top: 16px; }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; padding-top: 16px; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
    .dialog-copy { color: var(--text-muted); margin: 0; overflow-wrap: anywhere; }
    @media (prefers-reduced-motion: reduce) { .caret { transition: none; } }
    @media (max-width: 760px) { .actions { width: 100%; } .actions button { flex: 1 1 auto; } }
  `],
})
export class AgentCreatePageComponent implements AfterViewInit, AgentCreateLeaveCheck {
  readonly store = inject(AgentStore);
  readonly personaStore = inject(PersonaStore);
  readonly prefs = inject(AuraPreferencesService);
  private readonly toast = inject(AuraToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  @ViewChild('instructions') private instructionsRef?: ElementRef<HTMLTextAreaElement>;
  @ViewChild(AgentCreateMemoryComponent) private memorySection?: AgentCreateMemoryComponent;

  readonly signInUrl = assistantSignInUrl('/agents/new');
  readonly nameMax = AGENT_NAME_MAX;
  readonly purposeMax = AGENT_PURPOSE_MAX;
  readonly instructionsMax = AGENT_INSTRUCTIONS_MAX;

  readonly draft = signal<AgentDraft>({ ...this.store.builderDraft() });
  readonly submitted = signal(false);
  readonly saving = signal(false);
  readonly memoryValid = signal(true);
  readonly createError = signal<{ name: string; detail: string } | null>(null);
  readonly authError = signal<401 | 403 | null>(null);
  readonly discardOpen = signal(false);
  readonly advancedOpen = signal(Boolean(this.draft().initialToolGrants?.length || this.draft().initialMemoryPolicy));
  readonly pickedRevisionId = signal('');
  readonly showRestored = signal(false);

  /** Nothing can be changed after the session ended or creating was refused (401/403). While saving, text fields are only read-only so focus stays put. */
  readonly locked = computed(() => this.authError() !== null);
  readonly dirty = computed(() => isAgentDraftDirty(this.draft()));
  readonly errors = computed<AgentCreateErrors>(() => (this.submitted() ? validateAgentDraft(this.draft()) : {}));
  readonly discardCopy = computed(() => discardMessage(this.draft()));
  readonly instructionsCount = computed(() => {
    const length = this.draft().behavioralInstructions.length;
    return length ? `${length.toLocaleString('en')} ${length === 1 ? 'character' : 'characters'}` : '';
  });
  readonly pickedName = computed(() => {
    const id = this.pickedRevisionId();
    if (!id) return '';
    const persona = this.personaStore.personas().find((item) => item.currentRevisionId === id || item.revisions.some((revision) => revision.id === id));
    return persona ? toPersonalityOption(persona).name : '';
  });

  private leaving = false;
  private discarded = false;
  private pendingLeave: ((leave: boolean) => void) | null = null;
  private readonly initialResetEpoch = this.store.resetEpoch();

  constructor() {
    const picked = this.route.snapshot.queryParamMap.get(AGENT_CREATE_PICKED_PERSONALITY_PARAM);
    if (picked) {
      this.patch({ personaRevisionId: picked });
      this.pickedRevisionId.set(picked);
      // Drop the one-time parameter after this navigation settles.
      setTimeout(() => void this.router.navigate([], { relativeTo: this.route, queryParams: { [AGENT_CREATE_PICKED_PERSONALITY_PARAM]: null }, queryParamsHandling: 'merge', replaceUrl: true }));
    } else {
      this.showRestored.set(this.dirty());
    }
    // Session reset (401/403 anywhere): drop the draft like the store does and stop blocking navigation.
    effect(() => {
      if (this.store.resetEpoch() === this.initialResetEpoch) return;
      this.draft.set({ ...this.store.builderDraft() });
      this.submitted.set(false);
      this.saving.set(false);
      this.showRestored.set(false);
      this.discardOpen.set(false);
      this.leaving = true;
      // A leave that was waiting on the discard dialog may go ahead: the session ended.
      this.pendingLeave?.(true);
      this.pendingLeave = null;
    });
  }

  ngAfterViewInit(): void { if (this.instructionsRef) this.autosize(this.instructionsRef.nativeElement); }

  patch(change: Partial<AgentDraft>): void {
    this.draft.update((draft) => ({ ...draft, ...change }));
    this.store.setBuilderDraft(this.draft());
    this.createError.set(null);
  }

  setGrants(grants: ReadonlyArray<ToolGrant> | undefined): void { this.patch({ initialToolGrants: grants }); }
  setMemory(policy: InitialAgentMemoryPolicy | undefined): void { this.patch({ initialMemoryPolicy: policy }); }

  autosize(element: HTMLTextAreaElement): void {
    element.style.height = 'auto';
    if (element.scrollHeight) element.style.height = `${element.scrollHeight + 2}px`;
  }

  errorTitle(name: string): string { return name ? `We couldn't create ${name}` : "We couldn't create this assistant"; }

  onSubmit(event: Event): void { event.preventDefault(); void this.save(); }

  async save(): Promise<void> {
    if (this.saving() || this.authError() !== null) return;
    this.submitted.set(true);
    const draft = this.draft();
    const invalid = firstInvalidField(validateAgentDraft(draft));
    if (invalid) { this.focusField(invalid); return; }
    if (!this.memoryValid()) { this.advancedOpen.set(true); this.memorySection?.reveal(); this.focusSelector('aura-agent-create-memory [aria-invalid="true"]'); return; }
    this.saving.set(true);
    this.createError.set(null);
    this.authError.set(null);
    const knownIds = new Set(this.store.agents().map((agent) => agent.id));
    const epoch = this.store.resetEpoch();
    this.store.setBuilderDraft(draft);
    const created = await this.store.create(draft);
    this.saving.set(false);
    const name = draft.displayName.trim();
    if (created) {
      const profile = this.store.agents().find((agent) => !knownIds.has(agent.id));
      this.store.resetBuilderDraft();
      this.leaving = true;
      // Discarded while the request was in flight: it exists now, but don't pull the person back to it.
      if (this.discarded) { this.toast.show({ message: `${name} was created anyway. Find it in All assistants.`, tone: 'neutral' }); return; }
      // No link opens a chat with a given assistant yet, so the next step stays text.
      this.toast.show({ message: `${name} is ready. Pick it in any new chat.`, tone: 'success' });
      await this.router.navigate(profile ? ['/agents', profile.id] : ['/agents']);
      return;
    }
    const status = this.store.lastFailureStatus();
    if (status === 401 || status === 403) { this.authError.set(status); return; }
    if (this.store.resetEpoch() !== epoch) return;
    this.createError.set({ name, detail: this.store.notice() ?? '' });
    this.focusSelector('#agent-create-error');
  }

  startOver(): void {
    const previous = this.draft();
    this.resetForm();
    this.toast.undo('Started over.', () => { this.draft.set(previous); this.store.setBuilderDraft(previous); this.restoreTextareaHeight(); });
    this.focusSelector('#agent-create-name');
  }

  cancel(): void {
    if (!this.dirty()) { void this.router.navigate(['/agents']); return; }
    this.pendingLeave = null;
    this.discardOpen.set(true);
  }

  canLeave(nextUrl?: string): boolean | Promise<boolean> {
    if (this.saving()) return false;
    if (this.leaving || !this.dirty() || nextUrl?.startsWith('/personas/new')) return true;
    this.discardOpen.set(true);
    return new Promise<boolean>((resolve) => { this.pendingLeave = resolve; });
  }

  keepEditing(): void {
    this.discardOpen.set(false);
    this.pendingLeave?.(false);
    this.pendingLeave = null;
  }

  discard(): void {
    const snapshot = this.draft();
    const pending = this.pendingLeave;
    this.pendingLeave = null;
    this.store.resetBuilderDraft();
    this.leaving = true;
    this.discarded = true;
    this.discardOpen.set(false);
    this.toast.show({ message: 'Discarded the new assistant.', actionLabel: 'Undo', action: () => { this.store.setBuilderDraft(snapshot); void this.router.navigate(['/agents/new']); } });
    if (pending) pending(true);
    else void this.router.navigate(['/agents']);
  }

  private resetForm(): void {
    this.store.resetBuilderDraft();
    this.draft.set(blankDraft());
    this.submitted.set(false);
    this.createError.set(null);
    this.showRestored.set(false);
    this.memoryValid.set(true);
    this.restoreTextareaHeight();
  }

  private restoreTextareaHeight(): void { queueMicrotask(() => { if (this.instructionsRef) this.autosize(this.instructionsRef.nativeElement); }); }

  private focusField(field: AgentCreateField): void {
    const id = FIELD_IDS[field];
    // The picker's first control: the trigger, or "Create a personality" / "Try again" in its empty or error state.
    this.focusSelector(id ? `#${id}` : 'aura-assistant-personality-picker button, aura-assistant-personality-picker a');
  }

  private focusSelector(selector: string): void {
    setTimeout(() => (this.host.nativeElement.querySelector(selector) as HTMLElement | null)?.focus());
  }
}
