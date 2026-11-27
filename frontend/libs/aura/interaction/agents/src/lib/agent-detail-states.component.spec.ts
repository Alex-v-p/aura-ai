import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentDetailStatesComponent } from './agent-detail-states.component';
import type { AgentDetailView } from './agent-detail-state';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function render(view: AgentDetailView) {
  TestBed.configureTestingModule({ providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(AgentDetailStatesComponent);
  fixture.componentRef.setInput('view', view);
  fixture.componentRef.setInput('signInHref', '/api/v1/auth/login?return_to=%2Fagents%2Fhome');
  let retries = 0;
  fixture.componentInstance.retry.subscribe(() => { retries += 1; });
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  return { el, retries: () => retries };
}

describe('AgentDetailStatesComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows a busy skeleton while loading', () => {
    const { el } = render('loading');
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(el.textContent).toContain('Loading this assistant…');
  });

  it('says not found with a way back', () => {
    const { el } = render('not-found');
    expect(el.textContent).toContain("We can't find this assistant");
    expect(el.querySelector('a[href="/agents"]')?.textContent).toContain('Back to Assistants');
  });

  it('offers Try again when it could not load', () => {
    const { el, retries } = render('unavailable');
    expect(el.textContent).toContain('Assistant details are unavailable');
    expect(el.textContent).toContain('Nothing was changed.');
    (Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    expect(retries()).toBe(1);
  });

  it('asks to sign in again after a 401', () => {
    const { el } = render('signed-out');
    expect(el.textContent).toContain('Your session ended');
    expect(el.querySelector('a[href^="/api/v1/auth/login"]')?.textContent).toContain('Sign in again');
  });

  it('names the action on 403 and never offers a retry', () => {
    const { el } = render('forbidden');
    expect(el.textContent).toContain("You can't view or change assistants");
    expect(el.querySelector('button')).toBeNull();
    expect(el.querySelector('a[href="/today"]')?.textContent).toContain('Back to Today');
  });
});
