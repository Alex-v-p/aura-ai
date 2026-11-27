import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { PERSONA_API } from '@aura/aura/interaction/personas';
import { AGENT_API } from './agent-models';
import { AgentStore } from './agent-store';
import { AgentDetailBasicsComponent } from './agent-detail-basics.component';
import { FakeDetailAgentApi, detailAgent, fakeDetailPersonaApi } from './agent-detail-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function setup() {
  const api = new FakeDetailAgentApi();
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AGENT_API, useValue: api }, { provide: PERSONA_API, useValue: fakeDetailPersonaApi() }] });
  const store = TestBed.inject(AgentStore);
  await settle();
  const fixture = TestBed.createComponent(AgentDetailBasicsComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.componentRef.setInput('agent', store.find('home') ?? detailAgent());
  fixture.detectChanges();
  await fixture.whenStable();
  const el = fixture.nativeElement as HTMLElement;
  const refresh = async () => { await settle(); fixture.detectChanges(); await fixture.whenStable(); };
  return { api, el, refresh };
}

describe('AgentDetailBasicsComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('renders the four Basics fields with help text and the side cards', async () => {
    const { el } = await setup();
    expect(el.querySelector('h2')?.textContent).toBe('Basics');
    expect(Array.from(el.querySelectorAll('label')).map((label) => label.textContent?.trim())).toEqual(expect.arrayContaining(['Name', "What it's for", 'Instructions']));
    expect(el.querySelector('aura-assistant-personality-picker')).not.toBeNull();
    expect(el.textContent).toContain('One sentence. Shown on its card and in the assistant picker.');
    expect(el.querySelector('a[href="/agents/home/tools"]')?.textContent).toContain('Open tab');
    expect(el.querySelector('a[href="/agents/home/memory"]')?.textContent).toContain('Open tab');
    expect(el.textContent).toContain('No changes yet.');
  });

  it('focuses the first problem when a required field is empty', async () => {
    const { api, el, refresh } = await setup();
    const purpose = el.querySelector('#agent-basics-purpose') as HTMLInputElement;
    purpose.value = '';
    purpose.dispatchEvent(new Event('input'));
    await refresh();
    (Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Save') as HTMLButtonElement).click();
    await refresh();
    expect(el.textContent).toContain("Say in one sentence what it's for.");
    expect(document.activeElement).toBe(purpose);
    expect(api.calls.some((call) => call.method === 'createRevision')).toBe(false);
  });
});
