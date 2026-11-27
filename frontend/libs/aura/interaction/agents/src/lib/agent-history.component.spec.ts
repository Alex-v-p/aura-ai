import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { AuraPreferencesService } from '@aura/shared/ui';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentProfile, AgentRevision } from './agent-models';
import { AgentHistoryComponent, HISTORY_PAGE_SIZE } from './agent-history.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function revision(n: number, patch: Partial<AgentRevision> = {}): AgentRevision {
  return {
    profileId: 'helper', revisionId: `rev-${n}`, revision: n, displayName: 'Home helper', status: 'active',
    purpose: 'Keeps track of the house: bills and repairs.', behavioralInstructions: 'Help me run the house.', personaRevisionId: 'persona-1',
    promptBundleRevisionId: `prompt-${n}`, modelPolicyRevisionId: 'model-policy-default', memoryPolicyRevisionId: 'mp-r1',
    toolPolicyRevisionId: 'tp-r1', createdAt: '2026-09-14T21:30:00Z', ...patch,
  };
}

function agent(revisions: AgentRevision[], currentRevisionId = revisions.at(-1)?.revisionId ?? ''): AgentProfile {
  return { id: 'helper', displayName: 'Home helper', status: 'active', version: revisions.length, currentRevisionId, revisions };
}

const THREE = [
  revision(1),
  revision(2, { behavioralInstructions: 'Help me run the house. Book repairs under a limit.' }),
  revision(3, { behavioralInstructions: 'Help me run the house. Book repairs under a limit.', purpose: 'Keeps track of the house: bills, repairs and the garden.', personaRevisionId: 'persona-2' }),
];

