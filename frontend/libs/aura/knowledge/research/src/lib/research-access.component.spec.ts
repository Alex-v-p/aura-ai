import { type Type } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ResearchAccessSignedOutComponent, ResearchNoAccessComponent, ResearchNotFoundComponent } from './research-access.component';
import { ResearchActions } from './research-actions';
import { RESEARCH_API, type ResearchApi } from './research-models';

function render<T>(component: Type<T>, inputs: Record<string, unknown> = {}) {
  const api = { clearSession: vi.fn(), list: vi.fn(async () => ({ items: [], nextCursor: null })), subscribe: vi.fn(() => () => undefined) } as unknown as ResearchApi;
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: RESEARCH_API, useValue: api }] });
  const actions = TestBed.inject(ResearchActions);
  const signIn = vi.spyOn(actions, 'signIn').mockImplementation(() => undefined);
  const close = vi.spyOn(actions, 'close').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(component);
  for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(root.querySelectorAll('button')).map(b => b.textContent?.trim());
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find(b => b.textContent?.trim() === text) as HTMLButtonElement;
  return { root, signIn, close, buttons, button };
}

describe('Research access states', () => {
  beforeAll(() => getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()));
  afterEach(() => TestBed.resetTestingModule());

  it('signed out on the page: heading, copy, Sign in again and the return note', () => {
    const { root, buttons, button, signIn } = render(ResearchAccessSignedOutComponent);
    expect(root.querySelector('h2')?.textContent).toBe('Your session ended');
    expect(root.textContent).toContain('Sign in again to see your research. Nothing was changed, and running research keeps going.');
    expect(root.textContent).toContain("You'll come back to this page after signing in.");
    expect(buttons()).toEqual(['Sign in again']);
    button('Sign in again').click();
    expect(signIn).toHaveBeenCalledTimes(1);
  });

  it('signed out in the drawer uses an h3 under the drawer title', () => {
    const { root } = render(ResearchAccessSignedOutComponent, { context: 'drawer' });
    expect(root.querySelector('h3')?.textContent).toBe('Your session ended');
    expect(root.querySelector('h2')).toBeNull();
  });

  it("not found: We can't find this research with Back to Research", () => {
    const { root, buttons, button, close } = render(ResearchNotFoundComponent);
    expect(root.querySelector('h3')?.textContent).toBe("We can't find this research");
    expect(root.textContent).toContain('It may have been deleted, or the link is wrong.');
    expect(buttons()).toEqual(['Back to Research']);
    button('Back to Research').click();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("no access: names the access, offers Back to Research and no retry", () => {
    const { root, buttons, button, close } = render(ResearchNoAccessComponent);
    expect(root.querySelector('h3')?.textContent).toBe("You don't have access to this research");
    expect(root.textContent).toContain('Ask the owner if you need it.');
    expect(buttons()).toEqual(['Back to Research']);
    expect(root.textContent).not.toContain('Try again');
    button('Back to Research').click();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
