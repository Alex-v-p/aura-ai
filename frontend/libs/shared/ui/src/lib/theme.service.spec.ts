import { afterEach, describe, expect, it, vi } from 'vitest';
import { AURA_THEME_STORAGE_KEY, AuraThemeService } from './theme.service';

describe('AuraThemeService', () => {
  afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); delete document.documentElement.dataset['theme']; });

  it('defaults to automatic and resolves from the OS', () => {
    const service = new AuraThemeService();
    expect(service.preference()).toBe('system');
    expect(['light', 'dark']).toContain(document.documentElement.dataset['theme']);
    expect(service.label()).toBe('automatic');
  });

  it('stores an explicit choice and clears it for automatic', () => {
    const service = new AuraThemeService();
    service.setPreference('dark');
    expect(localStorage.getItem(AURA_THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
    service.setPreference('system');
    expect(localStorage.getItem(AURA_THEME_STORAGE_KEY)).toBeNull();
  });

  it('keeps working when storage throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    const service = new AuraThemeService();
    expect(service.preference()).toBe('system');
    expect(() => service.setPreference('light')).not.toThrow();
    expect(document.documentElement.dataset['theme']).toBe('light');
  });
});
