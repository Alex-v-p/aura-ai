import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraPreferencesService } from '@aura/shared/ui';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentToolPolicy } from '@aura/aura-api-client';
import { ToolPolicyVersionsComponent } from './tool-policy-versions.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const policy = (revision: number): AgentToolPolicy => ({
  id: `tp-${revision}`, agentProfileId: 'a', revision, grants: revision % 2 ? [] : [{ toolId: 'memory.search', toolVersion: 1 }],
  maxCallsPerRun: 1, timeoutMs: 30_000, retryLimit: 0, createdAt: '2026-11-20T10:00:00Z',
});

function render(inputs: Record<string, unknown>, technical = false) {
  TestBed.configureTestingModule({});
  TestBed.inject(AuraPreferencesService).showTechnicalDetails.set(technical);
  const fixture = TestBed.createComponent(ToolPolicyVersionsComponent);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

describe('ToolPolicyVersionsComponent', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lists newest first with the Current pill and hides ids unless technical details are on', () => {
    const { el } = render({ policies: [policy(1), policy(2)], catalog: [], currentId: 'tp-2' });
    const rows = Array.from(el.querySelectorAll('li'));
    expect(rows[0].textContent).toContain('Version 2');
    expect(rows[0].textContent).toContain('Current');
    expect(rows[1].querySelector('summary')?.textContent).toContain('Version 1');
    expect(rows[1].textContent).toContain('Nothing turned on');
    expect(el.textContent).not.toContain('tp-2');
    TestBed.resetTestingModule();
    const tech = render({ policies: [policy(1), policy(2)], catalog: [], currentId: 'tp-2' }, true);
    expect(tech.el.textContent).toContain('tp-2');
  });

  it('names unknown abilities plainly and starts at 50 again for another assistant', () => {
    const unknown: AgentToolPolicy = { ...policy(2), id: 'tp-x', grants: [{ toolId: 'calendar.read', toolVersion: 1 }] };
    const many = Array.from({ length: 60 }, (_, i) => policy(i + 1));
    const { el, fixture } = render({ agentId: 'a', policies: [policy(1), unknown], catalog: [], currentId: 'tp-1' });
    expect(el.querySelector('details dl')?.textContent).toContain('Another ability');
    expect(el.textContent).not.toContain('calendar.read');
    const pill = el.querySelector('aura-pill');
    expect(pill?.classList.contains('dot')).toBe(false);
    fixture.componentRef.setInput('policies', many);
    fixture.detectChanges();
    fixture.componentInstance.more();
    fixture.detectChanges();
    expect(el.querySelectorAll('li')).toHaveLength(60);
    fixture.componentRef.setInput('agentId', 'b');
    fixture.detectChanges();
    expect(el.querySelectorAll('li')).toHaveLength(50);
  });

  it('shows empty, loading and error states', () => {
    expect(render({ policies: [] }).el.textContent).toContain('No earlier versions. Each save adds one here.');
    TestBed.resetTestingModule();
    const loading = render({ policies: [], loading: true }).el;
    expect(loading.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(loading.querySelector('[aria-busy="true"] [role="status"]')).toBeNull();
    expect(loading.textContent).toContain('Loading versions…');
    TestBed.resetTestingModule();
    const { el, fixture } = render({ policies: [], error: 'boom' });
    let retried = 0;
    fixture.componentInstance.retry.subscribe(() => { retried += 1; });
    expect(el.textContent).toContain("Couldn't load earlier versions.");
    (Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Try again') as HTMLButtonElement).click();
    expect(retried).toBe(1);
  });
});
