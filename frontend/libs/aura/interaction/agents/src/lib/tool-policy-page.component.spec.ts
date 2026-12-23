import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentToolPolicy, ToolCatalog, ToolDescriptorSummary, ToolGrant } from '@aura/aura-api-client';
import { AGENT_API, type AgentApi, type AgentProfile } from './agent-models';
import { AgentStore } from './agent-store';
import { TOOL_POLICY_API, type ToolPolicyApi } from './tool-policy-models';
import { AgentToolPolicyPageComponent } from './tool-policy-page.component';

// Only the hub constants are needed; keep the personas library (edited in parallel) out of this test.
vi.mock('@aura/aura/interaction/personas', () => ({
  ASSISTANTS_HUB_TITLE: 'Assistants',
  ASSISTANTS_HUB_DESCRIPTION: 'Helpers with their own job, way of talking and memory.',
  ASSISTANTS_HUB_TABS: [{ id: 'agents', label: 'All assistants', route: '/agents' }, { id: 'personas', label: 'Personalities', route: '/personas' }, { id: 'memory', label: 'Memory', route: '/memory' }],
}));

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const tool = (id: string, displayName: string): ToolDescriptorSummary => ({
  id, version: 1, displayName, description: `${displayName} description`, classification: 'read', permissionScope: `${id}:read`, confirmation: 'never',
  timeoutMs: 30_000, retryLimit: 0, idempotency: 'read_only', sensitivity: 'private', observableComponent: 'aura.runtime.tool_execution',
});
const CATALOG = [tool('memory.search', 'Memory search'), tool('document.search', 'Document search')];
const policy = (revision: number, grants: ReadonlyArray<ToolGrant>, createdAt = '2026-11-20T10:00:00Z'): AgentToolPolicy => ({
  id: `tp-${revision}`, agentProfileId: 'helper', revision, grants, maxCallsPerRun: grants.length ? 1 : 0, timeoutMs: 30_000, retryLimit: 0, createdAt,
});
const MEMORY: ToolGrant = { toolId: 'memory.search', toolVersion: 1 };
const FILES: ToolGrant = { toolId: 'document.search', toolVersion: 1 };

const helper: AgentProfile = {
  id: 'helper', displayName: 'Home helper', status: 'active', version: 3, currentRevisionId: 'r1',
  revisions: [{ profileId: 'helper', revisionId: 'r1', revision: 1, displayName: 'Home helper', status: 'active', purpose: 'House things.', behavioralInstructions: 'Help.', personaRevisionId: 'p1', promptBundleRevisionId: 'pb', modelPolicyRevisionId: 'mp', createdAt: '2026-11-20T10:00:00Z' }],
};

function httpError(status: number, message = 'Failed'): Error { return Object.assign(new Error(message), { status }); }

interface FakeState { catalog: ReadonlyArray<ToolDescriptorSummary>; policies: AgentToolPolicy[]; attached: string; listError?: Error; createError?: Error }

function fakeApi(state: FakeState) {
  const api = {
    listCatalog: vi.fn(async (): Promise<ToolCatalog> => ({ items: [...state.catalog] })),
    listPolicies: vi.fn(async () => {
      if (state.listError) throw state.listError;
      return { items: [...state.policies], attachedPolicyRevisionId: state.attached, agentVersion: 3 };
    }),
    createPolicy: vi.fn(async (_id: string, grants: ReadonlyArray<ToolGrant>) => {
      if (state.createError) throw state.createError;
      const created = policy(state.policies.length + 1, grants);
      state.policies.push(created);
      return created;
    }),
    attachPolicy: vi.fn(async (_id: string, policyId: string) => { state.attached = policyId; }),
  } satisfies ToolPolicyApi;
  return api;
}

const agentApi: AgentApi = {
  listAgents: async () => [helper], getAgent: vi.fn(async () => helper),
  createAgent: async () => helper, createRevision: async () => helper, setStatus: async () => helper,
};

