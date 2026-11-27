import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MadeAccessStateComponent, signInUrl, type MadeAccessKind } from './made-access-state.component';

function setup(kind: MadeAccessKind) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(MadeAccessStateComponent);
  fixture.componentRef.setInput('kind', kind);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement };
}

describe('MadeAccessStateComponent', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('shows the session-ended card and signs in again back to this page', () => {
    const { fixture, root } = setup('signed-out');
    expect(root.querySelector('h2')?.textContent).toBe('Your session ended');
    expect(root.textContent).toContain('Sign in again to see what Aura made for you. Nothing was changed.');
    expect(root.textContent).toContain("You'll come back to this page after signing in.");
    const redirect = vi.spyOn(fixture.componentInstance, 'redirect').mockImplementation(() => undefined);
    (root.querySelector('button') as HTMLButtonElement).click();
    expect(redirect).toHaveBeenCalledWith(`/api/v1/auth/login?return_to=${encodeURIComponent(window.location.pathname + window.location.search)}`);
  });

  it('encodes the return path', () => {
    expect(signInUrl('/artifacts/a b?x=1')).toBe('/api/v1/auth/login?return_to=%2Fartifacts%2Fa%20b%3Fx%3D1');
  });

  it('shows no access with a way back and no sign-in', () => {
    const { root } = setup('no-access');
    expect(root.querySelector('h3')?.textContent).toBe("You don't have access to this item");
    expect(root.textContent).toContain('It may belong to someone else, or the link is wrong.');
    expect(root.textContent).not.toContain('Sign in');
    const back = root.querySelector('a');
    expect(back?.textContent?.trim()).toBe('Back to Made by Aura');
    expect(back?.getAttribute('href')).toBe('/artifacts');
  });

  it('shows not found with a way back', () => {
    const { root } = setup('not-found');
    expect(root.querySelector('h3')?.textContent).toBe("We can't find this item");
    expect(root.textContent).toContain('It may have been deleted, or the link is wrong.');
    const back = root.querySelector('a');
    expect(back?.textContent?.trim()).toBe('Back to Made by Aura');
    expect(back?.getAttribute('href')).toBe('/artifacts');
  });
});
