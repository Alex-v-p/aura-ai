import { Component, Input, signal } from '@angular/core';
import { getTestBed, TestBed } from '@angular/core/testing';
import { BrowserDynamicTestingModule, platformBrowserDynamicTesting } from '@angular/platform-browser-dynamic/testing';
import { provideRouter } from '@angular/router';
import { AuraToastService } from '@aura/shared/ui';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PersonaDraft, PersonaProfile, PersonaStatus } from './persona-models';
import { PersonaStore } from './persona-store';
import { PersonaDetailFormComponent } from './persona-detail-form.component';
import { PersonaDetailActionTracker } from './persona-detail-action';
import { PersonaTryItComponent } from './persona-try-it.component';
import { PersonaVersionsComponent } from './persona-versions.component';

try { getTestBed().initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting()); } catch { /* already initialised */ }

@Component({ selector: 'aura-persona-try-it', standalone: true, template: '<p class="stub-try">{{ draft.behavioralInstructions }}|{{ disabled }}</p>' })
class StubTryItComponent { @Input() draft!: PersonaDraft; @Input() disabled = false; }

@Component({ selector: 'aura-persona-versions', standalone: true, template: '<p class="stub-versions">History</p>' })
class StubVersionsComponent { @Input() persona!: PersonaProfile; }

function profile(overrides: Partial<PersonaProfile> = {}): PersonaProfile {
  return {
    id: 'p1', displayName: 'Calm and practical', status: 'active', version: 1, currentRevisionId: 'r1',
    revisions: [{ id: 'r1', profileId: 'p1', revision: 1, displayName: 'Calm and practical', description: 'Short, clear answers.', behavioralInstructions: 'Be calm and plain-spoken.', status: 'active', createdAt: '2026-11-18T10:00:00Z' }],
    assignedAgentCount: 2,
    assignedAgents: [
      { agentProfileId: 'a1', displayName: 'Home helper', status: 'active', currentRevisionNumber: 1 },
      { agentProfileId: 'a2', displayName: 'Money check', status: 'active', currentRevisionNumber: 1 },
    ],
    assignedAgentsTruncated: false,
    ...overrides,
  };
}

function fakeStore(initial: PersonaProfile) {
  const personas = signal<ReadonlyArray<PersonaProfile>>([initial]);
  const replace = (next: PersonaProfile) => personas.set([next]);
  return {
    personas,
    notice: signal<string | null>(null),
    detailError: signal<string | null>(null),
    errorStatus: signal<number | null>(null),
    detailErrorStatus: signal<number | null>(null),
    lastFailureStatus: signal<number | null>(null),
    statusUpdating: signal<string | null>(null),
    previewLoading: signal(false),
    find: (id: string) => personas().find((item) => item.id === id),
    revise: vi.fn(async (_id: string, draft: PersonaDraft) => {
      const current = personas()[0];
      replace({ ...current, version: current.version + 1, displayName: draft.displayName, revisions: [...current.revisions, { ...current.revisions[0], id: 'r2', revision: 2, ...draft }], currentRevisionId: 'r2' });
      return true;
    }),
    setStatus: vi.fn(async (_id: string, status: PersonaStatus) => { replace({ ...personas()[0], status }); return true; }),
    loadDetail: vi.fn(async () => undefined),
  };
}