function render(inputs: Record<string, unknown>, technical = false) {
  TestBed.configureTestingModule({});
  TestBed.inject(AuraPreferencesService).showTechnicalDetails.set(technical);
  const fixture = TestBed.createComponent(AgentHistoryComponent);
  document.body.appendChild(fixture.nativeElement);
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

const rows = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.vrow'));
const button = (el: HTMLElement, text: string) =>
  Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((b) => b.textContent?.trim() === text || b.getAttribute('aria-label') === text);

describe('AgentHistoryComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('lists versions newest first with the Current pill, purpose and what changed', () => {
    const { el } = render({ agent: agent(THREE), personaNames: { 'persona-1': 'Friendly coach' } });
    expect(el.querySelector('h2')?.textContent).toBe('History');
    const list = rows(el);
    expect(list.map((row) => row.querySelector('h3')?.textContent)).toEqual(['Version 3', 'Version 2', 'Version 1']);
    expect(list[0].textContent).toContain('Current');
    expect(list[1].textContent).not.toContain('Current');
    expect(list[0].textContent).toContain('bills, repairs and the garden');
    expect(list[0].textContent).toContain("Changed: what it's for, personality (was Friendly coach)");
    expect(list[1].textContent).toContain('Changed: instructions');
    expect(list[2].textContent).toContain('Created');
    expect(list[0].querySelector('time')?.getAttribute('datetime')).toBe('2026-09-14T21:30:00Z');
    expect(button(list[0], 'Compare with current')).toBeUndefined();
    expect(button(el, 'Compare with current, version 2')).toBeTruthy();
    expect(el.textContent).toContain('Showing 3 of 3 versions');
  });

  it('marks the current version by id, not by position', () => {
    const { el } = render({ agent: agent(THREE, 'rev-2') });
    expect(rows(el)[1].textContent).toContain('Current');
    expect(rows(el)[0].textContent).not.toContain('Current');
  });

  it('keeps technical references behind a closed disclosure unless technical details are on', () => {
    const closed = render({ agent: agent(THREE) });
    const details = closed.el.querySelector('details') as HTMLDetailsElement;
    expect(details.querySelector('summary')?.textContent).toBe('Technical details');
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('prompt-3');
    expect(details.textContent).toContain('mp-r1');
    expect(details.textContent).toContain('tp-r1');
    TestBed.resetTestingModule();
    const open = render({ agent: agent(THREE) }, true);
    expect((open.el.querySelector('details') as HTMLDetailsElement).open).toBe(true);
  });

  it('keeps a disclosure the user opened open across re-renders', () => {
    const { fixture, el } = render({ agent: agent(THREE) });
    const details = el.querySelector('details') as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    fixture.componentRef.setInput('agent', agent([...THREE]));
    fixture.detectChanges();
    expect((el.querySelector('details') as HTMLDetailsElement).open).toBe(true);
    expect(fixture.componentInstance.isTechOpen('rev-3')).toBe(true);
    expect(fixture.componentInstance.isTechOpen('rev-2')).toBe(false);
  });

  it('says when there is only one version and offers no compare', () => {
    const { el } = render({ agent: agent([revision(1)]) });
    expect(rows(el)).toHaveLength(1);
    expect(el.textContent).toContain('Only one version so far. Each Save adds one here.');
    expect(button(el, 'Compare versions')).toBeUndefined();
    expect(el.querySelector('aura-load-more')).toBeNull();
  });

  it('shows a row skeleton while loading and an inline retry on error', () => {
    const loading = render({ agent: null, loading: true });
    expect(loading.el.querySelector('h2')?.textContent).toBe('History');
    expect(loading.el.querySelector('section.history')?.hasAttribute('aria-busy')).toBe(false);
    expect(loading.el.querySelector('.rows')?.getAttribute('aria-busy')).toBe('true');
    expect(loading.el.querySelector('.rows aura-loading-state')).toBeNull();
    expect(loading.el.querySelector('aura-loading-state')).toBeTruthy();
    expect(rows(loading.el)).toHaveLength(0);
    TestBed.resetTestingModule();
    const failed = render({ agent: agent(THREE), error: "We couldn't load this assistant's versions." });
    expect(failed.el.textContent).toContain("Couldn't load history.");
    let retries = 0;
    failed.fixture.componentInstance.retry.subscribe(() => retries++);
    button(failed.el, 'Try again')?.click();
    expect(retries).toBe(1);
    expect(rows(failed.el)).toHaveLength(0);
  });

  it('pages long histories by 50 on the client', () => {
    const many = Array.from({ length: 120 }, (_, index) => revision(index + 1));
    const { fixture, el } = render({ agent: agent(many) });
    expect(rows(el)).toHaveLength(HISTORY_PAGE_SIZE);
    expect(rows(el)[0].querySelector('h3')?.textContent).toBe('Version 120');
    expect(el.textContent).toContain('Showing 50 of 120 versions');
    button(el, 'Load more')?.click();
    fixture.detectChanges();
    expect(rows(el)).toHaveLength(100);
    button(el, 'Load more')?.click();
    fixture.detectChanges();
    expect(rows(el)).toHaveLength(120);
    expect(button(el, 'Load more')).toBeUndefined();
  });

  it('opens Compare with that version and current, and Close returns focus to the list', async () => {
    const { fixture, el } = render({ agent: agent(THREE) });
    const opener = button(el, 'Compare with current, version 1') as HTMLButtonElement;
    opener.focus();
    opener.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('aura-agent-history-compare')).toBeTruthy();
    expect((el.querySelector('#history-compare-from') as HTMLSelectElement).value).toBe('rev-1');
    expect((el.querySelector('#history-compare-to') as HTMLSelectElement).value).toBe('rev-3');
    expect(el.querySelectorAll('.col')).toHaveLength(2);
    expect(rows(el)).toHaveLength(3);
    button(el, 'Close')?.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(el.querySelector('aura-agent-history-compare')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('opens Compare from the header with nothing picked on the left', () => {
    const { fixture, el } = render({ agent: agent(THREE) });
    button(el, 'Compare versions')?.click();
    fixture.detectChanges();
    expect((el.querySelector('#history-compare-from') as HTMLSelectElement).value).toBe('');
    expect(el.textContent).toContain('Pick two versions to compare.');
  });
});
