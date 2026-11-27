import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemoryFilters } from './memory-models';
import { MemorySavedFilterPanelComponent } from './memory-saved-filter-panel.component';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

async function render(filters: MemoryFilters) {
  TestBed.configureTestingModule({ imports: [MemorySavedFilterPanelComponent] });
  const fixture = TestBed.createComponent(MemorySavedFilterPanelComponent);
  fixture.componentRef.setInput('filters', filters);
  fixture.componentRef.setInput('assistants', [{ id: 'home', name: 'Home helper' }, { id: 'travel', name: 'Travel planner' }]);
  const events = { changes: [] as MemoryFilters[], clears: 0, closes: 0 };
  fixture.componentInstance.filtersChange.subscribe((value) => events.changes.push(value));
  fixture.componentInstance.clear.subscribe(() => { events.clears += 1; });
  fixture.componentInstance.closed.subscribe(() => { events.closes += 1; });
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement, events };
}

function choose(el: HTMLElement, id: string, value: string): void {
  const select = el.querySelector(`#${id}`) as HTMLSelectElement | HTMLInputElement;
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

describe('MemorySavedFilterPanelComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('labels every control and says no filters are on', async () => {
    const { el } = await render({ scopeType: 'all', status: 'active' });
    for (const id of ['memory-filter-assistant', 'memory-filter-audience', 'memory-filter-kind', 'memory-filter-source', 'memory-filter-from', 'memory-filter-to', 'memory-filter-confidence']) {
      expect(el.querySelector(`label[for="${id}"]`), id).not.toBeNull();
    }
    expect(el.querySelector('legend')?.textContent).toContain('Saved between');
    expect(el.textContent).toContain('No filters on');
    expect(Array.from(el.querySelectorAll('button')).some((button) => button.textContent?.includes('Clear filters'))).toBe(false);
  });

  it('maps who can use it to the scope and clears the assistant for Any', async () => {
    const { el, events } = await render({ scopeType: 'agent', agentProfileId: 'home', status: 'active' });
    expect((el.querySelector('#memory-filter-assistant') as HTMLSelectElement).value).toBe('home');
    expect((el.querySelector('#memory-filter-audience') as HTMLSelectElement).value).toBe('agent');
    choose(el, 'memory-filter-audience', 'user');
    expect(events.changes.at(-1)).toEqual({ scopeType: 'user', status: 'active' });
    choose(el, 'memory-filter-audience', 'all');
    expect(events.changes.at(-1)).toEqual({ scopeType: 'all', status: 'active' });
    choose(el, 'memory-filter-assistant', '');
    expect(events.changes.at(-1)).toEqual({ scopeType: 'all', status: 'active' });
  });

  it('emits type, source, dates and certainty in API terms', async () => {
    const { el, events } = await render({ scopeType: 'all' });
    choose(el, 'memory-filter-source', 'manual');
    expect(events.changes.at(-1)).toMatchObject({ provenanceType: 'manual' });
    choose(el, 'memory-filter-from', '2026-10-01');
    expect(events.changes.at(-1)).toMatchObject({ createdFrom: '2026-10-01' });
    choose(el, 'memory-filter-confidence', '0.6');
    expect(events.changes.at(-1)).toMatchObject({ confidenceMin: 0.6 });
    choose(el, 'memory-filter-confidence', '');
    expect(events.changes.at(-1)?.confidenceMin).toBeUndefined();
  });

  it('keeps an unusual certainty from an older link selectable', async () => {
    const { el } = await render({ confidenceMin: 0.7 });
    const select = el.querySelector('#memory-filter-confidence') as HTMLSelectElement;
    expect(select.value).toBe('0.7');
    expect(select.selectedOptions[0]?.textContent).toContain('At least 70% sure');
  });

  it('counts filters, clears them and closes on Escape', async () => {
    const { el, events } = await render({ kind: 'semantic', includeHistorical: true });
    expect(el.textContent).toContain('2 filters on');
    (Array.from(el.querySelectorAll('button')).find((button) => button.textContent?.includes('Clear filters')) as HTMLButtonElement).click();
    expect(events.clears).toBe(1);
    el.querySelector('#memory-filter-kind')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(events.closes).toBe(1);
    (el.querySelector('button[aria-label="Close filters"]') as HTMLButtonElement).click();
    expect(events.closes).toBe(2);
  });
});