async function render(state: FakeState) {
  const api = fakeApi(state);
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'helper' })), snapshot: { paramMap: convertToParamMap({ id: 'helper' }) } } },
      { provide: TOOL_POLICY_API, useValue: api },
      { provide: AGENT_API, useValue: agentApi },
    ],
  });
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const fixture = TestBed.createComponent(AgentToolPolicyPageComponent);
  document.body.appendChild(fixture.nativeElement);
  const el = fixture.nativeElement as HTMLElement;
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 6; i += 1) { fixture.detectChanges(); await fixture.whenStable(); await new Promise((resolve) => setTimeout(resolve)); }
    fixture.detectChanges();
  };
  await settle();
  return { fixture, el, api, show, settle, state };
}

const switches = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLButtonElement>('button[role="switch"]'));
const button = (el: HTMLElement, text: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text);

describe('AgentToolPolicyPageComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows the assistant name, plain toggles, privacy note, limits and the current version', async () => {
    const { el } = await render({ catalog: CATALOG, policies: [policy(1, []), policy(2, [MEMORY])], attached: 'tp-2' });
    expect(el.querySelector('h2')?.textContent).toContain('Home helper');
    expect(el.textContent).toContain('Last changed 20 Nov');
    expect(el.textContent).not.toContain('20 Nov 2026');
    expect(el.textContent).toContain('Turned on');
    expect(el.querySelector('#tools-heading')?.textContent).toBe('What it can use');
    expect(el.textContent).toContain("Home helper can only read. It can't change, send or delete anything.");
    expect(el.textContent).toContain('Search your memory');
    expect(el.textContent).toContain('Search your files');
    expect(el.textContent).not.toContain('memory.search');
    expect(switches(el).map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(el.textContent).toContain('Private by design');
    expect(el.textContent).toContain('Once each');
    expect(el.textContent).toContain('30 seconds per search');
    expect(el.textContent).toContain('Version 2');
    expect(el.textContent).toContain('Current');
    expect(el.textContent).toContain('Memory only');
    expect(el.textContent).toContain('Nothing turned on');
  });

  it('keeps the title and reloads the assistant after the assistant list is reset', async () => {
    const { el, settle } = await render({ catalog: CATALOG, policies: [policy(1, [MEMORY])], attached: 'tp-1' });
    const getAgent = vi.mocked(agentApi.getAgent);
    const calls = getAgent.mock.calls.length;
    TestBed.inject(AgentStore).resetSessionState();
    await settle();
    expect(el.querySelector('h2')?.textContent).toContain('Home helper');
    expect(el.textContent).toContain('Turned on');
    expect(getAgent.mock.calls.length).toBe(calls + 1);
    expect(TestBed.inject(AgentStore).find('helper')?.displayName).toBe('Home helper');
  });

  it('saves a pending change as a new version and shows a toast', async () => {
    const { el, api, show, settle } = await render({ catalog: CATALOG, policies: [policy(1, [MEMORY])], attached: 'tp-1' });
    const save = button(el, 'Save');
    expect(save?.disabled).toBe(true);
    switches(el)[1].click();
    await settle();
    expect(el.textContent).toContain("You have changes that aren't saved yet.");
    expect(button(el, 'Save')?.disabled).toBe(false);
    (el.querySelector('form') as HTMLFormElement).requestSubmit();
    await settle();
    expect(api.createPolicy).toHaveBeenCalledWith('helper', [MEMORY, FILES], 1);
    expect(api.attachPolicy).toHaveBeenCalledWith('helper', 'tp-2', 3);
    expect(show).toHaveBeenCalledWith({ message: 'Saved. Home helper can search your memory and files.', tone: 'success' });
    expect(el.textContent).toContain('Version 2');
    expect(switches(el).map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'true']);
  });

  it('Cancel reverts the toggles', async () => {
    const { el, settle } = await render({ catalog: CATALOG, policies: [policy(1, [MEMORY])], attached: 'tp-1' });
    switches(el)[0].click();
    await settle();
    expect(switches(el)[0].getAttribute('aria-checked')).toBe('false');
    button(el, 'Cancel')?.click();
    await settle();
    expect(switches(el)[0].getAttribute('aria-checked')).toBe('true');
  });

  it('keeps the choices when saving fails and offers Refresh', async () => {
    const { el, api, show, settle, state } = await render({ catalog: CATALOG, policies: [policy(1, [])], attached: 'tp-1', createError: httpError(409, 'Changed elsewhere') });
    switches(el)[0].click();
    await settle();
    (el.querySelector('form') as HTMLFormElement).requestSubmit();
    await settle();
    expect(el.textContent).toContain("Couldn't save. Refresh and try again; your choices are kept.");
    expect(switches(el)[0].getAttribute('aria-checked')).toBe('true');
    expect(show).not.toHaveBeenCalled();
    state.createError = undefined;
    button(el, 'Refresh')?.click();
    await settle();
    expect(api.listPolicies.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(el.textContent).not.toContain("Couldn't save.");
    expect(switches(el)[0].getAttribute('aria-checked')).toBe('true');
  });

  it('says when nothing is registered', async () => {
    const { el } = await render({ catalog: [], policies: [], attached: '' });
    expect(el.textContent).toContain('Nothing available to turn on yet');
    expect(el.textContent).toContain('No earlier versions. Each save adds one here.');
    expect(button(el, 'Save')).toBeUndefined();
  });

  it('shows a load error with Try again', async () => {
    const { el, api, settle, state } = await render({ catalog: CATALOG, policies: [policy(1, [])], attached: 'tp-1', listError: httpError(500) });
    expect(el.textContent).toContain("Couldn't load what Home helper can use");
    // One failure, one error block: the versions card waits for the retry.
    expect(el.textContent).not.toContain("Couldn't load earlier versions.");
    expect(el.querySelectorAll('aura-error-state')).toHaveLength(1);
    expect(button(el, 'Save')?.disabled).toBe(true);
    state.listError = undefined;
    button(el, 'Try again')?.click();
    await settle();
    expect(api.listPolicies).toHaveBeenCalledTimes(2);
    expect(switches(el)).toHaveLength(2);
  });

  it('turns read-only after a 403 on save', async () => {
    const { el, settle } = await render({ catalog: CATALOG, policies: [policy(1, [MEMORY])], attached: 'tp-1', createError: httpError(403) });
    switches(el)[1].click();
    await settle();
    (el.querySelector('form') as HTMLFormElement).requestSubmit();
    await settle();
    expect(el.textContent).toContain('Only the owner can change what assistants can use.');
    expect(switches(el).every((s) => s.disabled)).toBe(true);
    expect(switches(el).map((s) => s.getAttribute('aria-checked'))).toEqual(['true', 'false']);
    expect(button(el, 'Save')).toBeUndefined();
  });

  it('names the action on a 403 load and asks to sign in again on a 401', async () => {
    const first = await render({ catalog: CATALOG, policies: [], attached: '', listError: httpError(403) });
    expect(first.el.textContent).toContain("You can't see what this assistant can use");
    expect(button(first.el, 'Try again')).toBeUndefined();
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    const second = await render({ catalog: CATALOG, policies: [], attached: '', listError: httpError(401) });
    expect(second.el.textContent).toContain('Your session ended');
    const signIn = Array.from(second.el.querySelectorAll('a')).find((a) => a.textContent?.trim() === 'Sign in again');
    expect(signIn?.getAttribute('href')).toMatch(/^\/api\/v1\/auth\/login\?return_to=/);
    expect(button(second.el, 'Try again')).toBeUndefined();
  });

  it('pages earlier versions 50 at a time and expands a row', async () => {
    const policies = Array.from({ length: 63 }, (_, i) => policy(i + 1, i % 2 ? [FILES] : [MEMORY, FILES]));
    const { el, settle } = await render({ catalog: CATALOG, policies, attached: 'tp-63' });
    const rows = () => el.querySelectorAll('aura-tool-policy-versions li');
    expect(rows()).toHaveLength(50);
    expect(el.textContent).toContain('Showing 50 of 63 versions');
    button(el, 'Load more')?.click();
    await settle();
    expect(rows()).toHaveLength(63);
    const details = el.querySelector('aura-tool-policy-versions details') as HTMLDetailsElement;
    expect(details.querySelector('summary')?.textContent).toContain('Version 62');
    expect(details.textContent).toContain('Files only');
    expect(details.querySelector('dl')?.textContent).toContain('Search your memoryOff');
  });
});
