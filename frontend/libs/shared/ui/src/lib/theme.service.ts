import { Injectable, OnDestroy, computed, signal } from '@angular/core';
import type { ThemePreference } from './theme-select.component';

export const AURA_THEME_STORAGE_KEY = 'aura-theme';

function readStoredPreference(): ThemePreference {
  try {
    const value = globalThis.localStorage?.getItem(AURA_THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

function writeStoredPreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') globalThis.localStorage?.removeItem(AURA_THEME_STORAGE_KEY);
    else globalThis.localStorage?.setItem(AURA_THEME_STORAGE_KEY, preference);
  } catch {
    // Storage can be blocked (private mode, policy). The choice still applies for this visit.
  }
}

/**
 * Theme preference for this device: Automatic (follows the OS), Light or Dark.
 * Sets `data-theme` and `color-scheme` on <html>; the tokens in styles.css do the rest.
 */
@Injectable({ providedIn: 'root' })
export class AuraThemeService implements OnDestroy {
  private readonly media = typeof window === 'undefined' || !window.matchMedia ? null : window.matchMedia('(prefers-color-scheme: dark)');
  private readonly systemDark = signal(this.media?.matches ?? false);
  private readonly listener = (event: MediaQueryListEvent): void => { this.systemDark.set(event.matches); this.apply(); };
  readonly preference = signal<ThemePreference>(readStoredPreference());
  readonly resolved = computed<'light' | 'dark'>(() => {
    const preference = this.preference();
    return preference === 'system' ? (this.systemDark() ? 'dark' : 'light') : preference;
  });
  /** Short label for the account row, e.g. "Theme: automatic". */
  readonly label = computed(() => ({ system: 'automatic', light: 'light', dark: 'dark' })[this.preference()]);

  constructor() {
    this.media?.addEventListener?.('change', this.listener);
    this.apply();
  }

  setPreference(preference: ThemePreference): void {
    this.preference.set(preference);
    writeStoredPreference(preference);
    this.apply();
  }

  ngOnDestroy(): void { this.media?.removeEventListener?.('change', this.listener); }

  private apply(): void {
    if (typeof document === 'undefined') return;
    // Always write the resolved mode: CSS also follows the OS before this runs.
    const mode = this.resolved();
    document.documentElement.dataset['theme'] = mode;
    document.documentElement.style.colorScheme = mode;
  }
}
