import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import { AuraPreferencesService } from '@aura/shared/ui';
import { AgentListCardComponent } from './agent-list-card.component';
import { fakeAgent } from './agent-list-testing';
import type { AgentProfile } from './agent-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

async function render(agent: AgentProfile, personality: string | null, technical = false) {
  TestBed.configureTestingModule({ imports: [AgentListCardComponent], providers: [provideRouter([])] });
  TestBed.inject(AuraPreferencesService).setShowTechnicalDetails(technical);
  const fixture = TestBed.createComponent(AgentListCardComponent);
  fixture.componentRef.setInput('agent', agent);
  fixture.componentRef.setInput('personality', personality);
  fixture.detectChanges();
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('AgentListCardComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows name, purpose, personality and Turned on, linking to the assistant', async () => {
    const el = await render(fakeAgent('home', 'Home helper', { purpose: 'Keeps track of the house.' }), 'Calm and practical');
    const link = el.querySelector('a') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/agents/home');
    expect(el.querySelector('h2')?.textContent).toContain('Home helper');
    expect(el.textContent).toContain('Keeps track of the house.');
    expect(el.textContent).toContain('Personality: Calm and practical');
    expect(el.querySelector('aura-pill')?.textContent).toContain('Turned on');
    expect(el.textContent).not.toContain('workflow');
    expect(el.textContent).not.toContain('Version');
  });

  it('marks a turned-off assistant and omits an unknown personality', async () => {
    const el = await render(fakeAgent('garden', 'Garden planner', { status: 'disabled' }), null);
    expect(el.querySelector('a')?.classList).toContain('off');
    expect(el.querySelector('aura-pill')?.textContent).toContain('Turned off');
    expect(el.textContent).not.toContain('Personality:');
  });

  it('truncates long names with the full text as tooltip', async () => {
    const name = 'Paperwork for the flat and the house, with every letter from both landlords';
    const el = await render(fakeAgent('long', name), null);
    expect(el.querySelector('h2 aura-truncate')?.getAttribute('title')).toBe(name);
  });

  it('shows the version only with technical details on', async () => {
    const el = await render(fakeAgent('home', 'Home helper'), null, true);
    expect(el.textContent).toContain('Version 1');
  });
});
