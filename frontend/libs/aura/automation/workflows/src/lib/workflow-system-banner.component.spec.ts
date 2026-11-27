import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkflowStore } from './workflow-store';
import { WorkflowSystemBannerComponent, workflowSystemState } from './workflow-system-banner.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

function fakeStore() {
  const calls: string[] = [];
  return {
    calls,
    errorStatus: signal<number | null>(null),
    mutationOutcome: signal('idle'),
    connectionState: signal('live'),
    reconcile: vi.fn(async () => { calls.push('reconcile'); }),
    stopLive: vi.fn(() => calls.push('stopLive')),
    startLive: vi.fn(() => calls.push('startLive')),
  };
}

function render(store: ReturnType<typeof fakeStore>, context: 'list' | 'workflow' | 'run' = 'workflow') {
  TestBed.configureTestingModule({ imports: [WorkflowSystemBannerComponent], providers: [provideRouter([]), { provide: WorkflowStore, useValue: store }] });
  const fixture = TestBed.createComponent(WorkflowSystemBannerComponent);
  fixture.componentRef.setInput('context', context);
  fixture.componentRef.setInput('returnTo', '/workflows/abc');
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

const button = (el: HTMLElement, label: string) => Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.includes(label)) as HTMLButtonElement;

describe('workflowSystemState', () => {
  it('picks one state, most serious first', () => {
    expect(workflowSystemState(null, 'idle', 'live')).toBeNull();
    expect(workflowSystemState(null, 'idle', 'paused')).toBeNull();
    expect(workflowSystemState(null, 'idle', 'reconnecting')).toBe('reconnecting');
    expect(workflowSystemState(null, 'idle', 'unavailable')).toBe('stopped');
    expect(workflowSystemState(409, 'failed', 'unavailable')).toBe('conflict');
    expect(workflowSystemState(409, 'unknown', 'unavailable')).toBe('unknown');
    expect(workflowSystemState(401, 'unknown', 'unavailable')).toBe('session');
  });
});

describe('WorkflowSystemBannerComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows nothing while live updates work', () => {
    const { el } = render(fakeStore());
    expect(el.textContent?.trim()).toBe('');
  });

  it('shows quiet reconnecting text, not a banner', () => {
    const store = fakeStore();
    store.connectionState.set('reconnecting');
    const { el } = render(store);
    expect(el.querySelector('[role="status"]')?.textContent).toContain('Reconnecting…');
    expect(el.querySelector('aura-status-message')).toBeNull();
  });

  it('reconnects live updates after reloading the latest state', async () => {
    const store = fakeStore();
    store.connectionState.set('unavailable');
    const { fixture, el } = render(store);
    expect(el.textContent).toContain('Live updates stopped');
    let refreshed = 0;
    fixture.componentInstance.refreshed.subscribe(() => refreshed++);
    await fixture.componentInstance.reconnect();
    expect(store.calls).toEqual(['stopLive', 'reconcile', 'startLive']);
    expect(refreshed).toBe(1);
    expect(button(el, 'Reconnect')).toBeTruthy();
  });

  it('asks for a refresh when the outcome is unknown', async () => {
    const store = fakeStore();
    store.mutationOutcome.set('unknown');
    const { fixture, el } = render(store);
    expect(el.textContent).toContain("We're not sure your last change went through");
    button(el, 'Refresh').click();
    await fixture.whenStable();
    expect(store.reconcile).toHaveBeenCalledTimes(1);
  });

  it('explains a 409 conflict', () => {
    const store = fakeStore();
    store.errorStatus.set(409);
    store.mutationOutcome.set('failed');
    const { el } = render(store);
    expect(el.textContent).toContain('This workflow changed somewhere else');
    expect(el.textContent).toContain('Copy anything you typed first.');
  });

  it('links to sign-in with the same page as the way back after a 401', () => {
    const store = fakeStore();
    store.errorStatus.set(401);
    const { el } = render(store, 'list');
    expect(el.textContent).toContain('Your session ended');
    expect(el.textContent).toContain('Sign in again to see your workflows. Nothing was changed.');
    const link = Array.from(el.querySelectorAll('a')).find((item) => item.textContent?.includes('Sign in again'));
    expect(link?.getAttribute('href')).toContain('return_to=%2Fworkflows%2Fabc');
  });
});
