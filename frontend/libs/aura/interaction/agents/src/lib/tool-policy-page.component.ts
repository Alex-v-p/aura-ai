import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import type { AgentToolPolicy, ToolDescriptorSummary } from '@aura/aura-api-client';
import {
  AuraPreferencesService, AuraToastService, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent,
  NoPermissionComponent, PillComponent, SkeletonComponent, StatusMessageComponent, SwitchComponent, TruncateComponent,
} from '@aura/shared/ui';
import { currentRevision, shortDate } from './agent-detail-state';
import type { AgentProfile } from './agent-models';
import { AgentStore } from './agent-store';
import { assistantSignInUrl } from './assistant-sign-in';
import { AssistantFrameComponent } from './assistant-frame.component';
import { ToolPolicyStore } from './tool-policy-store';
import { grantKeys, keysToGrants, limitsInWords, onlyReads, plainTool, sameKeys, savedMessage, technicalToolText } from './tool-policy-plain';
import { ToolPolicyVersionsComponent } from './tool-policy-versions.component';

interface ToolPolicyView {
  readonly catalog: ReadonlyArray<ToolDescriptorSummary>;
  readonly policies: ReadonlyArray<AgentToolPolicy>;
  readonly attachedId: string | null;
}

/** Assistant › What it can use (/agents/:id/tools): ASST-14 toggles + ASST-15 earlier versions. */
@Component({
  selector: 'aura-agent-tool-policy-page',
  standalone: true,
  imports: [
    AssistantFrameComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, NoPermissionComponent, PillComponent,
    RouterLink, SkeletonComponent, StatusMessageComponent, SwitchComponent, ToolPolicyVersionsComponent, TruncateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-assistant-frame [agentId]="agentId()" active="tools" [sectionsLabel]="name()" [showSections]="!blocked()">
      <div assistantTitle>
        @if (!blocked()) {
          @if (agent(); as current) {
            <h2 class="name"><aura-truncate [text]="current.displayName" /></h2>
            @if (lastChanged(); as changed) { <p class="sub">Last changed {{ changed }}</p> }
          } @else if (agentLoading()) {
            <aura-skeleton variant="line" width="14rem" height="28px" /><span class="sr-only">Loading assistant…</span>
          } @else {
            <h2 class="name">Assistant</h2>
          }
        }
      </div>
      <div assistantActions>
        @if (!blocked() && agent(); as current) {
          <aura-pill [tone]="current.status === 'active' ? 'success' : 'neutral'">{{ current.status === 'active' ? 'Turned on' : 'Turned off' }}</aura-pill>
        }
      </div>

      @if (store.authStatus() === 401) {
        <aura-empty-state icon="lock" title="Your session ended" [message]="'Sign in again to see what ' + name() + ' can use. Nothing was changed.'">
          <a auraButton variant="primary" [href]="signInHref()">Sign in again</a>
          <p class="note">You'll come back to this page after signing in.</p>
        </aura-empty-state>
      } @else if (noAccess()) {
        <aura-no-permission action="see what this assistant can use" message="Only the owner can change what assistants can use.">
          <a auraButton routerLink="/agents">Back to Assistants</a>
        </aura-no-permission>
      } @else {
        <div class="layout">
          <aura-card>
            <form class="tools" aria-labelledby="tools-heading" (submit)="onSubmit($event)">
              <div class="head">
                <h3 id="tools-heading">What it can use</h3>
                @if (view(); as v) {
                  <p class="sub">{{ intro(v.catalog) }}</p>
                }
              </div>

              @if (readOnly()) {
                <aura-status-message tone="info" icon="lock">Only the owner can change what assistants can use.</aura-status-message>
              }

              @if (!view() && !store.loadError()) { <p class="sr-only" role="status">Loading what it can use…</p> }
              <div class="body" [attr.aria-busy]="store.loading() ? 'true' : null">
                @if (store.loadError()) {
                  <aura-error-state [headingLevel]="3" [title]="loadErrorTitle()" message="Nothing was changed."
                    [details]="prefs.showTechnicalDetails() ? (store.loadError() ?? '') : ''" (retry)="reload()" />
                } @else if (!view()) {
                  <aura-skeleton variant="row" [count]="2" />
                } @else if (!tools().length) {
                  <aura-empty-state icon="sliders" [headingLevel]="3" title="Nothing available to turn on yet" [message]="emptyMessage()" />
                } @else {
                  <ul class="list">
                    @for (tool of tools(); track tool.key) {
                      <li class="tool">
                        <div class="txt">
                          <span class="tool-name" [id]="'tool-name-' + $index">{{ tool.name }}</span>
                          <aura-truncate class="desc" [text]="tool.description" [lines]="2" />
                          @if (prefs.showTechnicalDetails()) { <span class="tech">{{ tool.technical }}</span> }
                        </div>
                        @if (readOnly()) { <span class="state" aria-hidden="true">{{ selected().has(tool.key) ? 'On' : 'Off' }}</span> }
                        <aura-switch [checked]="selected().has(tool.key)" [disabled]="readOnly() || store.saving()" [labelledBy]="'tool-name-' + $index"
                          (checkedChange)="toggle(tool.key, $event)" />
                      </li>
                    }
                  </ul>

                  @if (onlyReads(view()?.catalog ?? [])) {
                    <aura-status-message tone="info" icon="shield-check" title="Private by design" live="off">
                      What it searches for and what it finds never appear in activity history.
                    </aura-status-message>
                  }

                  <details class="advanced">
                    <summary>Advanced</summary>
                    <dl class="kv">
                      @for (row of limits(); track row.label) { <dt>{{ row.label }}</dt><dd>{{ row.value }}</dd> }
                      @if (prefs.showTechnicalDetails()) {
                        <dt>Current reference</dt><dd class="mono">{{ view()?.attachedId || 'None' }}</dd>
                        <dt>Assistant version</dt><dd class="mono">{{ store.agentVersion() }}</dd>
                      }
                    </dl>
                  </details>
                }
              </div>

              @if (store.saveError(); as saveError) {
                <aura-status-message tone="danger" live="assertive">
                  <span>Couldn't save. Refresh and try again; your choices are kept.</span>
                  @if (prefs.showTechnicalDetails()) { <span class="tech block">{{ saveError }}</span> }
                  <span class="banner-action"><button auraButton size="sm" type="button" icon="refresh" [busy]="store.loading()" (click)="refresh()">Refresh</button></span>
                </aura-status-message>
              }

              @if (showFooter()) {
                <div class="foot">
                  <p class="sub" aria-live="polite">{{ dirty() ? "You have changes that aren't saved yet." : 'Saving keeps the old setup under Earlier versions.' }}</p>
                  <div class="actions">
                    <button auraButton variant="ghost" type="button" [disabled]="!dirty() || store.saving()" (click)="cancel()">Cancel</button>
                    <button auraButton variant="primary" type="submit" [busy]="store.saving()" [disabled]="!dirty() || !view()">{{ store.saving() ? 'Saving…' : 'Save' }}</button>
                  </div>
                </div>
              }
            </form>
          </aura-card>

          @if (!store.loadError()) {
            <aura-tool-policy-versions [agentId]="agentId()" [policies]="view()?.policies ?? []" [catalog]="view()?.catalog ?? []"
              [currentId]="view()?.attachedId ?? null" [loading]="!view()" (retry)="reload()" />
          }
        </div>
      }
    </aura-assistant-frame>
  `,
  styles: [`
    :host { display: block; }
    .name { font: var(--text-section); margin: 0; min-width: 0; }
    .sub { color: var(--text-muted); font: var(--text-meta); margin: var(--space-1) 0 0; }
    .note { color: var(--text-muted); font: var(--text-meta); margin: var(--space-2) 0 0; }
    .layout { align-items: start; display: grid; gap: var(--space-6); grid-template-columns: minmax(0, 1fr) 340px; }
    .tools { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .body { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .head h3 { font: var(--text-card-title); margin: 0; }
    .list { list-style: none; margin: 0; padding: 0; }
    .tool { align-items: flex-start; border-top: 1px solid var(--border); display: flex; gap: var(--space-3); padding: var(--space-3) 0; }
    .tool:first-child { border-top: 0; padding-top: 0; }
    .txt { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }
    .tool-name { font: var(--text-label); }
    .desc { color: var(--text-muted); font: var(--text-meta); }
    .tech { color: var(--text-muted); font-family: var(--font-mono); font-size: 12px; overflow-wrap: anywhere; }
    .tech.block { display: block; margin-top: var(--space-1); }
    .tool aura-switch { flex: 0 0 auto; margin-top: 2px; }
    .state { color: var(--text-muted); font: var(--text-meta); font-weight: 600; margin-top: var(--space-1); }
    .advanced { border: 1px solid var(--border); border-radius: var(--r-sm); }
    .advanced summary { border-radius: var(--r-sm); cursor: pointer; font: var(--text-label); min-height: 24px; padding: var(--space-2) var(--space-3); }
    .advanced[open] summary { border-bottom: 1px solid var(--border); }
    .kv { display: grid; font: var(--text-meta); gap: var(--space-2) var(--space-4); grid-template-columns: minmax(0, 160px) minmax(0, 1fr); margin: 0; padding: var(--space-3); }
    .kv dt { color: var(--text-muted); }
    .kv dd { margin: 0; overflow-wrap: anywhere; }
    .mono { font-family: var(--font-mono); }
    .banner-action { display: block; margin-top: var(--space-2); }
    .foot { align-items: center; border-top: 1px solid var(--border); display: flex; flex-wrap: wrap; gap: var(--space-3); justify-content: space-between; padding-top: var(--space-4); }
    .foot .sub { margin: 0; }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    @media (max-width: 760px) {
      .layout { grid-template-columns: minmax(0, 1fr); }
      .kv { grid-template-columns: minmax(0, 1fr); }
      .kv dd { margin-bottom: var(--space-2); }
    }
  `],
})
export class AgentToolPolicyPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly toast = inject(AuraToastService);
  private readonly agentStore = inject(AgentStore);
  readonly store = inject(ToolPolicyStore);
  readonly prefs = inject(AuraPreferencesService);
  readonly onlyReads = onlyReads;

  readonly agentId = toSignal(this.route.paramMap.pipe(map((params) => params.get('id') ?? '')), { initialValue: this.route.snapshot.paramMap.get('id') ?? '' });
  /** Last profile seen for this assistant, so a store reset doesn't blank the title while it reloads. */
  private readonly lastAgent = signal<AgentProfile | null>(null);
  readonly agent = computed(() => {
    const id = this.agentId();
    const last = this.lastAgent();
    return this.agentStore.find(id) ?? (last?.id === id ? last : undefined);
  });
  readonly agentLoading = computed(() => this.agentStore.loading() || this.agentStore.detailLoading());
  readonly name = computed(() => this.agent()?.displayName || 'This assistant');
  /** Same wording as Basics: "20 Nov" (year only outside the current one), from the current revision. */
  readonly lastChanged = computed(() => {
    const agent = this.agent();
    return (agent && shortDate(currentRevision(agent)?.createdAt)) || null;
  });

  /** What was last shown; kept on screen read-only after a 403 (the store clears itself). */
  private readonly snapshot = signal<ToolPolicyView | null>(null);
  private readonly live = computed<ToolPolicyView | null>(() => this.store.policiesAgentId() === this.agentId() && this.agentId()
    ? { catalog: this.store.catalog(), policies: this.store.policies(), attachedId: this.store.attachedPolicyRevisionId() }
    : null);
  readonly view = computed(() => this.live() ?? (this.store.authStatus() === 403 ? this.snapshot() : null));
  readonly readOnly = computed(() => this.store.authStatus() === 403 && this.view() !== null);
  readonly noAccess = computed(() => this.store.authStatus() === 403 && this.view() === null);
  readonly blocked = computed(() => this.store.authStatus() === 401 || this.noAccess());
  readonly loadErrorTitle = computed(() => `Couldn't load what ${this.name()} can use`);
  readonly emptyMessage = computed(() => `${this.name()} can't use any extra abilities. When Aura adds some, they show up here.`);
  /** Save/Cancel stay visible (disabled) while loading or after a load error; hidden when read-only or nothing is registered. */
  readonly showFooter = computed(() => !this.readOnly() && !(this.view() !== null && this.tools().length === 0 && !this.store.loadError()));

  readonly tools = computed(() => (this.view()?.catalog ?? []).map((tool) => ({ ...plainTool(tool), technical: technicalToolText(tool) })));
  private readonly attached = computed(() => {
    const view = this.view();
    return view?.policies.find((policy) => policy.id === view.attachedId) ?? null;
  });
  readonly limits = computed(() => limitsInWords(this.attached(), this.view()?.catalog ?? []));
  /** Pending choices; null means "follow what is saved". Kept across Refresh and failed saves. */
  readonly draft = signal<ReadonlySet<string> | null>(null);
  private readonly saved = computed(() => grantKeys(this.attached()));
  readonly selected = computed(() => this.draft() ?? this.saved());
  readonly dirty = computed(() => {
    const draft = this.draft();
    return draft !== null && !sameKeys(draft, this.saved());
  });

  private handledEpoch = this.store.resetEpoch();
  private requestedAgentKey = '';

  constructor() {
    effect(() => {
      const id = this.agentId();
      untracked(() => {
        this.draft.set(null);
        this.snapshot.set(null);
        this.store.clearNotice();
        if (!id) return;
        void this.store.load(id);
      });
    });
    effect(() => {
      const found = this.agentStore.find(this.agentId());
      if (found) untracked(() => this.lastAgent.set(found));
    });
    // Fetch the assistant when the list doesn't have it (first visit, or after a session reset
    // emptied AgentStore): once per assistant and reset, never while loading or signed out.
    effect(() => {
      const id = this.agentId();
      const key = `${id}:${this.agentStore.resetEpoch()}`;
      const missing = !this.agentStore.find(id);
      const idle = !this.agentStore.loading() && !this.agentStore.detailLoading();
      const statuses = [this.agentStore.lastFailureStatus(), this.agentStore.detailErrorStatus(), this.store.authStatus()];
      const signedOut = statuses.some((status) => status === 401 || status === 403);
      if (!id || !missing || !idle || signedOut || key === this.requestedAgentKey) return;
      this.requestedAgentKey = key;
      untracked(() => void this.agentStore.loadDetail(id));
    });
    effect(() => { const live = this.live(); if (live) untracked(() => this.snapshot.set(live)); });
    effect(() => {
      const epoch = this.store.resetEpoch();
      if (epoch === this.handledEpoch) return;
      this.handledEpoch = epoch;
      untracked(() => {
        this.draft.set(null);
        if (this.store.authStatus() === 403) return;
        this.snapshot.set(null);
        // Another area reset the session: reload once. Our own 401 sets authStatus and stops here.
        if (this.store.authStatus() === null && this.agentId()) void this.store.load(this.agentId());
      });
    });
  }

  intro(catalog: ReadonlyArray<ToolDescriptorSummary>): string {
    return onlyReads(catalog) ? `${this.name()} can only read. It can't change, send or delete anything.` : `Choose what ${this.name()} can use in its answers.`;
  }

  toggle(key: string, on: boolean): void {
    if (this.readOnly()) return;
    const next = new Set(this.selected());
    if (on) next.add(key); else next.delete(key);
    this.draft.set(next);
  }

  cancel(): void {
    this.draft.set(null);
    this.store.clearNotice();
  }

  onSubmit(event: Event): void {
    event.preventDefault();
    void this.save();
  }

  async save(): Promise<void> {
    if (!this.dirty() || this.readOnly() || this.store.saving()) return;
    const grants = keysToGrants(this.selected());
    const catalog = this.view()?.catalog ?? [];
    const name = this.name();
    const ok = await this.store.createAndAttach(this.agentId(), grants);
    if (!ok) return;
    this.draft.set(null);
    this.toast.show({ message: savedMessage(name, grants, catalog), tone: 'success' });
  }

  /** After a failed save: reload the tab, keep the choices. */
  refresh(): void {
    this.store.clearNotice();
    void this.store.load(this.agentId());
  }

  reload(): void { void this.store.load(this.agentId()); }

  signInHref(): string { return assistantSignInUrl(this.router.url); }
}
