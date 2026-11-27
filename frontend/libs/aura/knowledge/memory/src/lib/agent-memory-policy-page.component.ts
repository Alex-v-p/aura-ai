import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import type { AgentMemoryPolicy } from '@aura/aura-api-client';
import { AgentStore, AssistantFrameComponent, type AgentProfile } from '@aura/aura/interaction/agents';
import {
  AuraToastService, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, NoPermissionComponent, PillComponent, SkeletonComponent,
  StatusMessageComponent, TruncateComponent,
} from '@aura/shared/ui';
import type { FallbackAssistantOption } from './agent-memory-policy-fallback-picker.component';
import { AgentMemoryPolicyFormComponent } from './agent-memory-policy-form.component';
import {
  createPolicyBody, formFromPolicy, hasFormErrors, nextExpectedRevision, sameMemoryPolicyForm, validateMemoryPolicyForm,
  versionsNewestFirst, type MemoryPolicyForm,
} from './agent-memory-policy-levels';
import { AgentMemoryPolicyVersionsComponent } from './agent-memory-policy-versions.component';
import { memoryCurrentReturnPath, memorySignInUrl } from './memory-sign-in';
import { MemoryStore } from './memory-store';

interface PolicySnapshot { readonly policies: ReadonlyArray<AgentMemoryPolicy>; readonly attachedId: string | null; }
interface SaveFailure { readonly title: string; readonly message: string; readonly action: 'save' | 'reload'; readonly label: string; }

const DEFAULTS_KEY = '__defaults__';

function purposeOf(agent: AgentProfile): string {
  return agent.revisions.find((revision) => revision.revisionId === agent.currentRevisionId)?.purpose ?? agent.revisions.at(-1)?.purpose ?? '';
}

/**
 * Assistant › What it remembers (/agents/:id/memory; ASST-16 to ASST-19, MEM-28, MEM-29).
 * Save creates a new memory policy revision and then attaches it; Earlier versions re-attach one.
 */
