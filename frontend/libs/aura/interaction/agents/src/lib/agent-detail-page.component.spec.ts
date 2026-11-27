import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONA_API } from '@aura/aura/interaction/personas';
import { AuraToastService } from '@aura/shared/ui';
import { AGENT_API, type AgentProfile } from './agent-models';
import { AgentDetailPageComponent } from './agent-detail-page.component';
import { AgentStore } from './agent-store';
import { FakeDetailAgentApi, detailAgent, fakeDetailPersonaApi } from './agent-detail-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function setup(options: { agents?: AgentProfile[]; url?: string; prepare?: (api: FakeDetailAgentApi) => void } = {}) {
  const api = new FakeDetailAgentApi(options.agents ?? [detailAgent()]);
  options.prepare?.(api);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([{ path: 'agents/:id', component: AgentDetailPageComponent }]),
      { provide: AGENT_API, useValue: api },
      { provide: PERSONA_API, useValue: fakeDetailPersonaApi() },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(options.url ?? '/agents/home');
  const root = harness.routeNativeElement as HTMLElement;
  document.body.appendChild(harness.fixture.nativeElement);
  const refresh = async () => { for (let index = 0; index < 4; index += 1) { await settle(); harness.detectChanges(); await harness.fixture.whenStable(); } };
  await refresh();
  const toasts = TestBed.inject(AuraToastService);
  const button = (text: string) => Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === text) as HTMLButtonElement | undefined;
  const type = (selector: string, value: string) => {
    const field = root.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };
  return { api, harness, root, refresh, toasts, button, type };
}

