import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentMemoryPolicyFallbackPickerComponent, type FallbackAssistantOption } from './agent-memory-policy-fallback-picker.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

const OPTIONS: FallbackAssistantOption[] = [
  { id: 'aura', name: 'Aura', detail: 'Your everyday assistant' },
  { id: 'money', name: 'Money check', detail: 'Reads statements and contracts' },
  { id: 'move', name: 'Move-out helper', detail: 'Plans the move' },
  { id: 'garden', name: 'Garden planner', detail: 'Turned off · its memories can still be read' },
];

function render(inputs: Record<string, unknown> = {}) {
  TestBed.configureTestingModule({});
  const fixture = TestBed.createComponent(AgentMemoryPolicyFallbackPickerComponent);
  document.body.appendChild(fixture.nativeElement);
  fixture.componentRef.setInput('options', OPTIONS);
  fixture.componentRef.setInput('agentName', 'Home helper');
  for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
  const emitted: Array<ReadonlyArray<string>> = [];
  fixture.componentInstance.selectedChange.subscribe((ids) => { emitted.push(ids); fixture.componentRef.setInput('selected', ids); });
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const button = (text: string) => Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find((item) => item.textContent?.trim() === text || item.getAttribute('aria-label') === text);
  return { fixture, el, emitted, button };
}

describe('AgentMemoryPolicyFallbackPickerComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows None when nobody is picked, and chips with Remove buttons otherwise', () => {
    const empty = render();
    expect(empty.el.textContent).toContain('None');
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    const { el, emitted, button, fixture } = render({ selected: ['aura', 'money', 'gone'] });
    expect(Array.from(el.querySelectorAll('.tag-name')).map((tag) => tag.textContent)).toEqual(['Aura', 'Money check', 'Unknown assistant']);
    button('Remove Aura')?.click();
    fixture.detectChanges();
    expect(emitted.at(-1)).toEqual(['money', 'gone']);
  });

  it('opens a labelled popover with search, "N of M match", checkboxes and Done', async () => {
    const { el, emitted, button, fixture } = render({ selected: ['money'] });
    const add = button('Add assistant');
    add?.click();
    fixture.detectChanges();
    const panel = el.querySelector('[role="dialog"]');
    expect(panel?.getAttribute('aria-label')).toBe('Add assistants to read from');
    expect(add?.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement?.id).toBe('amp-fallback-search');
    expect(el.textContent).toContain('1 picked');
    const search = el.querySelector<HTMLInputElement>('#amp-fallback-search');
    if (!search) throw new Error('missing search');
    search.value = 'mo';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(Array.from(el.querySelectorAll('.opt b')).map((item) => item.textContent)).toEqual(['Money check', 'Move-out helper']);
    expect(el.textContent).toContain('2 of 4 match');
    const move = el.querySelectorAll<HTMLInputElement>('.opt input')[1];
    move.checked = true;
    move.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(emitted.at(-1)).toEqual(['money', 'move']);
    button('Done')?.click();
    fixture.detectChanges();
    await Promise.resolve();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(add);
  });

  it('closes on Escape and shows empty, loading and error states', () => {
    const { el, button, fixture } = render({ options: [] });
    button('Add assistant')?.click();
    fixture.detectChanges();
    expect(el.textContent).toContain('No other assistants');
    expect(el.textContent).toContain('Then Home helper can read what it saved.');
    el.querySelector('[role="dialog"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    fixture.componentRef.setInput('loading', true);
    button('Add assistant')?.click();
    fixture.detectChanges();
    expect(el.querySelector('[aria-busy="true"]')).not.toBeNull();
    // The live text sits outside the busy region so it is announced.
    expect(el.querySelector('[role="status"]')?.textContent).toBe('Loading assistants…');
    expect(el.querySelector('[aria-busy="true"] [role="status"]')).toBeNull();
    fixture.componentRef.setInput('loading', false);
    fixture.componentRef.setInput('failed', true);
    fixture.detectChanges();
    expect(el.textContent).toContain("Couldn't load your assistants.");
    let retried = 0;
    fixture.componentInstance.retry.subscribe(() => { retried += 1; });
    button('Try again')?.click();
    expect(retried).toBe(1);
  });

  it('hides Add and Remove when read-only', () => {
    const { el, button } = render({ selected: ['aura'], disabled: true });
    expect(button('Add assistant')).toBeUndefined();
    expect(button('Remove Aura')).toBeUndefined();
    expect(el.textContent).toContain('Aura');
  });
});
