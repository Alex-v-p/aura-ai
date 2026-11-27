import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryFilters } from './memory-models';
import type { MemoryStatusChoice } from './memory-saved-filters';
import { MemorySavedToolbarComponent } from './memory-saved-toolbar.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

async function render(filters: MemoryFilters, panelOpen = false) {
  TestBed.configureTestingModule({ imports: [MemorySavedToolbarComponent] });
  const fixture = TestBed.createComponent(MemorySavedToolbarComponent);
  fixture.componentRef.setInput('filters', filters);
  fixture.componentRef.setInput('panelOpen', panelOpen);
  fixture.componentRef.setInput('assistants', [{ id: 'home', name: 'Home helper' }, { id: 'travel', name: 'Travel planner' }]);
  fixture.componentRef.setInput('agentName', (id: string) => (id === 'home' ? 'Home helper' : null));
  const events = { search: [] as string[], status: [] as MemoryStatusChoice[], filters: [] as MemoryFilters[], toggles: 0, clears: 0 };
  const component = fixture.componentInstance;
  component.searchChange.subscribe((value) => events.search.push(value));
  component.statusChange.subscribe((value) => events.status.push(value));
  component.filtersChange.subscribe((value) => events.filters.push(value));
  component.panelToggle.subscribe(() => { events.toggles += 1; });
  component.clear.subscribe(() => { events.clears += 1; });
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement, events };
}

const buttonByText = (root: ParentNode, text: string) => Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.includes(text)) as HTMLButtonElement;

describe('MemorySavedToolbarComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('has a labelled search limited to 200 characters that emits what is typed', async () => {
    const { fixture, el, events } = await render({ scopeType: 'all', status: 'active' });
    const input = el.querySelector('#memory-search') as HTMLInputElement;
    expect(el.querySelector('label[for="memory-search"]')?.textContent).toContain('Search memory');
    expect(input.getAttribute('maxlength')).toBe('200');
    input.value = 'train ';
    input.dispatchEvent(new Event('input'));
    expect(events.search).toEqual(['train ']);
    input.value = 'x'.repeat(200);
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(el.textContent).toContain('Searches can be up to 200 characters.');
  });

  it('uses the shared input so the search gets the shared focus ring at every width', async () => {
    const { el } = await render({ scopeType: 'all', status: 'active' });
    const input = el.querySelector('#memory-search') as HTMLInputElement;
    expect(input.classList).toContain('aura-input');
    // No local rule may remove the outline (the old wrapper set `outline: none` on the input).
    const styles = Array.from(el.ownerDocument.querySelectorAll('style')).map((style) => style.textContent ?? '').join('\n');
    expect(styles).not.toMatch(/\.search input[^}]*outline:\s*none/);
  });

  it('shows the Status menu with plain words and marks the current one', async () => {
    const { el, events } = await render({ scopeType: 'all', status: 'active' });
    const trigger = buttonByText(el, 'Status: Active');
    expect(trigger).toBeTruthy();
    trigger.click();
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.map((item) => item.textContent?.replace(', selected', '').trim())).toEqual(['Active', 'Not used lately', 'Turned off', 'Archived', 'All']);
    expect(items[0].textContent).toContain('selected');
    items[2].click();
    expect(events.status).toEqual(['disabled']);
  });

  it('shows the More filters count, the folded summary and Clear filters', async () => {
    const { el, events } = await render({ scopeType: 'agent', agentProfileId: 'home', provenanceType: 'conversation_message', createdFrom: '2026-10-01', status: 'active' });
    const toggle = buttonByText(el, 'More filters');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.querySelector('aura-badge')?.textContent).toContain('3');
    expect(el.textContent).toContain('Home helper · From chats · Saved after 1 Oct');
    toggle.click();
    expect(events.toggles).toBe(1);
    buttonByText(el, 'Clear filters').click();
    expect(events.clears).toBe(1);
  });

  it('has a Pinned toggle chip that turns the Pinned filter on and off', async () => {
    const off = await render({ scopeType: 'all', status: 'active' });
    const chip = buttonByText(off.el, 'Pinned');
    expect(chip.getAttribute('type')).toBe('button');
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(chip.querySelector('aura-icon')).toBeTruthy();
    chip.click();
    expect(off.events.filters).toEqual([{ scopeType: 'all', status: 'active', pinned: true }]);
    TestBed.resetTestingModule(); document.body.innerHTML = '';

    const on = await render({ scopeType: 'all', status: 'active', pinned: true });
    const pressed = buttonByText(on.el, 'Pinned');
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    pressed.click();
    expect(on.events.filters).toEqual([{ scopeType: 'all', status: 'active', pinned: undefined }]);
    // Pinned alone counts as filtered, so Clear filters is offered; it is not a More filter.
    expect(buttonByText(on.el, 'Clear filters')).toBeTruthy();
    expect(buttonByText(on.el, 'More filters').querySelector('aura-badge')).toBeNull();
  });

  it('hides Clear filters on the default view', async () => {
    const { el } = await render({ scopeType: 'all', status: 'active' });
    expect(buttonByText(el, 'Clear filters')).toBeUndefined();
  });

  it('opens the panel with every filter and emits changes', async () => {
    const { fixture, el, events } = await render({ scopeType: 'all', status: 'active' }, true);
    const panel = el.querySelector('#memory-more-filters') as HTMLElement;
    expect(panel.querySelector('h2')?.textContent).toContain('More filters');
    for (const label of ['Assistant', 'Who can use it', 'Type', 'Where it came from', 'Saved between', 'At least this sure', 'Also show replaced and contradicted memories']) expect(panel.textContent).toContain(label);
    const assistant = panel.querySelector('#memory-filter-assistant') as HTMLSelectElement;
    assistant.value = 'home';
    assistant.dispatchEvent(new Event('change'));
    expect(events.filters.at(-1)).toEqual({ scopeType: 'agent', agentProfileId: 'home', status: 'active' });
    const kind = panel.querySelector('#memory-filter-kind') as HTMLSelectElement;
    kind.value = 'preference';
    kind.dispatchEvent(new Event('change'));
    expect(events.filters.at(-1)).toMatchObject({ kind: 'preference' });
    const history = panel.querySelector('input[type="checkbox"]') as HTMLInputElement;
    history.click();
    expect(events.filters.at(-1)).toMatchObject({ includeHistorical: true });
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(events.toggles).toBe(1);
  });

  it('selects the current values in the panel', async () => {
    const { el } = await render({ scopeType: 'user', kind: 'semantic', confidenceMin: 0.85, status: 'active' }, true);
    expect((el.querySelector('#memory-filter-audience') as HTMLSelectElement).value).toBe('user');
    expect((el.querySelector('#memory-filter-kind') as HTMLSelectElement).value).toBe('semantic');
    expect((el.querySelector('#memory-filter-confidence') as HTMLSelectElement).value).toBe('0.85');
    expect(el.textContent).toContain('3 filters on');
  });
});
