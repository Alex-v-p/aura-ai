import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The real @aura/observatory barrel pulls every page in progress. The shell needs only the
// access pieces, the refresh service and three stores, so the barrel is replaced by those
// pieces (real code, relative imports) plus small fakes for the stores.
vi.mock('@aura/observatory', async () => {
  const { signal: createSignal } = await import('@angular/core');
  const access = await import('../../../libs/observatory/src/lib/features/access/index');
  const refresh = await import('../../../libs/observatory/src/lib/ui/obs-refresh');
  class ObservatoryStore {
    readonly authState = createSignal<string>('checking');
    readonly snapshot = createSignal({ state: 'ready', lastUpdatedAt: '2026-11-26T10:12:00Z' as string | null });
    readonly liveDisconnected = createSignal(false);
    readonly start = vi.fn(async () => undefined);
    readonly load = vi.fn(async () => undefined);
    readonly logout = vi.fn(async () => undefined);
    readonly retryAuthentication = vi.fn();
    readonly reconnectLive = vi.fn();
  }
  class OperationsWorkspaceStore { readonly disconnect = vi.fn(); }
  class HealthSummaryStore {
    readonly summary = createSignal<{ today: { failures: number } } | null>(null);
    readonly refresh = vi.fn(async () => undefined);
  }
  return { ...access, ...refresh, ObservatoryStore, OperationsWorkspaceStore, HealthSummaryStore, consumeAuthRecoveryMarker: () => null };
});

const { AppComponent } = await import('./app/app.component');
const { HealthSummaryStore, ObservatoryStore, ObsRefreshService, OperationsWorkspaceStore } = await import('@aura/observatory');

type FakeStore = InstanceType<typeof ObservatoryStore> & { authState: ReturnType<typeof signal<string>>; snapshot: ReturnType<typeof signal<{ state: string; lastUpdatedAt: string | null }>> };

@Component({ standalone: true, template: '<h1>Health page</h1>' })
class HealthStub {}

function text(element: Element | null): string { return (element?.textContent ?? '').replace(/\s+/g, ' ').trim(); }

describe('observatory web shell', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((element) => element.remove());
    vi.useRealTimers();
  });

  function render(): { fixture: ComponentFixture<unknown>; root: HTMLElement; store: FakeStore; summary: InstanceType<typeof HealthSummaryStore>; operations: InstanceType<typeof OperationsWorkspaceStore> } {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'health', component: HealthStub }, { path: '**', component: HealthStub }]),
        ObservatoryStore, OperationsWorkspaceStore, HealthSummaryStore,
      ],
    });
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    return {
      fixture,
      root: fixture.nativeElement as HTMLElement,
      store: TestBed.inject(ObservatoryStore) as unknown as FakeStore,
      summary: TestBed.inject(HealthSummaryStore),
      operations: TestBed.inject(OperationsWorkspaceStore),
    };
  }

  it('starts the owner session once and keeps the skip link and main landmark', () => {
    const { root, store } = render();
    expect(store.start).toHaveBeenCalledTimes(1);
    expect(store.start).toHaveBeenCalledWith(null);
    expect(root.querySelector('a.skip-link')?.getAttribute('href')).toBe('#main-content');
    expect(root.querySelector('main#main-content')?.getAttribute('tabindex')).toBe('-1');
  });

  it('shows only the brand and a sign-in state until the session is accepted', () => {
    const { fixture, root, store, operations } = render();
    expect(text(root.querySelector('main h1'))).toBe('Checking your session…');
    store.authState.set('initial');
    fixture.detectChanges();
    expect(root.querySelector('obs-shell-header nav')).toBeNull();
    expect(root.querySelector('router-outlet')).toBeNull();
    expect(root.querySelector('obs-bottom-nav')).toBeNull();
    expect(text(root.querySelector('main h1'))).toBe('Sign in to the Observatory');
    expect(root.querySelector('main a')?.getAttribute('href')).toContain('return_to=');
    expect(operations.disconnect).toHaveBeenCalled();
  });

  it('moves focus to the sign-in heading when the state changes', async () => {
    const { fixture, root, store } = render();
    document.body.appendChild(root);
    store.authState.set('expired');
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement?.id).toBe('auth-title');
    root.remove();
  });

  it('shows the tabs, the routed page and the Problems count once signed in', async () => {
    const { fixture, root, store, summary } = render();
    store.authState.set('authenticated');
    summary.summary.set({ today: { failures: 3 } });
    fixture.detectChanges();
    await TestBed.inject(Router).navigateByUrl('/health');
    fixture.detectChanges();
    expect(summary.refresh).toHaveBeenCalled();
    expect(root.querySelectorAll('obs-shell-header nav a').length).toBe(4);
    expect(root.querySelector('obs-bottom-nav')).not.toBeNull();
    expect(text(root.querySelector('main h1'))).toBe('Health page');
    expect(root.querySelector('obs-shell-header nav a[aria-label="Problems, 3 failed today"]')).not.toBeNull();
    expect(root.querySelector('obs-shell-header nav a.on')?.getAttribute('aria-current')).toBe('page');
    expect(text(root.querySelector('.badge-long'))).toBe('Working');
  });

  it('asks every page to reload when Refresh is pressed, and reloads the snapshot', () => {
    const { fixture, root, store } = render();
    store.authState.set('authenticated');
    fixture.detectChanges();
    const refresh = TestBed.inject(ObsRefreshService);
    const revision = refresh.revision();
    (root.querySelector('obs-shell-header button[aria-label="Refresh"]') as HTMLButtonElement).click();
    expect(refresh.revision()).toBe(revision + 1);
    expect(store.load).toHaveBeenCalled();
  });

  it('reconnects live updates from the Disconnected badge', () => {
    const { fixture, root, store } = render();
    store.authState.set('authenticated');
    store.snapshot.set({ state: 'disconnected', lastUpdatedAt: '2026-11-26T10:12:00Z' });
    fixture.detectChanges();
    (root.querySelector('obs-shell-header .reconnect') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(store.reconnectLive).toHaveBeenCalled();
    expect(text(root.querySelector('.badge-long'))).toBe('Connecting…');
  });

  it('signs out from the account menu and opens Health next time', async () => {
    const { fixture, root, store } = render();
    store.authState.set('authenticated');
    fixture.detectChanges();
    (root.querySelector('obs-account-menu button') as HTMLButtonElement).click();
    fixture.detectChanges();
    const signOut = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find((item) => text(item) === 'Sign out') as HTMLElement;
    signOut.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/health');
    expect(store.logout).toHaveBeenCalledTimes(1);
  });

  it('retries sign-out and the session check from their pages', async () => {
    const { fixture, root, store } = render();
    store.authState.set('logout_unconfirmed');
    fixture.detectChanges();
    (root.querySelector('main button') as HTMLButtonElement).click();
    expect(store.logout).toHaveBeenCalledTimes(1);
    await fixture.whenStable();
    store.authState.set('identity_unavailable');
    fixture.detectChanges();
    (root.querySelector('main button') as HTMLButtonElement).click();
    expect(store.retryAuthentication).toHaveBeenCalledTimes(1);
  });

  it('leaves destination-specific store work to the pages', () => {
    const source = readFileSync('apps/observatory-web/src/app/app.component.ts', 'utf8');
    expect(source).not.toContain('activateAnalyticsView');
    expect(source).not.toContain('@switch (destination())');
    expect(source).toContain('<router-outlet />');
  });
});
