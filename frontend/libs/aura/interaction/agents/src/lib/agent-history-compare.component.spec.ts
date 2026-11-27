import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentRevision } from './agent-models';
import { AgentHistoryCompareComponent } from './agent-history-compare.component';
import { formatVersionDay } from './agent-history-summary';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

function revision(n: number, patch: Partial<AgentRevision> = {}): AgentRevision {
  return {
    profileId: 'helper', revisionId: `rev-${n}`, revision: n, displayName: 'Home helper', status: 'active',
    purpose: 'Keeps track of the house.', behavioralInstructions: 'Help me run the house.', personaRevisionId: 'persona-1',
    promptBundleRevisionId: `prompt-${n}`, modelPolicyRevisionId: 'model-policy-default', createdAt: '2026-10-02T10:05:00Z', ...patch,
  };
}

const REVISIONS = [
  revision(4, { behavioralInstructions: 'For repairs, suggest who to call and draft the message. Use euros.', purpose: 'Bills, repairs and the garden.' }),
  revision(2, { behavioralInstructions: "For repairs, suggest who to call and book a slot if it's cheap. Use euros." }),
];

function render(fromId: string, toId = 'rev-4') {
  const fixture = TestBed.createComponent(AgentHistoryCompareComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.componentRef.setInput('revisions', REVISIONS);
  fixture.componentRef.setInput('currentRevisionId', 'rev-4');
  fixture.componentRef.setInput('fromId', fromId);
  fixture.componentRef.setInput('toId', toId);
  fixture.detectChanges();
  return { fixture, el: fixture.nativeElement as HTMLElement };
}

function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

describe('AgentHistoryCompareComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('asks for two versions while one is missing', () => {
    const { el } = render('');
    expect(el.querySelector('h2')?.textContent).toContain('Compare versions');
    expect(el.textContent).toContain('Pick two versions to compare.');
    const options = Array.from(el.querySelectorAll<HTMLOptionElement>('#history-compare-to option')).map((o) => o.textContent?.trim());
    const day = formatVersionDay('2026-10-02T10:05:00Z');
    expect(options).toEqual(['Pick a version', `Version 4 · ${day} (current)`, `Version 2 · ${day}`]);
    expect(el.querySelector('.diff')).toBeNull();
  });

  it('shows the instructions side by side with removed and added text marked in words', () => {
    const { el } = render('rev-2');
    const columns = el.querySelectorAll('.col');
    expect(columns).toHaveLength(2);
    expect(columns[0].querySelector('h3')?.textContent).toContain('Version 2 · Instructions');
    expect(columns[1].querySelector('h3')?.textContent).toContain('Current');
    expect(columns[0].querySelector('del')?.textContent).toContain('[removed: ');
    expect(columns[0].querySelector('del')?.textContent).toContain('book a slot');
    expect(columns[0].querySelector('ins')).toBeNull();
    expect(columns[1].querySelector('ins')?.textContent).toContain('draft the message');
    expect(columns[1].querySelector('del')).toBeNull();
    expect(columns[0].getAttribute('tabindex')).toBe('0');
    expect(el.querySelector('.diff')?.closest('[aria-live]')).toBeNull();
    expect(el.querySelector('[aria-live]')?.textContent?.trim()).toBe('Comparing version 2 with version 4. Instructions changed.');
    const legend = el.querySelector('.legend')?.textContent ?? '';
    expect(legend).toContain('Underlined green');
    expect(legend).toContain("Also changed: what it's for. Name and personality: no change.");
  });

  it('says so when the instructions are the same', () => {
    const fixture = TestBed.createComponent(AgentHistoryCompareComponent);
    fixture.componentRef.setInput('revisions', [revision(3), revision(1)]);
    fixture.componentRef.setInput('fromId', 'rev-1');
    fixture.componentRef.setInput('toId', 'rev-3');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.legend')?.textContent).toContain('The instructions are the same in both versions.');
    expect(el.querySelector('.legend')?.textContent).toContain("Name, what it's for and personality: no change.");
    expect(el.querySelectorAll('del, ins')).toHaveLength(0);
  });

  it('shows the same-version error on the second picker and emits picker changes', () => {
    const { fixture, el } = render('rev-2');
    const picks: string[] = [];
    fixture.componentInstance.fromIdChange.subscribe((id) => picks.push(id));
    choose(el.querySelector('#history-compare-from') as HTMLSelectElement, 'rev-4');
    fixture.detectChanges();
    expect(picks).toEqual(['rev-4']);
    expect(el.querySelector('aura-field .error')?.textContent).toContain('Pick two different versions.');
    expect(el.querySelector('#history-compare-to')?.getAttribute('aria-invalid')).toBe('true');
    expect(el.querySelector('.diff')).toBeNull();
  });

  it('closes from the Close button and with Escape, and focuses its heading when it opens', async () => {
    const { fixture, el } = render('rev-2');
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('history-compare-heading');
    let closes = 0;
    fixture.componentInstance.closed.subscribe(() => closes++);
    const close = Array.from(el.querySelectorAll('button')).find((b) => b.textContent?.includes('Close')) as HTMLButtonElement;
    close.click();
    el.querySelector('section')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(closes).toBe(2);
  });
});
