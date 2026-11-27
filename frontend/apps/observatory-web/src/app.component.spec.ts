import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EvaluationWorkspaceStore, HealthSummaryStore, ObsLiveAlertCounts, ObservatoryStore, ObsRefreshService, OperationsWorkspaceStore } from '@aura/observatory';

// The real @aura/observatory barrel is kept; only the stores the shell talks to are faked.
vi.mock('@aura/observatory', async (importOriginal) => {
  const { signal: createSignal } = await import('@angular/core');
  const actual = await importOriginal<Record<string, unknown>>();
  const access = actual;
  const refresh: Record<string, unknown> = {};
  class ObservatoryStore {
    readonly authState = createSignal<string>('checking');
    readonly snapshot = createSignal({ state: 'ready', lastUpdatedAt: '2026-11-26T10:12:00Z' as string | null });
    readonly liveDisconnected = createSignal(false);
    readonly start = vi.fn(async () => undefined);
    readonly load = vi.fn(async () => undefined);
    readonly refresh = vi.fn(async () => undefined);
    readonly logout = vi.fn(async () => undefined);
    readonly retryAuthentication = vi.fn();
    readonly reconnectLive = vi.fn();
    readonly reconnectEvaluationLive = vi.fn();
  }
  class OperationsWorkspaceStore { readonly disconnect = vi.fn(); }
  class EvaluationWorkspaceStore { readonly clear = vi.fn(); }
  class HealthSummaryStore {
    readonly summary = createSignal<{ today: { failures: number } } | null>(null);
    readonly refresh = vi.fn(async () => undefined);
    readonly clear = vi.fn();
  }
  class ObsLiveAlertCounts { readonly reset = vi.fn(); }
  return { ...access, ...refresh, ObservatoryStore, OperationsWorkspaceStore, EvaluationWorkspaceStore, HealthSummaryStore, ObsLiveAlertCounts, consumeAuthRecoveryMarker: () => null };
});

const { AppComponent } = await import('./app/app.component');
// Static import: vi.mock above is hoisted, so these are the faked stores.
const { obsUrlPath } = await import('./app/app.component');

type FakeStore = InstanceType<typeof ObservatoryStore> & { authState: ReturnType<typeof signal<string>>; snapshot: ReturnType<typeof signal<{ state: string; lastUpdatedAt: string | null }>> };

@Component({ standalone: true, template: '<h1>Health page</h1>' })
class HealthStub {}

@Component({ standalone: true, template: '<h1>Problems page</h1><button type="button">Filter</button>' })
class ProblemsStub {}

function text(element: Element | null): string { return (element?.textContent ?? '').replace(/\s+/g, ' ').trim(); }

describe('observatory web shell', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => {
    TestBed.resetTestingModule();
    document.querySelectorAll('.cdk-overlay-container').forEach((element) => element.remove());
    vi.useRealTimers();
  });

  function render(): { fixture: ComponentFixture<unknown>; root: HTMLElement; store: FakeStore; summary: InstanceType<typeof HealthSummaryStore>; operations: InstanceType<typeof OperationsWorkspaceStore>; evaluation: InstanceType<typeof EvaluationWorkspaceStore> } {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'health', component: HealthStub }, { path: 'problems', component: ProblemsStub }, { path: '**', component: HealthStub }]),
        ObservatoryStore, OperationsWorkspaceStore, EvaluationWorkspaceStore, HealthSummaryStore, ObsLiveAlertCounts,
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
      evaluation: TestBed.inject(EvaluationWorkspaceStore),
    };
  }

  it('starts the owner session once and keeps the skip link and main landmark', () => {
    const { root, store } = render();
    expect(store.start).toHaveBeenCalledTimes(1);
    expect(store.start).toHaveBeenCalledWith(null);
    expect(root.querySelector('a.skip-link')?.getAttribute('href')).toBe('#main-content');
    expect(root.querySelector('main#main-content')?.getAttribute('tabindex')).toBe('-1');
  });

  it('shows only the brand and a sign-in state until the session is accepted, and drops session data', () => {
    const { fixture, root, store, operations, evaluation, summary } = render();
    expect(text(root.querySelector('main h1'))).toBe('Checking your session…');
    store.authState.set('initial');
    fixture.detectChanges();
    expect(root.querySelector('obs-shell-header nav')).toBeNull();
    expect(root.querySelector('router-outlet')).toBeNull();
    expect(root.querySelector('obs-bottom-nav')).toBeNull();
    expect(text(root.querySelector('main h1'))).toBe('Sign in to the Observatory');
    expect(root.querySelector('main a')?.getAttribute('href')).toContain('return_to=');
    expect(operations.disconnect).toHaveBeenCalled();
    expect(evaluation.clear).toHaveBeenCalled();
    expect(summary.clear).toHaveBeenCalled();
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

  it('asks every page to reload when Refresh is pressed; the pages reload their own data', () => {
    const { fixture, root, store } = render();
    store.authState.set('authenticated');
    fixture.detectChanges();
    const refresh = TestBed.inject(ObsRefreshService);
    const revision = refresh.revision();
    (root.querySelector('obs-shell-header button[aria-label="Refresh"]') as HTMLButtonElement).click();
    expect(refresh.revision()).toBe(revision + 1);
    expect(refresh.busy()).toBe(true);
    expect(store.load).not.toHaveBeenCalled();
    // Only the shared snapshot (header badge, technical details) reloads from the shell.
    expect((store as unknown as { refresh: ReturnType<typeof vi.fn> }).refresh).toHaveBeenCalledTimes(1);
  });

  it('reconnects live updates from the Disconnected badge', () => {
    const { fixture, root, store } = render();
    store.authState.set('authenticated');
    store.snapshot.set({ state: 'disconnected', lastUpdatedAt: '2026-11-26T10:12:00Z' });
    fixture.detectChanges();
    (root.querySelector('obs-shell-header .reconnect') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(store.reconnectLive).toHaveBeenCalled();
    expect(store.reconnectEvaluationLive).toHaveBeenCalled();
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

  it('focuses the new page heading after a navigation, but not after a query-only change', async () => {
    const { fixture, root, store } = render();
    document.body.appendChild(root);
    store.authState.set('authenticated');
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const scroll = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    await router.navigateByUrl('/health');
    fixture.detectChanges();
    await router.navigateByUrl('/problems');
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(text(document.activeElement)).toBe('Problems page');
    expect(scroll).toHaveBeenCalledTimes(1);
    const filter = root.querySelector('main button') as HTMLButtonElement;
    filter.focus();
    await router.navigateByUrl('/problems?period=7d');
    fixture.detectChanges();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(filter);
    expect(scroll).toHaveBeenCalledTimes(1);
    scroll.mockRestore();
    root.remove();
  });

  it('compares paths without query or fragment', () => {
    expect(obsUrlPath('/problems?period=7d#top')).toBe('/problems');
    expect(obsUrlPath('')).toBe('/');
  });
});
