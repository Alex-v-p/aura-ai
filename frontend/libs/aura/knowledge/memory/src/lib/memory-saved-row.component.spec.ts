import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { afterEach, describe, expect, it } from 'vitest';
import type { MemorySummary } from '@aura/aura-api-client';
import type { MemoryRowAction } from './memory-saved-filters';
import { MemorySavedRowComponent } from './memory-saved-row.component';
import { fakeMemory } from './memory-saved-testing';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

async function render(memory: MemorySummary, agentName: string | null = null) {
  TestBed.configureTestingModule({ imports: [MemorySavedRowComponent], providers: [provideRouter([])] });
  const fixture = TestBed.createComponent(MemorySavedRowComponent);
  fixture.componentRef.setInput('memory', memory);
  fixture.componentRef.setInput('agentName', agentName);
  fixture.componentRef.setInput('openQuery', { scopeType: 'user' });
  const actions: MemoryRowAction[] = [];
  fixture.componentInstance.action.subscribe((action) => actions.push(action));
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  await fixture.whenStable();
  return { fixture, el: fixture.nativeElement as HTMLElement, actions };
}

function openMenu(el: HTMLElement): HTMLElement[] {
  (el.querySelector('button[aria-haspopup="menu"]') as HTMLButtonElement).click();
  return Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
}

describe('MemorySavedRowComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows the text as a link to the detail, who can use it and when it was updated', async () => {
    const { el } = await render(fakeMemory('m1', 'Prefers trains over short flights', { pinned: true }));
    const link = el.querySelector('a.title') as HTMLAnchorElement;
    expect(link.textContent).toContain('Prefers trains over short flights');
    expect(link.getAttribute('href')).toBe('/memory/m1?scopeType=user');
    expect(el.textContent).toContain('All my assistants');
    expect(el.textContent).toContain('Updated just now');
    expect(el.querySelector('aura-pill')?.textContent).toContain('Pinned');
  });

  it('links an assistant-only memory to that assistant and marks a turned-off memory', async () => {
    const { el } = await render(fakeMemory('m2', 'Rental contract ends in August', { scope: { type: 'agent', agentProfileId: 'home' }, status: 'disabled' }), 'Home helper');
    const agent = el.querySelector('a.agent') as HTMLAnchorElement;
    expect(agent.textContent).toContain('Home helper');
    expect(agent.getAttribute('href')).toBe('/agents/home/memory');
    expect(el.textContent).toContain('Only');
    expect(el.textContent).toContain('Turned off');
    expect(el.querySelector('.row')?.classList).toContain('off');
  });

  it('offers Turn off on an active memory with Delete permanently last', async () => {
    const { fixture, el, actions } = await render(fakeMemory('m3', 'Works from home on Mondays'));
    const items = openMenu(el);
    fixture.detectChanges();
    const labels = items.map((item) => item.textContent?.trim());
    expect(labels).toEqual(['Pin', 'Edit…', 'Turn off', 'Archive', 'Link to another memory…', 'Delete permanently…']);
    expect(items.at(-1)?.classList).toContain('tone-danger');
    items[0].click();
    expect(actions).toEqual(['pin']);
  });

  it('offers Unpin and Turn back on for a pinned, turned-off memory', async () => {
    const { el, actions } = await render(fakeMemory('m4', 'Budget for a new bike', { pinned: true, status: 'disabled' }));
    const items = openMenu(el);
    const labels = items.map((item) => item.textContent?.trim());
    expect(labels).toContain('Unpin');
    expect(labels).toContain('Turn back on');
    expect(labels).not.toContain('Turn off');
    items.find((item) => item.textContent?.includes('Turn back on'))?.click();
    expect(actions).toEqual(['reactivate']);
  });

  it('offers Bring back on an archived memory, without Edit or Turn off', async () => {
    const { el, actions } = await render(fakeMemory('m6', 'Old gym membership', { status: 'archived' }));
    const items = openMenu(el);
    const labels = items.map((item) => item.textContent?.trim());
    expect(labels).toEqual(['Pin', 'Bring back', 'Link to another memory…', 'Delete permanently…']);
    items[1].click();
    expect(actions).toEqual(['reactivate']);
  });

  it('marks the memory open in the drawer', async () => {
    const { fixture, el } = await render(fakeMemory('m7', 'Open one'));
    fixture.componentRef.setInput('selected', true);
    fixture.detectChanges();
    expect(el.querySelector('.row')?.classList).toContain('selected');
    expect(el.querySelector('a.title')?.getAttribute('aria-current')).toBe('true');
  });

  it('names the menu button after the memory', async () => {
    const { el } = await render(fakeMemory('m5', 'Vegetarian'));
    expect(el.querySelector('button[aria-haspopup="menu"]')?.getAttribute('aria-label')).toBe('More actions for "Vegetarian"');
  });

  it('has a named checkbox for bulk actions, ticked apart from the drawer highlight', async () => {
    const { fixture, el } = await render(fakeMemory('m8', 'Vegetarian'));
    const changes: boolean[] = [];
    fixture.componentInstance.checkedChange.subscribe((on) => changes.push(on));
    const box = el.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.closest('label')?.textContent?.trim()).toBe('Select "Vegetarian"');
    box.click();
    expect(changes).toEqual([true]);
    fixture.componentRef.setInput('checked', true);
    fixture.detectChanges();
    expect(box.checked).toBe(true);
    expect(el.querySelector('.row')?.classList).toContain('checked');
    expect(el.querySelector('.row')?.classList).not.toContain('selected');
    fixture.componentRef.setInput('checkDisabled', true);
    fixture.detectChanges();
    expect(box.disabled).toBe(true);
  });

  it('says where the memory came from after the update time, only when it is known', async () => {
    const source = { type: 'conversation_message' as const, conversationId: 'c1', messageId: 'msg1', runId: null, observedAt: new Date().toISOString() };
    const { el } = await render(fakeMemory('m9', 'Prefers window seats', { source }));
    const meta = el.querySelector('.meta') as HTMLElement;
    expect(meta.querySelector('aura-memory-source-line')).not.toBeNull();
    const text = meta.textContent ?? '';
    expect(text.indexOf('From a chat')).toBeGreaterThan(text.indexOf('Updated just now'));
    expect(text.split('·')).toHaveLength(3);
    expect(meta.querySelector('aura-memory-source-line a')?.getAttribute('href')).toBe('/conversation/c1?message=msg1');
    TestBed.resetTestingModule();
    document.body.innerHTML = '';
    const plain = await render(fakeMemory('m10', 'No source', { source: null }));
    const plainMeta = plain.el.querySelector('.meta') as HTMLElement;
    expect(plainMeta.querySelector('aura-memory-source-line')).toBeNull();
    expect(plainMeta.textContent?.trim().endsWith('Updated just now')).toBe(true);
  });
});
