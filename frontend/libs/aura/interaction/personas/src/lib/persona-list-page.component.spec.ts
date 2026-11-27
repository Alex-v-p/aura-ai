import { signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonaProfile } from './persona-models';
import { PersonaStore } from './persona-store';
import { PersonaListPageComponent } from './persona-list-page.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

function profile(id: string, name: string, overrides: Partial<PersonaProfile> = {}): PersonaProfile {
  return {
    id, displayName: name, status: 'active', version: 1, currentRevisionId: `${id}-r1`,
    revisions: [{ id: `${id}-r1`, profileId: id, revision: 1, displayName: name, description: `${name} description`, behavioralInstructions: 'Be calm.', status: 'active', createdAt: '2026-11-18T10:00:00Z' }],
    assignedAgentCount: 0, assignedAgents: [], assignedAgentsTruncated: false, ...overrides,
  };
}

function fakeStore() {
  return {
    personas: signal<ReadonlyArray<PersonaProfile>>([]),
    loading: signal(false),
    loadFailed: signal(false),
    notice: signal<string | null>(null),
    errorStatus: signal<number | null>(null),
    detailErrorStatus: signal<number | null>(null),
    lastFailureStatus: signal<number | null>(null),
    load: vi.fn(() => Promise.resolve()),
  };
}

function setup(configure: (store: ReturnType<typeof fakeStore>) => void = () => undefined) {
  const store = fakeStore();
  configure(store);
  TestBed.configureTestingModule({ imports: [PersonaListPageComponent], providers: [provideRouter([]), { provide: PersonaStore, useValue: store }] });
  const fixture = TestBed.createComponent(PersonaListPageComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, store };
}

const text = (root: HTMLElement): string => (root.textContent ?? '').replace(/\s+/g, ' ');

describe('PersonaListPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the hub header with the Personalities tab and New personality', () => {
    const { root } = setup((store) => store.personas.set([profile('p1', 'Calm and practical')]));
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
    const tabs = Array.from(root.querySelectorAll('aura-tabs a')).map((a) => a.textContent?.trim());
    expect(tabs).toEqual(['All assistants', 'Personalities', 'Memory']);
    const create = Array.from(root.querySelectorAll('a')).find((a) => a.textContent?.includes('New personality'));
    expect(create?.getAttribute('href')).toBe('/personas/new');
  });

  it('lists rows with usage, description and the Turned off pill', () => {
    const { root } = setup((store) => store.personas.set([
      profile('p1', 'Calm and practical', { assignedAgentCount: 2 }),
      profile('p2', 'Straight to the point', { assignedAgentCount: 1 }),
      profile('p3', 'Gentle explainer', { status: 'disabled' }),
    ]));
    const rows = Array.from(root.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Personalities"] a'));
    expect(rows.map((row) => row.getAttribute('href'))).toEqual(['/personas/p1', '/personas/p2', '/personas/p3']);
    expect(text(rows[0])).toContain('Used by 2 assistants');
    expect(text(rows[1])).toContain('Used by 1 assistant');
    expect(text(rows[2])).toContain('Not used');
    expect(text(rows[2])).toContain('Turned off');
    expect(text(rows[0])).toContain('Calm and practical description');
    expect(text(root)).toContain('Pick a personality');
  });

  it('shows list and card skeletons while loading, keeping the header', () => {
    const { root } = setup((store) => store.loading.set(true));
    expect(root.querySelectorAll('aura-loading-state').length).toBe(2);
    expect(root.querySelector('aura-loading-state [role="status"]')?.textContent).toContain('Loading');
    expect(text(root)).toContain('New personality');
  });

  it('shows the empty state with Create a personality', () => {
    const { root } = setup();
    expect(text(root)).toContain('Give Aura a voice');
    const create = Array.from(root.querySelectorAll('a')).find((a) => a.textContent?.includes('Create a personality'));
    expect(create?.getAttribute('href')).toBe('/personas/new');
  });

  it('shows the error banner and retries', () => {
    const { root, store } = setup((s) => { s.loadFailed.set(true); s.errorStatus.set(500); });
    expect(text(root)).toContain("Personalities couldn't load");
    expect(text(root)).toContain('Nothing changed.');
    expect(text(root)).toContain('New personality');
    const retry = Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.includes('Try again'));
    retry?.click();
    expect(store.load).toHaveBeenCalled();
  });

  it('shows the signed-out state on 401', () => {
    const { root } = setup((s) => { s.loadFailed.set(true); s.errorStatus.set(401); });
    expect(text(root)).toContain('Your session ended');
    const signIn = Array.from(root.querySelectorAll('a')).find((a) => a.textContent?.includes('Sign in again'));
    expect(signIn?.getAttribute('href')).toMatch(/^\/api\/v1\/auth\/login\?return_to=%2F/);
    expect(text(root)).not.toContain('Try again');
  });

  it('names the blocked action on 403 with no retry', () => {
    const { root } = setup((s) => { s.loadFailed.set(true); s.errorStatus.set(403); });
    expect(text(root)).toContain("You can't see personalities");
    expect(text(root)).toContain('Back to Today');
    expect(text(root)).not.toContain('Try again');
    expect(text(root)).not.toContain('New personality');
  });
});
