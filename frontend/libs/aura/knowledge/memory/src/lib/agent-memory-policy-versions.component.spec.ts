import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import type { AgentMemoryPolicy } from '@aura/aura-api-client';
import { AuraPreferencesService } from '@aura/shared/ui';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentMemoryPolicyVersionsComponent } from './agent-memory-policy-versions.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const policy = (revision: number, patch: Partial<AgentMemoryPolicy> = {}): AgentMemoryPolicy => ({
  id: `policy-${revision}`, agentProfileId: 'helper', revision, recallMode: 'automatic', automaticRecallThreshold: 0.7, sharedUserRead: true,
  currentAgentRead: true, sharedUserPromotion: false, fallbackRelevanceThreshold: 0.45, maxMemories: 5, contextBudgetFraction: 0.05,
  fallbackAgentProfileIds: [], createdAt: `${new Date().getFullYear()}-10-02T12:00:00Z`, ...patch,
});

function render(inputs: Record<string, unknown>, technical = false) {
  TestBed.configureTestingModule({});
  TestBed.inject(AuraPreferencesService).showTechnicalDetails.set(technical);
  const fixture = TestBed.createComponent(AgentMemoryPolicyVersionsComponent);
  document.body.appendChild(fixture.nativeElement);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const used: AgentMemoryPolicy[] = [];
  fixture.componentInstance.use.subscribe((item) => used.push(item));
  return { fixture, el, used };
}

const rows = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.vrow'));
const useButton = (row: HTMLElement) => Array.from(row.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Use this version');

describe('AgentMemoryPolicyVersionsComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('lists versions with the Current pill, a plain summary and Use this version on the others', () => {
    const names: Record<string, string> = { aura: 'Aura', money: 'Money check' };
    const { el, used } = render({
      versions: [policy(3, { maxMemories: 8, fallbackAgentProfileIds: ['aura', 'money'] }), policy(2, { recallMode: 'off' })],
      currentId: 'policy-3', nameOf: (id: string) => names[id] ?? 'another assistant',
    });
    const [first, second] = rows(el);
    expect(first.textContent).toContain('Version 3');
    expect(first.textContent).toContain('Current');
    expect(first.textContent).toContain('2 Oct · Automatic, up to 8 memories, reads Aura and Money check');
    expect(useButton(first)).toBeUndefined();
    expect(second.textContent).toContain('2 Oct · Off');
    useButton(second)?.click();
    expect(used.map((item) => item.id)).toEqual(['policy-2']);
    expect(el.textContent).toContain('Chats already going keep the version they started with.');
    expect(el.textContent).not.toContain('policy-3');
  });

  it('shows empty and loading states', () => {
    const empty = render({ versions: [] });
    expect(empty.el.textContent).toContain('No earlier versions.');
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    const loading = render({ versions: [], loading: true });
    expect(loading.el.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(loading.el.textContent).toContain('Loading versions…');
  });

  it('shows the failure inline next to its row and hides Use this version when read-only', () => {
    const { el, fixture } = render({ versions: [policy(2), policy(1)], currentId: 'policy-2', failedId: 'policy-1' });
    const failed = rows(el)[1];
    expect(failed.querySelector('[role="alert"]')?.textContent).toContain("Couldn't switch to version 1. Refresh and try again.");
    expect(useButton(failed)?.getAttribute('aria-describedby')).toBe('amp-version-error-policy-1');
    fixture.componentRef.setInput('readOnly', true);
    fixture.detectChanges();
    expect(useButton(rows(el)[1])).toBeUndefined();
  });

  it('pages long lists and shows ids only with technical details on', () => {
    const versions = Array.from({ length: 5 }, (_, index) => policy(5 - index));
    const { el, fixture } = render({ versions, currentId: 'policy-5', pageSize: 2 }, true);
    expect(rows(el)).toHaveLength(2);
    expect(el.textContent).toContain('Showing 2 of 5 versions');
    expect(el.textContent).toContain('policy-5');
    Array.from(el.querySelectorAll('button')).find((item) => item.textContent?.trim() === 'Load more')?.click();
    fixture.detectChanges();
    expect(rows(el)).toHaveLength(4);
  });
});