function setup(options: { persona?: PersonaProfile; readOnly?: boolean } = {}) {
  const store = fakeStore(options.persona ?? profile());
  TestBed.configureTestingModule({
    imports: [PersonaDetailFormComponent],
    providers: [provideRouter([]), { provide: PersonaStore, useValue: store }],
  });
  TestBed.overrideComponent(PersonaDetailFormComponent, {
    remove: { imports: [PersonaTryItComponent, PersonaVersionsComponent] },
    add: { imports: [StubTryItComponent, StubVersionsComponent] },
  });
  const toast = TestBed.inject(AuraToastService);
  const show = vi.spyOn(toast, 'show');
  const undo = vi.spyOn(toast, 'undo');
  const fixture = TestBed.createComponent(PersonaDetailFormComponent);
  fixture.componentRef.setInput('persona', store.personas()[0]);
  fixture.componentRef.setInput('readOnly', options.readOnly ?? false);
  document.body.appendChild(fixture.nativeElement);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const refresh = (): void => { fixture.componentRef.setInput('persona', store.personas()[0]); fixture.detectChanges(); };
  const button = (label: string) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent?.trim() === label);
  const type = (id: string, value: string): void => {
    const control = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${id}`);
    if (!control) throw new Error(`missing #${id}`);
    control.value = value;
    control.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const text = (): string => (root.textContent ?? '').replace(/\s+/g, ' ');
  return { fixture, root, store, show, undo, refresh, button, type, text };
}

