import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  AuraPreferencesService, AuraThemeService, ButtonComponent, CardComponent, PageComponent, PageHeaderComponent, SwitchComponent,
  ThemeSelectComponent, type AuraTab, type ThemePreference,
} from '@aura/shared/ui';
import { ConversationStore } from '@aura/aura/interaction/conversations';

export const SETTINGS_TABS: ReadonlyArray<AuraTab> = [
  { id: 'appearance', label: 'Appearance', route: '/settings', exact: true },
  { id: 'connections', label: 'Connections', route: '/integrations' },
  { id: 'advanced', label: 'Advanced', route: '/settings/advanced' },
];

/** /settings (Appearance) and /settings/advanced. Connections stays on /integrations. */
@Component({
  selector: 'aura-settings-page',
  standalone: true,
  imports: [RouterLink, ButtonComponent, CardComponent, PageComponent, PageHeaderComponent, SwitchComponent, ThemeSelectComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aura-page width="narrow">
      <aura-page-header title="Settings" description="How Aura looks, what it can read, and options for experts." [tabs]="tabs" tabsLabel="Settings sections" />

      @if (section() === 'advanced') {
        <aura-card>
          <section class="settings-section" aria-labelledby="settings-technical">
            <h2 id="settings-technical">Technical options</h2>
            <div class="setting-row">
              <div class="setting-copy">
                <p class="setting-title" id="settings-technical-details">Show technical details</p>
                <p class="setting-help">Adds IDs, version numbers and run status to pages, for troubleshooting.</p>
              </div>
              <aura-switch labelledBy="settings-technical-details" [checked]="preferences.showTechnicalDetails()" (checkedChange)="preferences.setShowTechnicalDetails($event)" />
            </div>
          </section>
        </aura-card>
        <aura-card>
          <section class="settings-section" aria-labelledby="settings-memory">
            <h2 id="settings-memory">Memory</h2>
            <div class="setting-row">
              <div class="setting-copy">
                <p class="setting-title">Memory options</p>
                <p class="setting-help">Which models Aura uses to notice and find memories, consent, and rebuilding the search index.</p>
              </div>
              <a auraButton size="sm" routerLink="/memory/settings">Open memory options</a>
            </div>
          </section>
        </aura-card>
      } @else {
        <aura-card>
          <section class="settings-section" aria-labelledby="settings-theme">
            <div class="section-head">
              <div><h2 id="settings-theme">Theme</h2><p class="setting-help">Changes right away on this device.</p></div>
              <p class="saved" role="status">{{ savedNotice() }}</p>
            </div>
            <aura-theme-select variant="cards" label="Theme" [value]="theme.preference()" (preferenceChange)="setTheme($event)" />
          </section>
        </aura-card>
        @if (signedIn()) {
          <aura-card>
            <section class="settings-section" aria-labelledby="settings-account">
              <h2 id="settings-account">Account</h2>
              <div class="setting-row">
                <div class="account">
                  <span class="avatar" aria-hidden="true">{{ initial() }}</span>
                  <div class="setting-copy"><p class="setting-title account-name" [attr.title]="displayName()">{{ displayName() }}</p><p class="setting-help">Signed in on this device</p></div>
                </div>
                <button auraButton size="sm" icon="log-out" [busy]="signingOut()" (click)="signOut()">Sign out</button>
              </div>
            </section>
          </aura-card>
        }
      }
    </aura-page>
  `,
  styles: [`
    :host { display: block; }
    .settings-section { display: flex; flex-direction: column; gap: 14px; }
    h2 { font: var(--text-card-title); margin: 0; }
    .section-head { align-items: flex-start; display: flex; gap: 12px; justify-content: space-between; }
    .setting-row { align-items: center; display: flex; flex-wrap: wrap; gap: 16px; justify-content: space-between; }
    .setting-copy { flex: 1 1 16rem; min-width: 0; }
    .setting-title { font-weight: 600; margin: 0; }
    .setting-help { color: var(--text-muted); font-size: .8125rem; margin: 2px 0 0; }
    .saved { color: var(--success-text); font-size: .8125rem; font-weight: 600; margin: 0; min-height: 1.2em; }
    .account { align-items: center; display: flex; flex: 1 1 16rem; gap: 12px; min-width: 0; }
    .account-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .avatar { align-items: center; background: var(--accent-subtle); border-radius: 999px; color: var(--accent-text); display: inline-flex; flex: 0 0 36px; font-weight: 700; height: 36px; justify-content: center; width: 36px; }
    aura-card + aura-card { margin-top: 0; }
  `],
})
export class SettingsPageComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly store = inject(ConversationStore);
  readonly theme = inject(AuraThemeService);
  readonly preferences = inject(AuraPreferencesService);
  readonly tabs = SETTINGS_TABS;
  readonly section = signal<'appearance' | 'advanced'>(this.route.snapshot.data['section'] === 'advanced' ? 'advanced' : 'appearance');
  readonly savedNotice = signal('');
  readonly signingOut = signal(false);
  readonly signedIn = computed(() => this.store.authenticated());
  readonly displayName = computed(() => (this.store as { accountName?: () => string | null }).accountName?.()?.trim() || this.store.session()?.principal.displayName?.trim() || 'Owner');
  readonly initial = computed(() => this.displayName()[0]?.toUpperCase() ?? 'O');
  private savedTimer: ReturnType<typeof setTimeout> | null = null;

  setTheme(preference: ThemePreference): void {
    this.theme.setPreference(preference);
    this.savedNotice.set('Saved');
    if (this.savedTimer) clearTimeout(this.savedTimer);
    this.savedTimer = setTimeout(() => this.savedNotice.set(''), 3000);
  }

  ngOnDestroy(): void { if (this.savedTimer) clearTimeout(this.savedTimer); }

  async signOut(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    try { await this.store.logout(); } finally { this.signingOut.set(false); }
  }
}
