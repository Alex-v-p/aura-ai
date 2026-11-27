import { ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import {
  AuraPreferencesService, AuraToastService, ButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, SwitchComponent, TruncateComponent,
} from '@aura/shared/ui';
import { PersonaStore } from '@aura/aura/interaction/personas';
import type { AgentStatus } from './agent-models';
import { AgentStore } from './agent-store';
import { AssistantFrameComponent } from './assistant-frame.component';
import { AgentHistoryComponent } from './agent-history.component';
import { AgentDetailBasicsComponent } from './agent-detail-basics.component';
import { AgentDetailStatesComponent } from './agent-detail-states.component';
import { AgentDetailStatusPanelComponent } from './agent-detail-status-panel.component';
import { AGENT_DETAIL_PICKED_PERSONALITY_PARAM, agentDetailView, authStatusOf, currentRevision, sectionFromFragment, shortDate } from './agent-detail-state';
import { assistantSignInUrl } from './assistant-sign-in';

/**
 * /agents/:id — the assistant page (ASST-09 to ASST-13, ASST-22, ASST-23). Basics by default,
 * History on #versions. Owns the title row, the Turned on switch with its confirm panel and the
 * turned-off banner, and every page-level state (loading, not found, couldn't load, 401, 403).
 */
@Component({
  selector: 'aura-agent-detail-page',
  standalone: true,
  imports: [
    AgentDetailBasicsComponent, AgentDetailStatesComponent, AgentDetailStatusPanelComponent, AgentHistoryComponent, AssistantFrameComponent,
    ButtonComponent, IconComponent, PillComponent, SkeletonComponent, StatusMessageComponent, SwitchComponent, TruncateComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-assistant-frame [agentId]="profileId()" [active]="section()" [showSections]="view() === 'ready' || view() === 'loading'" [sectionsLabel]="agent()?.displayName ?? ''">
      @if (agent(); as current) {
        <div assistantTitle class="title">
          <span class="avatar" [class.off]="current.status === 'disabled'"><aura-icon name="bot" [size]="24" /></span>
          <div class="title-text">
            <h2 class="name"><aura-truncate [text]="current.displayName" /></h2>
            <p class="meta">{{ meta() }}</p>
          </div>
        </div>
      } @else if (view() === 'loading') {
        <div assistantTitle class="title" aria-hidden="true">
          <aura-skeleton variant="circle" width="48px" height="48px" />
          <div class="title-text skeleton-text"><aura-skeleton width="40%" height="18px" /><aura-skeleton width="30%" height="10px" /></div>
        </div>
      }
      @if (agent(); as current) {
        <div assistantActions class="status-box">
          <aura-switch [checked]="switchChecked()" [label]="current.status === 'active' ? 'Turned on' : 'Turned off'" [disabled]="statusBusy()" (checkedChange)="onSwitch($event)" />
          <aura-pill [tone]="current.status === 'active' ? 'success' : 'neutral'">{{ current.status === 'active' ? 'On' : 'Off' }}</aura-pill>
        </div>
      }
      @if (pending(); as target) {
        <aura-agent-detail-status-panel assistantNotice [name]="agent()?.displayName ?? ''" [target]="target" [busy]="statusBusy()" [error]="statusError()"
          (confirmed)="confirmStatus()" (cancelled)="cancelStatus()" />
      }

      @if (agent(); as current) {
        <div class="panel">
          @if (current.status === 'disabled') {
            <aura-status-message tone="warning" [title]="current.displayName + ' is turned off'">
              <p class="banner-text">Chats and workflows can't use it. Everything it had is kept.</p>
              @if (pending() === null) { <button auraButton size="sm" type="button" class="banner-turn-on" (click)="requestStatus('active', 'banner')">Turn on</button> }
            </aura-status-message>
          }
          @if (section() === 'history') {
            <aura-agent-history [agent]="current" [personaNames]="personaNames()" [loading]="store.detailLoading()" [error]="detailLoadError()" (retry)="reload()" />
          } @else {
            @if (detailLoadError()) {
              <aura-status-message tone="danger" title="Couldn't load the latest details" live="assertive">
                <p class="banner-text">What you see may be out of date. Nothing was changed.</p>
                <button auraButton size="sm" type="button" icon="refresh" (click)="reload()">Try again</button>
              </aura-status-message>
            }
            <aura-agent-detail-basics [agent]="current" [pickedPersonality]="picked()" />
          }
        </div>
      } @else {
        <aura-agent-detail-states [view]="view()" [signInHref]="signInHref" (retry)="reload()" />
      }
    </aura-assistant-frame>
  `,
  styles: [`
    :host { display: block; }
    .title { align-items: center; display: flex; gap: var(--space-4); min-width: 0; }
    .avatar { align-items: center; background: var(--accent-subtle); border-radius: 14px; color: var(--accent-text); display: inline-flex; flex: 0 0 48px; height: 48px; justify-content: center; width: 48px; }
    .avatar.off { background: var(--surface-sunken); color: var(--text-muted); }
    .title-text { display: flex; flex: 1 1 auto; flex-direction: column; gap: var(--space-1); min-width: 0; }
    .skeleton-text { gap: var(--space-2); }
    .name { font: var(--text-section); font-size: 1.5rem; margin: 0; min-width: 0; }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .status-box { align-items: center; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r-sm); display: inline-flex; gap: var(--space-3); min-height: 40px; padding: var(--space-1) var(--space-3); }
    .status-box aura-switch { font-weight: 600; }
    .panel { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .banner-text { margin: 0 0 var(--space-2); }
  `],
})
export class AgentDetailPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly toast = inject(AuraToastService);
  private readonly preferences = inject(AuraPreferencesService);
  readonly store = inject(AgentStore);
  private readonly personaStore = inject(PersonaStore);

  readonly profileId = toSignal(this.route.paramMap.pipe(map((params) => params.get('id') ?? '')), { initialValue: this.route.snapshot.paramMap.get('id') ?? '' });
  readonly section = toSignal(this.route.fragment.pipe(map(sectionFromFragment)), { initialValue: sectionFromFragment(this.route.snapshot.fragment) });
  readonly agent = computed(() => this.store.find(this.profileId()));
  readonly view = computed(() => agentDetailView({
    hasAgent: Boolean(this.agent()),
    listLoading: this.store.loading(),
    listFailed: this.store.loadFailed(),
    detailLoading: this.store.detailLoading(),
    authStatus: this.authStatus(),
    detailStatus: this.store.detailErrorStatus(),
    detailFailed: this.store.detailError() !== null,
  }));
  /** 401/403 the agent store reported itself (any request). */
  readonly authStatus = computed(() => authStatusOf(this.store.errorStatus(), this.store.detailErrorStatus(), this.store.lastFailureStatus()));
  /** A refresh of an assistant that is already shown failed (not a session problem). */
  readonly detailLoadError = computed(() => (this.agent() && !this.store.detailLoading() && this.authStatus() === null ? this.store.detailError() : null));
  readonly meta = computed(() => {
    const agent = this.agent();
    if (!agent) return '';
    const revision = currentRevision(agent);
    const changed = shortDate(revision?.createdAt);
    const parts = [changed ? `Last changed ${changed}` : ''];
    if (this.preferences.showTechnicalDetails() && revision) parts.push(`Version ${revision.revision}`);
    return parts.filter(Boolean).join(' · ');
  });
  readonly personaNames = computed<Readonly<Record<string, string>>>(() => Object.fromEntries(
    this.personaStore.personas().flatMap((persona) => persona.revisions.map((revision) => [revision.id, revision.displayName] as const)),
  ));
  /** Read once from `?personality=` (New personality round trip); the URL is cleaned right away. */
  readonly pickedPersonality = this.route.snapshot.queryParamMap.get(AGENT_DETAIL_PICKED_PERSONALITY_PARAM);
  private readonly pickedFor = this.route.snapshot.paramMap.get('id') ?? '';
  /** Only for the assistant the round trip started from, never after moving to another one. */
  readonly picked = computed(() => (this.profileId() === this.pickedFor ? this.pickedPersonality : null));
  /** Back to exactly this page after signing in, including #versions. */
  get signInHref(): string { return assistantSignInUrl(this.router.url || `/agents/${this.profileId()}`); }
  private handledEpoch = this.store.resetEpoch();

  /** The status the confirm panel would set, or null when it is closed. */
  readonly pending = signal<AgentStatus | null>(null);
  readonly statusBusy = signal(false);
  readonly statusError = signal<string | null>(null);
  /** The switch flips itself on click; this briefly mirrors that before snapping back to the real status. */
  private readonly switchOverride = signal<boolean | null>(null);
  readonly switchChecked = computed(() => this.switchOverride() ?? this.agent()?.status === 'active');
  private returnFocus: 'switch' | 'banner' = 'switch';
  private statusFailed = false;

  constructor() {
    effect(() => {
      const id = this.profileId();
      untracked(() => { this.closePanel(); if (id) void this.store.loadDetail(id); });
    });
    effect(() => {
      const epoch = this.store.resetEpoch();
      if (epoch === this.handledEpoch) return;
      this.handledEpoch = epoch;
      untracked(() => {
        this.closePanel();
        // Another store reset the session (no 401/403 of our own): load this assistant again.
        if (this.authStatus() === null && this.profileId()) { void this.store.load(); void this.store.loadDetail(this.profileId()); }
      });
    });
    if (this.pickedPersonality) {
      setTimeout(() => void this.router.navigate([], {
        relativeTo: this.route, queryParams: { [AGENT_DETAIL_PICKED_PERSONALITY_PARAM]: null }, queryParamsHandling: 'merge', preserveFragment: true, replaceUrl: true,
      }));
    }
  }

  reload(): void {
    if (this.store.loadFailed()) void this.store.load();
    void this.store.retryDetail(this.profileId());
  }

  onSwitch(checked: boolean): void {
    // Keep the switch on the real status until the change is confirmed (W2AsstStatus A).
    this.switchOverride.set(checked);
    afterNextRender(() => this.switchOverride.set(null), { injector: this.injector });
    this.requestStatus(checked ? 'active' : 'disabled', 'switch');
  }

  requestStatus(target: AgentStatus, from: 'switch' | 'banner'): void {
    if (this.statusBusy() || this.agent()?.status === target) return;
    this.returnFocus = from;
    this.statusFailed = false;
    this.statusError.set(null);
    this.pending.set(target);
  }

  cancelStatus(): void {
    if (this.statusBusy()) return;
    this.closePanel();
    this.focusReturn();
  }

  async confirmStatus(): Promise<void> {
    const target = this.pending();
    const agent = this.agent();
    if (!target || !agent || this.statusBusy()) return;
    const epoch = this.store.resetEpoch();
    const previous = agent.status;
    this.statusBusy.set(true);
    this.statusError.set(null);
    // After a failure (often a stale version) reload first, then retry against the latest version.
    if (this.statusFailed) await this.store.loadDetail(agent.id);
    const already = this.store.find(agent.id)?.status === target;
    const ok = already || await this.store.setStatus(agent.id, target);
    if (this.store.resetEpoch() !== epoch) { this.statusBusy.set(false); return; }
    this.statusBusy.set(false);
    if (!ok) {
      this.statusFailed = true;
      this.statusError.set(target === 'disabled' ? "Couldn't turn it off. Try again." : "Couldn't turn it on. Try again.");
      return;
    }
    this.closePanel();
    this.returnFocus = 'switch';
    this.focusReturn();
    const name = agent.displayName;
    this.toast.show({
      message: target === 'disabled' ? `Turned off ${name}.` : `Turned on ${name}.`,
      actionLabel: 'Undo',
      action: () => void this.undoStatus(agent.id, previous),
    });
  }

  private async undoStatus(id: string, status: AgentStatus): Promise<void> {
    const ok = await this.store.setStatus(id, status);
    if (ok) this.toast.show({ message: status === 'active' ? 'Turned on again.' : 'Turned off again.' });
    else if (this.store.find(id)) this.toast.show({ message: "Couldn't undo. Use the switch to try again.", tone: 'danger' });
  }

  private closePanel(): void {
    this.pending.set(null);
    this.statusError.set(null);
    this.statusBusy.set(false);
    this.statusFailed = false;
  }

  private focusReturn(): void {
    const selector = this.returnFocus === 'banner' && this.agent()?.status === 'disabled' ? '.banner-turn-on' : 'aura-switch button';
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), { injector: this.injector });
  }
}
