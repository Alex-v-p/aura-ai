import { Component, signal } from '@angular/core';
import { getTestBed, TestBed, type ComponentFixture } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryDetail, MemoryScope } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import { AuraToastService } from '@aura/shared/ui';
import { MemoryDetailComponent, type MemoryDetailNavigation } from './memory-detail.component';
import { FakeApiError, fakeDetail, fakeMemoryApi, fakeRevision, fakeSummary } from './memory-detail-testing';
import type { MemoryDetailAction } from './memory-detail-words';
import { MEMORY_API, type MemoryApi } from './memory-models';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

@Component({
  standalone: true,
  imports: [MemoryDetailComponent],
  template: `<div tabindex="-1" (keydown.escape)="escapes = escapes + 1"><aura-memory-detail [memoryId]="id()" [scope]="scope()" [action]="action()" (closed)="closed = closed + 1" (changed)="changed = changed + 1" (navigate)="opened.push($event)" /></div>`,
})
class HostComponent {
  readonly id = signal('memory-1');
  readonly scope = signal<MemoryScope | undefined>(undefined);
  readonly action = signal<MemoryDetailAction | null>(null);
  closed = 0;
  changed = 0;
  readonly opened: MemoryDetailNavigation[] = [];
  /** Escapes that reached the parent (the drawer closes on these). */
  escapes = 0;
}

async function setup(detail: MemoryDetail = fakeDetail(), options: { action?: MemoryDetailAction; id?: string } = {}) {
  const api = fakeMemoryApi(detail);
  TestBed.configureTestingModule({
    imports: [HostComponent],
    providers: [
      { provide: MEMORY_API, useValue: api as unknown as MemoryApi },
      { provide: AgentStore, useValue: { agents: signal([{ id: 'home', displayName: 'Home helper' }]), load: vi.fn(async () => undefined) } },
    ],
  });
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const fixture = TestBed.createComponent(HostComponent);
  if (options.id !== undefined) fixture.componentInstance.id.set(options.id);
  if (options.action) fixture.componentInstance.action.set(options.action);
  await settle(fixture);
  return { api, fixture, host: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, show };
}

async function settle(fixture: ComponentFixture<HostComponent>): Promise<void> {
  for (let i = 0; i < 4; i++) { fixture.detectChanges(); await fixture.whenStable(); await new Promise((resolve) => setTimeout(resolve)); }
  fixture.detectChanges();
}

function button(el: HTMLElement, name: string): HTMLButtonElement {
  const found = [...el.querySelectorAll('button')].find((item) => item.textContent?.trim() === name);
  if (!found) throw new Error(`No button "${name}"`);
  return found;
}

function detail(fixture: ComponentFixture<HostComponent>): MemoryDetailComponent {
  return fixture.debugElement.children[0].children[0].componentInstance as MemoryDetailComponent;
}

