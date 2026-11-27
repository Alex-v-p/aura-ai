import { Component } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONA_API } from '@aura/aura/interaction/personas';
import { AuraToastService } from '@aura/shared/ui';
import { AGENT_API } from './agent-models';
import { AgentStore } from './agent-store';
import { AgentCreatePageComponent } from './agent-create-page.component';
import { agentCreateCanDeactivate } from './agent-create-guard';
import { fakeAgentApi, fakePersona, fakePersonaApi, fakeTool, fakeToolPolicyApi, type FakeAgentApi } from './agent-create-testing';
import { TOOL_POLICY_API } from './tool-policy-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({ standalone: true, template: '<p>Other page</p>' })
class OtherPageComponent {}

async function setup(url = '/agents/new', api: FakeAgentApi = fakeAgentApi()) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'agents/new', component: AgentCreatePageComponent, canDeactivate: [agentCreateCanDeactivate] },
        { path: 'agents/:id', component: OtherPageComponent },
        { path: 'agents', component: OtherPageComponent },
        { path: 'personas/new', component: OtherPageComponent },
      ]),
      { provide: AGENT_API, useValue: api },
      { provide: PERSONA_API, useValue: fakePersonaApi(async () => [fakePersona('calm', 'Calm and practical', 'Short, clear, no fuss.')]) },
      { provide: TOOL_POLICY_API, useValue: fakeToolPolicyApi(async () => [fakeTool('memory.search', 'Memory search')]) },
    ],
  });
  const harness = await RouterTestingHarness.create();
  const page = await harness.navigateByUrl(url, AgentCreatePageComponent);
  await settle(harness);
  const root = harness.routeNativeElement as HTMLElement;
  return { harness, page, root, api, router: TestBed.inject(Router), toast: TestBed.inject(AuraToastService) };
}

