import { Component, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MemoryDetail, MemoryScope } from '@aura/aura-api-client';
import { AgentStore } from '@aura/aura/interaction/agents';
import { AuraPreferencesService, AuraToastService } from '@aura/shared/ui';
import { MemoryAddDialogComponent } from './memory-add-dialog.component';
import { MemoryStore } from './memory-store';

getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting());

type CreateInput = Parameters<MemoryStore['create']>[0];

function fakeMemoryStore() {
  const store = {
    createOutcome: signal<'idle' | 'pending' | 'confirmed' | 'failed' | 'unconfirmed'>('idle'),
    notice: signal<string | null>(null),
    lastErrorStatus: signal<number | null>(null),
    saving: signal(false),
    resetEpoch: signal(0),
    selected: signal<MemoryDetail | null>(null),
    created: [] as CreateInput[],
    result: true as boolean | 'unconfirmed' | 'failed' | 401 | 403,
    cancelCreateDraft: vi.fn(() => store.createOutcome.set('idle')),
    setPinned: vi.fn(async () => true),
    create: vi.fn(async (input: CreateInput) => {
      store.created.push(input);
      if (store.result === 401 || store.result === 403) { store.createOutcome.set('idle'); store.lastErrorStatus.set(store.result); return false; }
      if (store.result === 'unconfirmed' || store.result === 'failed') {
        store.createOutcome.set(store.result);
        store.notice.set(store.result === 'failed' ? 'We could not save that memory. Your draft is still here.' : 'We could not confirm whether the memory was created.');
        return false;
      }
      store.createOutcome.set('confirmed');
      store.selected.set({ id: 'memory-new', scope: input.scope } as MemoryDetail);
      return true;
    }),
  };
  return store;
}

@Component({
  standalone: true,
  imports: [MemoryAddDialogComponent],
  template: `<aura-memory-add-dialog [open]="open()" (closed)="closedCount = closedCount + 1; open.set(false)" (created)="created.push($event)" />`,
})
class HostComponent {
  readonly open = signal(true);
  closedCount = 0;
  readonly created: Array<{ id: string; scope: MemoryScope }> = [];
}

async function setup(options: { agents?: ReadonlyArray<{ id: string; displayName: string }>; technical?: boolean } = {}) {
  const store = fakeMemoryStore();
  const agents = { activeAgents: signal(options.agents ?? [{ id: 'home', displayName: 'Home helper' }, { id: 'travel', displayName: 'Travel planner' }]), loading: signal(false) };
  TestBed.configureTestingModule({ imports: [HostComponent], providers: [{ provide: MemoryStore, useValue: store }, { provide: AgentStore, useValue: agents }] });
  if (options.technical) TestBed.inject(AuraPreferencesService).showTechnicalDetails.set(true);
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const root = fixture.nativeElement as HTMLElement;
  const refresh = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
  const textarea = () => root.querySelector('textarea') as HTMLTextAreaElement;
  const type = async (text: string) => { textarea().value = text; textarea().dispatchEvent(new Event('input')); await refresh(); };
  const saveButton = () => root.querySelector('button[type="submit"]') as HTMLButtonElement;
  const submit = async () => { (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true })); await refresh(); };
  const select = async (label: string, value: string) => {
    const field = Array.from(root.querySelectorAll('aura-field')).find((item) => item.querySelector('label')?.textContent?.trim() === label);
    const control = field?.querySelector('select') as HTMLSelectElement;
    control.value = value;
    control.dispatchEvent(new Event('change'));
    await refresh();
  };
  return { fixture, root, store, show, refresh, type, saveButton, submit, select, host: fixture.componentInstance };
}