describe('AgentDetailPageComponent', () => {
  afterEach(() => { TestBed.inject(AuraToastService).clear(); TestBed.resetTestingModule(); document.body.innerHTML = ''; sessionStorage.clear(); });

  it('renders the title row, status box, section tabs and the Basics form', async () => {
    const { root } = await setup();
    expect(root.querySelector('h1')?.textContent).toContain('Assistants');
    expect(root.querySelector('h2.name')?.textContent).toContain('Home helper');
    expect(root.querySelector('.meta')?.textContent).toContain('Last changed 20 Nov');
    expect(root.querySelector('aura-switch')?.textContent).toContain('Turned on');
    expect(root.querySelector('aura-switch button')?.getAttribute('aria-checked')).toBe('true');
    expect(root.querySelector('aura-pill')?.textContent).toContain('On');
    expect(Array.from(root.querySelectorAll('[role="tab"]')).map((tab) => tab.textContent?.trim())).toEqual(['Basics', 'What it can use', 'What it remembers', 'History']);
    expect((root.querySelector('#agent-basics-name') as HTMLInputElement).value).toBe('Home helper');
    expect((root.querySelector('#agent-basics-instructions') as HTMLTextAreaElement).value).toBe('Help me run the house.');
    expect(root.querySelector('aura-assistant-personality-picker')).not.toBeNull();
    expect(root.textContent).toContain("Not tracked yet. Aura can't show which workflows use this assistant.");
    expect(root.querySelector('aura-page-header a[href="/agents/new"]')?.textContent).toContain('New assistant');
  });

  it('saves a new version and shows the Saved toast with View History', async () => {
    const { api, root, refresh, toasts, button, type } = await setup();
    expect(button('Save')?.disabled).toBe(true);
    type('#agent-basics-name', 'House helper');
    await refresh();
    expect(root.textContent).toContain('Saving keeps the old version under History.');
    button('Save')?.click();
    await refresh();
    expect(api.calls.find((call) => call.method === 'createRevision')?.args[2]).toBe(1);
    expect(toasts.toasts().map((toast) => toast.message)).toContain('Saved. The old version is in History.');
    expect(toasts.toasts()[0].actionLabel).toBe('View History');
    expect(root.querySelector('h2.name')?.textContent).toContain('House helper');
    expect(button('Save')?.disabled).toBe(true);
  });

  it('keeps the edits and says so inline when saving fails', async () => {
    const { root, refresh, button, type } = await setup({ prepare: (api) => api.fail('createRevision', 500) });
    type('#agent-basics-purpose', 'Runs the house.');
    await refresh();
    button('Save')?.click();
    await refresh();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn't save. Your changes are kept.");
    expect((root.querySelector('#agent-basics-purpose') as HTMLInputElement).value).toBe('Runs the house.');
    expect(button('Try again')).toBeDefined();
  });

  it('shows the version conflict banner and loads the latest version under the edits', async () => {
    const { api, root, refresh, button, type } = await setup();
    type('#agent-basics-name', 'My helper');
    api.changeElsewhere('home');
    await refresh();
    button('Save')?.click();
    await refresh();
    expect(root.textContent).toContain('Home helper was changed somewhere else');
    button('Load latest, keep my edits')?.click();
    await refresh();
    expect(root.textContent).not.toContain('was changed somewhere else');
    expect((root.querySelector('#agent-basics-name') as HTMLInputElement).value).toBe('My helper');
    button('Save')?.click();
    await refresh();
    expect(api.calls.filter((call) => call.method === 'createRevision').at(-1)?.args[2]).toBe(2);
  });

  it('validates required fields inline and does not save', async () => {
    const { api, root, refresh, button, type } = await setup();
    type('#agent-basics-name', '  ');
    await refresh();
    button('Save')?.click();
    await refresh();
    expect(root.textContent).toContain('Give it a name.');
    expect(root.querySelector('#agent-basics-name')?.getAttribute('aria-invalid')).toBe('true');
    expect(api.calls.some((call) => call.method === 'createRevision')).toBe(false);
  });

  it('Cancel reverts the fields', async () => {
    const { root, refresh, button, type } = await setup();
    type('#agent-basics-name', 'Changed');
    await refresh();
    button('Cancel')?.click();
    await refresh();
    expect((root.querySelector('#agent-basics-name') as HTMLInputElement).value).toBe('Home helper');
  });

  it('turns the assistant off after confirming, shows the banner and offers Undo', async () => {
    const { api, root, refresh, toasts, button } = await setup();
    (root.querySelector('aura-switch button') as HTMLButtonElement).click();
    await refresh();
    expect(root.querySelector('#agent-status-confirm-heading')?.textContent).toContain('Turn off Home helper?');
    expect(root.querySelector('aura-switch button')?.getAttribute('aria-checked')).toBe('true');
    button('Turn off')?.click();
    await refresh();
    expect(api.agents[0].status).toBe('disabled');
    expect(root.querySelector('#agent-status-confirm-heading')).toBeNull();
    expect(root.textContent).toContain('Home helper is turned off');
    expect(root.querySelector('aura-pill')?.textContent).toContain('Off');
    const toast = toasts.toasts().find((item) => item.message === 'Turned off Home helper.');
    expect(toast?.actionLabel).toBe('Undo');
    toasts.runAction(toast?.id ?? '');
    await refresh();
    expect(api.agents[0].status).toBe('active');
    expect(toasts.toasts().map((item) => item.message)).toContain('Turned on again.');
  });

  it('keeps the confirm panel open with an error when turning off fails, and Cancel closes it', async () => {
    const { root, refresh, button } = await setup({ prepare: (api) => api.fail('setStatus', 500) });
    (root.querySelector('aura-switch button') as HTMLButtonElement).click();
    await refresh();
    button('Turn off')?.click();
    await refresh();
    expect(root.querySelector('aura-agent-detail-status-panel [role="alert"]')?.textContent).toContain("Couldn't turn it off. Try again.");
    button('Cancel')?.click();
    await refresh();
    expect(root.querySelector('#agent-status-confirm-heading')).toBeNull();
  });

  it('offers Turn on from the turned-off banner', async () => {
    const { api, root, refresh, button } = await setup({ agents: [detailAgent({ status: 'disabled' })] });
    expect(root.textContent).toContain('Chats and workflows can\'t use it. Everything it had is kept.');
    button('Turn on')?.click();
    await refresh();
    expect(root.querySelector('#agent-status-confirm-heading')?.textContent).toContain('Turn on Home helper?');
    // The banner's Turn on hides while the panel is open, so this is the panel's confirm button.
    expect(root.querySelector('.banner-turn-on')).toBeNull();
    button('Turn on')?.click();
    await refresh();
    expect(api.agents[0].status).toBe('active');
  });

  it('comes back from New personality with the edits kept and the new personality picked', async () => {
    sessionStorage.setItem('aura-agent-basics-draft:home', JSON.stringify({
      revisionId: 'home-r1', draft: { displayName: 'Kept name', purpose: 'Kept purpose', behavioralInstructions: 'Help me run the house.', personaRevisionId: 'calm-r1' },
    }));
    const { api, root, refresh, button } = await setup({ url: '/agents/home?personality=new-r1' });
    expect((root.querySelector('#agent-basics-name') as HTMLInputElement).value).toBe('Kept name');
    expect(button('Save')?.disabled).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/agents/home');
    button('Save')?.click();
    await refresh();
    const sent = api.calls.find((call) => call.method === 'createRevision')?.args[1] as { personaRevisionId: string; displayName: string };
    expect(sent).toMatchObject({ displayName: 'Kept name', personaRevisionId: 'new-r1' });
    expect(sessionStorage.getItem('aura-agent-basics-draft:home')).toBeNull();
  });

  it('never carries one assistant\'s edits into another when the route moves /agents/A -> /agents/B', async () => {
    const money = detailAgent({ id: 'money', displayName: 'Money check', currentRevisionId: 'money-r1', revisions: [{ ...detailAgent().revisions[0], profileId: 'money', revisionId: 'money-r1', displayName: 'Money check' }] });
    const { api, harness, refresh, type } = await setup({ agents: [detailAgent(), money] });
    type('#agent-basics-name', 'Edited home');
    await refresh();
    await harness.navigateByUrl('/agents/money');
    await refresh();
    const root = harness.routeNativeElement as HTMLElement;
    expect((root.querySelector('#agent-basics-name') as HTMLInputElement).value).toBe('Money check');
    expect(Array.from(root.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Save')?.disabled).toBe(true);
    expect(api.calls.some((call) => call.method === 'createRevision')).toBe(false);
    await harness.navigateByUrl('/agents/home');
    await refresh();
    const back = harness.routeNativeElement as HTMLElement;
    // Edits are only kept for the New personality round trip, never restored silently.
    expect((back.querySelector('#agent-basics-name') as HTMLInputElement).value).toBe('Home helper');
    expect(sessionStorage.length).toBe(0);
  });

  it('keeps unsaved edits only when the user leaves for New personality', async () => {
    const { refresh, type } = await setup();
    type('#agent-basics-name', 'Edited home');
    await refresh();
    await TestBed.inject(Router).navigateByUrl('/personas/new?returnTo=%2Fagents%2Fhome').catch(() => false);
    const kept = JSON.parse(sessionStorage.getItem('aura-agent-basics-draft:home') ?? '{}') as { draft?: { displayName?: string } };
    expect(kept.draft?.displayName).toBe('Edited home');
  });

  it('signs in again back to History, keeping #versions', async () => {
    const { root } = await setup({ url: '/agents/home#versions', prepare: (api) => { api.fail('listAgents', 401); api.fail('getAgent', 401); } });
    expect(root.querySelector('a[href*="/api/v1/auth/login"]')?.getAttribute('href')).toContain('return_to=%2Fagents%2Fhome%23versions');
  });

  it('loads the assistant again after another store resets the session', async () => {
    const { api, root, refresh } = await setup();
    TestBed.inject(AgentStore).resetSessionState();
    await refresh();
    expect(api.calls.filter((call) => call.method === 'listAgents')).toHaveLength(2);
    expect(root.querySelector('h2.name')?.textContent).toContain('Home helper');
    expect(root.textContent).not.toContain("We can't find this assistant");
  });

  it('shows an inline banner when refreshing a shown assistant fails, and Try again clears it', async () => {
    const { api, root, refresh, button } = await setup();
    api.fail('getAgent', 500);
    await TestBed.inject(AgentStore).loadDetail('home');
    await refresh();
    expect(root.querySelector('h2.name')?.textContent).toContain('Home helper');
    expect(root.textContent).toContain("Couldn't load the latest details");
    button('Try again')?.click();
    await refresh();
    expect(root.textContent).not.toContain("Couldn't load the latest details");
  });

  it('shows History on #versions', async () => {
    const { root } = await setup({ url: '/agents/home#versions' });
    expect(root.querySelector('aura-agent-history')).not.toBeNull();
    expect(root.querySelector('#agent-basics-name')).toBeNull();
    expect(root.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain('History');
  });

  it('says the assistant cannot be found when it is not in the list', async () => {
    const { root } = await setup({ url: '/agents/missing' });
    expect(root.textContent).toContain("We can't find this assistant");
    expect(root.querySelector('a[href="/agents"]')?.textContent).toContain('All assistants');
    expect(root.textContent).toContain('Back to Assistants');
    expect(root.querySelector('[role="tab"]')).toBeNull();
  });

  it('offers Try again when the assistant could not be loaded', async () => {
    const { api, root, refresh, button } = await setup({ prepare: (fake) => { fake.fail('listAgents', 500); fake.fail('getAgent', 500); } });
    expect(root.textContent).toContain('Assistant details are unavailable');
    button('Try again')?.click();
    await refresh();
    expect(api.calls.filter((call) => call.method === 'listAgents')).toHaveLength(2);
    expect(root.querySelector('h2.name')?.textContent).toContain('Home helper');
  });

  it('asks to sign in again on 401 and names the action on 403 without a retry', async () => {
    const signedOut = await setup({ prepare: (api) => { api.fail('listAgents', 401); api.fail('getAgent', 401); } });
    expect(signedOut.root.textContent).toContain('Your session ended');
    expect(signedOut.root.querySelector('a[href*="/api/v1/auth/login"]')?.getAttribute('href')).toContain('return_to=%2Fagents%2Fhome');
    TestBed.resetTestingModule();
    const forbidden = await setup({ prepare: (api) => { api.fail('listAgents', 403); api.fail('getAgent', 403); } });
    expect(forbidden.root.textContent).toContain("You can't view or change assistants");
    expect(forbidden.button('Try again')).toBeUndefined();
  });
});