function type(root: HTMLElement, selector: string, value: string): void {
  const input = root.querySelector(selector) as HTMLInputElement | HTMLTextAreaElement;
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function submit(root: HTMLElement): void {
  (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
}

const settle = async (harness: RouterTestingHarness): Promise<void> => { for (let i = 0; i < 3; i += 1) { await harness.fixture.whenStable(); await new Promise((resolve) => setTimeout(resolve)); } harness.detectChanges(); };

describe('AgentCreatePageComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('renders the one-page form inside the Assistants hub', async () => {
    const { root } = await setup();
    expect(root.querySelector('h1')?.textContent).toBe('Assistants');
    expect(root.querySelector('h2.title')?.textContent).toBe('New assistant');
    expect(root.querySelector('label[for="agent-create-name"]')?.textContent).toBe('Name');
    expect(root.textContent).toContain("What it's for");
    expect(root.textContent).toContain('Personality');
    expect(root.querySelector('summary')?.textContent).toContain('Advanced: what it can use and remember');
    expect(root.textContent).toContain('Search your memory');
    expect(root.querySelector('button[type="submit"]')?.textContent?.trim()).toBe('Create assistant');
  });

  it('shows inline errors and focuses the first field with a problem', async () => {
    const { harness, root, api } = await setup();
    submit(root);
    await settle(harness);
    expect(root.textContent).toContain('Give your assistant a name.');
    expect(root.textContent).toContain("Say in one sentence what it's for.");
    expect(document.activeElement?.id).toBe('agent-create-name');
    expect(root.querySelector('#agent-create-name')?.getAttribute('aria-invalid')).toBe('true');
    expect(api.created).toEqual([]);
  });

  it('creates the assistant, lands on its page and says it is ready', async () => {
    const { harness, root, api, router, toast } = await setup();
    type(root, '#agent-create-name', 'Move-out helper');
    type(root, '#agent-create-purpose', 'Plans the move.');
    type(root, '#agent-create-instructions', 'Keep a box list by room.');
    harness.detectChanges();
    (root.querySelector('button.picker') as HTMLButtonElement).click();
    harness.detectChanges();
    (document.querySelector('.persona-option') as HTMLButtonElement).click();
    harness.detectChanges();
    (root.querySelector('button[role="switch"]') as HTMLButtonElement).click();
    harness.detectChanges();
    submit(root);
    await settle(harness);
    expect(api.created).toEqual([{ displayName: 'Move-out helper', purpose: 'Plans the move.', behavioralInstructions: 'Keep a box list by room.', personaRevisionId: 'calm-r1', initialToolGrants: [{ toolId: 'memory.search', toolVersion: 1 }] }]);
    expect(router.url).toBe('/agents/agent-new');
    expect(toast.toasts().map((item) => item.message)).toContain('Move-out helper is ready. Pick it in any new chat.');
    expect(TestBed.inject(AgentStore).builderDraft().displayName).toBe('');
  });

  it('keeps everything typed when create fails and offers Try again', async () => {
    const api = fakeAgentApi();
    api.failNext = new Error('Server unavailable');
    const { harness, page, root } = await setup('/agents/new', api);
    page.patch({ displayName: 'Move-out helper', purpose: 'Plans the move.', behavioralInstructions: 'Box list.', personaRevisionId: 'calm-r1' });
    harness.detectChanges();
    submit(root);
    await settle(harness);
    expect(root.textContent).toContain("We couldn't create Move-out helper");
    expect(root.textContent).toContain('Everything you typed is kept.');
    expect(document.activeElement?.id).toBe('agent-create-error');
    page.saving.set(true);
    harness.detectChanges();
    expect(page.canLeave('/agents')).toBe(false);
    expect((root.querySelector('#agent-create-name') as HTMLInputElement).readOnly).toBe(true);
    expect((root.querySelector('#agent-create-name') as HTMLInputElement).disabled).toBe(false);
    page.saving.set(false);
    harness.detectChanges();
    expect((root.querySelector('#agent-create-name') as HTMLInputElement).value).toBe('Move-out helper');
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes('Try again')) as HTMLButtonElement).click();
    await settle(harness);
    expect(api.created.length).toBe(1);
  });

  it('offers Sign in again after a 401 and locks the form after a 403', async () => {
    for (const status of [401, 403]) {
      const api = fakeAgentApi();
      api.failNext = Object.assign(new Error('Denied'), { status });
      const { harness, page, root } = await setup('/agents/new', api);
      page.patch({ displayName: 'Move-out helper', purpose: 'Plans the move.', behavioralInstructions: 'Box list.', personaRevisionId: 'calm-r1' });
      harness.detectChanges();
      submit(root);
      await settle(harness);
      if (status === 401) {
        expect(root.textContent).toContain('Your session ended');
        expect(root.querySelector('a[href^="/api/v1/auth/login"]')?.getAttribute('href')).toBe('/api/v1/auth/login?return_to=%2Fagents%2Fnew');
      } else {
        expect(root.textContent).toContain("You can't create assistants");
      }
      expect((root.querySelector('#agent-create-name') as HTMLInputElement).disabled).toBe(true);
      expect((root.querySelector('button[type="submit"]') as HTMLButtonElement).disabled).toBe(true);
      TestBed.resetTestingModule();
      document.body.innerHTML = '';
    }
  });

  it('asks before discarding on Cancel and can keep editing', async () => {
    const { harness, page, root, router } = await setup();
    page.patch({ displayName: 'Move-out helper' });
    harness.detectChanges();
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Cancel') as HTMLButtonElement).click();
    harness.detectChanges();
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.textContent).toContain('Discard this new assistant?');
    expect(dialog.textContent).toContain('You\'ve filled in a name for "Move-out helper".');
    (Array.from(dialog.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Keep editing') as HTMLButtonElement).click();
    harness.detectChanges();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(router.url).toBe('/agents/new');
  });

  it('blocks leaving with changes until Discard, and allows the New personality round trip', async () => {
    const { harness, page, router } = await setup();
    page.patch({ displayName: 'Move-out helper' });
    harness.detectChanges();
    const toPersonas = router.navigateByUrl('/personas/new?returnTo=%2Fagents%2Fnew');
    expect(await toPersonas).toBe(true);
    const back = await harness.navigateByUrl('/agents/new', AgentCreatePageComponent);
    harness.detectChanges();
    expect((harness.routeNativeElement as HTMLElement).textContent).toContain('We kept your draft from earlier');
    const leaving = router.navigateByUrl('/agents');
    // The navigation stays pending until the dialog is answered, so don't wait for stability here.
    for (let i = 0; i < 3; i += 1) await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    const dialog = document.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.hasAttribute('open')).toBe(true);
    back.discard();
    expect(await leaving).toBe(true);
    expect(router.url).toBe('/agents');
    expect(TestBed.inject(AgentStore).builderDraft().displayName).toBe('');
  });

  it('picks the personality made on New personality when it comes back', async () => {
    const { harness, page } = await setup('/agents/new?personality=calm-r1');
    await settle(harness);
    expect(page.draft().personaRevisionId).toBe('calm-r1');
    expect((harness.routeNativeElement as HTMLElement).textContent).toContain('Saved Calm and practical and picked it.');
  });
});
