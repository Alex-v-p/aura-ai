import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { PersonaStore } from '@aura/aura/interaction/personas';
import { AgentStore } from './agent-store';
import { AgentListPageComponent } from './agent-list-page.component';
import { AGENT_LIST_PAGE_SIZE } from './agent-list-state';
import { fakeAgent, fakeAgentListStore, fakePersonaListStore } from './agent-list-testing';
import { BUILT_IN_AURA_AGENT_PROFILE_ID, type AgentProfile } from './agent-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const aura = fakeAgent(BUILT_IN_AURA_AGENT_PROFILE_ID, 'Aura', { purpose: 'Your everyday assistant.' });
const team = [aura, fakeAgent('home', 'Home helper'), fakeAgent('money', 'Money check'), fakeAgent('garden', 'Garden planner', { status: 'disabled' })];

async function setup(agents: ReadonlyArray<AgentProfile>, prepare?: (store: ReturnType<typeof fakeAgentListStore>) => void) {
  const store = fakeAgentListStore(agents);
  prepare?.(store);
  TestBed.configureTestingModule({
    imports: [AgentListPageComponent],
    providers: [provideRouter([]), { provide: AgentStore, useValue: store }, { provide: PersonaStore, useValue: fakePersonaListStore() }],
  });
  const fixture = TestBed.createComponent(AgentListPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const refresh = async () => { fixture.detectChanges(); await fixture.whenStable(); };
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.includes(text)) as HTMLButtonElement | undefined;
  const newLinks = () => Array.from(root.querySelectorAll('a')).filter((link) => link.getAttribute('href') === '/agents/new');
  return { fixture, root, store, refresh, button, newLinks };
}

describe('AgentListPageComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('renders the hub header, New assistant, chips with counts and one card per assistant', async () => {
    const { root, newLinks } = await setup(team);
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
    expect(Array.from(root.querySelectorAll('aura-tabs a')).map((tab) => tab.textContent?.trim())).toEqual(['All assistants', 'Personalities', 'Memory']);
    expect(root.querySelector('aura-page-header a[href="/agents/new"]')?.textContent).toContain('New assistant');
    const chips = Array.from(root.querySelectorAll('button[aria-pressed]')).map((chip) => chip.textContent?.replace(/\s+/g, ' ').trim());
    expect(chips).toEqual(['All 4', 'Turned on 3', 'Turned off 1']);
    expect(root.querySelectorAll('aura-agent-list-card')).toHaveLength(4);
    expect(root.textContent).toContain('Personality: Calm and practical');
    expect(root.querySelector('a[href="/agents/home"]')).not.toBeNull();
    expect(newLinks()).toHaveLength(2);
    expect(root.textContent).toContain("Name it, say what it's for, pick a personality. One page.");
  });

  it('filters in place and offers Clear filter when nothing matches', async () => {
    const { root, refresh, button } = await setup([aura, fakeAgent('home', 'Home helper')]);
    button('Turned off')?.click();
    await refresh();
    expect(button('Turned off')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('aura-agent-list-card')).toHaveLength(0);
    expect(root.textContent).toContain('No turned-off assistants');
    expect(root.textContent).toContain('Every assistant is turned on.');
    button('Clear filter')?.click();
    await refresh();
    expect(button('All')?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelectorAll('aura-agent-list-card')).toHaveLength(2);
  });

  it('shows the first-run hint when only Aura exists', async () => {
    const { root } = await setup([aura]);
    expect(root.textContent).toContain('Make one for a job');
    expect(root.querySelectorAll('aura-agent-list-card')).toHaveLength(1);
  });

  it('keeps header and New assistant while card skeletons load', async () => {
    const { root } = await setup([], (store) => store.loading.set(true));
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
    expect(root.querySelector('aura-page-header a[href="/agents/new"]')).not.toBeNull();
    expect(root.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(root.querySelectorAll('aura-skeleton').length).toBeGreaterThan(0);
    expect(root.textContent).toContain('Loading assistants');
  });

  it('shows the load error banner with Try again and hides New assistant', async () => {
    const { root, store, button, newLinks } = await setup([], (s) => { s.loadFailed.set(true); s.errorStatus.set(503); });
    expect(root.textContent).toContain("Assistants couldn't load");
    expect(root.textContent).toContain('Nothing changed.');
    expect(root.textContent).not.toContain('Make one for a job');
    expect(newLinks()).toHaveLength(0);
    button('Try again')?.click();
    expect(store.loadCalls).toBe(1);
  });

  it('asks to sign in again on 401, without tabs or retry', async () => {
    const { root, button, newLinks } = await setup([], (s) => { s.loadFailed.set(true); s.errorStatus.set(401); });
    expect(root.textContent).toContain('Your session ended');
    expect(button('Sign in again')).toBeDefined();
    expect(button('Try again')).toBeUndefined();
    expect(root.querySelector('aura-tabs')).toBeNull();
    expect(newLinks()).toHaveLength(0);
  });

  it('names the action on 403 with no retry and a way back', async () => {
    const { root, button, newLinks } = await setup([], (s) => { s.loadFailed.set(true); s.errorStatus.set(403); });
    expect(root.textContent).toContain("You can't view assistants");
    expect(root.querySelector('a[href="/today"]')?.textContent).toContain('Back to Today');
    expect(button('Try again')).toBeUndefined();
    expect(newLinks()).toHaveLength(0);
  });

  it('reloads an empty list left by a session reset and never shows the first-run hint for it', async () => {
    const { root, store, refresh } = await setup([]);
    expect(store.loadCalls).toBe(1);
    expect(root.textContent).not.toContain('Make one for a job');
    store.resetEpoch.set(1);
    await refresh();
    expect(store.loadCalls).toBe(2);
  });

  it('pages long lists with Load more', async () => {
    const many = Array.from({ length: AGENT_LIST_PAGE_SIZE + 3 }, (_, i) => fakeAgent(`a${i}`, `Helper ${i}`));
    const { root, refresh, button } = await setup(many);
    expect(root.querySelectorAll('aura-agent-list-card')).toHaveLength(AGENT_LIST_PAGE_SIZE);
    expect(root.textContent).toContain(`Showing ${AGENT_LIST_PAGE_SIZE} of ${AGENT_LIST_PAGE_SIZE + 3} assistants`);
    button('Load more')?.click();
    await refresh();
    expect(root.querySelectorAll('aura-agent-list-card')).toHaveLength(AGENT_LIST_PAGE_SIZE + 3);
  });
});