describe('MemoryDetailComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('shows the text, who can use it, sources, history and Advanced', async () => {
    const first = fakeRevision();
    const second = fakeRevision({ id: 'revision-2', revision: 2, content: 'Prefers trains over short flights in Europe', correctionReason: 'Long-haul is fine by plane' });
    const { el } = await setup(fakeDetail({
      scope: { type: 'agent', agentProfileId: 'home' }, currentRevision: second, revisions: [first, second],
      provenance: [{ id: 'p1', memoryRevisionId: 'revision-1', type: 'conversation_message', sourceId: 'msg-1', sourceContentDigest: null, evidence: "I'd rather take the train", observedAt: null, createdAt: '2026-11-12T09:00:00Z' }],
    }));
    expect(el.querySelector('h3')?.textContent).toContain('Prefers trains over short flights in Europe');
    expect(el.textContent).toContain('Only Home helper');
    expect(el.textContent).toContain('Why Aura knows this');
    expect(el.textContent).toContain(`"I'd rather take the train"`);
    expect(el.textContent).toContain("Aura can't show which chat this came from yet.");
    expect(el.textContent).toContain('Corrected by you');
    expect(el.textContent).toContain('Why: "Long-haul is fine by plane"');
    expect(el.textContent).toContain('Very sure (92%)');
    expect(el.textContent).toContain('Version 2 (current)');
    expect(el.textContent).toContain('msg-1');
    expect(el.querySelector('details')?.hasAttribute('open')).toBe(false);
  });

  it('shows the loading skeleton while the detail loads', async () => {
    const api = fakeMemoryApi(fakeDetail());
    api.getMemory.mockImplementation(() => new Promise(() => undefined));
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [{ provide: MEMORY_API, useValue: api as unknown as MemoryApi }, { provide: AgentStore, useValue: { agents: signal([]), load: vi.fn() } }] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('aura-loading-state')?.textContent).toContain('Loading details');
  });

  it('offers Try again when the detail fails and recovers', async () => {
    const api = fakeMemoryApi(fakeDetail());
    api.getMemory.mockRejectedValueOnce(new FakeApiError(500));
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [{ provide: MEMORY_API, useValue: api as unknown as MemoryApi }, { provide: AgentStore, useValue: { agents: signal([]), load: vi.fn() } }] });
    const fixture = TestBed.createComponent(HostComponent);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Memory details are unavailable');
    button(el, 'Try again').click();
    await settle(fixture);
    expect(el.textContent).toContain('Prefers trains over short flights');
  });

  it('says it can not find a missing memory and goes back', async () => {
    const { el, host, fixture } = await setup(fakeDetail(), { id: 'memory-gone' });
    expect(el.textContent).toContain("We can't find this memory");
    expect(el.textContent).toContain('It may have been deleted, or the link is wrong.');
    [...el.querySelectorAll('button')].filter((item) => item.textContent?.includes('Back to Memory')).at(-1)?.click();
    fixture.detectChanges();
    expect(host.closed).toBe(1);
  });

  it('shows Select a memory without an id', async () => {
    const { el } = await setup(fakeDetail(), { id: '' });
    expect(el.textContent).toContain('Select a memory');
  });

  it('pins with a toast that offers Undo', async () => {
    const { el, api, show, host, fixture } = await setup();
    button(el, 'Pin').click();
    await settle(fixture);
    expect(api.updatePin).toHaveBeenCalledWith('memory-1', true, 3, { type: 'user' });
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Pinned. Aura keeps this until you unpin it.', actionLabel: 'Undo' }));
    expect(button(el, 'Unpin').getAttribute('aria-pressed')).toBe('true');
    expect(host.changed).toBe(1);
    const undo = show.mock.calls[0][0].action;
    undo?.();
    await settle(fixture);
    expect(api.updatePin).toHaveBeenLastCalledWith('memory-1', false, 4, { type: 'user' });
  });

  it('saves a correction with its reason and shows the new text', async () => {
    const { el, api, show, fixture } = await setup();
    button(el, 'Correct').click();
    await settle(fixture);
    const [content, reason] = [...el.querySelectorAll('textarea')];
    expect(content.value).toBe('Prefers trains over short flights');
    content.value = 'Prefers trains for trips under 5 hours';
    content.dispatchEvent(new Event('input'));
    button(el, 'Save correction').click();
    await settle(fixture);
    expect(el.textContent).toContain('Add a reason to save.');
    expect(api.correctMemory).not.toHaveBeenCalled();
    reason.value = 'Also for work trips';
    reason.dispatchEvent(new Event('input'));
    button(el, 'Save correction').click();
    await settle(fixture);
    expect(api.correctMemory).toHaveBeenCalledWith('memory-1', { type: 'user' }, expect.objectContaining({ content: 'Prefers trains for trips under 5 hours', reason: 'Also for work trips', expectedVersion: 3 }));
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Correction saved. The old version is in History.' }));
    expect(el.querySelector('h3')?.textContent).toContain('Prefers trains for trips under 5 hours');
    expect(el.querySelector('aura-memory-detail-correct')).toBeNull();
  });

  it('keeps the edited text after a version conflict and loads the latest version', async () => {
    const { el, api, fixture } = await setup();
    api.correctMemory.mockRejectedValueOnce(new FakeApiError(409));
    button(el, 'Correct').click();
    await settle(fixture);
    const [content, reason] = [...el.querySelectorAll('textarea')];
    content.value = 'Edited text'; content.dispatchEvent(new Event('input'));
    reason.value = 'Because'; reason.dispatchEvent(new Event('input'));
    button(el, 'Save correction').click();
    await settle(fixture);
    expect(el.textContent).toContain("Couldn't save your correction");
    button(el, 'Load the latest version').click();
    await settle(fixture);
    expect(api.getMemory).toHaveBeenCalledTimes(2);
    expect(el.querySelector('textarea')?.value).toBe('Edited text');
  });

  it('turns a memory off after a short confirm and offers Undo', async () => {
    const { el, api, show, fixture } = await setup();
    detail(fixture).openStatus('disabled');
    await settle(fixture);
    expect(document.body.textContent).toContain('Turn off this memory?');
    expect(document.body.textContent).toContain('Nothing is deleted.');
    button(document.body, 'Turn off').click();
    await settle(fixture);
    expect(api.updateStatus).toHaveBeenCalledWith('memory-1', 'disabled', 3, undefined, { type: 'user' });
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Turned off.', actionLabel: 'Undo' }));
    expect(el.textContent).toContain("Assistants won't use this until you turn it back on.");
    expect(button(el, 'Turn back on')).toBeTruthy();
  });

  it('keeps the dialog open with the reason when turning off fails', async () => {
    const { api, fixture } = await setup();
    api.updateStatus.mockRejectedValueOnce(new FakeApiError(500));
    detail(fixture).openStatus('disabled');
    await settle(fixture);
    button(document.body, 'Turn off').click();
    await settle(fixture);
    expect(document.body.textContent).toContain("Couldn't turn it off");
    expect(button(document.body, 'Try again')).toBeTruthy();
  });

  it('archives, closes and lets Undo bring it back', async () => {
    const { api, show, host, fixture } = await setup();
    detail(fixture).openStatus('archived');
    await settle(fixture);
    button(document.body, 'Archive').click();
    await settle(fixture);
    expect(api.updateStatus).toHaveBeenCalledWith('memory-1', 'archived', 3, undefined, { type: 'user' });
    expect(host.closed).toBe(1);
    expect(host.changed).toBe(1);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ message: 'Archived "Prefers trains over short…".', actionLabel: 'Undo' }));
  });

  it('opens the deep-link flow once without changing anything', async () => {
    const { api } = await setup(fakeDetail(), { action: 'disable' });
    expect(document.body.textContent).toContain('Turn off this memory?');
    expect(api.updateStatus).not.toHaveBeenCalled();
  });

  it('deletes permanently only after typing DELETE and sends the purge phrase', async () => {
    const { api, show, host, fixture } = await setup(fakeDetail(), { action: 'delete' });
    const confirm = button(document.body, 'Delete permanently');
    expect(confirm.disabled).toBe(true);
    const input = document.body.querySelector<HTMLInputElement>('#memory-delete-word');
    if (!input) throw new Error('missing input');
    input.value = 'delete';
    input.dispatchEvent(new Event('input'));
    await settle(fixture);
    expect(confirm.disabled).toBe(false);
    confirm.click();
    await settle(fixture);
    expect(api.purge).toHaveBeenCalledWith('memory-1', { type: 'user' }, 'PURGE MEMORY', 3);
    expect(show).toHaveBeenCalledWith({ message: 'Deleted permanently.' });
    expect(host.closed).toBe(1);
  });

  it('links a contradicting memory on this one and a replaced memory on the other one', async () => {
    const { api, show, fixture } = await setup();
    const other = fakeSummary('memory-2', 'Prefers flying for trips over 600 km');
    api.others.set('memory-2', fakeDetail({ ...other }));
    await detail(fixture).confirmLink({ kind: 'disputed', target: other });
    await settle(fixture);
    expect(api.updateStatus).toHaveBeenLastCalledWith('memory-1', 'disputed', 3, 'memory-2', { type: 'user' });
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Linked. This memory is now marked as contradicted.' }));
    const reads = api.getMemory.mock.calls.length;
    await detail(fixture).confirmLink({ kind: 'superseded', target: other });
    expect(api.updateStatus).toHaveBeenLastCalledWith('memory-2', 'superseded', 1, 'memory-1', { type: 'user' });
    await settle(fixture);
    expect(api.getMemory.mock.calls.filter(([id]) => id === 'memory-1').length).toBeGreaterThan(0);
    expect(api.getMemory.mock.calls.length).toBeGreaterThan(reads + 1);
    expect(show).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Linked. The older memory is now marked as replaced.', actionLabel: 'Open it' }));
  });

  it("says the change wasn't saved when the session ended during an action", async () => {
    const { el, api, fixture } = await setup();
    api.updatePin.mockRejectedValueOnce(new FakeApiError(401));
    button(el, 'Pin').click();
    await settle(fixture);
    expect(el.textContent).toContain('Your session ended');
    expect(el.textContent).toContain("Your change wasn't saved. Sign in again, then try it once more.");
    expect([...el.querySelectorAll('a')].find((link) => link.textContent?.trim() === 'Sign in again')?.getAttribute('href')).toMatch(/^\/api\/v1\/auth\/login\?return_to=/);
  });

  it('shows Bring back and Delete permanently for an archived memory', async () => {
    const { el } = await setup(fakeDetail({ status: 'archived', archivedAt: '2026-11-21T09:00:00Z' }));
    expect(el.textContent).toContain('Archived on 21 Nov');
    expect(button(el, 'Bring back')).toBeTruthy();
    expect(button(el, 'Delete permanently')).toBeTruthy();
    expect([...el.querySelectorAll('button')].some((item) => item.textContent?.trim() === 'Correct')).toBe(false);
  });

  it('keeps Escape inside a dialog away from the drawer', async () => {
    const { host, fixture } = await setup();
    detail(fixture).openStatus('disabled');
    await settle(fixture);
    const dialog = document.body.querySelector('aura-memory-detail-status-dialog dialog');
    dialog?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.escapes).toBe(0);
    detail(fixture).closeDialog();
    await settle(fixture);
    (fixture.nativeElement as HTMLElement).querySelector('aura-memory-detail')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(host.escapes).toBe(1);
  });

  it('keeps a changed Correct form on Escape and closes an unchanged one', async () => {
    const { el, host, fixture } = await setup();
    button(el, 'Correct').click();
    await settle(fixture);
    const content = el.querySelector('textarea') as HTMLTextAreaElement;
    content.value = 'Something new';
    content.dispatchEvent(new Event('input'));
    content.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(fixture);
    expect(el.querySelector('aura-memory-detail-correct')).not.toBeNull();
    expect((el.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Something new');
    expect(host.escapes).toBe(0);
    detail(fixture).cancelCorrect();
    await settle(fixture);
    button(el, 'Correct').click();
    await settle(fixture);
    el.querySelector('textarea')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle(fixture);
    expect(el.querySelector('aura-memory-detail-correct')).toBeNull();
    expect(host.escapes).toBe(0);
  });

  it('only pins from the pin deep link when the memory is not pinned yet', async () => {
    const { api } = await setup(fakeDetail({ pinned: true }), { action: 'pin' });
    expect(api.updatePin).not.toHaveBeenCalled();
  });

  it('turns a memory that was not used lately back on when the turn-off is undone', async () => {
    const { api, show, fixture } = await setup(fakeDetail({ status: 'dormant' }));
    detail(fixture).openStatus('disabled');
    await settle(fixture);
    button(document.body, 'Turn off').click();
    await settle(fixture);
    show.mock.calls[0][0].action?.();
    await settle(fixture);
    expect(api.updateStatus).toHaveBeenLastCalledWith('memory-1', 'active', 4, undefined, { type: 'user' });
  });

  it('names the action when linking is not allowed', async () => {
    const { el, api, fixture } = await setup();
    api.others.set('memory-2', fakeDetail({ id: 'memory-2' }));
    api.updateStatus.mockRejectedValueOnce(new FakeApiError(403));
    await detail(fixture).confirmLink({ kind: 'superseded', target: fakeSummary('memory-2', 'Other') });
    await settle(fixture);
    expect(el.textContent).toContain("You can't link these memories");
  });

  it('opens a linked memory in the same scope', async () => {
    const { host, fixture } = await setup(fakeDetail({ scope: { type: 'agent', agentProfileId: 'home' } }));
    detail(fixture).openLinked('memory-2');
    expect(host.opened).toEqual([{ id: 'memory-2', scope: { type: 'agent', agentProfileId: 'home' } }]);
  });
});
