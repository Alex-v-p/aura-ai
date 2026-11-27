import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, ViewChild, afterNextRender, computed, effect, inject, signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type { MemoryReindexStatus } from '@aura/aura-api-client';
import { ASSISTANTS_HUB_DESCRIPTION, ASSISTANTS_HUB_TABS, ASSISTANTS_HUB_TITLE } from '@aura/aura/interaction/personas';
import {
  AuraToastService, ButtonComponent, CardComponent, ErrorStateComponent, NoPermissionComponent, PageComponent, PageHeaderComponent, SkeletonComponent,
  StatusMessageComponent, SwitchComponent,
} from '@aura/shared/ui';
import { AuraMemoryApi } from './memory-api';
import { MEMORY_API } from './memory-models';
import { MemorySavedSubnavComponent } from './memory-saved-subnav.component';
import { MemorySettingsModelsComponent } from './memory-settings-models.component';
import { MemorySettingsSearchComponent } from './memory-settings-search.component';
import { MemorySettingsSetupComponent, type MemoryModelSelectionChange } from './memory-settings-setup.component';
import { modelName, partialLoadMessage } from './memory-settings-support';
import { memoryCurrentReturnPath, memorySignInUrl } from './memory-sign-in';
import { MemoryStore } from './memory-store';

type SettingsAction = 'load' | 'setup' | 'models' | 'resume';
/** While memory search rebuilds, re-read only its status at this pace. */
export const MEMORY_SEARCH_REFRESH_MS = 10_000;

/**
 * Assistants › Memory › Options (/memory/settings): MEM-24 Options, MEM-25 first-time setup,
 * MEM-26 memory search rebuild and MEM-27 Advanced models.
 */