describe('MemoryAddDialogComponent', () => {
  afterEach(() => { TestBed.inject(AuraPreferencesService).showTechnicalDetails.set(false); TestBed.resetTestingModule(); });

  it('opens blank with All my assistants chosen and Save off until there is text', async () => {
    const { root, saveButton, type } = await setup();
    expect(root.querySelector('h2')?.textContent).toContain('Add memory');
    expect(root.textContent).toContain('What should Aura remember?');
    expect((root.querySelector('input[value="user"]') as HTMLInputElement).checked).toBe(true);
    expect(saveButton().disabled).toBe(true);
    await type('   ');
    expect(saveButton().disabled).toBe(true);
    await type('Boiler service is due every October.');
    expect(saveButton().disabled).toBe(false);
    expect(root.querySelector('details summary')?.textContent).toContain('Advanced');
  });

  it('saves with the old defaults, toasts and emits created then closed', async () => {
    const { store, show, type, submit, host } = await setup();
    await type('  Boiler service is due every October.  ');
    await submit();
    expect(store.created).toEqual([{ content: 'Boiler service is due every October.', kind: 'semantic', scope: { type: 'user' }, confidence: 0.9, importance: 0.5, halfLifeDays: 365 }]);
    expect(show).toHaveBeenCalledWith({ message: 'Memory saved.', tone: 'success' });
    expect(host.created).toEqual([{ id: 'memory-new', scope: { type: 'user' } }]);
    expect(host.closedCount).toBe(1);
    expect(store.setPinned).not.toHaveBeenCalled();
  });

  it('keeps it private to one assistant and maps the Advanced word choices to numbers', async () => {
    const { root, store, type, submit, select, refresh } = await setup();
    await type('Prefers trains.');
    const agentRadio = root.querySelector('input[value="agent"]') as HTMLInputElement;
    agentRadio.checked = true;
    agentRadio.dispatchEvent(new Event('change'));
    await refresh();
    expect(root.textContent).toContain('Assistant');
    await select('Assistant', 'travel');
    await select('Type', 'preference');
    await select('How sure are you', 'not-sure');
    await select('Importance', 'high');
    await select('How long to keep', 'pin');
    await submit();
    expect(store.created[0]).toEqual({ content: 'Prefers trains.', kind: 'preference', scope: { type: 'agent', agentProfileId: 'travel' }, confidence: 0.4, importance: 0.8, halfLifeDays: 3650 });
    expect(store.setPinned).toHaveBeenCalledWith(true);
  });

  it('keeps the draft and says retrying is safe when the outcome is unconfirmed', async () => {
    const { root, store, type, submit, saveButton, host } = await setup();
    store.result = 'unconfirmed';
    await type('Boiler service is due every October.');
    await submit();
    expect(root.textContent).toContain("We're not sure this was saved");
    expect(root.textContent).toContain("Saving again is safe and won't create a duplicate.");
    expect((root.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Boiler service is due every October.');
    expect(saveButton().textContent).toContain('Save again');
    expect(host.created).toEqual([]);
    expect(store.cancelCreateDraft).toHaveBeenCalledTimes(1); // only on open, never after a failed save
  });

  it('keeps the draft after a failed save and offers Try again', async () => {
    const { root, store, type, submit, saveButton } = await setup();
    store.result = 'failed';
    await type('Boiler service is due every October.');
    await submit();
    expect(root.textContent).toContain("Couldn't save this memory");
    expect(root.textContent).toContain('Your text is still here. Try again in a moment.');
    expect(saveButton().textContent).toContain('Try again');
    expect((root.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Boiler service is due every October.');
  });

  it('shows Saving… with Save disabled while the request runs', async () => {
    const { store, type, saveButton, root, refresh } = await setup();
    let release: (value: boolean) => void = () => undefined;
    store.create.mockImplementationOnce(() => new Promise<boolean>((resolve) => { release = resolve; }));
    await type('Boiler service is due every October.');
    (root.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    await refresh();
    expect(saveButton().disabled).toBe(true);
    expect(saveButton().textContent).toContain('Saving…');
    expect(saveButton().getAttribute('aria-busy')).toBe('true');
    release(false);
    await refresh();
  });

  it('cancels by discarding the draft and the retry key', async () => {
    const { root, store, type, host, refresh } = await setup();
    await type('Draft');
    (Array.from(root.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Cancel') as HTMLButtonElement).click();
    await refresh();
    expect(store.cancelCreateDraft).toHaveBeenCalledTimes(2);
    expect(host.closedCount).toBe(1);
  });

  it('disables the one-assistant choice when there are no turned-on assistants', async () => {
    const { root } = await setup({ agents: [] });
    expect((root.querySelector('input[value="agent"]') as HTMLInputElement).disabled).toBe(true);
    expect(root.textContent).toContain("You don't have a turned-on assistant yet.");
  });

  it('ignores a stale failure from elsewhere when it opens', async () => {
    const { root, store, refresh, saveButton, type } = await setup();
    store.lastErrorStatus.set(403);
    store.notice.set('You do not have permission to complete that action.');
    await refresh();
    await type('Boiler service');
    expect(root.textContent).not.toContain("You can't add memories");
    expect(saveButton().disabled).toBe(false);
  });

  it('names the action and hides Save when its own save gets 403', async () => {
    const { root, store, type, submit, saveButton } = await setup();
    store.result = 403;
    await type('Boiler service');
    await submit();
    expect(root.textContent).toContain("You can't add memories");
    expect(saveButton()).toBeNull();
  });

  it('offers Sign in again when its own save gets 401', async () => {
    const { root, store, type, submit } = await setup();
    store.result = 401;
    await type('Boiler service');
    await submit();
    expect(root.textContent).toContain('Your session ended');
    expect(root.querySelector('a[href^="/api/v1/auth/login?return_to="]')?.textContent).toContain('Sign in again');
  });

  it('offers exact numbers only with technical details on', async () => {
    const plain = await setup();
    expect(plain.root.textContent).not.toContain('Half-life in days');
    TestBed.resetTestingModule();
    const technical = await setup({ technical: true });
    expect(technical.root.textContent).toContain('Half-life in days');
    expect(technical.root.textContent).toContain('System note');
  });
});