const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('PersonaDetailFormComponent', () => {
  afterEach(() => { TestBed.resetTestingModule(); document.body.innerHTML = ''; });

  it('renders the personality with who uses it, status and fields', () => {
    const { root, text, button } = setup();
    expect(root.querySelector('h2')?.textContent).toContain('Calm and practical');
    expect(text()).toContain('Used by Home helper and Money check');
    expect(root.querySelector('a[href="/agents/a1"]')).not.toBeNull();
    expect(text()).toContain('Turned on');
    expect(root.querySelector<HTMLInputElement>('#persona-name')?.value).toBe('Calm and practical');
    expect(root.querySelector<HTMLTextAreaElement>('#persona-how')?.value).toBe('Be calm and plain-spoken.');
    expect(text()).toContain('Saving updates Home helper and Money check. Old versions stay in History.');
    expect(root.querySelector('#preview .stub-try')?.textContent).toBe('Be calm and plain-spoken.|false');
    expect(root.querySelector('#versions .stub-versions')).not.toBeNull();
    expect(button('Save')?.disabled).toBe(true);
  });

  it('saves a new version and names the assistants it updates', async () => {
    const { store, show, type, button, fixture, root } = setup();
    type('persona-how', '  Be brief.  ');
    expect(root.querySelector('.stub-try')?.textContent).toContain('Be brief.');
    button('Save')?.click();
    await flush();
    fixture.detectChanges();
    expect(store.revise).toHaveBeenCalledWith('p1', { displayName: 'Calm and practical', description: 'Short, clear answers.', behavioralInstructions: 'Be brief.' });
    expect(show).toHaveBeenCalledWith({ message: 'Saved. Home helper and Money check now talk this way.', tone: 'success' });
  });

  it('blocks saving an empty field and says what is missing', async () => {
    const { store, type, button, fixture, text } = setup();
    type('persona-name', '   ');
    button('Save')?.click();
    await flush();
    fixture.detectChanges();
    expect(store.revise).not.toHaveBeenCalled();
    expect(text()).toContain('Add a name.');
  });

  it('keeps the input when saving fails and offers Try again', async () => {
    const { store, type, button, fixture, root, text } = setup();
    store.revise.mockImplementationOnce(async () => { store.lastFailureStatus.set(500); return false; });
    type('persona-how', 'Be brief.');
    button('Save')?.click();
    await flush(); await flush();
    fixture.detectChanges();
    expect(text()).toContain("Couldn't save. Your changes are kept.");
    expect(root.querySelector<HTMLTextAreaElement>('#persona-how')?.value).toBe('Be brief.');
    expect(button('Try again')).toBeDefined();
  });

  it('handles a change made somewhere else without losing edits', async () => {
    const { store, type, button, fixture, root, text } = setup();
    store.revise.mockImplementationOnce(async () => { store.lastFailureStatus.set(409); return false; });
    type('persona-how', 'My edit.');
    button('Save')?.click();
    await flush(); await flush();
    fixture.detectChanges();
    expect(text()).toContain('Calm and practical was changed somewhere else');
    button('Load latest, keep my edits')?.click();
    await flush();
    fixture.detectChanges();
    expect(store.loadDetail).toHaveBeenCalledWith('p1');
    expect(text()).not.toContain('was changed somewhere else');
    expect(root.querySelector<HTMLTextAreaElement>('#persona-how')?.value).toBe('My edit.');
  });

  it('locks the fields while saving and records the action', async () => {
    const { store, type, button, fixture, root } = setup();
    let finish: (value: boolean) => void = () => undefined;
    store.revise.mockImplementationOnce(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    type('persona-how', 'Be brief.');
    button('Save')?.click();
    fixture.detectChanges();
    expect(root.querySelector<HTMLTextAreaElement>('#persona-how')?.readOnly).toBe(true);
    expect(TestBed.inject(PersonaDetailActionTracker).last()).toBe('save');
    finish(false);
    await flush();
    fixture.detectChanges();
    expect(root.querySelector<HTMLTextAreaElement>('#persona-how')?.readOnly).toBe(false);
  });

  it('reloads the latest version when turning off hits a conflict', async () => {
    const { store, button, fixture, text } = setup();
    store.setStatus.mockImplementationOnce(async () => { store.lastFailureStatus.set(409); return false; });
    button('Turn off')?.click();
    fixture.detectChanges();
    const confirm = Array.from(fixture.nativeElement.querySelectorAll('aura-persona-detail-status button') as NodeListOf<HTMLButtonElement>).find((b) => b.textContent?.trim() === 'Turn off');
    confirm?.click();
    await flush(); await flush();
    fixture.detectChanges();
    expect(store.loadDetail).toHaveBeenCalledWith('p1');
    expect(text()).toContain('It was changed somewhere else. The latest version is loaded, so you can try again.');
    expect(TestBed.inject(PersonaDetailActionTracker).last()).toBe('turn-off');
  });

  it('reverts on Cancel', () => {
    const { type, button, fixture, root } = setup();
    type('persona-name', 'Something else');
    button('Cancel')?.click();
    fixture.detectChanges();
    expect(root.querySelector<HTMLInputElement>('#persona-name')?.value).toBe('Calm and practical');
  });

  it('turns it off after confirming, with Undo', async () => {
    const { store, undo, button, fixture, refresh, text } = setup();
    button('Turn off')?.click();
    fixture.detectChanges();
    expect(text()).toContain('Turn off Calm and practical?');
    const confirm = Array.from(fixture.nativeElement.querySelectorAll('aura-persona-detail-status button') as NodeListOf<HTMLButtonElement>).find((b) => b.textContent?.trim() === 'Turn off');
    confirm?.click();
    await flush();
    refresh();
    expect(store.setStatus).toHaveBeenCalledWith('p1', 'disabled');
    expect(undo).toHaveBeenCalledWith('Turned off Calm and practical.', expect.any(Function));
    expect(text()).toContain("New assistants can't pick it; assistants already using it keep it.");
    const onUndo = undo.mock.calls[0][1];
    onUndo();
    await flush();
    expect(store.setStatus).toHaveBeenLastCalledWith('p1', 'active');
  });

  it('shows the turned-off banner with Turn on and pauses Try it', () => {
    const { button, root, text } = setup({ persona: profile({ status: 'disabled' }) });
    expect(text()).toContain('Turned off');
    expect(button('Turn on')).toBeDefined();
    expect(button('Turn off')).toBeUndefined();
    expect(root.querySelector('.stub-try')?.textContent).toContain('|true');
  });

  it('is read-only for people who cannot change it', () => {
    const { button, root, text } = setup({ readOnly: true, persona: profile({ status: 'disabled' }) });
    expect(button('Save')).toBeUndefined();
    expect(button('Turn on')).toBeUndefined();
    expect(root.querySelector<HTMLInputElement>('#persona-name')?.readOnly).toBe(true);
    expect(text()).toContain('Only the owner can change personalities.');
    expect(text()).toContain('Ask the owner to turn it back on.');
  });
});
