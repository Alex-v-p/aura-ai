import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import type { PersonaAgentAssignment } from './persona-models';
import { PersonaDetailUsedByComponent } from './persona-detail-used-by.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

const agents: PersonaAgentAssignment[] = [
  { agentProfileId: 'a1', displayName: 'Home helper', status: 'active', currentRevisionNumber: 2 },
  { agentProfileId: 'a2', displayName: 'Garden planner', status: 'disabled', currentRevisionNumber: 1 },
];

function setup(inputs: Partial<Pick<PersonaDetailUsedByComponent, 'agents' | 'total' | 'truncated' | 'loading' | 'failed'>>) {
  TestBed.configureTestingModule({ imports: [PersonaDetailUsedByComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(PersonaDetailUsedByComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, text: (): string => (root.textContent ?? '').replace(/\s+/g, ' ') };
}

describe('PersonaDetailUsedByComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists assistants with status and links', () => {
    const { root, text } = setup({ agents, total: 2 });
    expect(root.querySelector('h3')?.textContent).toBe('Used by');
    expect(root.querySelector('a[href="/agents/a1"]')?.textContent).toContain('Home helper');
    expect(text()).toContain('Turned on');
    expect(text()).toContain('Turned off');
  });

  it('explains the empty state', () => {
    const { text } = setup({ agents: [], total: 0 });
    expect(text()).toContain("No assistants use this yet. Pick it on an assistant's Basics tab.");
  });

  it('notes the first 50 when the list is cut', () => {
    const { text } = setup({ agents, total: 64, truncated: true });
    expect(text()).toContain('Showing the first 2 of 64.');
  });

  it('shows loading and an inline retry', () => {
    expect(setup({ agents: [], loading: true }).text()).toContain('Loading assistants…');
    TestBed.resetTestingModule();
    const { fixture, root, text } = setup({ agents: [], failed: true });
    let retried = 0;
    fixture.componentInstance.retry.subscribe(() => { retried += 1; });
    expect(text()).toContain("Couldn't load which assistants use it.");
    Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Try again'))?.click();
    expect(retried).toBe(1);
  });

  it('keeps showing loaded assistants when a refresh fails', () => {
    const { text } = setup({ agents, total: 2, failed: true });
    expect(text()).toContain('Home helper');
    expect(text()).not.toContain("Couldn't load which assistants use it.");
  });
});