@Component({
  selector: 'aura-memory-settings-page',
  standalone: true,
  imports: [
    ButtonComponent, CardComponent, ErrorStateComponent, MemorySavedSubnavComponent, MemorySettingsModelsComponent, MemorySettingsSearchComponent,
    MemorySettingsSetupComponent, NoPermissionComponent, PageComponent, PageHeaderComponent, RouterLink, SkeletonComponent, StatusMessageComponent, SwitchComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page>
      <aura-page-header [title]="hubTitle" [description]="hubDescription" [tabs]="hubTabs" tabsLabel="Assistants" activeTab="memory" />
      <aura-memory-saved-subnav active="options" />

      <div class="content">
        @if (authStatus() === 401) {
          <aura-error-state title="Your session ended" message="Sign in again to see your memory options." [retryable]="false">
            <a auraButton variant="primary" size="sm" [href]="signInUrl()">Sign in again</a>
          </aura-error-state>
        } @else if (authStatus() === 403) {
          <aura-no-permission action="change memory options" message="Only the owner of this Aura can see and change memory options." />
        } @else {
          @if (turnedOn()) {
            <div #turnedOnBanner class="focus-target" tabindex="-1">
              <aura-status-message tone="success" title="Memory is on" dismissible (dismissed)="turnedOn.set(false)">Aura will remember useful things from your next chats.</aura-status-message>
            </div>
          }
          @if (loadProblem(); as problem) {
            <aura-status-message tone="warning" title="Some options couldn't load" live="assertive">
              <span class="banner">{{ problem }} <button auraButton size="sm" type="button" icon="refresh" (click)="reload()">Try again</button></span>
            </aura-status-message>
          }

          @if (initialLoading()) {
            <div class="loading">
              <p class="checking" role="status"><b>Checking your models…</b> Only names and sizes are read. No model runs.</p>
              <div class="grid" aria-busy="true" aria-hidden="true">
                <aura-skeleton variant="card" />
                <aura-skeleton variant="card" />
              </div>
            </div>
          } @else if (store.modelConfigurationMissing()) {
            @if (store.modelInventory()) {
              <aura-memory-settings-setup [inventory]="store.modelInventory()" [saving]="isSaving('setup')" [checking]="checking()"
                [error]="actionError('setup')" (save)="turnOn($event)" (checkAgain)="reload()" />
            } @else {
              <aura-error-state title="Couldn't check your models" message="Aura needs the list of installed models to turn on memory. Nothing was changed." (retry)="reload()" />
            }
          } @else if (store.modelConfiguration(); as configuration) {
            <div class="grid">
              <aura-card>
                <section class="options" aria-labelledby="memory-chats-heading">
                  <h2 id="memory-chats-heading" tabindex="-1" #chatsHeading>Memory from chats</h2>
                  <div class="row">
                    <div class="text">
                      <span class="label" id="memory-consent-label">Let Aura remember things from chats</span>
                      <p class="meta" id="memory-consent-help">Aura saves clear facts from your finished chats and asks you about anything personal or unsure in To review. It's on while memory is set up. A separate switch to turn it off isn't available yet.</p>
                    </div>
                    <aura-switch [checked]="true" disabled labelledBy="memory-consent-label" />
                  </div>
                  <div class="row">
                    <div class="text">
                      <span class="label">What assistants may use</span>
                      <p class="meta">Each assistant has its own setting under Assistants › What it remembers.</p>
                    </div>
                    <a auraButton size="sm" variant="ghost" routerLink="/agents">Open assistants</a>
                  </div>
                </section>
              </aura-card>
              <aura-memory-settings-search [status]="reindexStatus()" [embeddingName]="embeddingName()" [saving]="isSaving('resume')"
                [error]="actionError('resume')" (resumeRebuild)="resume()" />
            </div>
            <aura-memory-settings-models [inventory]="store.modelInventory()" [configuration]="configuration" [saving]="isSaving('models')"
              [error]="actionError('models')" (save)="saveModels($event)" (checkAgain)="reload()" />
          } @else if (!store.loading()) {
            <aura-error-state title="Memory settings need attention" message="We couldn't load your current options. Your choices weren't changed." (retry)="reload()" />
          }
        }
      </div>
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .content { display: flex; flex-direction: column; gap: var(--space-4); min-width: 0; }
    .grid { align-items: start; display: grid; gap: var(--space-4); grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .loading { display: flex; flex-direction: column; gap: var(--space-3); }
    .checking { color: var(--text-muted); font: var(--text-meta); margin: 0; }
    .checking b { color: var(--text); font: var(--text-label); margin-right: var(--space-1); }
    .banner { align-items: center; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-3); }
    .focus-target { border-radius: var(--r-md); }
    .options { display: flex; flex-direction: column; gap: var(--space-1); }
    h2 { border-radius: var(--r-sm); font: var(--text-card-title); margin: 0 0 var(--space-1); }
    .row { align-items: center; display: flex; gap: var(--space-4); justify-content: space-between; padding: var(--space-3) 0; }
    .row + .row { border-top: 1px solid var(--border); }
    .text { min-width: 0; }
    .label { color: var(--text); display: block; font: var(--text-label); }
    .meta { color: var(--text-muted); font: var(--text-meta); margin: var(--space-1) 0 0; }
    @media (max-width: 760px) { .grid { grid-template-columns: minmax(0, 1fr); } .row { align-items: flex-start; } }
  `],
})
export class MemorySettingsPageComponent {
  readonly store = inject(MemoryStore);
  private readonly api = inject(MEMORY_API, { optional: true }) ?? inject(AuraMemoryApi);
  private readonly toast = inject(AuraToastService);
  private readonly injector = inject(Injector);
  readonly hubTitle = ASSISTANTS_HUB_TITLE;
  readonly hubDescription = ASSISTANTS_HUB_DESCRIPTION;
  readonly hubTabs = ASSISTANTS_HUB_TABS;

  @ViewChild('turnedOnBanner') private readonly turnedOnBanner?: ElementRef<HTMLElement>;
  @ViewChild('chatsHeading') private readonly chatsHeading?: ElementRef<HTMLElement>;

  /** Which request the store's shared `notice` belongs to, so errors show next to the failed thing. */
  readonly lastAction = signal<SettingsAction>('load');
  readonly turnedOn = signal(false);
  /** 401/403 from this page's own requests (the store's `lastErrorStatus` right after each one). */
  readonly authStatus = signal<401 | 403 | null>(null);
  /** Progress read by the light poll; replaced by the store's copy on every full load or save. */
  private readonly polledReindex = signal<MemoryReindexStatus | null>(null);
  readonly reindexStatus = computed(() => this.polledReindex() ?? this.store.reindex());
  readonly checking = computed(() => this.store.loading() && this.lastAction() === 'load');
  readonly initialLoading = computed(() => this.checking() && !this.store.modelInventory() && !this.store.modelConfiguration() && !this.store.modelConfigurationMissing());
  readonly loadProblem = computed(() => {
    const notice = this.store.notice();
    if (!notice || this.lastAction() !== 'load' || this.authStatus() || this.store.loading()) return null;
    // With nothing loaded the full-page error explains it; a banner would repeat it.
    if (!this.store.modelConfiguration() && !this.store.modelConfigurationMissing()) return null;
    if (this.store.modelConfigurationMissing() && !this.store.modelInventory()) return null;
    return partialLoadMessage(notice);
  });
  readonly embeddingName = computed(() => {
    const id = this.store.modelConfiguration()?.embedding.modelId;
    return id ? modelName(this.store.modelInventory(), id) : '';
  });

  private readonly initialResetEpoch = this.store.resetEpoch();
  private polling = false;

  constructor() {
    // After a session reset the store is empty; drop page-only state too.
    effect(() => { if (this.store.resetEpoch() !== this.initialResetEpoch) { this.turnedOn.set(false); this.lastAction.set('load'); this.polledReindex.set(null); } });
    const timer = setInterval(() => void this.pollSearchProgress(), MEMORY_SEARCH_REFRESH_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
    void this.reload();
  }

  isSaving(action: SettingsAction): boolean { return this.store.saving() && this.lastAction() === action; }
  actionError(action: SettingsAction): string | null { return this.lastAction() === action && !this.authStatus() ? this.store.notice() : null; }
  signInUrl(): string { return memorySignInUrl(memoryCurrentReturnPath()); }

  async reload(): Promise<void> {
    this.lastAction.set('load');
    this.polledReindex.set(null);
    await this.store.loadSettings();
    this.syncAuthStatus();
  }

  async turnOn(selection: MemoryModelSelectionChange): Promise<void> {
    this.lastAction.set('setup');
    this.polledReindex.set(null);
    const before = this.store.modelConfiguration()?.version ?? 0;
    const ok = await this.store.saveSettings(selection.extractionModelId, selection.embeddingModelId);
    this.syncAuthStatus();
    if (!ok && !this.saved(selection, before)) return;
    // Saved, but a follow-up read may have failed: show that as a load banner, not a setup error.
    if (!ok) this.lastAction.set('load');
    this.turnedOn.set(true);
    this.toast.show({ message: 'Memory is on.', tone: 'success' });
    // The setup card (and the focused button) is gone: move focus to the result.
    afterNextRender(() => (this.turnedOnBanner ?? this.chatsHeading)?.nativeElement.focus(), { injector: this.injector });
  }

  async saveModels(selection: MemoryModelSelectionChange): Promise<void> {
    const searchChanged = selection.embeddingModelId !== this.store.modelConfiguration()?.embedding.modelId;
    this.lastAction.set('models');
    this.polledReindex.set(null);
    const before = this.store.modelConfiguration()?.version ?? 0;
    const ok = await this.store.saveSettings(selection.extractionModelId, selection.embeddingModelId);
    this.syncAuthStatus();
    if (!ok && !this.saved(selection, before)) return;
    if (!ok) this.lastAction.set('load');
    this.toast.show({ message: searchChanged ? 'Saved. Memory search is updating.' : 'Saved.', tone: 'success' });
  }

  async resume(): Promise<void> {
    this.lastAction.set('resume');
    this.polledReindex.set(null);
    const ok = await this.store.resumeReindex();
    this.syncAuthStatus();
    if (ok) this.toast.show({ message: 'Memory search is updating again.', tone: 'success' });
  }

  private syncAuthStatus(): void {
    const status = this.store.lastErrorStatus();
    this.authStatus.set(status === 401 || status === 403 ? status : null);
  }

  /** The configuration write landed (a newer version with these models) even if a follow-up read failed. */
  private saved(selection: MemoryModelSelectionChange, versionBefore: number): boolean {
    const config = this.store.modelConfiguration();
    return !this.authStatus() && !this.store.modelConfigurationMissing() && !!config && config.version > versionBefore && config.extraction.modelId === selection.extractionModelId && config.embedding.modelId === selection.embeddingModelId;
  }

  /** Re-read only the rebuild status while it runs: no page reload, no busy state. */
  private async pollSearchProgress(): Promise<void> {
    const phase = this.reindexStatus()?.phase;
    if ((phase !== 'queued' && phase !== 'running') || this.polling || this.store.loading() || this.store.saving() || this.authStatus()) return;
    const epoch = this.store.resetEpoch();
    this.polling = true;
    try {
      const status = await this.api.getReindexStatus();
      if (epoch === this.store.resetEpoch() && !this.store.saving()) this.polledReindex.set(status);
    } catch (error: unknown) {
      const code = (error as { readonly status?: unknown } | null)?.status;
      if (epoch === this.store.resetEpoch() && (code === 401 || code === 403)) { this.store.reportAuthFailure(error); this.authStatus.set(code); }
      // Other failures: keep the last known progress and try again on the next tick.
    } finally {
      this.polling = false;
    }
  }
}