@Component({
  selector: 'aura-agent-memory-policy-page',
  standalone: true,
  imports: [
    AgentMemoryPolicyFormComponent, AgentMemoryPolicyVersionsComponent, AssistantFrameComponent, ButtonComponent, CardComponent, DialogComponent,
    EmptyStateComponent, NoPermissionComponent, PillComponent, RouterLink, SkeletonComponent, StatusMessageComponent, TruncateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-assistant-frame [agentId]="agentId()" active="memory" [showSections]="auth() === null && !notFound()">
      <div assistantTitle class="title">
        @if (agent(); as profile) {
          <h2><aura-truncate [text]="profile.displayName" /></h2>
          <aura-pill [tone]="profile.status === 'active' ? 'success' : 'neutral'">{{ profile.status === 'active' ? 'Turned on' : 'Turned off' }}</aura-pill>
        } @else if (agents.loading()) {
          <aura-skeleton width="12rem" height="24px" /><span class="sr-only" role="status">Loading assistant…</span>
        } @else if (!notFound()) { <h2>This assistant</h2> }
      </div>

      @if (auth() === 401) {
        <aura-status-message tone="warning" title="Your session ended" live="assertive">
          <p class="banner-text">Sign in again to see what this assistant remembers. Nothing was changed.</p>
          <a auraButton variant="primary" size="sm" [href]="signInUrl()">Sign in again</a>
        </aura-status-message>
      } @else if (auth() === 403) {
        <aura-no-permission action="change what this assistant remembers" message="Only the owner can change what assistants remember." />
      } @else if (notFound()) {
        <aura-empty-state icon="search" title="We can't find this assistant" message="It may have been deleted, or the link is wrong.">
          <a auraButton routerLink="/agents" icon="arrow-left">Back to Assistants</a>
        </aura-empty-state>
      } @else {
        <div class="layout">
          <aura-card>
            <form class="form" aria-labelledby="amp-title" novalidate (submit)="$event.preventDefault(); save()">
              <div class="head">
                <h3 id="amp-title">What it remembers</h3>
                <p class="meta">Saved memories {{ agentName() }} can bring into its answers.</p>
              </div>
              @if (loadState() === 'error') {
                <aura-status-message tone="danger" title="Couldn't load memory settings" live="assertive">
                  <p class="banner-text">{{ ready() ? 'Your choices are still here. Saving waits until the settings load.' : 'Nothing was changed.' }}</p>
                  <button auraButton type="button" size="sm" (click)="reload()">Try again</button>
                </aura-status-message>
              }
              @if (saveFailure(); as failure) {
                <aura-status-message tone="danger" [title]="failure.title" live="assertive">
                  <p class="banner-text">{{ failure.message }}</p>
                  <button auraButton type="button" size="sm" [busy]="saving()" (click)="failure.action === 'reload' ? reload() : save()">{{ failure.label }}</button>
                </aura-status-message>
              }
              @if (ready() && !current()) {
                <aura-status-message tone="info" title="Using Aura's starting settings" live="off">
                  Nothing has been saved for {{ agentName() }} yet. Change anything and press Save.
                </aura-status-message>
              }
              <div [attr.aria-busy]="initialLoading() ? 'true' : null">
                <aura-agent-memory-policy-form [form]="form()" [errors]="errors()" [agentName]="agentName()" [disabled]="initialLoading()"
                  [fallbackAssistants]="fallbackOptions()" [fallbackNames]="names()" [agentsLoading]="agents.loading()" [agentsFailed]="agents.loadFailed()"
                  [reveal]="reveal()" (patch)="patch($event)" (retryAgents)="agents.load()" />
              </div>
              @if (form().recallMode === 'off' && !initialLoading()) {
                <p class="off-note"><b>Remembering is off for {{ agentName() }}.</b> Finished chats can still suggest new memories for you to review in <a routerLink="/memory/candidates">Memory › To review</a>.</p>
              }
              <div class="foot">
                @if (initialLoading()) { <p class="meta" role="status">Loading current settings…</p> }
                @else { <p class="meta">Saving keeps the old setup under Earlier versions.</p> }
                <div class="buttons">
                  <button auraButton type="button" variant="ghost" [disabled]="!dirty() || saving()" (click)="cancel()">Cancel</button>
                  <button auraButton type="submit" variant="primary" [busy]="saving()" [disabled]="!canSave()">Save</button>
                </div>
              </div>
            </form>
          </aura-card>
          <aura-card>
            <aura-agent-memory-policy-versions [versions]="versions()" [currentId]="current()?.id ?? null" [loading]="initialLoading()"
              [busyId]="switching()" [failedId]="switchFailed()" [nameOf]="nameOf" (use)="requestVersion($event)" />
          </aura-card>
        </div>
      }
    </aura-assistant-frame>
    <aura-dialog [open]="confirmVersion() !== null" [title]="'Use version ' + (confirmVersion()?.revision ?? '') + '?'" size="sm"
      description="Your unsaved changes on this page will be lost." (closed)="confirmVersion.set(null)">
      <div dialogActions>
        <button auraButton type="button" variant="ghost" (click)="confirmVersion.set(null)">Keep editing</button>
        <button auraButton type="button" variant="primary" (click)="confirmUse()">Use version {{ confirmVersion()?.revision }}</button>
      </div>
    </aura-dialog>
  `,
  styles: [`
    :host { display: block; }
    .title { align-items: center; display: flex; flex-wrap: wrap; gap: 8px 12px; min-width: 0; }
    .title h2 { font: var(--text-section); margin: 0; max-width: 100%; min-width: 0; }
    .layout { align-items: start; display: grid; gap: 24px; grid-template-columns: minmax(0, 1fr); }
    @media (min-width: 1100px) { .layout { grid-template-columns: minmax(0, 1fr) 320px; } }
    .form { display: flex; flex-direction: column; gap: 20px; min-width: 0; }
    .head h3 { font: var(--text-section); margin: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 4px 0 0; }
    .banner-text { margin: 0 0 8px; }
    .off-note { background: var(--surface-subtle); border-radius: var(--r-sm); color: var(--text); font: var(--text-meta); margin: 0; padding: 12px 14px; }
    .off-note a { color: var(--accent-text); font-weight: 600; }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: 12px; justify-content: space-between; padding-top: 16px; }
    .foot .meta { margin: 0; }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; margin-left: auto; }
    .sr-only { border: 0; clip: rect(0 0 0 0); height: 1px; margin: -1px; overflow: hidden; padding: 0; position: absolute; white-space: nowrap; width: 1px; }
  `],
})
export class AgentMemoryPolicyPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly toast = inject(AuraToastService);
  readonly store = inject(MemoryStore);
  readonly agents = inject(AgentStore);

  readonly agentId = signal('');
  readonly loadState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly snapshot = signal<PolicySnapshot | null>(null);
  readonly form = signal<MemoryPolicyForm>(formFromPolicy(null));
  readonly baseline = signal<MemoryPolicyForm>(formFromPolicy(null));
  readonly saving = signal(false);
  readonly saveFailure = signal<SaveFailure | null>(null);
  readonly switching = signal<string | null>(null);
  readonly switchFailed = signal<string | null>(null);
  readonly confirmVersion = signal<AgentMemoryPolicy | null>(null);
  readonly reveal = signal(0);
  readonly auth = signal<401 | 403 | null>(null);

  readonly agent = computed(() => this.agents.agents().find((agent) => agent.id === this.agentId()) ?? null);
  /** The assistant list loaded fine but has no assistant with this id. */
  readonly notFound = computed(() => this.agentId() !== '' && !this.agents.loading() && !this.agents.loadFailed() && this.agent() === null);
  readonly agentName = computed(() => this.agent()?.displayName ?? 'this assistant');
  readonly names = computed<Readonly<Record<string, string>>>(() => Object.fromEntries(this.agents.agents().map((agent) => [agent.id, agent.displayName])));
  readonly fallbackOptions = computed<ReadonlyArray<FallbackAssistantOption>>(() => this.agents.agents()
    .filter((agent) => agent.id !== this.agentId())
    .map((agent) => ({ id: agent.id, name: agent.displayName, detail: agent.status === 'disabled' ? 'Turned off · its memories can still be read' : purposeOf(agent) }))
    .sort((a, b) => a.name.localeCompare(b.name)));
  readonly versions = computed(() => versionsNewestFirst(this.snapshot()?.policies ?? []));
  readonly current = computed(() => { const snap = this.snapshot(); return snap?.policies.find((policy) => policy.id === snap.attachedId) ?? null; });
  readonly ready = computed(() => this.snapshot() !== null);
  readonly initialLoading = computed(() => !this.ready() && this.loadState() !== 'error');
  readonly errors = computed(() => validateMemoryPolicyForm(this.form()));
  readonly dirty = computed(() => !sameMemoryPolicyForm(this.form(), this.baseline()));
  /** Saving an unchanged form would only add a duplicate version; the starting settings can always be saved. */
  readonly canSave = computed(() => this.ready() && this.loadState() === 'ready' && !this.saving() && this.switching() === null && (this.dirty() || this.current() === null));
  readonly nameOf = (id: string): string => this.names()[id] ?? 'another assistant';

  private hydratedKey: string | null = null;
  private pendingAttach: AgentMemoryPolicy | null = null;
  private readonly initialEpoch = this.store.resetEpoch();

  constructor() {
    effect(() => {
      if (this.store.resetEpoch() > this.initialEpoch) untracked(() => this.onSessionReset());
    });
    effect(() => {
      const id = this.agentId();
      if (!id || !this.store.policiesLoaded() || this.store.loadedPolicyAgentId() !== id) return;
      const snap: PolicySnapshot = { policies: this.store.policies(), attachedId: this.store.attachedPolicyRevisionId() };
      untracked(() => { this.snapshot.set(snap); this.hydrate(snap); });
    });
    this.route.paramMap.pipe(takeUntilDestroyed(inject(DestroyRef))).subscribe((params) => {
      const next = params.get('id') ?? '';
      if (next === this.agentId()) return;
      this.clearLocalState();
      this.agentId.set(next);
      void this.load();
    });
  }

  signInUrl(): string { return memorySignInUrl(memoryCurrentReturnPath()); }

  patch(change: Partial<MemoryPolicyForm>): void { this.form.update((form) => ({ ...form, ...change })); }
  cancel(): void { this.form.set(this.baseline()); this.saveFailure.set(null); }
  reload(): void { this.saveFailure.set(null); void this.load(); }

  async save(): Promise<void> {
    if (!this.canSave()) return;
    if (hasFormErrors(this.errors())) { this.reveal.update((value) => value + 1); setTimeout(() => this.focusFirstInvalid()); return; }
    const id = this.agentId();
    const previous = this.current();
    this.saving.set(true);
    this.saveFailure.set(null);
    try {
      let created = this.pendingAttach && sameMemoryPolicyForm(formFromPolicy(this.pendingAttach), this.form()) ? this.pendingAttach : null;
      if (!created) {
        const before = new Set(this.store.policies().map((policy) => policy.id));
        const ok = await this.store.createPolicy(id, createPolicyBody(this.form(), nextExpectedRevision(this.store.policies())));
        if (!this.stillHere(id)) return;
        created = ok ? this.store.policies().find((policy) => !before.has(policy.id)) ?? null : null;
        if (!created) { this.saveFailure.set(this.failure(null)); return; }
        this.pendingAttach = created;
      }
      const attached = await this.store.attachPolicy(id, created.id);
      if (!this.stillHere(id)) return;
      if (!attached) { this.saveFailure.set(this.failure(created.revision)); return; }
      this.pendingAttach = null;
      this.toast.show({
        message: `Saved. New chats with ${this.agentName()} use this.`, tone: 'success',
        ...(previous ? { actionLabel: 'Undo', action: () => this.requestVersion(previous) } : {}),
      });
    } finally {
      this.saving.set(false);
    }
  }

  /** "Use this version" (and Undo): asks first when there are unsaved edits, because switching loads that version's settings. */
  requestVersion(policy: AgentMemoryPolicy): void {
    if (policy.id === this.current()?.id) return;
    if (this.dirty()) { this.confirmVersion.set(policy); return; }
    void this.useVersion(policy);
  }

  confirmUse(): void {
    const policy = this.confirmVersion();
    this.confirmVersion.set(null);
    if (!policy) return;
    this.form.set(this.baseline());
    void this.useVersion(policy);
  }

  async useVersion(policy: AgentMemoryPolicy): Promise<void> {
    if (this.switching() !== null || this.saving() || this.loadState() !== 'ready') return;
    const id = this.agentId();
    const previous = this.current();
    this.switching.set(policy.id);
    this.switchFailed.set(null);
    const ok = await this.store.attachPolicy(id, policy.id);
    this.switching.set(null);
    if (!this.stillHere(id)) return;
    if (!ok) { this.switchFailed.set(policy.id); return; }
    this.toast.show({
      message: `Now using version ${policy.revision}.`, tone: 'success',
      ...(previous && previous.id !== policy.id ? { actionLabel: 'Undo', action: () => this.requestVersion(previous) } : {}),
    });
  }

  private async load(): Promise<void> {
    const id = this.agentId();
    if (!id) return;
    this.loadState.set('loading');
    await this.store.loadPolicies(id);
    if (!this.stillHere(id)) return;
    this.loadState.set(this.store.policiesLoaded() && this.store.loadedPolicyAgentId() === id ? 'ready' : 'error');
  }

  private stillHere(id: string): boolean { return id === this.agentId() && this.auth() === null; }

  private failure(createdRevision: number | null): SaveFailure {
    if (this.store.lastErrorStatus() === 409) {
      return { title: 'These settings changed somewhere else', message: 'Your choices are still here. Reload the latest settings, then press Save again.', action: 'reload', label: 'Reload settings' };
    }
    if (createdRevision !== null) {
      return { title: "Couldn't start using the new settings", message: `They were kept as version ${createdRevision}, but ${this.agentName()} still uses the old ones. Your choices are still here.`, action: 'save', label: 'Try again' };
    }
    return { title: "Couldn't save memory settings", message: 'Your choices are still here.', action: 'save', label: 'Try again' };
  }

  /** A newly attached version becomes the baseline; unsaved edits stay in the form (they are only replaced when nothing was changed). */
  private hydrate(snap: PolicySnapshot): void {
    const current = snap.policies.find((policy) => policy.id === snap.attachedId) ?? null;
    const key = current?.id ?? DEFAULTS_KEY;
    if (key === this.hydratedKey) return;
    this.hydratedKey = key;
    const next = formFromPolicy(current);
    if (!this.dirty()) this.form.set(next);
    this.baseline.set(next);
  }

  private onSessionReset(): void {
    const status = this.store.lastErrorStatus();
    this.clearLocalState();
    if (status === 401 || status === 403) { this.auth.set(status); return; }
    // Another area reset the session without an auth failure here: load fresh settings instead of showing stale ones.
    this.auth.set(null);
    void this.load();
  }

  private clearLocalState(): void {
    const defaults = formFromPolicy(null);
    this.hydratedKey = null;
    this.pendingAttach = null;
    this.snapshot.set(null);
    this.form.set(defaults);
    this.baseline.set(defaults);
    this.loadState.set('loading');
    this.saveFailure.set(null);
    this.switching.set(null);
    this.switchFailed.set(null);
    this.confirmVersion.set(null);
  }

  private focusFirstInvalid(): void { this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(); }
}
