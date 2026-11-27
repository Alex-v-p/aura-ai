import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import type { AgentMemoryPolicy } from '@aura/aura-api-client';
import { AGENT_API, type AgentApi, type AgentProfile } from '@aura/aura/interaction/agents';
import { AuraToastService } from '@aura/shared/ui';
import { BehaviorSubject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentMemoryPolicyPageComponent } from './agent-memory-policy-page.component';
import { MEMORY_API, type MemoryApi } from './memory-models';
import { MemoryStore } from './memory-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const now = '2026-11-20T10:00:00Z';
const profile = (id: string, name: string, status: 'active' | 'disabled' = 'active'): AgentProfile => ({
  id, displayName: name, status, version: 3, currentRevisionId: `${id}-r1`,
  revisions: [{ profileId: id, revisionId: `${id}-r1`, revision: 1, displayName: name, status, purpose: `${name} purpose`, behavioralInstructions: '', personaRevisionId: 'p', promptBundleRevisionId: 'b', modelPolicyRevisionId: 'm', createdAt: now }],
});
const policy = (revision: number, patch: Partial<AgentMemoryPolicy> = {}): AgentMemoryPolicy => ({
  id: `policy-${revision}`, agentProfileId: 'helper', revision, recallMode: 'automatic', automaticRecallThreshold: 0.7, sharedUserRead: true,
  currentAgentRead: true, sharedUserPromotion: false, fallbackRelevanceThreshold: 0.45, maxMemories: 5, contextBudgetFraction: 0.05,
  fallbackAgentProfileIds: [], createdAt: now, ...patch,
});

interface Fixture { policies: AgentMemoryPolicy[]; attached: string; agentVersion: number; failCreate?: { status: number }; failAttach?: { status: number }; failList?: { status: number }; }

async function setup(state: Fixture, routeId = 'helper') {
  const created: Array<Parameters<MemoryApi['createAgentPolicy']>[1]> = [];
  const attached: Array<{ id: string; version: number }> = [];
  const memoryApi = {
    listAgentPolicies: vi.fn(async () => {
      if (state.failList) throw state.failList;
      return { items: [...state.policies], attachedPolicyRevisionId: state.attached, agentVersion: state.agentVersion };
    }),
    createAgentPolicy: vi.fn(async (_agent: string, body: Parameters<MemoryApi['createAgentPolicy']>[1]) => {
      if (state.failCreate) throw state.failCreate;
      created.push(body);
      const next = policy(state.policies.length + 1, { ...body, recallMode: body.recallMode ?? 'off', automaticRecallThreshold: body.automaticRecallThreshold ?? 0.7 });
      state.policies.push(next);
      return next;
    }),
    attachAgentPolicy: vi.fn(async (_agent: string, id: string, version: number) => {
      if (state.failAttach) throw state.failAttach;
      attached.push({ id, version });
      state.attached = id;
      state.agentVersion += 1;
      return { id: 'helper', version: state.agentVersion };
    }),
  } as unknown as MemoryApi;
  const agents = [profile('helper', 'Home helper'), profile('aura', 'Aura'), profile('money', 'Money check'), profile('garden', 'Garden planner', 'disabled')];
  const agentApi = { listAgents: async () => agents, getAgent: async (id: string) => agents.find((agent) => agent.id === id) } as unknown as AgentApi;
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: routeId })) } },
      { provide: MEMORY_API, useValue: memoryApi },
      { provide: AGENT_API, useValue: agentApi },
    ],
  });
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const fixture = TestBed.createComponent(AgentMemoryPolicyPageComponent);
  document.body.appendChild(fixture.nativeElement);
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => { for (let i = 0; i < 6; i += 1) { await fixture.whenStable(); fixture.detectChanges(); await Promise.resolve(); } };
  fixture.detectChanges();
  return { fixture, el, settle, created, attached, show, memoryApi };
}

const button = (el: HTMLElement, text: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === text);
const switchFor = (el: HTMLElement, id: string) => el.querySelector<HTMLButtonElement>(`aura-switch button[aria-labelledby="${id}"]`);

describe('AgentMemoryPolicyPageComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows the loading state with Save waiting, then the attached settings and versions', async () => {
    const { el, settle } = await setup({ policies: [policy(1, { recallMode: 'off' }), policy(2)], attached: 'policy-2', agentVersion: 3 });
    expect(el.textContent).toContain('Loading current settings…');
    expect(button(el, 'Save')?.disabled).toBe(true);
    await settle();
    expect(el.querySelector('h3#amp-title')?.textContent).toBe('What it remembers');
    expect(el.querySelector('.title h2')?.textContent).toBe('Home helper');
    expect(el.querySelector<HTMLInputElement>('input[name="maxMemories"]')?.value).toBe('5');
    expect(el.querySelector<HTMLInputElement>('aura-segmented input[value="automatic"]')?.checked).toBe(true);
    const rows = Array.from(el.querySelectorAll('.vrow'));
    expect(rows.map((row) => row.querySelector('b')?.textContent)).toEqual(['Version 2', 'Version 1']);
    expect(rows[0].textContent).toContain('Current');
    expect(button(rows[1] as HTMLElement, 'Use this version')).toBeTruthy();
    expect(el.querySelector('.title aura-pill')?.textContent?.trim()).toBe('Turned on');
    // Nothing changed yet: Save would only add a duplicate version.
    expect(button(el, 'Save')?.disabled).toBe(true);
    switchFor(el, 'amp-own')?.click();
    await settle();
    expect(button(el, 'Save')?.disabled).toBe(false);
  });

  it('keeps unsaved edits after a conflict reload and only moves the baseline', async () => {
    const state: Fixture = { policies: [policy(1)], attached: 'policy-1', agentVersion: 3, failCreate: { status: 409 } };
    const { el, settle } = await setup(state);
    await settle();
    switchFor(el, 'amp-promote')?.click();
    await settle();
    button(el, 'Save')?.click();
    await settle();
    expect(el.textContent).toContain('These settings changed somewhere else');
    state.failCreate = undefined;
    state.policies.push(policy(2, { maxMemories: 7 }));
    state.attached = 'policy-2';
    button(el, 'Reload settings')?.click();
    await settle();
    expect(switchFor(el, 'amp-promote')?.getAttribute('aria-checked')).toBe('true');
    expect(el.querySelectorAll('.vrow')[0].textContent).toContain('Current');
    expect(button(el, 'Save')?.disabled).toBe(false);
  });

  it('asks before Use this version drops unsaved edits', async () => {
    const { el, settle, attached } = await setup({ policies: [policy(1, { recallMode: 'off' }), policy(2)], attached: 'policy-2', agentVersion: 3 });
    await settle();
    switchFor(el, 'amp-promote')?.click();
    await settle();
    button(el.querySelectorAll<HTMLElement>('.vrow')[1], 'Use this version')?.click();
    await settle();
    expect(attached).toHaveLength(0);
    expect(el.querySelector('dialog')?.textContent).toContain('Your unsaved changes on this page will be lost.');
    button(el, 'Use version 1')?.click();
    await settle();
    expect(attached).toEqual([{ id: 'policy-1', version: 3 }]);
    expect(switchFor(el, 'amp-promote')?.getAttribute('aria-checked')).toBe('false');
    expect(el.querySelector<HTMLInputElement>('aura-segmented input[value="off"]')?.checked).toBe(true);
  });

  it('reloads the settings after a session reset that was not an auth failure', async () => {
    const { el, settle, memoryApi } = await setup({ policies: [policy(1)], attached: 'policy-1', agentVersion: 3 });
    await settle();
    TestBed.inject(MemoryStore).resetSessionState();
    await settle();
    expect(memoryApi.listAgentPolicies).toHaveBeenCalledTimes(2);
    expect(el.textContent).not.toContain('Your session ended');
    expect(el.querySelectorAll('.vrow')).toHaveLength(1);
  });

  it('shows the not-found state for an unknown assistant', async () => {
    const { el, settle } = await setup({ policies: [], attached: '', agentVersion: 1 }, 'missing');
    await settle();
    expect(el.textContent).toContain("We can't find this assistant");
    expect(Array.from(el.querySelectorAll('a[href="/agents"]')).some((link) => link.textContent?.includes('Back to Assistants'))).toBe(true);
    expect(el.querySelector('aura-tabs[label="Assistant sections"], [id^="assistant-section-tab"]')).toBeNull();
  });

  it('shows the starting settings note when nothing was saved yet, and the Off note with a To review link', async () => {
    const { el, settle } = await setup({ policies: [], attached: '', agentVersion: 1 });
    await settle();
    expect(el.textContent).toContain("Using Aura's starting settings");
    expect(el.textContent).toContain('No earlier versions.');
    expect(el.textContent).toContain('Remembering is off for Home helper.');
    expect(el.querySelector('.off-note a')?.getAttribute('href')).toBe('/memory/candidates');
  });

  it('saves by creating a revision and attaching it, then toasts Saved with Undo', async () => {
    const { el, settle, created, attached, show } = await setup({ policies: [policy(1)], attached: 'policy-1', agentVersion: 3 });
    await settle();
    switchFor(el, 'amp-promote')?.click();
    await settle();
    button(el, 'Save')?.click();
    await settle();
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ sharedUserPromotion: true, maxMemories: 5, expectedRevision: 1 });
    expect(attached).toEqual([{ id: 'policy-2', version: 3 }]);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Saved. New chats with Home helper use this.', tone: 'success', actionLabel: 'Undo' }));
    const rows = Array.from(el.querySelectorAll('.vrow'));
    expect(rows[0].textContent).toContain('Version 2');
    expect(rows[0].textContent).toContain('Current');
  });

  it('blocks Save on an out-of-range value and shows it inline', async () => {
    const { el, settle, created } = await setup({ policies: [policy(1)], attached: 'policy-1', agentVersion: 3 });
    await settle();
    const max = el.querySelector<HTMLInputElement>('input[name="maxMemories"]');
    if (!max) throw new Error('missing input');
    max.value = '12';
    max.dispatchEvent(new Event('input'));
    await settle();
    button(el, 'Save')?.click();
    await settle();
    expect(created).toHaveLength(0);
    expect(max.getAttribute('aria-invalid')).toBe('true');
    expect(el.textContent).toContain('Between 1 and 8.');
    expect(max.value).toBe('12');
  });

  it('keeps the choices and offers Try again when saving fails', async () => {
    const state: Fixture = { policies: [policy(1)], attached: 'policy-1', agentVersion: 3, failCreate: { status: 500 } };
    const { el, settle, created } = await setup(state);
    await settle();
    switchFor(el, 'amp-own')?.click();
    await settle();
    button(el, 'Save')?.click();
    await settle();
    expect(el.textContent).toContain("Couldn't save memory settings");
    expect(switchFor(el, 'amp-own')?.getAttribute('aria-checked')).toBe('false');
    state.failCreate = undefined;
    button(el, 'Try again')?.click();
    await settle();
    expect(created).toHaveLength(1);
    expect(el.textContent).not.toContain("Couldn't save memory settings");
  });

  it('switches to an earlier version with a toast, and shows an inline error when that fails', async () => {
    const state: Fixture = { policies: [policy(1, { recallMode: 'off' }), policy(2)], attached: 'policy-2', agentVersion: 3 };
    const { el, settle, attached, show } = await setup(state);
    await settle();
    state.failAttach = { status: 500 };
    button(el.querySelectorAll<HTMLElement>('.vrow')[1], 'Use this version')?.click();
    await settle();
    expect(el.textContent).toContain("Couldn't switch to version 1. Refresh and try again.");
    state.failAttach = undefined;
    button(el.querySelectorAll<HTMLElement>('.vrow')[1], 'Use this version')?.click();
    await settle();
    expect(attached).toEqual([{ id: 'policy-1', version: 3 }]);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Now using version 1.', actionLabel: 'Undo' }));
    const rows = Array.from(el.querySelectorAll('.vrow'));
    expect(rows[1].textContent).toContain('Current');
    expect(rows[0].textContent).not.toContain('Current');
    expect(el.querySelector<HTMLInputElement>('aura-segmented input[value="off"]')?.checked).toBe(true);
  });

  it('shows a load error with Try again', async () => {
    const state: Fixture = { policies: [policy(1)], attached: 'policy-1', agentVersion: 3, failList: { status: 500 } };
    const { el, settle } = await setup(state);
    await settle();
    expect(el.textContent).toContain("Couldn't load memory settings");
    expect(button(el, 'Save')?.disabled).toBe(true);
    state.failList = undefined;
    button(el, 'Try again')?.click();
    await settle();
    expect(el.textContent).not.toContain("Couldn't load memory settings");
    expect(el.querySelectorAll('.vrow')).toHaveLength(1);
  });

  it('names the action on 403 and asks to sign in again on 401, without a retry', async () => {
    const forbidden = await setup({ policies: [], attached: '', agentVersion: 1, failList: { status: 403 } });
    await forbidden.settle();
    expect(forbidden.el.textContent).toContain("You can't change what this assistant remembers");
    expect(button(forbidden.el, 'Try again')).toBeUndefined();
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    const expired = await setup({ policies: [], attached: '', agentVersion: 1, failList: { status: 401 } });
    await expired.settle();
    expect(expired.el.textContent).toContain('Your session ended');
    expect(expired.el.querySelector('a[href^="/api/v1/auth/login"]')?.textContent?.trim()).toBe('Sign in again');
  });
});
